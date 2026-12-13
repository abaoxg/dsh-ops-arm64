#!/usr/bin/env node
/** Verify real upstream packages without modifying their source directories. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { applyPatches, inspectPatches } from '../src/engine.mjs';
import { patchesFor } from '../src/patch-source.mjs';

const TARGET = 'linux-arm64';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const usage = 'Usage: node scripts/verify-releases.mjs [--json] --root <package> [--root <package> ...]\n'
  + '       node scripts/verify-releases.mjs [--json] <package-or-releases-parent> [...]';

function isPackage(root) {
  return fs.existsSync(path.join(root, 'package.json'))
    && fs.existsSync(path.join(root, 'dsh-plugin.json'));
}

/** Accept package roots, npm extraction directories, or a parent of releases. */
export function discoverRoots(inputs) {
  const roots = new Set();
  for (const input of inputs) {
    const root = fs.realpathSync(path.resolve(input));
    if (isPackage(root)) {
      roots.add(root);
      continue;
    }
    if (isPackage(path.join(root, 'package'))) {
      roots.add(fs.realpathSync(path.join(root, 'package')));
      continue;
    }
    let found = false;
    for (const entry of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      const child = path.join(root, entry.name);
      const candidate = isPackage(child) ? child : path.join(child, 'package');
      if (isPackage(candidate)) {
        roots.add(fs.realpathSync(candidate));
        found = true;
      }
    }
    if (!found) throw new Error('No extracted dsh-ops packages found under ' + root);
  }
  return [...roots];
}

/** Include every source file and symlink, so source preservation is observable. */
function treeHash(root) {
  const hash = createHash('sha256');
  function visit(relative) {
    const absolute = path.join(root, relative);
    const stat = fs.lstatSync(absolute);
    hash.update(JSON.stringify(relative) + '\0');
    if (stat.isSymbolicLink()) hash.update('link\0' + fs.readlinkSync(absolute));
    else if (stat.isDirectory()) {
      hash.update('directory\0');
      for (const name of fs.readdirSync(absolute).sort()) visit(path.join(relative, name));
    } else if (stat.isFile()) hash.update('file\0' + sha256(fs.readFileSync(absolute)));
    else throw new Error('Unsupported filesystem entry: ' + absolute);
    hash.update('\0');
  }
  visit('');
  return hash.digest('hex');
}

function fileHashes(root, files) {
  return files.map(file => [file, fs.existsSync(path.join(root, file))
    ? sha256(fs.readFileSync(path.join(root, file))) : null]);
}

function unchanged(root, files, expected) {
  return JSON.stringify(fileHashes(root, files)) === JSON.stringify(expected);
}

