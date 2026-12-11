/**
 * Patch definitions for `dsh-ops` on hosts upstream does not ship for.
 *
 * Each patch is declared as data — file, matcher, replacement, marker — so the
 * whole set can be listed, dry-run, applied and verified without reading the
 * installer itself. `src/cli.mjs` drives them; `src/verify.mjs` reports state.
 *
 * Every matcher is written against pristine upstream text and must match
 * exactly once. A matcher that finds nothing means upstream already moved on,
 * and the patch fails closed rather than editing the wrong bytes.
 *
 * @module patch-source
 */

/**
 * @typedef {object} Patch
 * @property {string} id        Stable identifier, used by `--only` and reports.
 * @property {string} file      Path relative to the installed package root.
 * @property {string} find      Exact text present only before the patch.
 * @property {string} replace   Exact text that replaces it.
 * @property {string} marker    Substring present only after the patch.
 * @property {string} title     One line, shown in reports.
 * @property {string} why       Why upstream needs the change.
 * @property {'runtime'|'install'|'ui'} group  Coarse category for reports.
 */

/**
 * The target this patch set was authored against. Supplied by the caller so the
 * same definitions serve any target, not just the one they were written on.
 * @param {string} target e.g. `linux-arm64`
 * @returns {string} the architecture half, e.g. `arm64`
 */
export function archOf(target) {
  return target.slice(target.indexOf('-') + 1);
}

/**
 * Build the patch list for one target.
 * @param {object} options
 * @param {string} options.target Host target such as `linux-arm64`.
 * @returns {Patch[]} patches, in apply order.
 */
