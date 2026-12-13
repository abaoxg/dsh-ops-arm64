import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pristineTree } from './fixtures/pristine.mjs';
import { discoverRoots, verifyRelease } from '../scripts/verify-releases.mjs';

function packageFixture(t, { broken = false } = {}) {
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'release-verifier-test-')));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, '0.5.7', 'package');
  for (const [file, text] of Object.entries(pristineTree())) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'dsh-ops', version: '0.5.7' }));
  if (broken) fs.writeFileSync(path.join(root, 'lib/execution/runtime.js'), 'anchor moved upstream');
  const temporaryParent = path.join(parent, 'temporary');
  fs.mkdirSync(temporaryParent);
  return { parent, root, temporaryParent };
}

test('discovers direct, extracted and parent roots with stable deduplication', t => {
  const { parent, root } = packageFixture(t);
  assert.deepEqual(discoverRoots([root, path.dirname(root), parent]), [root]);
});

test('verifies full cycle, every bad anchor, source hashes and temporary cleanup', t => {
  const { root, temporaryParent } = packageFixture(t);
  const manifest = fs.readFileSync(path.join(root, 'dsh-plugin.json'));
  const report = verifyRelease(root, { temporaryParent });
  assert.equal(report.ok, true);
  assert.equal(report.version, '0.5.7');
  assert.equal(report.manifestSha256, createHash('sha256').update(manifest).digest('hex'));
  assert.equal(report.patches.length, 17);
  assert.ok(report.patches.every(p => p.missingAnchorRejected && p.duplicateAnchorRejected));
  assert.equal(report.idempotent, true);
  assert.equal(report.pristineUnchanged, true);
  assert.deepEqual(fs.readdirSync(temporaryParent), []);
});

test('upstream anchor drift fails the report and leaves pristine and temporary parent intact', t => {
  const { root, temporaryParent } = packageFixture(t, { broken: true });
  const report = verifyRelease(root, { temporaryParent });
  assert.equal(report.ok, false);
  assert.equal(report.patches.find(p => p.id === 'runtime-platforms').before, 'stale');
  assert.equal(report.pristineUnchanged, true);
  assert.deepEqual(fs.readdirSync(temporaryParent), []);
});

test('JSON CLI accepts repeated roots and reports malformed input with nonzero status', t => {
  const { root } = packageFixture(t);
  const script = path.join(import.meta.dirname, '../scripts/verify-releases.mjs');
  const result = spawnSync(process.execPath, [script, '--root', root, '--json', root], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.releases.length, 1);
  assert.equal(report.ok, true);
  assert.equal(spawnSync(process.execPath, [script, '--root'], { encoding: 'utf8' }).status, 2);
});
