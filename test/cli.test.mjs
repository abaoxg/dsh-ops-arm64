import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { pristineTree } from './fixtures/pristine.mjs';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const target = 'linux-arm64';

function run(args) {
  const env = { ...process.env };
  delete env.DSH_HOME;
  const result = spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

function makePackage(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-ops-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries(pristineTree())) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return root;
}

test('list works without an installation and prints real patch ids', () => {
  const result = run(['list', '--target', target]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /runtime-platforms\s+\[runtime\]/);
  assert.ok(!result.stdout.includes('${p.id}'));
});

test('list and status respect only', t => {
  const listed = run(['list', '--target', target, '--only', 'runtime-platforms', '--json']);
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout).map(p => p.id), ['runtime-platforms']);
  const root = makePackage(t);
  const status = run(['status', '--root', root, '--target', target, '--only', 'runtime-platforms', '--json']);
  assert.equal(status.status, 1, status.stderr);
  assert.deepEqual(JSON.parse(status.stdout).states.map(s => s.id), ['runtime-platforms']);
});

test('missing files produce an unhealthy status', t => {
  const root = makePackage(t);
  fs.unlinkSync(path.join(root, 'lib/execution/runtime.js'));
  const result = run(['status', '--root', root, '--target', target, '--only', 'runtime-platforms']);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /MISSING/);
  assert.ok(!result.stdout.includes('All 1 patches are applied'));
});

test('invalid selections and arguments exit with usage before resolving a root', () => {
  for (const args of [
    ['apply', '--only', 'typo'],
    ['apply', '--only', ''],
    ['apply', '--only', 'runtime-platforms,typo'],
    ['status', '--not-an-option'],
    ['status', '--root'],
    ['unknown'],
    ['status', 'extra'],
    ['status', '--dry-run'],
    ['revert', '--only', 'runtime-platforms'],
  ]) {
    const result = run([...args, '--target', target]);
    assert.equal(result.status, 2, JSON.stringify(args) + ': ' + result.stderr);
    assert.equal(result.stdout, '');
  }
});

test('failed apply preflight creates no backups', t => {
  const root = makePackage(t);
  fs.writeFileSync(path.join(root, 'lib/profile-install.js'), 'anchor changed');
  const result = run(['apply', '--root', root, '--target', target, '--json']);
  assert.equal(result.status, 3, result.stderr);
  assert.ok(JSON.parse(result.stdout).failed.length > 0);
  assert.ok(!fs.existsSync(path.join(root, '.dsh-ops-arm64')));
});

test('selected apply only backs up its files and dry-run creates no backups', t => {
  const root = makePackage(t);
  const args = ['apply', '--root', root, '--target', target, '--only', 'runtime-platforms', '--json'];
  const dryRun = run([...args, '--dry-run']);
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.ok(!fs.existsSync(path.join(root, '.dsh-ops-arm64')));
  const applied = run(args);
  assert.equal(applied.status, 0, applied.stderr);
  const backupDir = path.join(root, '.dsh-ops-arm64', target);
  assert.ok(fs.existsSync(path.join(backupDir, 'lib/execution/runtime.js.orig')));
  assert.ok(!fs.existsSync(path.join(backupDir, 'dsh-plugin.json.orig')));
});

test('CLI rejects unsupported targets before resolving the package', () => {
  for (const command of ['list', 'status', 'apply', 'revert']) {
    const result = run([command, '--target', 'banana-mips']);
    assert.equal(result.status, 3, result.stderr);
    assert.match(result.stderr, /Unsupported target/);
    assert.equal(result.stdout, '');
  }
});

test('CLI refuses to restore after an upstream upgrade', t => {
  const root = makePackage(t);
  const args = ['--root', root, '--target', target];
  assert.equal(run(['apply', ...args]).status, 0);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '0.6.0' }));
  const before = fs.readFileSync(path.join(root, 'lib/client.js'));
  const result = run(['revert', ...args]);
  assert.equal(result.status, 3, result.stderr);
  assert.match(result.stderr, /version differs/);
  assert.deepEqual(fs.readFileSync(path.join(root, 'lib/client.js')), before);
});
