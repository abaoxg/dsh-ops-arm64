/**
 * @file Apply, verify and revert the patch set against an installed package.
 *
 * The engine never guesses. Each patch either matches once and is applied, or
 * it is reported as `skipped`/`stale` and nothing is written for it. All
 * writes are staged: original bytes are kept in memory and restored if a
 * write fails. Rollback failures are reported explicitly. This does not provide
 * crash safety or isolation from concurrent package updates.
 *
 * @module engine
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { patchesFor, archOf } from './patch-source.mjs';

/**
 * Result of inspecting one patch against one file.
 * @typedef {object} PatchState
 * @property {string} id
 * @property {'applied'|'pending'|'stale'|'conflict'|'missing-file'} state
 * @property {string} file
 * @property {string} title
 * @property {string} why
 * @property {number} occurrences
 */

/**
 * Read a file as UTF-8, or return `undefined` when it does not exist.
 * @param {string} file
 * @returns {string|undefined}
 */
function readIfPresent(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/**
 * Count non-overlapping occurrences of a literal needle.
 * @param {string} haystack
 * @param {string} needle
 * @returns {number}
 */
function countOccurrences(haystack, needle) {
  if (needle === '') return 0;
  let count = 0;
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return count;
    count += 1;
    from = at + needle.length;
  }
}

/**
 * Resolve the installed package root, accepting either the package directory
 * itself or a DSH profile directory that contains it.
 * @param {string} input
 * @returns {string}
 */
export function resolvePackageRoot(input) {
  const abs = path.resolve(input);
  const candidates = [
    abs,
    path.join(abs, 'node_modules', 'dsh-ops'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'dsh-plugin.json'))) return candidate;
  }
  throw new Error(
    'Not a dsh-ops package (no dsh-plugin.json): ' + abs + '\n' +
    'Pass either the dsh-ops directory or the profile directory that contains it.',
  );
}

/**
 * Determine the host target string, e.g. `linux-arm64`.
 * @param {NodeJS.Platform} [platform]
 * @param {string} [arch]
 * @returns {string}
 */
export function hostTarget(platform = process.platform, arch = process.arch) {
  const normalised = arch === 'x64' ? 'x64' : arch === 'arm64' ? 'arm64' : arch;
  return platform + '-' + normalised;
}

/** Validate patch selection before reading or writing the package. */
export function selectPatches({ target, only }) {
  if (target !== 'linux-arm64') {
    const error = new Error('Unsupported target: ' + target + '. Supported target: linux-arm64.');
    error.code = 'ERR_UNSUPPORTED_TARGET';
    throw error;
  }
  const patches = patchesFor({ target });
  if (only === undefined) return patches;
  const ids = new Set(patches.map(p => p.id));
  if (!Array.isArray(only) || only.length === 0 || only.some(id => !ids.has(id))) {
    const error = new Error('Invalid --only selection: specify one or more known patch ids.');
    error.code = 'ERR_PATCH_SELECTION';
    throw error;
  }
  return patches.filter(p => only.includes(p.id));
}

/**
 * Inspect every patch without writing anything.
 * @param {object} options
 * @param {string} options.root   Installed package root.
 * @param {string} options.target Host target.
 * @param {string[]} [options.only] Restrict the report to these patch ids.
 * @returns {PatchState[]}
 */
export function inspectPatches({ root, target, only }) {
  const patches = selectPatches({ target, only });
  const cache = new Map();

  return patches.map(patch => {
    const file = path.join(root, patch.file);
    if (!cache.has(file)) cache.set(file, readIfPresent(file));
    const text = cache.get(file);

    if (text === undefined) {
      return { id: patch.id, state: 'missing-file', file: patch.file, title: patch.title, why: patch.why, occurrences: 0 };
    }

    const hits = countOccurrences(text, patch.find);

    // The complete replacement is the only reliable "already applied" probe.
    // A short marker cannot serve: several patches add keys whose names also
    // appear inside a neighbouring patch's replacement text, so a marker hit
    // says nothing about *this* patch. The full replacement is unique.
    const replacements = countOccurrences(text, patch.replace);
    const outside = text.split(patch.replace).join('');
    const unpatched = countOccurrences(outside, patch.find);

    /** @type {PatchState['state']} */
    let state;
    if (replacements === 1 && unpatched === 0) state = 'applied';
    else if (replacements > 0) state = 'conflict';
    else if (hits === 1) state = 'pending';
    else if (hits === 0) state = 'stale';
    else state = 'conflict';

    return { id: patch.id, state, file: patch.file, title: patch.title, why: patch.why, occurrences: hits };
  });
}

