/** DSH 0.3 consumer: one owned registry, fixed SDK, host-owned dispatch. */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { hostEntryAnchor } from './host.js';
import { rootOf } from './root.js';
import { NativeFileTools } from '../../projections/native/runtime.js';
import { resolveWorker } from '../../execution/files.js';
import { NATIVE_FILE_TOOLS } from '../../capabilities/registry.js';
const anchor = process.env.DSH_INSTALL_DIR ? path.join(process.env.DSH_INSTALL_DIR, 'package.json') : hostEntryAnchor();
if (!anchor) throw new Error('DSH host anchor unavailable');
const { AgentToolRegistry } = await import(pathToFileURL(createRequire(anchor).resolve('@deepseek-ai/dsh-tools/pipeline')).href);
const owners = new WeakMap();
const rawNames = NATIVE_FILE_TOOLS.filter(name => name !== 'result');
const denied = () => ({ status: 'rejected', error: { code: 'POLICY_DENIED', effectState: 'none', retry: 'never',
  message: 'OPS scope is inactive or ambiguous.' } });
export function mountConsumer(root, plan) {
  if (!plan.files) return;
  root.inject(['tools', 'systemPrompt', 'sandboxPolicy', 'subprocess', 'agents', 'workingDirectory'], async ctx => {
    const key = rootOf(ctx);
    let owner = owners.get(key);
    if (!owner) {
      const registry = new AgentToolRegistry(), plans = new Set(), names = [], removers = [];
      owner = { registry, plans, names, removers, disposed: new WeakSet(), primary: undefined, removeInclusion: undefined };
      owners.set(key, owner);
    }
    const runtime = new NativeFileTools({ ctx, config: { ...plan.core, workerPath: resolveWorker(plan.core) } });
    runtime.surfaceOf = exec => ({ callable: new Set((exec.toolStep?.declarations ?? ctx.tools.getAll(exec.agent)).map(item => item.name)),
      readOnly: ctx.get('sandboxPolicy').resolve({ session: exec.agent?.session })?.mode === 'read-only' });
    let entry, closed = false;
    const matches = agent => !agent || owner.disposed.has(agent) ? [] : [...owner.plans].filter(candidate =>
      candidate.ctx.agents.list().includes(agent) && candidate.plan.gate.allows(agent));
    const update = agent => owner.registry.set(agent, matches(agent).length === 1 ? owner.names : []);
    const refresh = () => {
      for (const agent of ctx.agents.list()) update(agent);
      ctx.emit('tools/change');
    };
    const include = () => {
      if (owner.primary && owner.plans.has(owner.primary)) return;
      owner.primary = [...owner.plans][0];
      if (owner.primary) owner.removeInclusion = owner.primary.ctx.tools.include(owner.registry);
    };
    ctx.effect(() => async () => {
      closed = true;
      if (entry) {
        owner.plans.delete(entry);
        if (owner.primary === entry) {
          const previous = owner.removeInclusion;
          owner.primary = owner.removeInclusion = undefined;
          include();
          previous?.();
        }
        refresh();
      }
      if (!owner.plans.size) {
        for (const remove of owner.removers) remove();
        if (owners.get(key) === owner) owners.delete(key);
      }
      await runtime.stop();
    }, 'dsh-ops modern consumer');
    await runtime.start([]);
    if (closed) return;
    const source = new Map(rawNames.map(name => [name, runtime.definition(name)]));
    entry = { ctx, plan, runtime, source };
    owner.plans.add(entry);
    if (owner.removers.length === 0) {
      for (const name of rawNames) {
        const original = source.get(name);
        const definition = { ...original, async execute(args, exec) {
          if (!exec.agent) return denied();
          // The official execution-host overlay copies local definitions too.
          // Accept only the exact currently offered copy of this definition;
          // a caller-supplied object carrying `origin` grants no authority.
          if (exec.definition !== definition && (exec.definition?.origin !== definition
            || ctx.tools.get(definition.name, exec.agent) !== exec.definition)) return denied();
          const selected = matches(exec.agent);
          if (selected.length !== 1) return denied();
          return selected[0].source.get(name).execute(args, exec);
        } };
        // Read evidence belongs to the selected runtime, not the first mode
        // whose fixed schema supplied this shared definition.
        for (const hook of ['projectContent', 'finalizeContent']) {
          if (original[hook]) definition[hook] = (exec, result) => {
            const selected = matches(exec.agent);
            return selected.length === 1 ? selected[0].source.get(name)[hook]?.(exec, result) : undefined;
          };
        }
        owner.names.push(definition.name);
        owner.removers.push(owner.registry.register(definition));
      }
    }
    include();
    ctx.on('agent/created', ({ agent }) => update(agent), { global: true });
    ctx.on('agent/disposed', ({ agent }) => { owner.disposed.add(agent); update(agent); }, { global: true });
    ctx.on('agent-preset/selected', refresh, { global: true });
    ctx.on('session/event', (_session, event) => { if (event.type === 'agent-preset/selected' || event.type === 'sandbox/mode') refresh(); }, { global: true });
    if (plan.gate.watch) ctx.effect(() => plan.gate.watch(refresh), 'dsh-ops modern scope observer');
    ctx.effect(() => ctx.systemPrompt.section({ name: 'dsh-ops:modern:' + plan.id, order: 3250, interpolate: false,
      text: context => matches(context.agent ?? context.scope).length === 1 && matches(context.agent ?? context.scope)[0] === entry
        ? 'OPS compatibility mode for DSH 0.3.0-rc.1: fixed file tool set. OPS shell, dynamic discovery, result references and automatic official-tool hiding are unavailable; use the host shell tools. File policy is enforced by the host.' : '' }), 'dsh-ops modern guidance');
    refresh();
  });
}
