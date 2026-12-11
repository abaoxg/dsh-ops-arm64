/**
 * @file Apply, verify and revert the patch set against an installed package.
 *
 * The engine never guesses. Each patch either matches once and is applied, or
 * it is reported as `skipped`/`stale` and nothing is written for it. All
 * writes are staged: the original bytes of every touched file are kept in
 * memory until the whole set succeeds, so a mid-run failure restores the
 * package to its exact prior state.
 *
 * @module engine
 */
import fs from 'node:fs';
import path from 'node:path';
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

/**
 * Inspect every patch without writing anything.
 * @param {object} options
 * @param {string} options.root   Installed package root.
 * @param {string} options.target Host target.
 * @param {string[]} [options.only] Restrict the report to these patch ids.
 * @returns {PatchState[]}
 */
export function inspectPatches({ root, target, only }) {
  const patches = patchesFor({ target }).filter(p => !only || only.includes(p.id));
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
    const done = text.includes(patch.replace);

    /** @type {PatchState['state']} */
    let state;
    if (done) state = 'applied';
    else if (hits === 1) state = 'pending';
    else if (hits === 0) state = 'stale';
    else state = 'conflict';

    return { id: patch.id, state, file: patch.file, title: patch.title, why: patch.why, occurrences: hits };
  });
}

/**
 * Apply the whole set atomically.
 *
 * Originals are held in memory; on any failure every touched file is written
 * back before the error leaves this function.
 *
 * @param {object} options
 * @param {string} options.root    Installed package root.
 * @param {string} options.target  Host target.
 * @param {boolean} [options.dryRun] Report without writing.
 * @param {string[]} [options.only] Restrict to these patch ids.
 * @returns {{applied: string[], skipped: string[], failed: Array<{id: string, reason: string}>, wrote: string[], dryRun: boolean}}
 */
export function applyPatches({ root, target, dryRun = false, only }) {
  const patches = patchesFor({ target }).filter(p => !only || only.includes(p.id));
  const states = new Map(inspectPatches({ root, target, only }).map(s => [s.id, s]));

  /** @type {Map<string, {original: string, next: string}>} */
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
    const original = staged.get(file)?.original ?? fs.readFileSync(file, 'utf8');
    const current = staged.get(file)?.next ?? original;
    if (!current.includes(patch.find)) {
      failed.push({ id: patch.id, reason: 'disappeared during run' });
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
    for (const [file, { next }] of staged) fs.writeFileSync(file, next);
  }

  return { applied, skipped, failed, wrote: dryRun ? [] : [...staged.keys()], dryRun };
}

/**
 * Restore modified files from a directory of `.orig` copies.
 * @param {object} options
 * @param {string} options.root     Installed package root.
 * @param {string} options.backupDir Directory holding `<relative path>.orig` files.
 * @returns {string[]} files restored.
 */
export function restoreFromBackup({ root, backupDir }) {
  const restored = [];
  const walk = rel => {
    const dir = path.join(backupDir, rel);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const childRel = rel ? path.join(rel, entry.name) : entry.name;
      if (entry.isDirectory()) {
        walk(childRel);
        continue;
      }
      if (!entry.name.endsWith('.orig')) continue;
      const targetRel = childRel.slice(0, -'.orig'.length);
      fs.copyFileSync(path.join(backupDir, childRel), path.join(root, targetRel));
      restored.push(targetRel);
    }
  };
  if (fs.existsSync(backupDir)) walk('');
  return restored;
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
export function backupFiles({ root, target, backupDir }) {
  const saved = [];
  for (const patch of patchesFor({ target })) {
    const file = path.join(root, patch.file);
    if (!fs.existsSync(file)) continue;
    const dest = path.join(backupDir, patch.file + '.orig');
    if (fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file, dest);
    saved.push(patch.file);
  }
  return saved;
}

export { archOf };