/** Full inspect/apply/reinspect, repeat apply, and 2 negative probes per anchor. */
export function verifyRelease(root, { temporaryParent = os.tmpdir() } = {}) {
  root = fs.realpathSync(root);
  const packageBytes = fs.readFileSync(path.join(root, 'package.json'));
  const manifestBytes = fs.readFileSync(path.join(root, 'dsh-plugin.json'));
  const pkg = JSON.parse(packageBytes);
  const manifest = JSON.parse(manifestBytes);
  if (pkg.name !== 'dsh-ops' || typeof pkg.version !== 'string' || !pkg.version
    || pkg.version !== manifest.version) {
    throw new Error('Expected matching dsh-ops package and plugin versions: ' + root);
  }
  const patches = patchesFor({ target: TARGET });
  const files = [...new Set(patches.map(p => p.file))];
  const result = {
    root, version: pkg.version, target: TARGET,
    manifestSha256: sha256(manifestBytes), packageManifestSha256: sha256(packageBytes),
    anchorCount: patches.length, patches: [], errors: [], ok: false,
  };
  const sourceHash = treeHash(root);
  const temporary = fs.mkdtempSync(path.join(path.resolve(temporaryParent), 'dsh-ops-releases-'));
  // Only this freshly created, known absolute directory is removed in finally.
  const copy = path.join(temporary, 'package');
  try {
    // Dereference links: edits in the copy cannot follow a link into pristine.
    fs.cpSync(root, copy, { recursive: true, dereference: true });
    const original = new Map(files.filter(file => fs.existsSync(path.join(copy, file)))
      .map(file => [file, fs.readFileSync(path.join(copy, file))]));
    const initial = inspectPatches({ root: copy, target: TARGET });
    result.apply = applyPatches({ root: copy, target: TARGET });
    const after = inspectPatches({ root: copy, target: TARGET });
    const onceHashes = fileHashes(copy, files);
    result.secondApply = applyPatches({ root: copy, target: TARGET });
    result.idempotent = result.secondApply.failed.length === 0
      && result.secondApply.applied.length === 0 && result.secondApply.wrote.length === 0
      && result.secondApply.skipped.length === patches.length && unchanged(copy, files, onceHashes);
    const restore = () => {
      for (const [file, bytes] of original) fs.writeFileSync(path.join(copy, file), bytes);
    };
    for (const patch of patches) {
      const before = initial.find(s => s.id === patch.id);
      const row = {
        id: patch.id, file: patch.file, before: before.state, occurrences: before.occurrences,
        after: after.find(s => s.id === patch.id).state,
        missingAnchorRejected: false, duplicateAnchorRejected: false,
      };
      if (before.state === 'pending') {
        for (const kind of ['missing', 'duplicate']) {
          restore();
          const file = path.join(copy, patch.file);
          const text = fs.readFileSync(file, 'utf8');
          fs.writeFileSync(file, kind === 'missing'
            ? text.replace(patch.find, '/* deliberately missing anchor: ' + patch.id + ' */')
            : text + '\n' + patch.find + '\n');
          const expected = fileHashes(copy, files);
          const state = inspectPatches({ root: copy, target: TARGET }).find(s => s.id === patch.id);
          const rejected = applyPatches({ root: copy, target: TARGET });
          row[kind + 'AnchorRejected'] = state.state === (kind === 'missing' ? 'stale' : 'conflict')
            && rejected.failed.some(f => f.id === patch.id)
            && rejected.applied.length === 0 && rejected.wrote.length === 0
            && unchanged(copy, files, expected);
        }
      }
      result.patches.push(row);
    }
    result.ok = result.apply.failed.length === 0 && result.apply.applied.length === patches.length
      && result.idempotent && result.patches.every(row => row.before === 'pending'
        && row.occurrences === 1 && row.after === 'applied'
        && row.missingAnchorRejected && row.duplicateAnchorRejected);
  } catch (error) {
    result.errors.push(error.message);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
    result.pristineUnchanged = treeHash(root) === sourceHash;
    result.ok = result.ok && result.pristineUnchanged;
  }
  return result;
}

export function main(argv = process.argv.slice(2)) {
  const inputs = [];
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--json') json = true;
    else if (argv[i] === '--help' || argv[i] === '-h') { console.log(usage); return 0; }
    else if (argv[i] === '--root') {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error('--root requires a path');
      inputs.push(argv[++i]);
    } else if (argv[i].startsWith('-')) throw new Error('Unknown argument: ' + argv[i]);
    else inputs.push(argv[i]);
  }
  if (!inputs.length) throw new Error(usage);
  const releases = discoverRoots(inputs).map(root => {
    try { return verifyRelease(root); }
    catch (error) { return { root, ok: false, errors: [error.message] }; }
  });
  const report = { schema: 1, node: process.version, target: TARGET, ok: releases.every(r => r.ok), releases };
  if (json) console.log(JSON.stringify(report, null, 2));
  else for (const release of releases) {
    console.log(`${release.ok ? 'PASS' : 'FAIL'} dsh-ops@${release.version ?? '?'} ${release.root}`);
    console.log(`  manifest sha256: ${release.manifestSha256 ?? 'unavailable'}`);
    console.log(`  anchors: ${release.patches?.filter(p => p.before === 'pending').length ?? 0}/${release.anchorCount ?? '?'}; `
      + `idempotent: ${release.idempotent ?? false}; pristine unchanged: ${release.pristineUnchanged ?? false}`);
    for (const patch of release.patches ?? []) {
      console.log(`  ${patch.id}: ${patch.before} -> ${patch.after}; missing=${patch.missingAnchorRejected}; duplicate=${patch.duplicateAnchorRejected}`);
    }
    for (const error of release.errors) console.log('  error: ' + error);
  }
  return report.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { process.exitCode = main(); }
  catch (error) { console.error(error.message); process.exitCode = 2; }
}
