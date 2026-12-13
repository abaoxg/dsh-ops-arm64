/** Exact dsh-ops 0.5.7 client migration. Plans content only; never writes a profile. */
export const HOST_COMPATIBILITY = 'dsh-0.3-fixed-files';

const messages = {
  en: {
    compatTitle: 'DSH 0.3 compatibility mode',
    compatSummary: 'Compatibility mode: fixed file tools; settings are read-only.',
    compatFiles: 'The consumer supports a fixed candidate set of 15 native file tools. This is not an activation report: disabled presets or an inactive scope can expose no OPS tools.',
    compatUnavailable: 'OPS shell, dynamic discovery, external providers, result references and automatic hiding of official tools are unavailable. Use the host shell tools; official tools remain visible.',
    compatReadOnly: 'These compatibility settings are read-only. Saved shell, resident-tool, discovery, executor and PTC disclosure choices do not control this fixed file surface. Use the host’s built-in bundle or row enable switch to enable or disable the plugin.',
    compatScope: 'File tools still follow the configured preset scope and the host file policy. This card does not verify a session’s effective tools or worker health.',
    compatUnknownTitle: 'Runtime capability report unavailable',
    compatUnknown: 'The host did not provide a readable capability report. Settings and runtime actions are withheld until the host can be identified. Reopen this page after reconnecting; no configuration was changed.',
  },
  zh: {
    compatTitle: 'DSH 0.3 兼容模式',
    compatSummary: '兼容模式：固定文件工具，设置只读。',
    compatFiles: 'Consumer 支持固定的 15 个原生文件工具候选集合。这不是激活报告：预设已禁用或作用域未激活时，可能没有任何 OPS 工具可用。',
    compatUnavailable: 'OPS shell、动态发现、外部 provider、result 引用和自动隐藏官方工具均不可用。请使用宿主 shell 工具；官方工具保持可见。',
    compatReadOnly: '兼容设置为只读。已保存的 shell、常驻工具、动态发现、执行器和 PTC 披露选项不控制此固定文件工具集合。可使用宿主自带的 bundle 或条目启用开关启停插件。',
    compatScope: '文件工具仍受已配置的预设作用域与宿主文件策略约束。此卡片不验证某会话的实际工具集合或 worker 健康状态。',
    compatUnknownTitle: '暂时无法读取运行能力报告',
    compatUnknown: '宿主未提供可读的能力报告。确认宿主前，设置和运行操作暂不可用。请在重新连接后重开此页；未更改任何配置。',
  },
};

function clientBlock(jsx) {
  return `
    // dsh-ops-arm64: capability-gated compatibility presentation.
    let compatibility = 'unknown';
    try {
        const report = await api.snapshot();
        if (report?.ok === true && report.value && typeof report.value === 'object')
            compatibility = report.value.hostCompatibility === '${HOST_COMPATIBILITY}' ? 'modern' : 'legacy';
    } catch { /* Fail closed: do not offer legacy switches without host facts. */ }
    const compatJsx = ${jsx};
    function CompatibilityCard({ t }) {
        const known = compatibility === 'modern';
        const keys = known ? ['compatFiles', 'compatUnavailable', 'compatReadOnly', 'compatScope'] : ['compatUnknown'];
        return compatJsx('section', { className: 'ops-detail', 'aria-label': t(known ? 'compatTitle' : 'compatUnknownTitle'),
            children: compatJsx('div', { className: 'ops-status-card', children: [
                compatJsx('h3', { className: 'ops-detail-title', children: t(known ? 'compatTitle' : 'compatUnknownTitle') }, 'title'),
                ...keys.map(key => compatJsx('p', { className: 'ops-field-hint', children: t(key) }, key)),
            ] }) });
    }
    function compatibilityStatus(props) {
        const subject = props.subject;
        if (!subject || subject.kind === 'item' || subject.pkg?.name !== 'dsh-ops') return null;
        const enabled = subject.kind === 'bundle' ? subject.pkg.enabled
            : subject.kind === 'row' && subject.row.rowId === 'dsh-ops' ? subject.row.enabled : false;
        return enabled ? compatJsx(CompatibilityCard, props) : null;
    }
`;
}

