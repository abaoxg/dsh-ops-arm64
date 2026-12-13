/**
 * @file End-to-end engine tests against a synthetic package.
 *
 * These build a fake `dsh-ops` tree from the pristine fragments in
 * `fixtures/pristine.mjs`, then drive the real engine over it. The point is to
 * exercise apply → status → revert without needing the plugin installed, and to
 * prove that a failing patch leaves every file byte-identical.
 *
 * Run with: node --test test/
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pristineTree } from './fixtures/pristine.mjs';
import { applyPatches, inspectPatches, backupFiles, restoreFromBackup } from '../src/engine.mjs';
import { patchesFor } from '../src/patch-source.mjs';

const TARGET = 'linux-arm64';

/**
 * Materialise the pristine tree in a throwaway directory.
 * @returns {string} the package root.
 */
function makePackage() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ops-arm64-'));
  for (const [rel, content] of Object.entries(pristineTree())) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return root;
}

test('a pristine tree reports every patch as pending', () => {
  const root = makePackage();
  const states = inspectPatches({ root, target: TARGET });
  const pending = states.filter(s => s.state === 'pending');
  assert.equal(pending.length, states.length, 'nothing is applied yet');
  fs.rmSync(root, { recursive: true, force: true });
});

test('apply writes every patch and status then reports applied', () => {
  const root = makePackage();
  const result = applyPatches({ root, target: TARGET });
  assert.equal(result.failed.length, 0, 'no patch failed');
  assert.equal(result.applied.length, 17, 'all patches applied');

  const after = inspectPatches({ root, target: TARGET });
  assert.ok(after.every(s => s.state === 'applied'), 'every patch reads applied');
  fs.rmSync(root, { recursive: true, force: true });
});

test('apply is idempotent', () => {
  const root = makePackage();
  applyPatches({ root, target: TARGET });
  const second = applyPatches({ root, target: TARGET });
  assert.equal(second.applied.length, 0, 'nothing re-applied');
  assert.equal(second.skipped.length, 17, 'everything skipped');
  fs.rmSync(root, { recursive: true, force: true });
});

test('dry run writes nothing', () => {
  const root = makePackage();
  const before = fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8');
  const result = applyPatches({ root, target: TARGET, dryRun: true });
  const after = fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8');
  assert.equal(before, after, 'file untouched');
  assert.equal(result.applied.length, 17, 'but it reports what it would do');
  fs.rmSync(root, { recursive: true, force: true });
});

