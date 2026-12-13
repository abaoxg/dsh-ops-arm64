import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { smokeWorker, validateGrepResult, verifyStage } from '../scripts/worker-smoke.mjs';

const script = fileURLToPath(new URL('../scripts/build-worker.sh', import.meta.url));
const result = file => ({ status: 'completed', failed: 0, complete: true, truncated: false, matched: 2,
  items: ['alpha beta', 'alpha again'].map((text, index) => ({ path: file, line: index + 1, text })) });
function temp(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'worker-test-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function executable(file, code) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!${process.execPath}\n${code}\n`, { mode: 0o755 });
}
function worker(file, tail = 'process.stdout.write(JSON.stringify(result(request.args.path)))') {
  executable(file, `let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',s=>input+=s);process.stdin.on('end',()=>{const request=JSON.parse(input);const result=${result.toString()};${tail}});`);
}

test('grep validation rejects failed output mentioning completed and false positives', () => {
  const file = '/tmp/a.txt';
  assert.equal(validateGrepResult(result(file), file).matched, 2);
  for (const value of [
    { status: 'failed', message: 'not completed' },
    { ...result(file), status: 'error', error: { message: 'completed failed' } },
    { ...result(file), failed: 1 }, { ...result(file), complete: false },
    { ...result(file), truncated: true }, { ...result(file), matched: 0 },
    { ...result(file), items: result('/wrong/file').items },
    { ...result(file), items: [{ path: file, line: 1, text: 'alpha beta' }] },
    { ...result(file), items: result(file).items.map(item => ({ ...item, text: 'alpha wrong' })) },
    { ...result(file), items: result(file).items.map(item => ({ ...item, line: 9 })) },
  ]) assert.throws(() => validateGrepResult(value, file));
});

test('smoke uses real one-shot request fields and quotes paths through spawn', async t => {
  const binary = path.join(temp(t), 'worker with spaces "quotes"');
  worker(binary, `if(request.tool!=='grep'||!request.read_only||!request.args.exactTotal||!request.args.lineNumbers||request.args.outputMode!=='content')process.exit(5);process.stdout.write(JSON.stringify(result(request.args.path)));`);
  assert.equal((await smokeWorker({ binary })).status, 'completed');
});

test('smoke rejects worker errors, malformed JSON, nonzero exits and oversized output', async t => {
  const root = temp(t);
  for (const [name, code, expected] of [
    ['failure', `process.stdout.write(JSON.stringify({status:'failed',message:'completed'}))`, /did not complete/],
    ['bad-json', `process.stdout.write('completed')`, /valid JSON/],
    ['nonzero', `process.exit(4)`, /exited 4/],
    ['large', `process.stdout.write('x'.repeat(131073))`, /output limit/],
  ]) {
    const binary = path.join(root, name);
    worker(binary, code);
    await assert.rejects(smokeWorker({ binary, timeoutMs: 5000 }), expected);
  }
});

test('smoke kills a stalled worker even when SIGTERM is ignored', async t => {
  const binary = path.join(temp(t), 'hang');
  executable(binary, `process.on('SIGTERM',()=>{});setInterval(()=>{},1000);`);
  const start = Date.now();
  await assert.rejects(smokeWorker({ binary, timeoutMs: 300 }), /timed out/);
  assert.ok(Date.now() - start < 5000);
});

test('stage verification binds package version, target, executable and both binary digests', t => {
  const root = temp(t);
  const directory = path.join(root, 'runtime/linux-arm64');
  fs.mkdirSync(directory, { recursive: true });
  const binary = path.join(directory, 'dsh-ops-worker');
  fs.writeFileSync(binary, 'built bytes', { mode: 0o755 });
  const expected = path.join(root, 'expected');
  fs.copyFileSync(binary, expected);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '0.5.7' }));
  const receipt = { version: '0.5.7', target: 'linux-arm64', executable: 'dsh-ops-worker',
    sha256: createHash('sha256').update('built bytes').digest('hex') };
  const receiptFile = path.join(directory, 'provenance.json');
  const options = { binary, packageRoot: root, target: 'linux-arm64', expectedBinary: expected };
  fs.writeFileSync(receiptFile, JSON.stringify(receipt));
  assert.equal(verifyStage(options).version, '0.5.7');
  for (const [field, value] of [['version', '0.5.6'], ['target', 'linux-x64'], ['executable', 'wrong'], ['sha256', 'bad']]) {
    fs.writeFileSync(receiptFile, JSON.stringify({ ...receipt, [field]: value }));
    assert.throws(() => verifyStage(options), /mismatch/);
  }
  fs.writeFileSync(receiptFile, JSON.stringify(receipt));
  fs.writeFileSync(expected, 'other build');
  assert.throws(() => verifyStage(options), /mismatch/);
  fs.copyFileSync(binary, expected);
  fs.appendFileSync(binary, 'tampered');
  assert.throws(() => verifyStage(options), /mismatch/);
});

