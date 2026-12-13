import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { HOST_CLIENT_ANCHORS, HOST_COMPATIBILITY, planClientCompatibility } from '../src/host-compat-client.mjs';

const fixture = () => Object.fromEntries(Object.entries(HOST_CLIENT_ANCHORS)
  .map(([file, anchors]) => [file, anchors.map(([anchor]) => anchor).join('\n')]));
const readOf = files => file => {
  assert.ok(Object.hasOwn(files, file), 'required file: ' + file);
  return files[file];
};

test('plans all shipped client artifacts without writes and is idempotent', () => {
  const files = fixture(), before = structuredClone(files);
  const changes = planClientCompatibility({ read: readOf(files) });
  assert.deepEqual(files, before);
  assert.deepEqual(changes.map(item => item.file), Object.keys(HOST_CLIENT_ANCHORS));
  for (const { file, after } of changes) files[file] = after;
  assert.deepEqual(planClientCompatibility({ read: readOf(files) }), []);
  for (const file of ['lib/client/index.js', 'lib/client.js']) {
    assert.match(files[file], /compatibility !== 'legacy'/);
    assert.match(files[file], /compatibilityStatus\(props\)/);
    assert.match(files[file], /compatibility === 'modern' \? 'compatSummary'/);
  }
});

test('every missing or duplicated anchor refuses a complete plan', () => {
  for (const [file, anchors] of Object.entries(HOST_CLIENT_ANCHORS)) {
    for (const [anchor] of anchors) {
      for (const replacement of ['', anchor + anchor]) {
        const files = fixture();
        files[file] = files[file].replace(anchor, () => replacement);
        assert.throws(() => planClientCompatibility({ read: readOf(files) }), { code: 'ERR_HOST_CLIENT_ANCHOR' }, file);
      }
    }
  }
  assert.throws(() => planClientCompatibility({ read() { throw new Error('missing file'); } }), /missing file/);
  const files = fixture();
  for (const { file, after } of planClientCompatibility({ read: readOf(files) })) files[file] = after;
  const file = 'lib/settings/runtime-host.js';
  files[file] += '\n' + HOST_CLIENT_ANCHORS[file][0][0];
  assert.throws(() => planClientCompatibility({ read: readOf(files) }), { code: 'ERR_HOST_CLIENT_ANCHOR' });
});

test('snapshot marker follows host API and leaves legacy service behavior unchanged', () => {
  const [[, injection], [, replacement]] = HOST_CLIENT_ANCHORS['lib/settings/runtime-host.js'];
  class RuntimeActions {
    constructor(options) { this.options = options; }
    snapshot() { return { platform: 'linux', modes: [], value: this.options.value }; }
  }
  const mount = new Function('root', 'RuntimeActions', 'runtimeProcessRunner', 'options', 'return ' + injection.trimStart() + '\n' + replacement + '\nreturn service;\n});');
  for (const modern of [true, false]) {
    const root = {
      get() { throw new Error('root context is isolated from tools'); },
      inject(dependencies, callback) {
        assert.ok(dependencies.includes('tools'));
        return callback({ subprocess: {}, get(key) {
          assert.ok(dependencies.includes(key), 'undeclared service access: ' + key);
          return modern ? { setRoot() {} } : {};
        } });
      },
    };
    const service = mount(root, RuntimeActions, () => ({}), { value: 7 });
    assert.deepEqual(service.snapshot(), { platform: 'linux', modes: [], value: 7,
      ...(modern ? { hostCompatibility: HOST_COMPATIBILITY } : {}) });
    assert.equal(Object.hasOwn(service, 'snapshot'), modern);
  }
});

test('upgrades exactly the previous root-context marker in place and refuses drift or duplicates', () => {
  const file = 'lib/settings/runtime-host.js';
  const [[oldInject, newInject], [, newMarker]] = HOST_CLIENT_ANCHORS[file];
  const oldMarker = newMarker.replace("ctx.get('tools')", "root.get('tools')");
  const upgraded = fixture();
  for (const { file, after } of planClientCompatibility({ read: readOf(upgraded) })) upgraded[file] = after;
  for (const injection of [oldInject, newInject]) {
    const files = { ...upgraded, [file]: injection + '\n' + oldMarker };
    const changes = planClientCompatibility({ read: readOf(files) });
    assert.deepEqual(changes, [{ file, after: newInject + '\n' + newMarker }]);
    files[file] = changes[0].after;
    assert.deepEqual(planClientCompatibility({ read: readOf(files) }), []);
  }
  for (const marker of [oldMarker + '\n' + oldMarker, oldMarker + '\n' + newMarker,
    oldMarker.replace('snapshot.bind(service)', 'snapshot.bind(other)'),
    oldMarker.replace("root.get('tools')", "root.get('other')")]) {
    const files = { ...upgraded, [file]: oldInject + '\n' + marker };
    assert.throws(() => planClientCompatibility({ read: readOf(files) }), { code: 'ERR_HOST_CLIENT_ANCHOR' });
  }
});

