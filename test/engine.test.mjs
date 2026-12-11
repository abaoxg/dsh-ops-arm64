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