/**
 * Preflight the whole set and roll back synchronous write failures.
 *
 * Originals are held in memory; on any failure every touched file is written
 * back before the error leaves this function. If restoration also fails, the
 * thrown AggregateError names the files that could not be restored.
 *
 * @param {object} options
 * @param {string} options.root    Installed package root.
 * @param {string} options.target  Host target.
 * @param {boolean} [options.dryRun] Report without writing.
 * @param {string[]} [options.only] Restrict to these patch ids.
 * @returns {{applied: string[], skipped: string[], failed: Array<{id: string, reason: string}>, wrote: string[], dryRun: boolean}}
 */
export function applyPatches({ root, target, dryRun = false, only }) {
  const patches = selectPatches({ target, only });
  const states = new Map(inspectPatches({ root, target, only }).map(s => [s.id, s]));

  /** @type {Map<string, {original: Buffer, next: string}>} */
  const staged = new Map();
  const applied = [];
  const skipped = [];
  const failed = [];

  for (const patch of patches) {
    const state = states.get(patch.id);
    if (state?.state === 'applied') {
      skipped.push(patch.id);
      continue;
    }
    if (state?.state !== 'pending') {
      failed.push({ id: patch.id, reason: state ? state.state : 'unknown' });
      continue;
    }
    const file = path.join(root, patch.file);
    const original = staged.get(file)?.original ?? fs.readFileSync(file);
    const current = staged.get(file)?.next ?? original.toString('utf8');
    if (countOccurrences(current, patch.find) !== 1) {
      failed.push({ id: patch.id, reason: 'anchor changed during run' });
      continue;
    }
    const next = current.replace(patch.find, patch.replace);
    staged.set(file, { original, next });
    applied.push(patch.id);
  }

  if (failed.length > 0 && !dryRun) {
    return { applied: [], skipped, failed, wrote: [], dryRun };
  }

  if (!dryRun) {
    writeWithRollback(staged);
  }

  return { applied, skipped, failed, wrote: dryRun ? [] : [...staged.keys()], dryRun };
}

/** Restore attempted writes on ordinary I/O errors, including partial writes. */
function writeWithRollback(staged) {
  const attempted = [];
  try {
    for (const [file, { next }] of staged) {
      // A failing write can truncate its own file before throwing.
      attempted.push(file);
      fs.writeFileSync(file, next);
    }
  } catch (error) {
    const rollbackFailures = [];
    for (const file of attempted.reverse()) {
      try {
        fs.writeFileSync(file, staged.get(file).original);
      } catch (rollbackError) {
        rollbackFailures.push({ file, error: rollbackError });
      }
    }
    if (rollbackFailures.length > 0) {
      const failure = new AggregateError(
        [error, ...rollbackFailures.map(f => f.error)],
        'File write failed; rollback failed for: ' + rollbackFailures.map(f => f.file).join(', '),
        { cause: error },
      );
      failure.rollbackFailures = rollbackFailures;
      throw failure;
    }
    throw error;
  }
}

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const backupError = message => Object.assign(new Error(message), { code: 'ERR_BACKUP_SAFETY' });

function packageVersion(root) {
  const text = readIfPresent(path.join(root, 'package.json'))
    ?? readIfPresent(path.join(root, 'dsh-plugin.json'));
  let value;
  try { value = JSON.parse(text); } catch { throw backupError('Cannot determine installed package version.'); }
  if (typeof value?.version !== 'string' || value.version.length === 0) {
    throw backupError('Installed package has no version; refusing an unversioned backup.');
  }
  return value.version;
}