test('build script keeps existing directories, isolates versions and source changes, and forwards jobs', t => {
  const root = temp(t);
  const home = path.join(root, 'home');
  const tools = path.join(home, '.cargo/bin');
  const pkg = path.join(root, 'package with spaces "quoted"');
  const build = path.join(root, 'existing build');
  const log = path.join(root, 'cargo.log');
  fs.mkdirSync(path.join(pkg, 'native/target'), { recursive: true });
  fs.mkdirSync(path.join(pkg, 'lib/execution'), { recursive: true });
  fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(build, 'target'), { recursive: true });
  fs.mkdirSync(path.join(home, 'build/dsh-ops-native'), { recursive: true });
  const sentinels = [path.join(build, 'target/keep'), path.join(home, 'build/dsh-ops-native/keep'), path.join(pkg, 'native/target/keep')];
  for (const file of sentinels) fs.writeFileSync(file, 'keep me');
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: '0.5.7', type: 'module' }));
  fs.writeFileSync(path.join(pkg, 'native/Cargo.lock'), '# fixture');
  fs.writeFileSync(path.join(pkg, 'native/Cargo.toml'), '# fixture');
  fs.writeFileSync(path.join(pkg, 'lib/execution/runtime.js'), `export const PLATFORMS=['linux-arm64','linux-x64','darwin-arm64','darwin-x64'];`);
  // These fixtures perform no compilation: cargo only copies a Node mock worker.
  const template = path.join(root, 'mock-worker');
  worker(template);
  executable(path.join(tools, 'rustc'), `console.log('rustc fixture, no toolchain invoked');`);
  executable(path.join(tools, 'cargo'), `
    const fs=require('node:fs'),path=require('node:path');
    fs.appendFileSync(process.env.TEST_CARGO_LOG,JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),cache:process.env.CARGO_TARGET_DIR})+'\\n');
    const out=path.join(process.env.CARGO_TARGET_DIR,'release/dsh-ops-worker');
    fs.mkdirSync(path.dirname(out),{recursive:true});fs.copyFileSync(process.env.TEST_WORKER,out);fs.chmodSync(out,0o755);
  `);
  fs.writeFileSync(path.join(pkg, 'bin/native-runtime.mjs'), `
    import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';
    const args=process.argv.slice(2),root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
    const target=args[args.indexOf('--platform')+1],directory=path.join(root,'runtime',target),binary=path.join(directory,'dsh-ops-worker');
    if(args[0]==='stage') {fs.mkdirSync(directory,{recursive:true});fs.copyFileSync(path.join(args[args.indexOf('--input')+1],'dsh-ops-worker'),binary);fs.chmodSync(binary,0o755);
      fs.writeFileSync(path.join(directory,'provenance.json'),JSON.stringify({version:JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version,target,executable:'dsh-ops-worker',sha256:createHash('sha256').update(fs.readFileSync(binary)).digest('hex')}));}
  `);
  const env = { ...process.env, HOME: home, TEST_CARGO_LOG: log, TEST_WORKER: template };
  const run = (...args) => spawnSync('bash', [script, '--package', pkg, '--build-dir', build, ...args], { env, encoding: 'utf8', timeout: 20000 });
  const success = args => {
    const value = run(...args);
    assert.equal(value.status, 0, value.stderr || value.stdout);
  };
  success(['--jobs', '3']);
  success([]);
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: '0.5.8', type: 'module' }));
  success([]);
  fs.appendFileSync(path.join(pkg, 'native/Cargo.toml'), '\n# changed source');
  success([]);
  const entries = fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(entries.length, 4);
  assert.deepEqual(entries[0].args, ['build', '--release', '--locked', '--jobs', '3']);
  assert.deepEqual(entries[1].args, ['build', '--release', '--locked', '--jobs', '2']);
  assert.equal(entries[0].cache, entries[1].cache);
  assert.notEqual(entries[0].cwd, entries[1].cwd);
  assert.notEqual(entries[1].cache, entries[2].cache);
  assert.notEqual(entries[2].cache, entries[3].cache);
  for (const file of sentinels) assert.equal(fs.readFileSync(file, 'utf8'), 'keep me');
  const count = entries.length;
  for (const args of [['--jobs', '0'], ['--jobs', 'abc'], ['--jobs'], ['--timeout-ms', '2147483648'], ['--build-dir']]) {
    assert.notEqual(run(...args).status, 0);
  }
  fs.symlinkSync(path.join(pkg, 'native/Cargo.toml'), path.join(pkg, 'native/link'));
  assert.notEqual(run().status, 0, 'source symlink must not escape snapshot');
  assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, count, 'invalid invocation must not compile');
});
