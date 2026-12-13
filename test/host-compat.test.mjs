import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { applyHostCompatibility, planHostCompatibility, LEGACY_HOST_REQUIREMENT } from '../src/host-compat.mjs';
import { HOST_CLIENT_ANCHORS } from '../src/host-compat-client.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-host-'));
  t.after(() => { assert.match(root, /^\/.*ops-host-/); fs.rmSync(root, { recursive: true }); });
  const files = {
    ...Object.fromEntries(Object.entries(HOST_CLIENT_ANCHORS).map(([file, anchors]) => [file, anchors.map(([anchor]) => anchor).join('\n')])),
    'package.json': JSON.stringify({ name: 'dsh-ops', version: '0.5.7', peerDependencies: { '@deepseek-ai/dsh': LEGACY_HOST_REQUIREMENT } }),
    'lib/consumer/mount.js': 'export function mountConsumer(ctx, plan) {\n    legacy();\n}\n',
    'lib/integration/diagnostics.js': 'export async function diagnose(ctx, agent) {\n return legacy();\n}\n',
    'lib/presets/ops-ptc/register.js': 'const definition = load(BIN_NAME, options.file ?? FRAGMENT_FILE);\n',
    'presets/ops-ptc.patch.yml': "- id: tool-executor-ptc\n  name: '@deepseek-ai/dsh-tool-executor-ptc'\n",
  };
  fs.mkdirSync(path.join(root, 'lib/adapter/dsh'), { recursive: true });
  for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); }
  return root;
}

test('requires exact examined DSH and upstream versions before writes', t => {
  const root = fixture(t), file = path.join(root, 'package.json'), before = fs.readFileSync(file, 'utf8');
  for (const dshVersion of ['0.3.0', '0.3.0-rc.2', '0.2.3-alpha.2', undefined])
    assert.throws(() => applyHostCompatibility({ root, dshVersion }), { code: 'ERR_UNSUPPORTED_DSH' });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  fs.writeFileSync(file, before.replace('0.5.7', '0.5.8'));
  assert.throws(() => planHostCompatibility({ root, dshVersion: '0.3.0-rc.1' }), { code: 'ERR_UNSUPPORTED_UPSTREAM' });
});

test('dry run, exact bounded requirement, legacy preservation and idempotency', t => {
  const root = fixture(t), options = { root, dshVersion: '0.3.0-rc.1' };
  const oldFragment = fs.readFileSync(path.join(root, 'presets/ops-ptc.patch.yml'), 'utf8');
  const dry = applyHostCompatibility({ ...options, dryRun: true });
  assert.deepEqual(dry.wrote, []);
  assert.equal(fs.existsSync(path.join(root, 'lib/adapter/dsh/modern-consumer.js')), false);
  const result = applyHostCompatibility(options);
  assert.equal(result.wrote.length, 10);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(manifest.engines.dsh, LEGACY_HOST_REQUIREMENT + ' || 0.3.0-rc.1');
  assert.equal(manifest.peerDependencies['@deepseek-ai/dsh'], LEGACY_HOST_REQUIREMENT);
  assert.equal(fs.readFileSync(path.join(root, 'presets/ops-ptc.patch.yml'), 'utf8'), oldFragment);
  assert.match(fs.readFileSync(path.join(root, 'presets/ops-ptc-modern.patch.yml'), 'utf8'), /tool-registry-ptc/);
  assert.match(fs.readFileSync(path.join(root, 'lib/adapter/dsh/modern-consumer.js'), 'utf8'), /exec\.definition/);
  assert.equal(fs.readFileSync(path.join(root, 'lib/adapter/dsh/modern-consumer.js'), 'utf8'),
    fs.readFileSync(new URL('../src/host-compat-consumer.mjs', import.meta.url), 'utf8'));
  assert.deepEqual(applyHostCompatibility(options).wrote, []);
});

test('anchor drift refuses whole migration before any mutation', t => {
  const root = fixture(t), manifest = path.join(root, 'package.json'), before = fs.readFileSync(manifest, 'utf8');
  fs.writeFileSync(path.join(root, 'lib/consumer/mount.js'), 'unexpected upstream source');
  assert.throws(() => applyHostCompatibility({ root, dshVersion: '0.3.0-rc.1' }), { code: 'ERR_HOST_ANCHOR' });
  assert.equal(fs.readFileSync(manifest, 'utf8'), before);
  assert.equal(fs.existsSync(path.join(root, 'lib/adapter/dsh/modern-consumer.js')), false);
});

test('symlink escape is refused before writing', t => {
  const root = fixture(t), target = path.join(root, 'lib/consumer/mount.js');
  fs.unlinkSync(target);
  fs.symlinkSync('/etc/passwd', target);
  assert.throws(() => planHostCompatibility({ root, dshVersion: '0.3.0-rc.1' }), { code: 'ERR_OUTSIDE_PACKAGE' });
});

const localHost = process.env.DSH_INSTALL_DIR ?? '/opt/dsh/node_modules/@deepseek-ai/dsh';
const localOps = process.env.DSH_OPS_COMPAT_ROOT ?? '/root/workspace/dsh-ops-compat';
test('real Cordis host: shared modes, strict injection, actual worker authority and teardown', {
  skip: !fs.existsSync(path.join(localHost, 'package.json')) || !fs.existsSync(path.join(localOps, 'lib/adapter/dsh/host.js'))
    ? 'requires an examined local DSH installation and upstream OPS package' : false,
}, () => {
  const result = spawnSync(process.execPath, [new URL('../scripts/smoke-host-compat.mjs', import.meta.url).pathname], {
    encoding: 'utf8', timeout: 30000, env: process.env,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout || String(result.error));
  const report = JSON.parse(result.stdout.trim());
  assert.equal(report.pass, true);
  assert.equal(report.packaged, process.env.OPS_SMOKE_PACKAGED === '1');
  assert.match(report.consumerSHA256, /^[a-f0-9]{64}$/);
  assert.equal(fs.realpathSync(report.consumerPath), report.consumerPath);
  assert.equal(report.tools.length, 15);
  assert.ok(report.checks.includes('actual-worker-write-host-policy-isolation'));
  assert.ok(report.checks.includes('official-exec-host-overlay-local-dispatch'));
  assert.ok(report.checks.includes('official-exec-host-overlay-remote-refused'));
  assert.ok(report.checks.includes('mode-switch-selects-runtime-config'));
  assert.ok(report.checks.includes('dependency-reload-and-final-disposal'));
});
