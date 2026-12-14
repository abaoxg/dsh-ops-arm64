#!/usr/bin/env node
/** Copy an already adapted 0.5.7 bundle; never build, install, publish or edit its source. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

export const NAME = '@abaoxg/dsh-ops-arm64';
export const VERSION = '0.5.7-arm64.1';
export const HOST = '0.3.0-rc.1';
export const LIMIT = 50 * 1024 * 1024;
const ROW = 'dsh-ops-arm64';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const inside = (root, candidate) => candidate === root || candidate.startsWith(root + path.sep);
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');

function candidateDetail(language) {
  return language === 'zh'
    ? `# dsh-ops Linux arm64

源自 [dsh-ops 0.5.7](https://github.com/T-Auto/dsh-ops) 的独立 Linux arm64 候选包，仅针对 DSH ${HOST} / Cordis 4.2.0。尚待完成宿主界面验收。

## 功能与边界

- 现代适配支持固定的 15 个原生文件工具候选集合；实际可用工具受预设作用域、插件启用状态和宿主文件策略约束。
- 使用宿主 shell；官方工具保持可见。OPS shell、动态发现、外部 provider、result 引用和自动隐藏官方工具均不可用。
- 兼容设置只读；保存的旧版 shell、常驻工具、动态发现、执行器和 PTC 披露选项不控制此固定工具集合。PTC 未实测。
- 兼容卡不是工具激活报告，也不证明 worker 健康或某个会话已具备全部工具。
- Android proot 编辑可能报告 SELinux 元数据恢复失败；内容与 CAS 通过不代表全部元数据已保留。

## 入口与反馈

在宿主插件列表找到“dsh-ops Linux arm64”，通过“包含的组件”打开条目 dsh-ops-arm64 的只读兼容设置。使用宿主 bundle 或条目启用开关启停插件。

能力报告不可读时，页面显示未知状态并暂不提供设置操作；重新连接宿主后重开此页。此包不提供 DSH Go 原生面板，也不声明其他平台或 DSH 版本支持。

## 来源

保留上游 MIT 许可证和 NOTICE；独立适配项目：[abaoxg/dsh-ops-arm64](https://github.com/abaoxg/dsh-ops-arm64)。
`
    : `# dsh-ops Linux arm64

Independent Linux arm64 candidate derived from [dsh-ops 0.5.7](https://github.com/T-Auto/dsh-ops), for DSH ${HOST} / Cordis 4.2.0 only. Host UI acceptance remains pending.

## Capabilities and limits

- Modern adaptation supports a fixed candidate set of 15 native file tools. Effective tools depend on preset scope, enable state and host file policy.
- Use host shell tools; official tools remain visible. OPS shell, dynamic discovery, external providers, result references and automatic official-tool hiding are unavailable.
- Compatibility settings are read-only. Saved legacy shell, resident-tool, discovery, executor and PTC disclosure choices do not control this fixed tool surface. PTC is untested.
- The compatibility card is not an activation report and does not verify worker health or a session's effective tools.
- Android proot edits may report failed SELinux metadata restoration; successful content and CAS operations do not establish complete metadata preservation.

## Entry and feedback

Find “dsh-ops Linux arm64” in the host plugin list, then open the dsh-ops-arm64 row through “Included components” for read-only compatibility settings. Use the host bundle or row enable switch to enable or disable the plugin.

When the capability report cannot be read, the page shows an unknown state and withholds settings actions. Reconnect the host and reopen the page. This package provides no DSH Go native panel and claims no other platforms or DSH versions.

## Source

Upstream MIT LICENSE and NOTICE are retained. Independent adaptation: [abaoxg/dsh-ops-arm64](https://github.com/abaoxg/dsh-ops-arm64).
`;
}

function safeRelative(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || path.posix.isAbsolute(value)
    || value.split('/').some(part => part === '..' || part === '.') || value.includes('\0'))
    throw Error(`Unsafe package path: ${value}`);
  return value;
}

function walk(root, rel = '') {
  const file = path.join(root, rel);
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink()) throw Error(`Symlink is not allowed: ${rel}`);
  if (stat.isDirectory()) return fs.readdirSync(file).sort().flatMap(name => walk(root, path.join(rel, name)));
  if (!stat.isFile()) throw Error(`Non-regular package input: ${rel}`);
  return [rel.split(path.sep).join('/')];
}

export function verifyWorker(root, version) {
  const base = path.join(root, 'runtime/linux-arm64');
  const receipt = json(path.join(base, 'provenance.json'));
  const worker = path.join(base, 'dsh-ops-worker');
  const bytes = fs.readFileSync(worker);
  if (bytes.length < 64 || !bytes.subarray(0, 4).equals(Buffer.from([127, 69, 76, 70]))
    || bytes[4] !== 2 || bytes[5] !== 1 || bytes.readUInt16LE(18) !== 183)
    throw Error('linux-arm64 worker must be an ELF64 little-endian AArch64 binary');
  if (!(fs.statSync(worker).mode & 0o111)) throw Error('linux-arm64 worker is not executable');
  if (receipt.version !== version || receipt.target !== 'linux-arm64'
    || receipt.executable !== 'dsh-ops-worker' || receipt.sha256 !== digest(bytes))
    throw Error('linux-arm64 runtime provenance mismatch');
  return receipt;
}

/** Read the actual archive, including PAX long paths, without extracting untrusted paths. */
export function inspectTarball(archive, maxBytes = LIMIT) {
  if (archive.length > maxBytes) throw Error('Compressed tarball exceeds 50 MiB');
  const tar = gunzipSync(archive, { maxOutputLength: maxBytes + 16 * 1024 * 1024 });
  const files = new Map();
  const names = new Set();
  let expandedBytes = 0;
  let pax = {};
  const text = bytes => bytes.toString('utf8').replace(/\0.*$/s, '');
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const saved = Number.parseInt(text(header.subarray(148, 156)).trim(), 8);
    const checksum = header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
    if (saved !== checksum) throw Error('Invalid tar checksum');
    const size = Number.parseInt(text(header.subarray(124, 136)).trim() || '0', 8);
    if (!Number.isSafeInteger(size) || size < 0 || offset + 512 + size > tar.length) throw Error('Invalid tar size');
    const body = tar.subarray(offset + 512, offset + 512 + size);
    const type = String.fromCharCode(header[156] || 48);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      pax = {};
      for (let at = 0; at < body.length;) {
        const space = body.indexOf(32, at);
        const length = Number(body.toString('ascii', at, space));
        if (space < at || !Number.isSafeInteger(length) || length <= space - at + 1 || at + length > body.length)
          throw Error('Invalid PAX record');
        const record = body.toString('utf8', space + 1, at + length - 1);
        const equals = record.indexOf('=');
        pax[record.slice(0, equals)] = record.slice(equals + 1);
        at += length;
      }
      continue;
    }
    if (type !== '0') throw Error(`Unsafe tar entry type: ${type}`);
    const prefix = text(header.subarray(345, 500));
    const name = pax.path ?? [prefix, text(header.subarray(0, 100))].filter(Boolean).join('/');
    if (pax.size !== undefined && Number(pax.size) !== size) throw Error('PAX size mismatch');
    pax = {};
    safeRelative(name);
    if (!name.startsWith('package/')) throw Error(`Unexpected archive root: ${name}`);
    const rel = name.slice(8);
    const folded = rel.toLowerCase();
    if (!rel || names.has(folded)) throw Error(`Duplicate/case-conflicting tar entry: ${rel}`);
    names.add(folded);
    expandedBytes += size;
    if (expandedBytes > maxBytes) throw Error('Expanded tarball exceeds 50 MiB');
    files.set(rel, body);
  }
  if (!files.has('package.json')) throw Error('Tarball package.json missing');
  return { files, expandedBytes };
}