function readBackupManifest({ root, backupDir, target }) {
  const text = readIfPresent(path.join(backupDir, 'manifest.json'));
  if (text === undefined) {
    if (fs.existsSync(backupDir) && fs.readdirSync(backupDir).length > 0) {
      throw backupError('Backup has no manifest; refusing to reuse or restore legacy backups.');
    }
    return undefined;
  }
  let manifest;
  try { manifest = JSON.parse(text); } catch { throw backupError('Invalid backup manifest JSON.'); }
  if (manifest?.schema !== 1 || manifest.target !== target || manifest.packageVersion !== packageVersion(root)) {
    throw backupError('Backup target or package version differs from the installed package.');
  }
  const allowed = new Set(selectPatches({ target }).map(p => p.file));
  if (!Array.isArray(manifest.files) || new Set(manifest.files.map(f => f?.file)).size !== manifest.files.length) {
    throw backupError('Invalid backup file records.');
  }
  const hashPattern = /^[a-f0-9]{64}$/;
  for (const record of manifest.files) {
    if (!allowed.has(record?.file) || !hashPattern.test(record.originalHash)
      || !hashPattern.test(record.appliedHash) || !hashPattern.test(record.previousHash)) {
      throw backupError('Invalid backup file or digest.');
    }
  }
  return manifest;
}

function verifyBackupRecord({ root, backupDir, record }) {
  const original = fs.readFileSync(path.join(backupDir, record.file + '.orig'));
  if (digest(original) !== record.originalHash) throw backupError('Backup digest mismatch: ' + record.file);
  const current = fs.readFileSync(path.join(root, record.file));
  if (![record.originalHash, record.appliedHash, record.previousHash].includes(digest(current))) {
    throw backupError('Installed file changed since backup/apply: ' + record.file);
  }
  return { original, current };
}

/**
 * Restore modified files from a directory of `.orig` copies.
 * @param {object} options
 * @param {string} options.root     Installed package root.
 * @param {string} options.backupDir Directory holding `<relative path>.orig` files.
 * @returns {string[]} files restored.
 */
export function restoreFromBackup({ root, backupDir, target = 'linux-arm64' }) {
  selectPatches({ target });
  const manifest = readBackupManifest({ root, backupDir, target });
  if (!manifest) return [];
  const staged = new Map();
  for (const record of manifest.files) {
    const { original, current } = verifyBackupRecord({ root, backupDir, record });
    staged.set(path.join(root, record.file), { original: current, next: original });
  }
  writeWithRollback(staged);
  return manifest.files.map(record => record.file);
}

/**
 * Save `.orig` copies of the files the patch set will touch, so a later
 * revert does not need the network or a pristine reinstall.
 * @param {object} options
 * @param {string} options.root
 * @param {string} options.target
 * @param {string} options.backupDir
 * @returns {string[]} files backed up.
 */
export function backupFiles({ root, target, backupDir, only }) {
  const patches = selectPatches({ target, only });
  const manifest = readBackupManifest({ root, backupDir, target }) ?? {
    schema: 1, target, packageVersion: packageVersion(root), files: [],
  };
  // Validate the entire existing backup before updating any part of it.
  for (const record of manifest.files) verifyBackupRecord({ root, backupDir, record });
  const saved = [];
  const selectedFiles = [...new Set(patches.map(p => p.file))];
  const states = new Map(inspectPatches({ root, target, only }).map(s => [s.id, s.state]));
  const additions = [];
  for (const rel of selectedFiles) {
    const file = path.join(root, rel);
    if (!fs.existsSync(file)) continue;
    const current = fs.readFileSync(file);
    let next = current.toString('utf8');
    for (const patch of patches.filter(p => p.file === rel)) {
      if (states.get(patch.id) === 'pending') next = next.replace(patch.find, patch.replace);
      else if (states.get(patch.id) !== 'applied') throw backupError('Cannot back up an unsupported patch state: ' + patch.id);
    }
    const existing = manifest.files.find(record => record.file === rel);
    const record = {
      file: rel, originalHash: existing?.originalHash ?? digest(current),
      appliedHash: digest(next), previousHash: digest(current),
    };
    if (existing) Object.assign(existing, record);
    else {
      manifest.files.push(record);
      additions.push({ rel, current });
    }
  }
  for (const { rel, current } of additions) {
    const dest = path.join(backupDir, rel + '.orig');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, current, { flag: 'wx' });
    saved.push(rel);
  }
  fs.mkdirSync(backupDir, { recursive: true });
  // Never truncate an existing manifest on a failed metadata write. A failed
  // first backup may leave unregistered .orig files; those are rejected above.
  const temporaryManifest = path.join(backupDir, 'manifest.' + randomUUID() + '.tmp');
  fs.writeFileSync(temporaryManifest, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(temporaryManifest, path.join(backupDir, 'manifest.json'));
  return saved;
}

export { archOf };
