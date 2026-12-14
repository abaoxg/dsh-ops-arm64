import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { prepareMarketBundle, inspectTarball, validateBundle, NAME, VERSION, HOST } from '../scripts/prepare-market-bundle.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-market-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'upstream');
  fs.mkdirSync(source);
  const put = (rel, value) => {
    const file = path.join(source, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'object' && !Buffer.isBuffer(value) ? JSON.stringify(value) : value);
  };
  put('package.json', {
    name: 'dsh-ops', version: '0.5.7', license: 'MIT', type: 'module', main: 'lib/index.js',
    files: ['lib', 'bin', 'locale', 'docs', 'cordis.patch.yml', 'runtime', 'dsh-plugin.json', 'LICENSE', 'NOTICE'],
    exports: { '.': './lib/index.js', './client': './lib/client.js', './locale/*.json': './locale/*.json', './icon': './docs/icon.svg' },
    bin: { 'dsh-ops': 'bin/dsh-ops.mjs' },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
    engines: { node: '^22.19 || >=24', dsh: '0.2.3-alpha.2' },
    peerDependencies: { '@deepseek-ai/dsh': '0.2.3-alpha.2', '@deepseek-ai/cordis': '~4.1.0' },
    scripts: { prepack: 'node -e "throw Error(\'MUST NOT RUN\')"' },
  });
  put('LICENSE', 'MIT upstream copyright retained\n');
  put('NOTICE', 'Original upstream NOTICE\n');
  put('cordis.patch.yml', '- insert:\n    - id: dsh-ops\n      name: dsh-ops\n      config: {}\n');
  put('lib/index.js', "export const name = 'dsh-ops';\nconst a = {name: `dsh-ops/${mode}`};\nimport x from 'dsh-ops/policy';\n");
  put('lib/client.js', 'window.__ModuleLoader__.load({id:"dsh-ops",factory:()=>{\nconst PACKAGE = \'dsh-ops\'; exports.ROW_ID = \'dsh-ops\'; const r={package: \'dsh-ops\', id: `dsh-ops#opsSettings/snapshot`}; const slot={key: `${row_schema_js_1.ROW_ID}#${row_schema_js_1.ROW_ID}`};}});');
  put('lib/client/row-schema.js', "export const ROW_ID = 'dsh-ops';");
  put('lib/client/index.js', "if (subject.pkg?.name !== 'dsh-ops') return; const active = subject.row.rowId === 'dsh-ops';\n" + 'const slot={key: `${ROW_ID}#${ROW_ID}`};');
  put('lib/components/defaults.js', 'export function componentEntry(component) { return `dsh-ops/${component}`; }');
  put('lib/settings/companion.js', "const SELF = 'dsh-ops';");
  put('lib/settings/runtime-host.js', "const x = {package: 'dsh-ops'};");
  put('lib/config-updates.js', "const OWN_NAMES = new Set(['dsh-ops', 'dsh-ops/shell', 'dsh-ops/file']);\nconst cache = 'dsh-ops/shells';");
  put('lib/profile-install.js', "const SUPPORTED_TARGETS = Object.freeze({ win32: ['x64'], linux: ['arm64'] });\nconst a = dependencies?.['dsh-ops']; const spec = `dsh-ops@${version}`; const remove = 'dsh-ops';");
  put('lib/execution/runtime.js', "export const PLATFORMS = Object.freeze(['linux-x64', 'linux-arm64']);");
  put('bin/dsh-ops.mjs', '#!/usr/bin/env node\nconsole.log("operator");\n');
  put('locale/en.json', { meta: { title: 'OPS', detail: 'docs/DETAIL.md' } });
  put('locale/zh.json', { meta: { title: 'OPS', detail: 'docs/DETAIL.md' } });
  put('docs/DETAIL.md', 'Details\n');
  put('docs/icon.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
  put('dsh-plugin.json', { name: 'dsh-ops', version: '0.5.7', contributes: { 'x-components': [{ id: 'dsh-ops', entry: 'dsh-ops', targets: ['linux-x64'] }] } });
  const bytes = Buffer.alloc(64);
  bytes.set([127, 69, 76, 70, 2, 1]);
  bytes.writeUInt16LE(183, 18);
  put('runtime/linux-arm64/dsh-ops-worker', bytes);
  fs.chmodSync(path.join(source, 'runtime/linux-arm64/dsh-ops-worker'), 0o755);
  put('runtime/linux-arm64/provenance.json', { version: '0.5.7', target: 'linux-arm64', executable: 'dsh-ops-worker', sha256: createHash('sha256').update(bytes).digest('hex') });
  put('runtime/win32-x64/unwanted.exe', 'foreign');
  return { root, source, output: path.join(root, 'candidate'), put };
}

