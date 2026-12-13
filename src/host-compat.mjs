/** Explicit, bounded host migration for a copied dsh-ops package. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { planClientCompatibility } from './host-compat-client.mjs';
export const HOST_TARGETS = Object.freeze(['0.3.0-rc.1']);
export const LEGACY_HOST_REQUIREMENT = '>=0.2.2-rc.1 <0.2.3-0 || 0.2.3-alpha.2';
const digest = text => createHash('sha256').update(text).digest('hex');
const fail = (code, message) => Object.assign(new Error(message), { code });

/** Plan only; accepts the exact host examined locally, not an unbounded range. */
export function planHostCompatibility({ root, dshVersion }) {
  if (!HOST_TARGETS.includes(dshVersion)) throw fail('ERR_UNSUPPORTED_DSH', 'Host migration supports exactly: ' + HOST_TARGETS.join(', '));
  root = fs.realpathSync(root);
  const read = file => {
    const target = path.join(root, file);
    if (fs.lstatSync(target).isSymbolicLink() || !fs.realpathSync(target).startsWith(root + path.sep)) throw fail('ERR_OUTSIDE_PACKAGE', file);
    return fs.readFileSync(target, 'utf8');
  };
  const originalManifest = read('package.json'), manifest = JSON.parse(originalManifest);
  if (manifest.name !== 'dsh-ops' || manifest.version !== '0.5.7') throw fail('ERR_UNSUPPORTED_UPSTREAM', 'Host migration requires dsh-ops 0.5.7');
  const changes = [];
  const add = (file, after) => {
    const before = fs.existsSync(path.join(root, file)) ? read(file) : undefined;
    if (before !== after) changes.push({ file, before, after, sha256: before === undefined ? null : digest(before) });
  };
  for (const { file, after } of planClientCompatibility({ read })) add(file, after);
  const transform = (file, from, to) => {
    const before = read(file);
    if (before.includes(to)) return;
    if (before.split(from).length !== 2) throw fail('ERR_HOST_ANCHOR', 'Migration anchor must match once: ' + file);
    add(file, before.replace(from, to));
  };
  const previousDispatch = `export function mountConsumer(ctx, plan) {
    return ctx.inject(['tools'], async modern => {
        if (typeof modern.tools.setRoot === 'function') {
            const { mountConsumer } = await import('../adapter/dsh/modern-consumer.js');
            return mountConsumer(modern, plan);
        }
        return legacyMountConsumer(modern, plan);
    });
}
function legacyMountConsumer(ctx, plan) {`;
  const dispatch = previousDispatch
    .replace("    return ctx.inject(['tools'], async modern => {", "    ctx.inject(['tools'], async modern => {")
    .replace('            return mountConsumer(modern, plan);', '            mountConsumer(modern, plan);\n            return;')
    .replace('        return legacyMountConsumer(modern, plan);', '        legacyMountConsumer(modern, plan);');
  const mountFile = 'lib/consumer/mount.js';
  const mountBefore = read(mountFile);
  if (mountBefore.includes(previousDispatch)) {
    if (mountBefore.split(previousDispatch).length !== 2) throw fail('ERR_HOST_ANCHOR', mountFile);
    add(mountFile, mountBefore.replace(previousDispatch, dispatch));
  } else transform(mountFile, 'export function mountConsumer(ctx, plan) {', dispatch);
  const diagnosticFile = 'lib/integration/diagnostics.js';
  const diagnosticBefore = read(diagnosticFile);
  const oldDiagnostic = 'Fixed file tools; dynamic discovery, result references and automatic official-tool hiding are unavailable on DSH 0.3.0-rc.1.';
  const diagnosticMessage = 'Fixed file tools; OPS shell, dynamic discovery, result references and automatic official-tool hiding are unavailable on DSH 0.3.0-rc.1. Use host shell tools.';
  if (diagnosticBefore.includes(oldDiagnostic)) {
    if (diagnosticBefore.split(oldDiagnostic).length !== 2) throw fail('ERR_HOST_ANCHOR', diagnosticFile);
    add(diagnosticFile, diagnosticBefore.replace(oldDiagnostic, diagnosticMessage));
  } else transform(diagnosticFile, 'export async function diagnose(ctx, agent) {', `export async function diagnose(ctx, agent) {
    if (typeof ctx.get('tools')?.setRoot === 'function') {
        return { preset: presetOf(ctx, agent), state: 'compatibility', tools: ctx.get('tools').getAll(agent).map(tool => tool.name),
            issues: [{ code: 'HOST_COMPATIBILITY_MODE', message: '${diagnosticMessage}' }],
            external: [], ...await runtimeVersion(ctx) };
    }`);
  add('lib/adapter/dsh/modern-consumer.js', fs.readFileSync(new URL('./host-compat-consumer.mjs', import.meta.url), 'utf8'));
  const preset = 'presets/ops-ptc.patch.yml';
  // Keep one fragment per host family; runtime registration picks the matching one.
  add('presets/ops-ptc-modern.patch.yml', read(preset).replaceAll('tool-executor-ptc', 'tool-registry-ptc'));
  transform('lib/presets/ops-ptc/register.js', 'load(BIN_NAME, options.file ?? FRAGMENT_FILE)', "load(BIN_NAME, options.file ?? (typeof root.get('tools')?.setRoot === 'function' ? fileURLToPath(new URL('../../../presets/ops-ptc-modern.patch.yml', import.meta.url)) : FRAGMENT_FILE))");
  const requirement = manifest.engines?.dsh ?? manifest.peerDependencies?.['@deepseek-ai/dsh'];
  if (requirement !== LEGACY_HOST_REQUIREMENT && requirement !== LEGACY_HOST_REQUIREMENT + ' || ' + dshVersion) throw fail('ERR_UNKNOWN_REQUIREMENT', 'Refuse unknown DSH requirement: ' + requirement);
  manifest.engines = { ...manifest.engines, dsh: LEGACY_HOST_REQUIREMENT + ' || ' + dshVersion };
  add('package.json', JSON.stringify(manifest, null, 2) + '\n');
  return { root, dshVersion, changes, limitations: [
    'DSH 0.3 uses fixed file tools; OPS shell, dynamic discovery, external providers and result references are unavailable.',
    'Automatic official-tool hiding is unavailable; official tools remain registered.',
    'Legacy host publication and the legacy preset fragment remain unchanged.',
  ] };
}

