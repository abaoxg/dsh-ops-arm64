#!/usr/bin/env node
// One-shot worker protocol: native/src/main.rs and ops-protocol/src/envelope.rs.
// Bare requests are the explicit legacy v0 wire format, accepted across releases.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const lines = ['alpha beta', 'alpha again'];

export function validateGrepResult(value, file) {
  if (value?.status !== 'completed' || value.error || value.failed !== 0
      || value.complete !== true || value.truncated !== false || value.matched !== 2) {
    throw new Error(`Worker grep did not complete: ${JSON.stringify(value).slice(0, 1000)}`);
  }
  if (!Array.isArray(value.items) || value.items.length !== 2
      || !lines.every((text, index) => value.items.some(item => item?.path === file && item.line === index + 1 && item.text === text))) {
    throw new Error('Worker grep returned incorrect paths, line numbers or matching content');
  }
  return value;
}

export function verifyStage({ binary, packageRoot, target, expectedBinary }) {
  if (!/^(linux|darwin)-(arm64|x64)$/.test(target ?? '')) throw new Error('Expected a supported POSIX --target');
  const expectedPath = path.join(fs.realpathSync(packageRoot), 'runtime', target, 'dsh-ops-worker');
  if (path.resolve(binary) !== expectedPath || fs.lstatSync(binary).isSymbolicLink()) throw new Error('Staged binary must be the package runtime file');
  const receipt = JSON.parse(fs.readFileSync(path.join(path.dirname(binary), 'provenance.json'), 'utf8'));
  const { version } = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  if (!fs.statSync(binary).isFile() || (fs.statSync(binary).mode & 0o111) === 0
      || receipt.version !== version || receipt.target !== target
      || receipt.executable !== 'dsh-ops-worker' || receipt.sha256 !== digest(binary)
      || (expectedBinary && receipt.sha256 !== digest(expectedBinary))) {
    throw new Error('Staged worker provenance or build digest mismatch');
  }
  return receipt;
}

function requestWorker(binary, request, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    const stdout = [];
    const stderr = [];
    let bytes = 0;
    let stderrBytes = 0;
    let failure;
    const stop = message => {
      failure ??= new Error(message);
      child.kill('SIGKILL');
    };
    // SIGKILL is deliberate: SIGTERM can be ignored by a broken worker.
    const timer = setTimeout(() => stop(`Worker smoke timed out after ${timeoutMs}ms`), timeoutMs);
    child.stdout.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > 128 * 1024) stop('Worker smoke exceeded 128 KiB output limit');
      else stdout.push(chunk);
    });
    child.stderr.on('data', chunk => {
      if (stderrBytes < 4096) stderr.push(chunk.subarray(0, 4096 - stderrBytes));
      stderrBytes += chunk.length;
    });
    child.stdin.on('error', error => { failure ??= error; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (code !== 0) return reject(new Error(`Worker exited ${code ?? signal}: ${Buffer.concat(stderr).toString('utf8')}`));
      try { resolve(JSON.parse(Buffer.concat(stdout).toString('utf8'))); }
      catch { reject(new Error('Worker did not return a single valid JSON result')); }
    });
    // main.rs reads stdin to EOF before decoding. end() is part of the protocol.
    child.stdin.end(JSON.stringify(request));
  });
}

export async function smokeWorker({ binary, timeoutMs = 15000 }) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new Error('Invalid worker timeout');
  binary = path.resolve(binary);
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-worker-smoke-')));
  try {
    const file = path.join(directory, 'a.txt');
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    const request = {
      root: directory, root_identity: 'worker-smoke', scope: 'worker-smoke',
      tool: 'grep', read_only: true,
      args: { pattern: 'alpha', path: file, outputMode: 'content', lineNumbers: true, exactTotal: true, limit: 10 },
    };
    return validateGrepResult(await requestWorker(binary, request, timeoutMs), file);
  } finally {
    // Only remove this invocation's private mkdtemp directory, never a caller path.
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    binary: { type: 'string' }, 'timeout-ms': { type: 'string', default: '15000' },
    package: { type: 'string' }, target: { type: 'string' }, 'expected-binary': { type: 'string' },
  } });
  if (!values.binary) throw new Error('Usage: node scripts/worker-smoke.mjs --binary FILE [--timeout-ms N] [--package DIR --target TARGET --expected-binary FILE]');
  if (values.package || values.target || values['expected-binary']) {
    if (!values.package || !values.target) throw new Error('Stage verification requires --package and --target');
    verifyStage({ binary: path.resolve(values.binary), packageRoot: values.package, target: values.target, expectedBinary: values['expected-binary'] });
  }
  await smokeWorker({ binary: values.binary, timeoutMs: Number(values['timeout-ms']) });
  console.log('Worker smoke passed: status completed, two exact grep matches, no failures');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