test('packs an independent scoped bundle; preserves input/notices and narrows identities and peers', t => {
  const f = fixture(t);
  const original = fs.readFileSync(path.join(f.source, 'package.json'));
  const report = prepareMarketBundle(f);
  assert.equal(report.packed, true);
  assert.ok(report.expandedBytes < 50 * 1024 * 1024);
  const { files, expandedBytes } = inspectTarball(fs.readFileSync(report.tarball));
  const pkg = validateBundle(files);
  assert.equal(expandedBytes, report.expandedBytes);
  assert.equal(pkg.name, NAME);
  assert.equal(pkg.version, VERSION);
  assert.equal(pkg.engines.dsh, HOST);
  assert.equal(pkg.peerDependencies['@deepseek-ai/dsh'], HOST);
  assert.equal(pkg.peerDependencies['@deepseek-ai/cordis'], '4.2.0');
  assert.deepEqual(pkg.os, ['linux']);
  assert.deepEqual(pkg.cpu, ['arm64']);
  assert.equal(pkg.scripts, undefined);
  assert.deepEqual(Object.keys(pkg.bin), ['dsh-ops-arm64-bundle']);
  assert.ok(files.get('NOTICE').toString().startsWith('Original upstream NOTICE\n'));
  assert.equal(files.get('LICENSE').toString(), 'MIT upstream copyright retained\n');
  assert.ok(![...files.keys()].some(name => name.includes('win32-x64')));
  assert.match(files.get('cordis.patch.yml').toString(), /id: dsh-ops-arm64/);
  assert.match(files.get('cordis.patch.yml').toString(), /name: '@abaoxg\/dsh-ops-arm64'/);
  assert.match(files.get('lib/index.js').toString(), /from '@abaoxg\/dsh-ops-arm64\/policy'/);
  assert.match(files.get('lib/index.js').toString(), /name: `@abaoxg\/dsh-ops-arm64\//);
  assert.match(files.get('lib/client.js').toString(), /id:"@abaoxg\/dsh-ops-arm64"/);
  assert.match(files.get('lib/client.js').toString(), /ROW_ID = 'dsh-ops-arm64'/);
  assert.match(files.get('lib/client.js').toString(), /@abaoxg\/dsh-ops-arm64#opsSettings\/snapshot/);
  assert.match(files.get('lib/client/index.js').toString(), /subject.pkg\?\.name !== '@abaoxg\/dsh-ops-arm64'/);
  assert.match(files.get('lib/client/index.js').toString(), /subject.row.rowId === 'dsh-ops-arm64'/);
  assert.match(files.get('lib/client/index.js').toString(), /key: `@abaoxg\/dsh-ops-arm64#\$\{ROW_ID\}`/);
  assert.match(files.get('lib/client.js').toString(), /key: `@abaoxg\/dsh-ops-arm64#\$\{row_schema_js_1\.ROW_ID\}`/);
  assert.match(files.get('lib/components/defaults.js').toString(), /`@abaoxg\/dsh-ops-arm64\/\$\{component\}`/);
  assert.match(JSON.parse(files.get('locale/en.json')).meta.description, /0.3.0-rc.1 only; unpublished/);
  for (const language of ['en', 'zh']) {
    const locale = JSON.parse(files.get(`locale/${language}.json`));
    assert.equal(locale.meta.detail, `docs/arm64-detail.${language}.md`);
    const detail = files.get(locale.meta.detail).toString();
    assert.match(detail, /dsh-ops-arm64/);
    assert.match(detail, /0\.3\.0-rc\.1/);
    assert.match(detail, /15/);
    assert.match(detail, language === 'en' ? /settings are read-only/ : /设置只读/);
    assert.match(detail, language === 'en' ? /PTC is untested/ : /PTC 未实测/);
    assert.doesNotMatch(detail, /dsh-ops>/);
  }
  assert.equal(files.get('docs/DETAIL.md').toString(), 'Details\n');
  assert.match(files.get('lib/settings/companion.js').toString(), /SELF = '@abaoxg\/dsh-ops-arm64'/);
  assert.match(files.get('lib/profile-install.js').toString(), /`@abaoxg\/dsh-ops-arm64@\$\{version\}`/);
  assert.match(files.get('lib/config-updates.js').toString(), /'@abaoxg\/dsh-ops-arm64\/shell'/);
  assert.match(files.get('lib/config-updates.js').toString(), /cache = 'dsh-ops\/shells'/);
  assert.match(files.get('lib/execution/runtime.js').toString(), /Object.freeze\(\['linux-arm64'\]\)/);
  assert.equal(JSON.parse(files.get('runtime/linux-arm64/provenance.json')).version, VERSION);
  assert.deepEqual(fs.readFileSync(path.join(f.source, 'package.json')), original);
  assert.throws(() => prepareMarketBundle(f), /existing output/);
});

test('source and compiled row config slots resolve the host bundle#row contract', t => {
  const f = fixture(t);
  const report = prepareMarketBundle({ ...f, pack: false });
  const rowConfigKey = (bundle, rowId) => `${bundle}#${rowId}`;
  for (const relative of ['lib/client/index.js', 'lib/client.js']) {
    const source = fs.readFileSync(path.join(report.bundle, relative), 'utf8');
    const [, expression] = source.match(/key:\s*(`[^`]+`)/) ?? [];
    assert.ok(expression, `${relative} declares its row config key`);
    const key = new Function('ROW_ID', 'row_schema_js_1', `return ${expression};`);
    for (const rowId of ['dsh-ops-arm64', 'saved-custom-row']) {
      assert.equal(key(rowId, { ROW_ID: rowId }), rowConfigKey(NAME, rowId));
      assert.notEqual(key(rowId, { ROW_ID: rowId }), rowConfigKey(rowId, rowId));
    }
  }
});

test('refuses overlap, missing runtime, checksum mismatch, wrong architecture and symlinks before copying', t => {
  const f = fixture(t);
  assert.throws(() => prepareMarketBundle({ ...f, output: path.join(f.source, 'candidate') }), /independent/);
  fs.symlinkSync(f.source, path.join(f.root, 'alias'));
  assert.throws(() => prepareMarketBundle({ ...f, output: path.join(f.root, 'alias/candidate') }), /independent/);
  const worker = path.join(f.source, 'runtime/linux-arm64/dsh-ops-worker');
  const original = fs.readFileSync(worker);
  fs.unlinkSync(worker);
  assert.throws(() => prepareMarketBundle(f), /ENOENT/);
  fs.writeFileSync(worker, original, { mode: 0o755 });
  const damaged = Buffer.from(original);
  damaged[63] = 1;
  fs.writeFileSync(worker, damaged);
  assert.throws(() => prepareMarketBundle(f), /provenance mismatch/);
  damaged.writeUInt16LE(62, 18);
  fs.writeFileSync(worker, damaged);
  assert.throws(() => prepareMarketBundle(f), /AArch64/);
  fs.writeFileSync(worker, original);
  fs.symlinkSync('index.js', path.join(f.source, 'lib/link.js'));
  assert.throws(() => prepareMarketBundle(f), /Symlink/);
  assert.equal(fs.existsSync(f.output), false);
});

test('fails closed for a dangling export or locale detail', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.source, 'docs/icon.svg'));
  assert.throws(() => prepareMarketBundle(f), /Missing packed resource: docs\/icon.svg/);
  f.put('docs/icon.svg', '<svg/>');
  fs.unlinkSync(path.join(f.source, 'docs/DETAIL.md'));
  assert.throws(() => prepareMarketBundle(f), /Missing locale detail/);
  assert.equal(fs.existsSync(f.output), false);
});

function archive(entries) {
  const chunks = [];
  for (const { name, body = '{}', type = '0' } of entries) {
    const bytes = Buffer.from(body);
    const header = Buffer.alloc(512);
    header.write(name, 0);
    header.write(bytes.length.toString(8).padStart(11, '0') + '\0', 124);
    header.fill(32, 148, 156);
    header.write(type, 156);
    const sum = header.reduce((a, b) => a + b, 0);
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    chunks.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  return gzipSync(Buffer.concat([...chunks, Buffer.alloc(1024)]));
}

test('inspects actual tar expanded bytes and rejects unsafe archive entries', () => {
  const good = archive([{ name: 'package/package.json' }]);
  assert.equal(inspectTarball(good).expandedBytes, 2);
  assert.throws(() => inspectTarball(good, 1), /Compressed tarball/);
  // Compressible bytes keep the archive below this budget while expanded bytes exceed it.
  assert.throws(() => inspectTarball(archive([{ name: 'package/package.json', body: ' '.repeat(4000) }]), 1000), /Expanded tarball/);
  assert.throws(() => inspectTarball(archive([{ name: 'package/../escape' }])), /Unsafe package path/);
  assert.throws(() => inspectTarball(archive([{ name: 'package/link', type: '2' }])), /Unsafe tar entry/);
  assert.throws(() => inspectTarball(archive([{ name: 'package/package.json' }, { name: 'package/PACKAGE.json' }])), /case-conflicting/);
});