const apiAnchor = '    const api = mounted ?? { snapshot: miss, plan: miss, select: miss, execute: miss, applyDefaultPreset: miss };';
const sourceConfig = '    function Configuration(props) {\n        return _jsx(RowSettings,';
const bundleConfig = '    function Configuration(props) {\n        return (0, jsx_runtime_1.jsx)(row_settings_js_1.RowSettings,';
const sourceDiagnostics = '    function Diagnostics(props) {\n        return _jsx(DiagnosticsSection,';
const bundleDiagnostics = '    function Diagnostics(props) {\n        return (0, jsx_runtime_1.jsx)(detail_js_1.DiagnosticsSection,';
const summary = "children: props.t('rowSummary')";
const summaryAfter = "children: props.t(compatibility === 'legacy' ? 'rowSummary' : compatibility === 'modern' ? 'compatSummary' : 'compatUnknownTitle')";
const hostAnchor = "        const service = new RuntimeActions({ run: runtimeProcessRunner(ctx.subprocess), ...options });";
const hostAfter = hostAnchor + `
        // dsh-ops-arm64: report actual host API, never infer it from saved options.
        if (typeof ctx.get('tools')?.setRoot === 'function') {
            const snapshot = service.snapshot.bind(service);
            service.snapshot = () => ({ ...snapshot(), hostCompatibility: '${HOST_COMPATIBILITY}' });
        }`;
const previousHostAfter = hostAfter.replace("ctx.get('tools')", "root.get('tools')");
const anchorError = file => Object.assign(new Error('Client migration anchor must match once: ' + file), { code: 'ERR_HOST_CLIENT_ANCHOR' });

/** Exact anchors also let integrators build small migration fixtures without a package install. */
export const HOST_CLIENT_ANCHORS = Object.freeze({
  'lib/settings/runtime-host.js': Object.freeze([
    ["    root.inject(['typert', 'subprocess'], ctx => {", "    root.inject(['typert', 'subprocess', 'tools'], ctx => {"],
    [hostAnchor, hostAfter],
  ]),
  'lib/client/index.js': Object.freeze([
    [apiAnchor, apiAnchor + clientBlock('_jsx')],
    [sourceConfig, sourceConfig.replace('        return', "        if (compatibility !== 'legacy') return _jsx(CompatibilityCard, props);\n        return")],
    [sourceDiagnostics, sourceDiagnostics.replace('        return', "        if (compatibility !== 'legacy') return compatibilityStatus(props);\n        return")],
    [summary, summaryAfter],
  ]),
  'lib/client/locales.js': Object.freeze(Object.entries(messages).map(([locale, dictionary]) => {
    const anchor = `export const ${locale} = {`;
    return [anchor, anchor + '\n' + Object.entries(dictionary).map(([key, value]) => `    ${key}: ${JSON.stringify(value)},`).join('\n')];
  })),
  'lib/client.js': Object.freeze([
    [apiAnchor, apiAnchor + clientBlock('(0, jsx_runtime_1.jsx)')],
    [bundleConfig, bundleConfig.replace('        return', "        if (compatibility !== 'legacy') return (0, jsx_runtime_1.jsx)(CompatibilityCard, props);\n        return")],
    [bundleDiagnostics, bundleDiagnostics.replace('        return', "        if (compatibility !== 'legacy') return compatibilityStatus(props);\n        return")],
    [summary, summaryAfter],
    ...Object.entries(messages).map(([locale, dictionary]) => {
      const anchor = `exports.${locale} = {`;
      return [anchor, anchor + '\n' + Object.entries(dictionary).map(([key, value]) => `    ${key}: ${JSON.stringify(value)},`).join('\n')];
    }),
  ]),
});

/** Return changed {file, after} records. Call only within the exact-version host planner. */
export function planClientCompatibility({ read }) {
  const changes = [];
  for (const [file, replacements] of Object.entries(HOST_CLIENT_ANCHORS)) {
    const before = read(file);
    let after = before;
    if (file === 'lib/settings/runtime-host.js') {
      // Upgrade only the complete known previous marker block. Partial blocks,
      // unknown edits and mixed/duplicated revisions must fail before a plan exists.
      if (after.includes(previousHostAfter)) {
        if (after.split(previousHostAfter).length !== 2 || after.replace(previousHostAfter, '').includes(hostAnchor)) throw anchorError(file);
        after = after.replace(previousHostAfter, () => hostAfter);
      }
      if ((after.includes('hostCompatibility') || after.includes('// dsh-ops-arm64: report actual host API, never infer it from saved options.')) && !after.includes(hostAfter)) throw anchorError(file);
    }
    for (const [anchor, replacement] of replacements) {
      if (after.split(replacement).length === 2 && !after.replace(replacement, '').includes(anchor)) continue;
      if (after.includes(replacement) || after.split(anchor).length !== 2) {
        throw anchorError(file);
      }
      after = after.replace(anchor, () => replacement);
    }
    if (after !== before) changes.push({ file, after });
  }
  return changes;
}
