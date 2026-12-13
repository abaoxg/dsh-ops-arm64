import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { planHostCompatibility } from '../src/host-compat.mjs';
const install = process.env.DSH_INSTALL_DIR ?? '/opt/dsh/node_modules/@deepseek-ai/dsh';
const require = createRequire(path.join(install, 'package.json'));
const load = name => import(pathToFileURL(require.resolve(name)).href);
const { Context } = await load('@deepseek-ai/cordis');
const { default: SystemPrompt } = await load('@deepseek-ai/dsh-system-prompt');
const { default: Tools } = await load('@deepseek-ai/dsh-tools');
const { default: Subprocess } = await load('@deepseek-ai/dsh-subprocess-local');
const ExecHostTools = await load('@deepseek-ai/dsh-tool-exec-host');
const { NativeToolRegistry, ToolStep } = await load('@deepseek-ai/dsh-tools/pipeline');
const { createScope, scopeTarget } = await load('@deepseek-ai/dsh-scope');
const upstream = path.resolve(process.env.DSH_OPS_COMPAT_ROOT ?? '/root/workspace/dsh-ops-compat');
const packaged = process.env.OPS_SMOKE_PACKAGED === '1';
const source = new URL('../src/host-compat-consumer.mjs', import.meta.url);
const modernLocation = pathToFileURL(path.join(upstream, 'lib/adapter/dsh/modern-consumer.js'));
// Test this checkout's template against the installed upstream without mutating
// the package or profile. Its relative imports keep their shipped resolution.
const moduleURL = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const relocate = (text, base) => text.replace(/(from\s+|import\s*\()(['"])(\.[^'"]+)\2/g,
  (_all, prefix, quote, specifier) => prefix + quote + new URL(specifier, base).href + quote);
const consumerPath = fs.realpathSync(packaged ? modernLocation : source);
const consumerSHA256 = createHash('sha256').update(fs.readFileSync(consumerPath)).digest('hex');
const modernURL = packaged ? modernLocation.href : moduleURL(relocate(fs.readFileSync(source, 'utf8'), modernLocation));
const { mountConsumer } = await import(modernURL);
const ctx = new Context();
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-host-smoke-'));
const directories = { a: path.join(work, 'a'), b: path.join(work, 'b') };
for (const directory of Object.values(directories)) fs.mkdirSync(directory);
fs.writeFileSync(path.join(directories.a, 'marker.txt'), 'agent-A\n');
fs.writeFileSync(path.join(directories.b, 'marker.txt'), 'agent-B\n');
fs.writeFileSync(path.join(directories.a, '.env'), 'SYNTHETIC_SMOKE_FIXTURE=yes\n');
let agent, second, foreign, firstMount, secondMount;
const checks = [];
const check = name => checks.push(name);
try {
  ctx.provide('sessionProjections', { register: () => ({ stateOf: () => ({ cwds: {}, worktreeUsed: false }) }) });
  ctx.provide('execHosts', { list: () => [], define: () => async () => { throw new Error('remote calls are outside this local-worker smoke'); } });
  await ctx.plugin(SystemPrompt);
  await ctx.plugin(Tools);
  await ctx.plugin(Subprocess);
  ctx.tools.setRoot(new NativeToolRegistry());
  const makeAgent = id => {
    const agent = { id, session: { id, snapshotEvents: () => [] } };
    agent.ctx = createScope(ctx, agent).ctx;
    return agent;
  };
  agent = makeAgent('a'); second = makeAgent('b'); foreign = makeAgent('foreign');
  const live = [agent, second, foreign];
  const policy = new Map([[agent.session, 'workspace-write'], [second.session, 'workspace-write']]);
  ctx.provide('agents', { list: () => [...live] });
  ctx.provide('sandboxPolicy', { resolve: ({ session }) => ({ mode: policy.get(session) ?? 'read-only',
    workspaceRoot: directories[session.id] ?? work, writableRoots: [] }) });
  let directoryCalls = 0;
  // Consumer must wait for workingDirectory even when every other dependency
  // is present. The outer mount only injects tools; no undeclared read leaks in.
  let mode = 'a', enabled = true;
  const listeners = new Set();
  const gate = owner => ({ allows: item => enabled && (owner === 'a' ? item === agent && mode !== 'b' : item === second || item === agent && mode !== 'a'),
    watch: listener => { listeners.add(listener); return () => listeners.delete(listener); } });
  const core = { binaryPath: path.join(upstream, 'runtime', process.platform + '-' + process.arch, 'dsh-ops-worker'), required: true };
  const plan = id => ({ id, gate: gate(id), core: { ...core, denyCredentialReads: id === 'a' }, shell: false, files: true });
  const outerLocation = pathToFileURL(path.join(upstream, 'lib/consumer/mount.js'));
  let outerURL = outerLocation.href;
  if (!packaged) {
    const migration = planHostCompatibility({ root: upstream, dshVersion: '0.3.0-rc.1' });
    const outerSource = migration.changes.find(change => change.file === 'lib/consumer/mount.js')?.after
      ?? fs.readFileSync(outerLocation, 'utf8');
    outerURL = moduleURL(relocate(outerSource.replace("'../adapter/dsh/modern-consumer.js'", JSON.stringify(modernURL)), outerLocation));
  }
  const { mountConsumer: outerMount } = await import(outerURL);
  firstMount = ctx.plugin({ name: 'smoke-first', apply: inner => { outerMount(inner, plan('a')); } });
  secondMount = ctx.plugin({ name: 'smoke-second', apply: inner => { mountConsumer(inner, plan('b')); } }); });
  await firstMount; await secondMount;
  assert.equal(ctx.tools.getAll(agent).length, 0);
  check('missing-dependency-stays-inactive');
  let selectedHost;
  const provideDirectory = () => ctx.provide('workingDirectory', { host: () => selectedHost,
    ensure: async item => { directoryCalls++; return directories[item.id]; } });
  let removeDirectory = provideDirectory();
  // The outer fibers settle independently of service-triggered inner injects.
  await firstMount; await secondMount;
  const settle = async () => {
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise(resolve => setImmediate(resolve));
      if (ctx.tools.getAll(agent).length) return;
    }
    assert.fail('consumer did not activate after workingDirectory appeared');
  };
  await settle();
  // Mount the actual host overlay: even local switch-style calls receive a
  // derived definition whose origin is the registry's original definition.
  await ctx.plugin(ExecHostTools, {});
  const tools = ctx.tools.getAll(agent), names = tools.map(tool => tool.name);
  assert.equal(names.length, 15);
  assert.equal(new Set(ctx.tools.getAll().map(tool => tool.name)).size, 15);
  assert.equal(ctx.tools.getAll().length, 15);
  assert.equal(ctx.tools.getAll(second).length, 15);
  assert.equal(ctx.tools.getAll(foreign).length, 0);
  assert.ok(!names.includes('ops_result'));
  assert.equal(ctx.tools.get('ops_read_files', agent), ctx.tools.get('ops_read_files', second));
  assert.ok(ctx.tools.get('ops_read_files', agent).origin);
  check('two-modes-single-catalog-existing-agent-refresh');
  let serial = 0;
  const run = async (item, name, args, captured = ToolStep.capture(ctx.tools, item)) => {
    const batch = await ctx.tools.execute({ agent: item, toolStep: captured, signal: new AbortController().signal,
      calls: [{ type: 'tool-call', id: 'smoke-' + (++serial), name, arguments: JSON.stringify(args) }] });
    const result = batch.results[0];
    assert.ok(result, JSON.stringify(batch));
    return result;
  };
  const value = result => { assert.equal(result.result.isError, false, JSON.stringify(result)); return result.result.value; };
  const read = value(await run(agent, 'ops_read_files', { files: [{ path: 'marker.txt' }] }));
  assert.equal(read.status, 'completed', JSON.stringify(read));
  assert.match(JSON.stringify(read), /agent-A/);
  const readSecond = value(await run(second, 'ops_read_files', { files: [{ path: 'marker.txt' }] }));
  assert.match(JSON.stringify(readSecond), /agent-B/);
  check('official-exec-host-overlay-local-dispatch');
  selectedHost = { id: 'remote-smoke', cwd: '/remote' };
  const unsupported = await run(agent, 'ops_stat', { path: 'marker.txt' });
  assert.equal(unsupported.result.isError, true);
  assert.equal(unsupported.result.error.info.code, 'HOST_UNSUPPORTED');
  selectedHost = undefined;
  check('official-exec-host-overlay-remote-refused');
  check('actual-worker-read-agent-cwd-isolation');
  const written = value(await run(agent, 'ops_write_file', { path: 'created.txt', content: 'created-by-worker', expectedRevision: 'absent' }));
  assert.equal(written.status, 'completed', JSON.stringify(written));
  assert.equal(fs.readFileSync(path.join(directories.a, 'created.txt'), 'utf8'), 'created-by-worker');
  assert.equal(fs.existsSync(path.join(directories.b, 'created.txt')), false);
  const outside = value(await run(agent, 'ops_write_file', { path: path.join(directories.b, 'blocked.txt'), content: 'blocked', expectedRevision: 'absent' }));
  assert.equal(outside.error.code, 'POLICY_DENIED');
  assert.equal(fs.existsSync(path.join(directories.b, 'blocked.txt')), false);
  policy.set(agent.session, 'read-only');
  const readOnly = value(await run(agent, 'ops_write_file', { path: 'readonly.txt', content: 'blocked', expectedRevision: 'absent' }));
  assert.equal(readOnly.error.code, 'POLICY_DENIED');
  assert.equal(fs.existsSync(path.join(directories.a, 'readonly.txt')), false);
  check('actual-worker-write-host-policy-isolation');
  const definition = ctx.tools.get('ops_grep', agent);
  const fenced = value(await run(agent, 'ops_read_files', { files: [{ path: '.env' }] }));
  assert.equal(fenced.error.code, 'CREDENTIAL_DENIED');
  mode = 'both';
  for (const listener of [...listeners]) listener();
  assert.equal(ctx.tools.getAll(agent).length, 0);
  assert.equal((await definition.execute({}, { definition, agent })).error.code, 'POLICY_DENIED');
  mode = 'a';
  for (const listener of [...listeners]) listener();
  check('ambiguous-gates-fail-closed');
  assert.equal((await definition.execute({}, { definition, agent: foreign })).error.code, 'POLICY_DENIED');
  assert.equal((await definition.execute({}, { definition, agent: { ...agent } })).error.code, 'POLICY_DENIED');
  assert.equal((await definition.execute({}, { definition: { ...definition }, agent })).error.code, 'POLICY_DENIED');
  assert.equal((await definition.execute({}, { definition: { ...definition, origin: definition.origin }, agent })).error.code, 'POLICY_DENIED');
  assert.equal((await definition.execute({}, { definition })).error.code, 'POLICY_DENIED');
  const oldStep = ToolStep.capture(ctx.tools, agent);
  enabled = false;
  assert.equal((await definition.execute({}, { definition, agent })).error.code, 'POLICY_DENIED');
  for (const listener of [...listeners]) listener();
  assert.equal(ctx.tools.getAll(agent).length, 0);
  const revoked = await run(agent, 'ops_grep', { pattern: 'agent' }, oldStep);
  assert.equal(revoked.result.isError, true);
  enabled = true; mode = 'b';
  ctx.emit('agent-preset/selected', agent.id, 'b');
  assert.equal(ctx.tools.getAll(agent).length, 15);
  const unfenced = value(await run(agent, 'ops_read_files', { files: [{ path: '.env' }] }));
  assert.equal(unfenced.status, 'completed', JSON.stringify(unfenced));
  assert.match(JSON.stringify(unfenced), /SYNTHETIC_SMOKE_FIXTURE/);
  check('mode-switch-selects-runtime-config');
  await firstMount.dispose();
  assert.equal(ctx.tools.getAll(second).length, 15);
  assert.equal(ctx.tools.getAll(agent).length, 15);
  assert.equal(value(await run(second, 'ops_stat', { path: 'marker.txt' })).status, 'completed');
  check('revocation-stale-step-mode-switch-primary-owner-disposal');
  ctx.emit(scopeTarget(agent, agent), 'agent/disposed', { agent });
  for (const listener of [...listeners]) listener();
  assert.equal(ctx.tools.getAll(agent).length, 0);
  assert.equal((await definition.execute({}, { definition, agent })).error.code, 'POLICY_DENIED');
  check('disposed-agent-cannot-refresh-back');
  await removeDirectory();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ctx.tools.getAll(second).length, 0);
  removeDirectory = provideDirectory();
  for (let attempt = 0; attempt < 20 && !ctx.tools.getAll(second).length; attempt++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(ctx.tools.getAll(second).length, 15);
  await secondMount.dispose();
  assert.equal(ctx.tools.getAll(second).length, 0);
  assert.equal(ctx.tools.getAll().length, 0);
  assert.equal(listeners.size, 0);
  check('dependency-reload-and-final-disposal');
  assert.ok(directoryCalls >= 4);
  console.log(JSON.stringify({ pass: true, packaged, consumerPath, consumerSHA256, checks, tools: names, directoryCalls }));
} finally {
  await ctx.fiber.dispose();
  const resolved = fs.realpathSync(work);
  assert.equal(path.dirname(resolved), fs.realpathSync(os.tmpdir()));
  assert.ok(path.basename(resolved).startsWith('ops-host-smoke-'));
  fs.rmSync(resolved, { recursive: true });
}