export function patchesFor({ target }) {
  const arch = archOf(target);
  return [
    {
      id: 'runtime-platforms',
      group: 'runtime',
      file: 'lib/execution/runtime.js',
      find: "export const PLATFORMS = Object.freeze(['win32-x64', 'linux-x64', 'darwin-arm64', 'darwin-x64']);",
      replace: "export const PLATFORMS = Object.freeze(['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-arm64', 'darwin-x64']);",
      marker: "'linux-arm64'",
      title: 'Declare linux-arm64 in the native runtime whitelist',
      why: 'PLATFORMS is checked before any binary lookup. An unlisted host makes resolveWorker() throw RUNTIME_UNAVAILABLE, so the plugin mounts degraded: prompt sections are injected but no ops_* tool is registered.',
    },
    {
      id: 'manifest-targets',
      group: 'runtime',
      file: 'dsh-plugin.json',
      find: '        "targets": [\n          "win32-x64",\n          "linux-x64",\n          "darwin-arm64",\n          "darwin-x64"\n        ],',
      replace: '        "targets": [\n          "win32-x64",\n          "linux-x64",\n          "linux-arm64",\n          "darwin-arm64",\n          "darwin-x64"\n        ],',
      marker: '"linux-arm64"',
      title: 'Declare linux-arm64 in dsh-plugin.json compat.targets',
      why: 'The host reads the manifest target list separately from the runtime whitelist, so both must agree or the component refuses to mount.',
    },
    {
      id: 'install-arch-gate',
      group: 'install',
      file: 'lib/profile-install.js',
      find: "const SUPPORTED_TARGETS = Object.freeze({ win32: ['x64'], linux: ['x64'], darwin: ['arm64', 'x64'] });",
      replace: "const SUPPORTED_TARGETS = Object.freeze({ win32: ['x64'], linux: ['x64', 'arm64'], darwin: ['arm64', 'x64'] });",
      marker: "linux: ['x64', 'arm64']",
      title: 'Allow linux arm64 in the profile-install architecture gate',
      why: 'This is a second, independent table: it guards dsh-ops install/status, not the native payload. With linux limited to x64, status throws "unsupported host" on arm64, and the settings page — which reads that report — fails to render entirely. This is the failure that looks like a vanished page while the plugin still works.',
    },
    {
      id: 'engine-host-branch',
      group: 'ui',
      file: 'lib/shells/manager.js',
      find: 'export function bashEngine(file) {\n    if (file === undefined)\n        return \'none\';\n    return isNiubashExecutable(file) ? \'niubash\' : \'msys\';\n}',
      replace: 'export function bashEngine(file, platform = process.platform) {\n    if (file === undefined)\n        return \'none\';\n    if (isNiubashExecutable(file))\n        return \'niubash\';\n    return platform === \'win32\' ? \'msys\' : \'host\';\n}',
      marker: "'host';",
      title: 'Report a POSIX host shell as host, not MSYS',
      why: 'A non-Niubash Bash is MSYS only on Windows. On POSIX the system shell is the distribution own bash, and labelling it "Git Bash (MSYS)" attributes a Linux executable to a Windows-only runtime.',
    },
    {
      id: 'engine-selection-branch',
      group: 'ui',
      file: 'lib/shells/manager.js',
      find: "    const engine = isNiubashExecutable(absolute) ? 'niubash' : 'msys';",
      replace: "    const engine = isNiubashExecutable(absolute) ? 'niubash' : (platform === 'win32' ? 'msys' : 'host');",
      marker: "(platform === 'win32' ? 'msys' : 'host')",
      title: 'Keep engine detection consistent when selecting an executor',
      why: 'selectBashRuntime() computes the same label; leaving it on the old rule makes selection and display disagree.',
    },
    {
      id: 'client-label-branch',
      group: 'ui',
      file: 'lib/client/detail.js',
      find: "    if (engine === 'msys')\n        return t('engineMsys');\n    return none(t);",
      replace: "    if (engine === 'msys')\n        return t('engineMsys');\n    if (engine === 'host')\n        return t('engineHost');\n    return none(t);",
      marker: "t('engineHost')",
      title: 'Map the host engine to a label (settings module)',
      why: 'Without a branch the label falls through to none and the row reads as unavailable.',
    },
    {
      id: 'client-summary-branch',
      group: 'ui',
      file: 'lib/client/detail.js',
      find: "    if (engine === 'msys')\n        return source === 'config' ? t('summaryGitConfigured') : t('summaryGitSystem');\n    return t('summaryMissing');",
      replace: "    if (engine === 'msys')\n        return source === 'config' ? t('summaryGitConfigured') : t('summaryGitSystem');\n    if (engine === 'host')\n        return source === 'config' ? t('summaryHostConfigured') : t('summaryHostSystem');\n    return t('summaryMissing');",
      marker: "t('summaryHostConfigured')",
      title: 'Map the host engine to a summary sentence (settings module)',
      why: 'The summary is derived from the engine value; an unmapped value reports a missing shell.',
    },
    {
      id: 'bundle-label-branch',
      group: 'ui',
      file: 'lib/client.js',
      find: "    if (engine === 'msys')\n        return t('engineMsys');\n    return none(t);",
      replace: "    if (engine === 'msys')\n        return t('engineMsys');\n    if (engine === 'host')\n        return t('engineHost');\n    return none(t);",
      marker: "t('engineHost')",
      title: 'Map the host engine to a label (bundled browser entry)',
      why: 'The browser loads the prebuilt bundle, so the source module alone never reaches the page.',
    },
    {
      id: 'bundle-summary-branch',
      group: 'ui',
      file: 'lib/client.js',
      find: "    if (engine === 'msys')\n        return source === 'config' ? t('summaryGitConfigured') : t('summaryGitSystem');\n    return t('summaryMissing');",
      replace: "    if (engine === 'msys')\n        return source === 'config' ? t('summaryGitConfigured') : t('summaryGitSystem');\n    if (engine === 'host')\n        return source === 'config' ? t('summaryHostConfigured') : t('summaryHostSystem');\n    return t('summaryMissing');",
      marker: "t('summaryHostConfigured')",
      title: 'Map the host engine to a summary sentence (bundled browser entry)',
      why: 'Same mapping, applied to the bundle the browser actually executes.',
    },
    {
      id: 'locale-engine-en',
      group: 'ui',
      file: 'lib/client/locales.js',
      find: "    engineNiubash: 'Niubash', engineMsys: 'Git Bash (MSYS)',",
      replace: "    engineNiubash: 'Niubash', engineMsys: 'Git Bash (MSYS)', engineHost: 'Host Bash',",
      marker: "engineHost: 'Host Bash'",
      title: 'Add the English host-engine label',
      why: 'Locale tables are flat; a missing key renders the raw key name in the UI.',
    },
    {
      id: 'locale-engine-zh',
      group: 'ui',
      file: 'lib/client/locales.js',
      find: "    engineNiubash: 'Niubash', engineMsys: 'Git Bash（MSYS）',",
      replace: "    engineNiubash: 'Niubash', engineMsys: 'Git Bash（MSYS）', engineHost: '主机 Bash',",
      marker: "engineHost: '主机 Bash'",
      title: 'Add the Chinese host-engine label',
      why: 'The zh table is separate from en; both need the key.',
    },
    {
      id: 'locale-summary-en',
      group: 'ui',
      file: 'lib/client/locales.js',
      find: "    summaryGitSystem: 'ops_bash runs on a Git Bash found by PATH or a well-known install location.',",
      replace: '    summaryGitSystem: \'ops_bash runs on a Git Bash found by PATH or a well-known install location.\',\n    summaryHostConfigured: \'ops_bash runs on the host Bash named by bashPath.\',\n    summaryHostSystem: "ops_bash runs on the host distribution bash found on PATH.",',
      marker: 'summaryHostConfigured: ',
      title: 'Add the English host-engine summary strings',
      why: 'Two keys, one per source kind, mirroring the Git Bash pair above.',
    },
    {
      id: 'locale-summary-zh',
      group: 'ui',
      file: 'lib/client/locales.js',
      find: "    summaryGitSystem: 'ops_bash 由 PATH 或标准安装位置找到的 Git Bash 提供执行。',",
      replace: "    summaryGitSystem: 'ops_bash 由 PATH 或标准安装位置找到的 Git Bash 提供执行。',\n    summaryHostConfigured: 'ops_bash 由 bashPath 指定的主机 Bash 提供执行。',\n    summaryHostSystem: 'ops_bash 由主机发行版自带的 Bash 提供执行（在 PATH 中找到）。',",
      marker: 'summaryHostConfigured: ',
      title: 'Add the Chinese host-engine summary strings',
      why: 'Mirrors the English pair for the zh table.',
    },
    {
      id: 'bundle-strings-en',
      group: 'ui',
      file: 'lib/client.js',
      find: "    engineNiubash: 'Niubash', engineMsys: 'Git Bash (MSYS)',",
      replace: "    engineNiubash: 'Niubash', engineMsys: 'Git Bash (MSYS)', engineHost: 'Host Bash',",
      marker: "engineHost: 'Host Bash'",
      title: 'Add the English label to the bundled locale table',
      why: 'The browser bundle carries its own copy of every locale table.',
    },
    {
      id: 'bundle-strings-zh',
      group: 'ui',
      file: 'lib/client.js',
      find: "    engineNiubash: 'Niubash', engineMsys: 'Git Bash（MSYS）',",
      replace: "    engineNiubash: 'Niubash', engineMsys: 'Git Bash（MSYS）', engineHost: '主机 Bash',",
      marker: "engineHost: '主机 Bash'",
      title: 'Add the Chinese label to the bundled locale table',
      why: 'Same table pair, bundled copy.',
    },
    {
      id: 'bundle-summary-en',
      group: 'ui',
      file: 'lib/client.js',
      find: "    summaryGitSystem: 'ops_bash runs on a Git Bash found by PATH or a well-known install location.',",
      replace: '    summaryGitSystem: \'ops_bash runs on a Git Bash found by PATH or a well-known install location.\',\n    summaryHostConfigured: \'ops_bash runs on the host Bash named by bashPath.\',\n    summaryHostSystem: "ops_bash runs on the host distribution bash found on PATH.",',
      marker: 'summaryHostConfigured: ',
      title: 'Add the English summary strings to the bundled locale table',
      why: 'Bundled copy of the summary pair.',
    },
    {
      id: 'bundle-summary-zh',
      group: 'ui',
      file: 'lib/client.js',
      find: "    summaryGitSystem: 'ops_bash 由 PATH 或标准安装位置找到的 Git Bash 提供执行。',",
      replace: "    summaryGitSystem: 'ops_bash 由 PATH 或标准安装位置找到的 Git Bash 提供执行。',\n    summaryHostConfigured: 'ops_bash 由 bashPath 指定的主机 Bash 提供执行。',\n    summaryHostSystem: 'ops_bash 由主机发行版自带的 Bash 提供执行（在 PATH 中找到）。',",
      marker: 'summaryHostConfigured: ',
      title: 'Add the Chinese summary strings to the bundled locale table',
      why: 'Bundled copy of the summary pair, zh.',
    },
  ];
}
