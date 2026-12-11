<div align="center">

# dsh-ops-arm64

**让 [dsh-ops](https://github.com/T-Auto/dsh-ops) 能在 Linux arm64 上正常工作 —— 以及上游没有原生运行时的任何平台。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-339933.svg)](https://nodejs.org)
[![Tests](https://img.shields.io/badge/tests-18%20passing-brightgreen.svg)](test/)
[![Upstream](https://img.shields.io/badge/upstream-dsh--ops%200.5.7-lightgrey.svg)](https://github.com/T-Auto/dsh-ops)

[English](README.md) · [简体中文](README.zh-CN.md)

</div>

---

## 问题

`dsh-ops` 只为四个平台提供预编译的原生 worker：

```
win32-x64    linux-x64    darwin-arm64    darwin-x64
```

Linux arm64 不在其中。在这样的主机上，插件能加载、能读配置，然后**静默降级**：
`resolveWorker()` 在查找二进制之前就抛出 `RUNTIME_UNAVAILABLE`，于是
**所有 `ops_*` 工具都不注册** —— 而插件注入的提示词段落依然存在，
占着上下文却没有任何对应工具。

设置页还有另一个独立故障。`dsh-ops` 对 `install`/`status` 命令另有一道架构门槛，
那张表把 Linux 写成只有 `x64`。在 arm64 上 `status` 会抛 `unsupported host`，
而设置页正是读这份报告 —— 整页随之无法渲染。插件其实还在工作，只是那一页消失了。

本项目把这两处都修好，另外修掉「把 POSIX 系统 bash 标成 Git Bash (MSYS)」的显示错误。

## 做了什么

17 个针对已安装 `dsh-ops` 的**声明式文本补丁**，分三组：

| 组 | 数量 | 内容 |
|---|---:|---|
| `runtime` | 2 | 在原生白名单与插件清单里声明 `linux-arm64` |
| `install` | 1 | 放开安装命令的架构门槛，允许 arm64 |
| `ui` | 14 | 把 POSIX 主机 bash 标为 *主机 Bash*，而非 *Git Bash (MSYS)* |

每个补丁都是**数据**而非代码 —— 文件名、精确匹配串、替换文本、标记 ——
因此整套补丁可以被列出、预演、校验和回滚。匹配不到就中止，
并且**一个字节都不写入**。

## 快速开始

```bash
# 1. 为你的主机构建原生 worker（详见 docs/BUILDING.md）
bash scripts/build-worker.sh

# 2. 应用源码补丁
node src/cli.mjs apply --profile web

# 3. 重启 DSH，然后确认
node src/cli.mjs status --profile web
```

预期输出：

```
  package  /root/.dsh/profiles/web/node_modules/dsh-ops
  target   linux-arm64

  [applied ] runtime-platforms        lib/execution/runtime.js
  [applied ] manifest-targets         dsh-plugin.json
  ...
  All 17 patches are applied.
```

## 命令

```
dsh-ops-arm64 <命令> [选项]

  status     报告每个补丁是已应用、待应用还是已失效。（默认）
  apply      先备份原文件，再应用所有待应用的补丁。
  revert     还原上次 apply 保存的文件。
  list       列出完整补丁表，含标题与理由。

选项
  --profile <名称>  通过 $DSH_HOME/profiles/<名称> 定位插件包。
  --root <目录>     直接指向包目录（或 profile 目录）。
  --target <目标>   覆盖自动探测的目标，如 linux-arm64。
  --dry-run         配合 apply：只报告，不写入。
  --only <id列表>   用逗号分隔的补丁 id 限定本次运行范围。
  --json            stdout 输出机器可读结果。
```

### 退出码

| 码 | 含义 |
|---:|---|
| 0 | 成功，或全部补丁已应用 |
| 1 | 仍有待应用的补丁（仅 `status`） |
| 2 | 用法错误 |
| 3 | 主机不受支持，或找不到插件包 |
| 4 | 写入时发生内部错误 |

## 补丁是如何被验证的

本仓库不再分发上游源码。取而代之，`test/fixtures/pristine.mjs` 保存了
每个补丁所匹配的**上游原文片段**，由 `scripts/make-fixtures.mjs`
从真实安装中生成。测试套件因此无需安装插件即可证明：

- 每个匹配串在上游原文中**恰好命中一次**；
- `apply` 之后 `status` 报告全部已应用；
- `apply` 是幂等的；
- `--dry-run` 不写入任何内容；
- 备份 → 还原能恢复到**逐字节一致**的原文；
- 锚点失效时整套中止，所有文件保持原样。

```bash
npm test
# ℹ tests 18
# ℹ pass 18
# ℹ fail 0
```

升级所支持的上游版本后请运行 `npm test`。fixture 失败就是「锚点移动了」的早期预警。

## 为什么不直接改上游

两个根因都是真实的上游缺口，都值得反馈：

1. **没有 `linux-arm64` 原生构建。** Rust 核心是平台中立的 —— 交叉编译干净，
   没有任何 x86 专用代码 —— 所以发布一个 arm64 产物才是正解。
2. **POSIX 的 bash 被标成 MSYS。** `bashEngine()` 只有两个分支，
   缺少「主机发行版自带 shell」这第三种，于是每个非 Windows 部署都看到一个
   Windows 专属标签。

在那些落地之前，给已安装的副本打补丁是务实的选择。本仓库把这套补丁
做得小、声明式、可测试、可回滚。

## 兼容性

| | |
|---|---|
| 上游 | `dsh-ops` 0.5.7 |
| Node | `^22.19` 或 `>=24` |
| Rust（构建 worker 需要） | 1.88+（edition 2024） |
| 验证环境 | 小米 22127RK46C · Android 13 · Ubuntu 24.04 proot · aarch64 |

补丁以**精确文本**匹配。上游新版本很可能改动这些文本，届时 `apply` 会拒绝执行
而不是猜测。这是有意为之。

## 文档

| 文档 | 内容 |
|---|---|
| [docs/PATCHES.md](docs/PATCHES.md) | 每个补丁改了什么、为什么 |
| [docs/BUILDING.md](docs/BUILDING.md) | 从上游源码构建 arm64 worker |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | 症状、成因与排查步骤 |
| [docs/UPSTREAM.md](docs/UPSTREAM.md) | 归属说明与两个上游问题 |

## 参与贡献

欢迎 issue 与 PR。提交 PR 前请先跑：

```bash
npm test
```

如果新增补丁，请一并补上对应的测试。详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 许可与归属

MIT —— 见 [LICENSE](LICENSE)。

本项目与 `dsh-ops` 维护者及 DeepSeek **无任何隶属、认可或赞助关系**。
它修补的是本机已安装的副本，不再分发上游源码。完整归属声明见 [NOTICE](NOTICE)。

上游：[T-Auto/dsh-ops](https://github.com/T-Auto/dsh-ops) · MIT ·
Copyright © 2026 T-Auto and the dsh-ops contributors。