function exportTargets(value) {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') return Object.values(value).flatMap(exportTargets);
  return [];
}

export function validateBundle(files) {
  const pkg = JSON.parse(files.get('package.json')?.toString() ?? '{}');
  const patches = [pkg.dsh?.bundle?.patch].flat();
  if (!patches.length || patches.some(item => typeof item !== 'string')) throw Error('Missing dsh.bundle.patch');
  const required = [...patches, ...exportTargets(pkg.exports), ...Object.values(pkg.bin ?? {}), pkg.main, pkg.icon]
    .filter(Boolean).map(item => item.replace(/^\.\//, ''));
  for (const target of required) {
    safeRelative(target);
    const pattern = new RegExp('^' + target.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+') + '$');
    if (![...files.keys()].some(name => pattern.test(name))) throw Error(`Missing packed resource: ${target}`);
  }
  for (const [name, bytes] of files) {
    if (/\/(?:locale\/[^/]+\.json)$/.test('/' + name)) {
      const meta = JSON.parse(bytes.toString()).meta;
      if (meta?.detail && !files.has(meta.detail.replace(/^\.\//, ''))) throw Error(`Missing locale detail: ${meta.detail}`);
    }
  }
  for (const requiredFile of ['LICENSE', 'NOTICE', 'runtime/linux-arm64/dsh-ops-worker', 'runtime/linux-arm64/provenance.json'])
    if (!files.has(requiredFile)) throw Error(`Missing packed resource: ${requiredFile}`);
  if ([...files.keys()].some(name => name.startsWith('runtime/') && !name.startsWith('runtime/linux-arm64/')))
    throw Error('Foreign runtime in candidate');
  return pkg;
}

function rewriteIdentity(relative, source) {
  let value = source;
  // Import specifiers and child plugin labels are package identities, unlike cache paths and event names.
  value = value.replace(/((?:from\s*|import\s*\(|require\s*\()\s*['"])dsh-ops(?=\/|['"])/g, `$1${NAME}`);
  if (relative === 'lib/index.js') {
    value = value.replace(/(export const name = )'dsh-ops'/, `$1'${NAME}'`)
      .replace(/(name:\s*['"`])dsh-ops\//g, `$1${NAME}/`);
  }
  if (['lib/client.js', 'lib/client/detail.js', 'lib/settings/runtime-host.js', 'lib/settings/runtime-contract.js'].includes(relative))
    value = value.replace(/((?:package:|const PACKAGE\s*=)\s*)'dsh-ops'/g, `$1'${NAME}'`);
  if (['lib/client.js', 'lib/settings/runtime-contract.js'].includes(relative))
    value = value.replace(/dsh-ops#/g, `${NAME}#`);
  if (relative === 'lib/client.js') value = value.replace('id:"dsh-ops"', `id:"${NAME}"`);
  if (['lib/client.js', 'lib/client/row-schema.js'].includes(relative))
    value = value.replace(/(ROW_ID\s*=\s*)'dsh-ops'/g, `$1'${ROW}'`);
  if (['lib/client.js', 'lib/client/index.js'].includes(relative)) {
    value = value.replace(/(subject\.pkg\?\.name\s*[!=]==\s*)'dsh-ops'/g, `$1'${NAME}'`)
      .replace(/(subject\.row\.rowId\s*===\s*)'dsh-ops'/g, `$1'${ROW}'`);
    // Host rowConfigKey(bundle, rowId) uses distinct package and row identities.
    value = value.replace(/key:\s*`\$\{(ROW_ID|row_schema_js_1\.ROW_ID)\}#\$\{\1\}`/g,
      (_, rowExpression) => 'key: `' + NAME + '#${' + rowExpression + '}`');
  }
  if (relative === 'lib/components/defaults.js') value = value.replace('`dsh-ops/${component}`', `\`${NAME}/\${component}\``);
  if (relative === 'lib/settings/companion.js') value = value.replace("const SELF = 'dsh-ops'", `const SELF = '${NAME}'`);
  if (relative === 'lib/config-updates.js')
    value = value.replace(/(const OWN_NAMES = new Set\(\[)([^\]]+)(\]\))/,
      (_, before, names, after) => before + names.replace(/'dsh-ops(?=\/|')/g, `'${NAME}`) + after);
  if (relative === 'lib/profile-install.js')
    value = value.replace(/(['"])dsh-ops\1/g, `'${NAME}'`).replace('`dsh-ops@${version}`', `\`${NAME}@\${version}\``);
  return value;
}

export function prepareMarketBundle({ source, output, pack = true } = {}) {
  if (!source || !output) throw Error('--source and --output are required');
  source = fs.realpathSync(source);
  output = path.resolve(output);
  // Resolve the existing parent too: a symlink must not redirect writes into the input/profile.
  const parent = fs.realpathSync(path.dirname(output));
  output = path.join(parent, path.basename(output));
  if (inside(source, output) || inside(output, source) || inside(ROOT, output) || inside(output, ROOT))
    throw Error('Output must be independent of the source and patch repository');
  if (fs.existsSync(output)) throw Error(`Refusing existing output directory: ${output}`);
  const pkg = json(path.join(source, 'package.json'));
  if (pkg.name !== 'dsh-ops' || pkg.version !== '0.5.7' || pkg.license !== 'MIT') throw Error('Expected MIT dsh-ops@0.5.7 source bundle');
  if (!Array.isArray(pkg.files)) throw Error('Source files allowlist missing');
  const receipt = verifyWorker(source, '0.5.7');
  const selected = new Set(['package.json', 'LICENSE', 'NOTICE']);
  for (const item of pkg.files) {
    safeRelative(item);
    if (item === 'runtime' || item.startsWith('runtime/')) continue;
    if (/[*?\[]/.test(item)) throw Error(`Unsupported source files glob; review explicitly: ${item}`);
    for (const relative of walk(source, item)) selected.add(relative);
  }
  for (const relative of walk(source, 'runtime/linux-arm64')) selected.add(relative);
  for (const relative of selected) walk(source, relative);
  const sourceFiles = new Map([...selected].map(relative => [relative, fs.readFileSync(path.join(source, relative))]));
  validateBundle(sourceFiles);
  fs.mkdirSync(output);
  const bundle = path.join(output, 'bundle');
  fs.mkdirSync(bundle);
  for (const relative of selected) {
    const destination = path.join(bundle, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(source, relative), destination);
    fs.chmodSync(destination, fs.statSync(path.join(source, relative)).mode & 0o777);
    if (/\.(?:js|mjs|cjs|d\.ts)$/.test(relative))
      fs.writeFileSync(destination, rewriteIdentity(relative, sourceFiles.get(relative).toString()));
  }
  pkg.name = NAME;
  pkg.version = VERSION;
  pkg.description = 'Independent dsh-ops 0.5.7 fixed file tooling derivative for Linux arm64; candidate for DSH 0.3.0-rc.1 only, using host shell tools.';
  pkg.os = ['linux'];
  pkg.cpu = ['arm64'];
  pkg.engines = { ...pkg.engines, dsh: HOST };
  pkg.peerDependencies = { ...pkg.peerDependencies, '@deepseek-ai/dsh': HOST, '@deepseek-ai/cordis': '4.2.0' };
  pkg.bin = pkg.bin?.['dsh-ops'] ? { 'dsh-ops-arm64-bundle': pkg.bin['dsh-ops'] } : pkg.bin;
  pkg.repository = { type: 'git', url: 'git+https://github.com/abaoxg/dsh-ops-arm64.git' };
  pkg.homepage = 'https://github.com/abaoxg/dsh-ops-arm64';
  pkg.bugs = { url: 'https://github.com/abaoxg/dsh-ops-arm64/issues' };
  pkg.files = pkg.files.filter(item => item !== 'runtime' && !item.startsWith('runtime/'));
  pkg.files.push('runtime/linux-arm64', 'MARKET-PROVENANCE.json');
  delete pkg.private;
  delete pkg.scripts;
  delete pkg.devDependencies;
  writeJson(path.join(bundle, 'package.json'), pkg);
  for (const language of ['en', 'zh']) {
    const file = path.join(bundle, `locale/${language}.json`);
    if (!fs.existsSync(file)) continue;
    const locale = json(file);
    if (!locale.meta) continue;
    locale.meta.title = 'dsh-ops Linux arm64';
    const detail = `docs/arm64-detail.${language}.md`;
    fs.mkdirSync(path.join(bundle, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(bundle, detail), candidateDetail(language));
    locale.meta.detail = detail;
    const notice = language === 'zh'
      ? `独立 Linux arm64 候选包，仅针对 DSH ${HOST}。现代适配只提供固定文件工具，使用宿主 shell；OPS shell、动态发现、外部提供者、结果引用及自动隐藏官方工具不可用。PTC 未实测。尚未公开发布，打包通过不代表宿主验收。以下上游描述仅作来源参考。`
      : `Independent Linux arm64 candidate for DSH ${HOST} only; unpublished, packaging checks do not establish host acceptance. Modern adaptation provides fixed file tools and uses host shell tools; OPS shell, dynamic discovery, external providers, result references and automatic official-tool hiding are unavailable. PTC is untested. Upstream description below is retained as source context.`;
    locale.meta.description = `${notice}\n\n${locale.meta.description ?? ''}`;
    writeJson(file, locale);
  }
  for (const patch of [pkg.dsh.bundle.patch].flat()) {
    const file = path.join(bundle, patch);
    const before = fs.readFileSync(file, 'utf8');
    const after = before.replace(/(\bid:\s*)dsh-ops(?=\s|$)/g, `$1${ROW}`)
      .replace(/(\bname:\s*)['"]?dsh-ops['"]?(?=\s|$)/g, `$1'${NAME}'`);
    if (before === after || !after.includes(NAME)) throw Error('Expected package-root patch row not found');
    fs.writeFileSync(file, after);
  }
  const runtimeFile = path.join(bundle, 'lib/execution/runtime.js');
  const runtime = fs.readFileSync(runtimeFile, 'utf8');
  const narrowed = runtime.replace(/(export const PLATFORMS = Object\.freeze\()\[[^\]]+\]/, "$1['linux-arm64']")
    .replace('dsh-ops supports Windows x64, Linux x64 and macOS (arm64/x64) only;', 'This derivative supports Linux arm64 only;');
  if (runtime === narrowed || !narrowed.includes("Object.freeze(['linux-arm64'])")) throw Error('Runtime platform anchor missing');
  fs.writeFileSync(runtimeFile, narrowed);
  const profileFile = path.join(bundle, 'lib/profile-install.js');
  const profile = fs.readFileSync(profileFile, 'utf8');
  const limited = profile.replace(/const SUPPORTED_TARGETS = Object\.freeze\(\{[^\n]+\}\);/, "const SUPPORTED_TARGETS = Object.freeze({ linux: ['arm64'] });");
  if (limited === profile) throw Error('Profile platform anchor missing');
  fs.writeFileSync(profileFile, limited);
  const pluginFile = path.join(bundle, 'dsh-plugin.json');
  if (fs.existsSync(pluginFile)) {
    const plugin = json(pluginFile);
    plugin.name = NAME;
    plugin.version = VERSION;
    for (const component of plugin.contributes?.['x-components'] ?? []) {
      component.id = ROW;
      component.entry = NAME;
      component.platforms = ['linux'];
      component.targets = ['linux-arm64'];
    }
    writeJson(pluginFile, plugin);
  }
  writeJson(path.join(bundle, 'runtime/linux-arm64/provenance.json'), { ...receipt, version: VERSION, upstreamVersion: '0.5.7' });
  fs.appendFileSync(path.join(bundle, 'NOTICE'), `\nIndependent Linux arm64 derivative: ${NAME}@${VERSION}.\nSource: dsh-ops@0.5.7, https://github.com/T-Auto/dsh-ops (MIT).\nUpstream notices above are retained verbatim. Non-arm64 runtime payloads are omitted.\nHost declarations are restricted to DSH ${HOST} / Cordis 4.2.0; packaging is not host acceptance.\n`);
  const inputs = [...sourceFiles].sort(([a], [b]) => a.localeCompare(b)).map(([file, bytes]) => ({ file, bytes: bytes.length, sha256: digest(bytes) }));
  writeJson(path.join(bundle, 'MARKET-PROVENANCE.json'), {
    upstream: { name: 'dsh-ops', version: '0.5.7', repository: 'https://github.com/T-Auto/dsh-ops' },
    candidate: { name: NAME, version: VERSION, dsh: HOST, target: 'linux-arm64' },
    warning: 'Unpublished candidate. Host acceptance and public npm publication are separate gates.', inputs,
  });
  verifyWorker(bundle, VERSION);
  const stageFiles = new Map(walk(bundle).map(relative => [relative, fs.readFileSync(path.join(bundle, relative))]));
  validateBundle(stageFiles);
  const report = { name: NAME, version: VERSION, bundle, sourceManifestSha256: digest(sourceFiles.get('package.json')), packed: false };
  if (pack) {
    const result = spawnSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', output],
      { cwd: bundle, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, npm_config_ignore_scripts: 'true', npm_config_audit: 'false' } });
    if (result.error || result.status !== 0) throw Error(`npm pack --ignore-scripts failed: ${result.error?.message ?? result.stderr}`);
    const [packed] = JSON.parse(result.stdout);
    const tarball = path.join(output, safeRelative(packed.filename));
    const archive = fs.readFileSync(tarball);
    const actual = inspectTarball(archive);
    validateBundle(actual.files);
    // Ensure npm's files rules did not silently discard a runtime dependency or resource.
    for (const [file, bytes] of stageFiles) {
      if (!actual.files.has(file) || !actual.files.get(file).equals(bytes)) throw Error(`Packed file missing or changed: ${file}`);
    }
    Object.assign(report, { packed: true, tarball, compressedBytes: archive.length, expandedBytes: actual.expandedBytes,
      sha256: digest(archive), fileCount: actual.files.size, limitBytes: LIMIT });
  }
  // Detect a concurrently edited input; never silently label it a coherent release snapshot.
  for (const entry of inputs) if (digest(fs.readFileSync(path.join(source, entry.file))) !== entry.sha256)
    throw Error(`Source changed during preparation: ${entry.file}; discard this candidate and use a fresh output`);
  writeJson(path.join(output, 'report.json'), report);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { source: { type: 'string' }, output: { type: 'string' }, 'no-pack': { type: 'boolean' } } });
    console.log(JSON.stringify(prepareMarketBundle({ source: values.source, output: values.output, pack: !values['no-pack'] }), null, 2));
  } catch (error) { console.error(`prepare-market-bundle: ${error.message}`); process.exitCode = 1; }
}