test('backup then revert restores the original bytes', () => {
  const root = makePackage();
  const original = fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8');
  const backupDir = path.join(root, '.dsh-ops-arm64', TARGET);

  backupFiles({ root, target: TARGET, backupDir });
  applyPatches({ root, target: TARGET });
  assert.notEqual(fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8'), original, 'patched');

  const restored = restoreFromBackup({ root, backupDir });
  assert.ok(restored.length > 0, 'something was restored');
  assert.equal(fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8'), original, 'bytes are pristine again');
  fs.rmSync(root, { recursive: true, force: true });
});

test('a stale patch aborts the whole set and writes nothing', () => {
  const root = makePackage();
  // Corrupt one anchor so its patch can never match.
  const file = path.join(root, 'lib/profile-install.js');
  fs.writeFileSync(file, 'export const NOTHING = true;\n');
  const guarded = fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8');

  const result = applyPatches({ root, target: TARGET });
  assert.ok(result.failed.length > 0, 'the run reported a failure');
  assert.equal(result.applied.length, 0, 'no patch was kept');
  assert.equal(fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8'), guarded, 'other files untouched');
  fs.rmSync(root, { recursive: true, force: true });
});

test('--only restricts the run', () => {
  const root = makePackage();
  const result = applyPatches({ root, target: TARGET, only: ['runtime-platforms'] });
  assert.deepEqual(result.applied, ['runtime-platforms']);
  const states = inspectPatches({ root, target: TARGET });
  assert.equal(states.filter(s => s.state === 'applied').length, 1, 'exactly one applied');
  fs.rmSync(root, { recursive: true, force: true });
});

test('write failure restores completed writes and the partially written file', t => {
  const root = makePackage();
  const before = new Map(Object.keys(pristineTree()).map(rel => [rel, fs.readFileSync(path.join(root, rel))]));
  const write = fs.writeFileSync;
  let calls = 0;
  t.after(() => {
    t.mock.restoreAll();
    fs.rmSync(root, { recursive: true, force: true });
  });
  t.mock.method(fs, 'writeFileSync', (file, content, ...args) => {
    calls += 1;
    if (calls === 2) {
      write(file, 'partially written');
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    }
    return write(file, content, ...args);
  });
  assert.throws(() => applyPatches({ root, target: TARGET }), { code: 'ENOSPC' });
  for (const [rel, content] of before) {
    assert.deepEqual(fs.readFileSync(path.join(root, rel)), content, rel + ' restored');
  }
});

test('rollback failures name affected files and preserve the write cause', t => {
  const root = makePackage();
  const write = fs.writeFileSync;
  let calls = 0;
  t.after(() => {
    t.mock.restoreAll();
    fs.rmSync(root, { recursive: true, force: true });
  });
  t.mock.method(fs, 'writeFileSync', (file, content) => {
    calls += 1;
    if (calls >= 2) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    return write(file, content);
  });
  assert.throws(() => applyPatches({ root, target: TARGET }), error => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.cause.code, 'ENOSPC');
    assert.equal(error.rollbackFailures.length, 2);
    assert.match(error.message, /runtime\.js/);
    assert.match(error.message, /dsh-plugin\.json/);
    return true;
  });
});

test('replacement plus an unpatched anchor is a conflict, including additive patches', t => {
  const root = makePackage();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const id of ['runtime-platforms', 'locale-summary-en']) {
    const patch = patchesFor({ target: TARGET }).find(p => p.id === id);
    fs.writeFileSync(path.join(root, patch.file), patch.replace + '\n' + patch.find);
    assert.equal(inspectPatches({ root, target: TARGET, only: [id] })[0].state, 'conflict');
    const result = applyPatches({ root, target: TARGET, only: [id] });
    assert.equal(result.failed[0].reason, 'conflict');
    assert.deepEqual(result.wrote, []);
  }
});

test('unknown and empty selections fail before package access', () => {
  for (const only of [[], ['not-a-patch'], ['runtime-platforms', 'typo']]) {
    for (const operation of [inspectPatches, applyPatches]) {
      assert.throws(() => operation({ root: '/not-a-package', target: TARGET, only }), { code: 'ERR_PATCH_SELECTION' });
    }
  }
});

test('backups respect the selected files', t => {
  const root = makePackage();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const backupDir = path.join(root, '.backup');
  assert.deepEqual(backupFiles({ root, target: TARGET, backupDir, only: ['runtime-platforms'] }), ['lib/execution/runtime.js']);
  assert.ok(!fs.existsSync(path.join(backupDir, 'dsh-plugin.json.orig')));
});

test('backup manifest uses fixture manifest version and supports incremental selected applies', t => {
  const root = makePackage();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const backupDir = path.join(root, '.backup');
  const original = fs.readFileSync(path.join(root, 'lib/client.js'));
  for (const only of [['bundle-label-branch'], ['bundle-summary-branch']]) {
    backupFiles({ root, target: TARGET, backupDir, only });
    applyPatches({ root, target: TARGET, only });
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.packageVersion, '0.5.7');
  assert.equal(manifest.files.length, 1);
  assert.match(manifest.files[0].originalHash, /^[a-f0-9]{64}$/);
  assert.notEqual(manifest.files[0].originalHash, manifest.files[0].appliedHash);
  restoreFromBackup({ root, backupDir });
  assert.deepEqual(fs.readFileSync(path.join(root, 'lib/client.js')), original);
});

test('backup reuse and revert reject package upgrades and preserve upgraded bytes', t => {
  const root = makePackage();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const backupDir = path.join(root, '.backup');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'dsh-ops', version: '0.5.7' }));
  backupFiles({ root, target: TARGET, backupDir });
  applyPatches({ root, target: TARGET });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'dsh-ops', version: '0.6.0' }));
  const bytes = fs.readFileSync(path.join(root, 'lib/client.js'));
  for (const operation of [backupFiles, restoreFromBackup]) {
    assert.throws(() => operation({ root, target: TARGET, backupDir }), { code: 'ERR_BACKUP_SAFETY' });
  }
  assert.deepEqual(fs.readFileSync(path.join(root, 'lib/client.js')), bytes);
});