test('client routing uses snapshot capability, fails closed and adds no mutable controls', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  for (const file of ['lib/client/index.js', 'lib/client.js']) {
    const [anchor, replacement] = HOST_CLIENT_ANCHORS[file][0];
    // Evaluate only capability selection and helper declarations. No DOM or React rendering.
    const block = replacement.slice(anchor.length);
    const probe = new AsyncFunction('api', '_jsx', 'jsx_runtime_1', block + '\nreturn { compatibility, CompatibilityCard, compatibilityStatus };');
    const noRender = () => { throw new Error('rendering is outside this contract test'); };
    for (const [reply, expected] of [
      [{ ok: true, value: { hostCompatibility: HOST_COMPATIBILITY } }, 'modern'],
      [{ ok: true, value: { platform: 'linux', modes: [] } }, 'legacy'],
      [{ ok: false, error: { message: 'offline' } }, 'unknown'],
      [{ ok: true }, 'unknown'],
      [null, 'unknown'],
    ]) {
      const result = await probe({ snapshot: async () => reply }, noRender, { jsx: noRender });
      assert.equal(result.compatibility, expected);
      assert.match(result.CompatibilityCard.toString(), /compatUnavailable/);
      assert.doesNotMatch(result.CompatibilityCard.toString(), /onChange|onSubmit|onClick|input|button|Switch|\.mutate\(/);
      for (const subject of [undefined, { kind: 'item' }, { kind: 'bundle', pkg: { name: 'other', enabled: true } },
        { kind: 'bundle', pkg: { name: 'dsh-ops', enabled: false } },
        { kind: 'row', pkg: { name: 'dsh-ops' }, row: { rowId: 'other', enabled: true } }]) {
        assert.equal(result.compatibilityStatus({ subject }), null);
      }
    }
    const failed = await probe({ snapshot: async () => { throw new Error('offline'); } }, noRender, { jsx: noRender });
    assert.equal(failed.compatibility, 'unknown');
  }
});

test('English and Chinese copy states candidate count, limitations and read-only controls', () => {
  for (const file of ['lib/client/locales.js', 'lib/client.js']) {
    const dictionaries = HOST_CLIENT_ANCHORS[file].filter(([anchor]) => /(?:export const|exports\.)/.test(anchor));
    assert.equal(dictionaries.length, 2);
    for (const [anchor, replacement] of dictionaries) {
      const content = replacement.slice(anchor.length);
      const dictionary = vm.runInNewContext('({' + content + '})');
      assert.match(dictionary.compatFiles, /15/);
      assert.match(dictionary.compatUnavailable, /shell/);
      assert.match(dictionary.compatUnavailable, /result/);
      assert.match(dictionary.compatReadOnly, /read-only|只读/);
      assert.match(dictionary.compatScope, /does not verify|不验证/);
    }
  }
});

test('real 0.5.7 artifacts accept exact migration, parse and stay idempotent', { skip: !process.env.OPS_CLIENT_SMOKE_ROOT }, () => {
  const root = fs.realpathSync(process.env.OPS_CLIENT_SMOKE_ROOT);
  const files = Object.fromEntries(Object.keys(HOST_CLIENT_ANCHORS).map(file => [file, fs.readFileSync(path.join(root, file), 'utf8')]));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(manifest.name, 'dsh-ops');
  assert.equal(manifest.version, '0.5.7');
  const changes = planClientCompatibility({ read: readOf(files) });
  for (const { file, after } of changes) files[file] = after;
  for (const [file, content] of Object.entries(files)) {
    const result = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: content, encoding: 'utf8', timeout: 10_000 });
    assert.equal(result.status, 0, file + ': ' + result.stderr);
  }
  new vm.Script(files['lib/client.js']);
  assert.deepEqual(planClientCompatibility({ read: readOf(files) }), []);
});