/** Preflight all files; rollback ordinary write failures. Never installs a profile. */
export function applyHostCompatibility(options) {
  const plan = planHostCompatibility(options);
  if (options.dryRun) return { ...plan, changedFiles: plan.changes.map(item => item.file), wrote: [] };
  for (const item of plan.changes) {
    const file = path.join(plan.root, item.file), current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
    if (current !== item.before) throw fail('ERR_CONCURRENT_CHANGE', item.file);
  }
  const attempted = [];
  try {
    for (const item of plan.changes) { attempted.push(item); fs.writeFileSync(path.join(plan.root, item.file), item.after); }
  } catch (error) {
    const failures = [error];
    for (const item of attempted.reverse()) try {
      const file = path.join(plan.root, item.file);
      if (item.before === undefined) fs.unlinkSync(file); else fs.writeFileSync(file, item.before);
    } catch (failure) { failures.push(failure); }
    throw new AggregateError(failures, 'Host migration failed; attempted writes restored where possible');
  }
  return { ...plan, changedFiles: plan.changes.map(item => item.file), wrote: plan.changes.map(item => item.file) };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [root, dshVersion, mode] = process.argv.slice(2);
    if (!root || !dshVersion || mode && mode !== '--apply') throw new Error('Usage: node src/host-compat.mjs PACKAGE_ROOT DSH_VERSION [--apply]');
    const { changedFiles, wrote, limitations } = applyHostCompatibility({ root, dshVersion, dryRun: mode !== '--apply' });
    console.log(JSON.stringify({ dshVersion, dryRun: mode !== '--apply', changedFiles, wrote, limitations }, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