test('restore preflight rejects edited installed files and corrupt backups without writes', t => {
  const root = makePackage();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const backupDir = path.join(root, '.backup');
  backupFiles({ root, target: TARGET, backupDir });
  applyPatches({ root, target: TARGET });
  const file = path.join(root, 'lib/client/locales.js');
  const applied = fs.readFileSync(file);
  const guard = fs.readFileSync(path.join(root, 'lib/execution/runtime.js'));
  fs.appendFileSync(file, '\n// local edit');
  assert.throws(() => restoreFromBackup({ root, backupDir }), { code: 'ERR_BACKUP_SAFETY' });
  assert.deepEqual(fs.readFileSync(path.join(root, 'lib/execution/runtime.js')), guard);
  fs.writeFileSync(file, applied);
  fs.appendFileSync(path.join(backupDir, 'lib/client/locales.js.orig'), 'corruption');
  assert.throws(() => restoreFromBackup({ root, backupDir }), { code: 'ERR_BACKUP_SAFETY' });
  assert.deepEqual(fs.readFileSync(path.join(root, 'lib/execution/runtime.js')), guard);
});

test('restore failure rolls back completed and partially restored files', t => {
  const root = makePackage();
  const backupDir = path.join(root, '.backup');
  backupFiles({ root, target: TARGET, backupDir });
  applyPatches({ root, target: TARGET });
  const before = new Map(Object.keys(pristineTree()).map(rel => [rel, fs.readFileSync(path.join(root, rel))]));
  const write = fs.writeFileSync;
  let calls = 0;
  t.after(() => {
    t.mock.restoreAll();
    fs.rmSync(root, { recursive: true, force: true });
  });
  t.mock.method(fs, 'writeFileSync', (file, bytes) => {
    if (++calls === 2) {
      write(file, 'partial restoration');
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    }
    return write(file, bytes);
  });
  assert.throws(() => restoreFromBackup({ root, backupDir }), { code: 'ENOSPC' });
  for (const [rel, bytes] of before) assert.deepEqual(fs.readFileSync(path.join(root, rel)), bytes);
});

test('legacy backups without manifests and unsafe manifest file paths are rejected', t => {
  const root = makePackage();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const backupDir = path.join(root, '.backup');
  fs.mkdirSync(backupDir);
  fs.writeFileSync(path.join(backupDir, 'old.orig'), 'legacy bytes');
  assert.throws(() => restoreFromBackup({ root, backupDir }), { code: 'ERR_BACKUP_SAFETY' });
  assert.throws(() => backupFiles({ root, target: TARGET, backupDir }), { code: 'ERR_BACKUP_SAFETY' });
  fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify({
    schema: 1, target: TARGET, packageVersion: '0.5.7',
    files: [{ file: '../escape', originalHash: '0'.repeat(64), appliedHash: '0'.repeat(64), previousHash: '0'.repeat(64) }],
  }));
  assert.throws(() => restoreFromBackup({ root, backupDir }), { code: 'ERR_BACKUP_SAFETY' });
});

test('unsupported targets fail before package access', () => {
  for (const target of ['banana-mips', 'linux-x64', '', undefined]) {
    for (const operation of [inspectPatches, applyPatches, backupFiles]) {
      assert.throws(() => operation({ root: '/missing', target, backupDir: '/missing' }), { code: 'ERR_UNSUPPORTED_TARGET' });
    }
  }
});

test('failed manifest publication preserves the prior usable backup', t => {
  const root = makePackage();
  const backupDir = path.join(root, '.backup');
  const only = ['bundle-label-branch'];
  backupFiles({ root, target: TARGET, backupDir, only });
  applyPatches({ root, target: TARGET, only });
  const manifestFile = path.join(backupDir, 'manifest.json');
  const previousManifest = fs.readFileSync(manifestFile);
  t.after(() => {
    t.mock.restoreAll();
    fs.rmSync(root, { recursive: true, force: true });
  });
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('metadata failure'), { code: 'EIO' }); });
  assert.throws(() => backupFiles({ root, target: TARGET, backupDir, only }), { code: 'EIO' });
  assert.deepEqual(fs.readFileSync(manifestFile), previousManifest);
  t.mock.restoreAll();
  assert.deepEqual(restoreFromBackup({ root, backupDir }), ['lib/client.js']);
});
