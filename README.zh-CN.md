<div align="center">

# dsh-ops-arm64

**为 [dsh-ops](https://github.com/T-Auto/dsh-ops) 应用 Linux arm64 补丁并构建原生 worker。**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-339933.svg)](https://nodejs.org)
[![Tests](https://img.shields.io/badge/tests-node%20--test-brightgreen.svg)](test/)
[![Upstream](https://img.shields.io/badge/upstream-dsh--ops%200.5.7-lightgrey.svg)](https://github.com/T-Auto/dsh-ops)

[English](README.md) · [简体中文](README.zh-CN.md)

</div>

---

## 问题

`dsh-ops` 只为四个平台提供预编译的原生 worker：

```
win32-x64    linux-x64    darwin-arm64    darwin-x64
```

Linux arm64 不在其中。在兼容的 DSH 主机上，插件能加载、能读配置，然后**静默降级**：
`resolveWorker()` 在查找二进制之前就抛出 `RUNTIME_UNAVAILABLE`，于是
**所有 `ops_*` 工具都不注册** —— 而插件注入的提示词段落依然存在，
占着上下文却没有任何对应工具。

设置页还有另一个独立故障。`dsh-ops` 对 `install`/`status` 命令另有一道架构门槛，
那张表把 Linux 写成只有 `x64`。在 arm64 上 `status` 会抛 `unsupported host`，
而设置页正是读这份报告 —— 整页随之无法渲染。插件其实还在工作，只是那一页消失了。

本项目把这两处都修好，另外修掉「把 POSIX 系统 bash 标成 Git Bash (MSYS)」的显示错误。

## 做了什么

17 个针对 `dsh-ops` 包副本的**声明式文本补丁**，分三组：

| 组 | 数量 | 内容 |
|---|---:|---|
| `runtime` | 2 | 在原生白名单与插件清单里声明 `linux-arm64` |
| `install` | 1 | 放开安装命令的架构门槛，允许 arm64 |
| `ui` | 14 | 把 POSIX 主机 bash 标为 *主机 Bash*，而非 *Git Bash (MSYS)* |

每个补丁都是**数据**而非代码 —— 文件名、精确匹配串、替换文本、标记 ——
因此整套补丁可以被列出、预演、校验和回滚。匹配不到、重复命中或与已有替换文本冲突时，
本次选中的补丁集会在写入源码前中止。**只支持 `linux-arm64`**；`--target` 不会开启其他平台支持。

普通同步 I/O 失败会触发对已尝试写入文件的回滚，包括写入失败时可能被截断的文件；
回滚也失败时会报告具体文件。此机制不保证进程崩溃安全，也不隔离并发的包更新。

## 快速开始

在工作区中解压一份上游包，对这份副本操作；保留 registry 安装不变。
检查 Host 兼容性后，通过 DSH 的 `plugin_manager` 安装准备好的 bundle。
在本仓库中执行以下命令，`OPS_PACKAGE` 指向工作区副本：

```bash
OPS_PACKAGE="$PWD/work/dsh-ops/package"

# 1. 必须先应用补丁：上游 staging 命令也会检查平台白名单。
node src/cli.mjs apply --root "$OPS_PACKAGE"
node src/cli.mjs status --root "$OPS_PACKAGE"

# 2. 构建、烟测并把 worker stage 到同一份副本。
bash scripts/build-worker.sh --package "$OPS_PACKAGE" \
  --build-dir "${XDG_CACHE_HOME:-$HOME/.cache}/dsh-ops-arm64/build" \
  --jobs 2 --timeout-ms 15000
```

包的获取与验证详见[构建指南](docs/BUILDING.md)。`status` 显示 17 个补丁全部已应用，
只证明文本状态正确，不证明 bundle 能在目标 DSH 版本上加载或工具可用。

另有**仅限 `dsh-ops` 0.5.7 × DSH 0.3.0-rc.1** 的迁移入口：
`node src/host-compat.mjs "$OPS_PACKAGE" 0.3.0-rc.1` 预览变更，追加 `--apply` 才写入副本。
其他上游版本或 Host 版本会被拒绝。独立真实 Cordis 测试已验证两种 mode 共用唯一的
15 个文件工具及 arm64 worker 实际读写。2026-12-14，已安装的 Web profile 关闭再开启，
两次变更均返回 `application: applied`；真实会话已完成文件创建、CAS 编辑、回读和 CAS 删除。
编辑时 Android proot 返回 SELinux 元数据恢复警告；设置页渲染、明暗外观及真实 client 注册
仍未验收，详见[宿主验证记录](docs/HOST-COMPATIBILITY.md)。

精确版本组合准备就绪后，使用 `plugin_manager` 列出 bundle，再以工作区包的绝对路径作为
`target` 调用 `install_bundle`。检查返回的生效状态，并实际验证工具调用和设置页。
安装本仓库 CLI 不等于安装 DSH bundle。市场投稿需要公开 npm 上实际可获取的 bundle，
包含运行时和 bundle 清单；npm 发布仍待完成（当前 npm 会话未登录）。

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
  --only <id列表>   apply、status、list 的已知补丁 id；revert 不支持。
  --json            stdout 输出机器可读结果。
```

### 退出码

| 码 | 含义 |
|---:|---|
| 0 | 成功，或全部补丁已应用 |
| 1 | `status` 存在待应用、失效、冲突或缺失文件的补丁 |
| 2 | 用法错误 |
| 3 | 目标不受支持、找不到包、apply 预检失败或备份安全检查拒绝 |
| 4 | 其他内部或 I/O 错误，含明确报告的回滚失败 |

`--only` 至少包含一个已知补丁 id；空选集或未知 id 在访问包前以退出码 2 拒绝。
`--dry-run` 只支持 `apply`，且不创建备份。
`.dsh-ops-arm64/linux-arm64/` 中的备份清单绑定包版本、目标与文件哈希；
复用或还原时拒绝跨版本备份、已被其他修改改变的文件及损坏副本。
旧的无 manifest 备份不会自动采纳；应单独保留，从干净包副本重新开始，不用旧备份覆盖升级。

## 补丁是如何被验证的

本仓库不再分发上游源码。取而代之，`test/fixtures/pristine.mjs` 保存了
每个补丁所匹配的**上游原文片段**，由 `scripts/make-fixtures.mjs`
从真实安装中生成。测试套件因此无需安装插件即可证明：

- 每个匹配串在上游原文中**恰好命中一次**；
- `apply` 之后 `status` 报告全部已应用；
- `apply` 是幂等的；
- `--dry-run` 不写入任何内容；
- 备份 → 还原能恢复到**逐字节一致**的原文；
- 锚点失效、重复，或同一补丁的替换文本与未应用锚点并存时，选中的补丁集整批中止；
- 文件缺失时 `status` 返回非零；
- 无效选集、备份版本与哈希检查、普通 I/O 回滚符合上述规则；
- worker 烟测拒绝错误协议、挂起和过量输出，staging 检查来源凭据与二进制哈希。

```bash
npm test
```

2026-12-14 还在 Node v24.22.3、Linux arm64 上验证了四个真实 npm 包。
每行均通过 17 个锚点、apply/reinspect、二次 apply（17 skipped、零写入），
以及 17 次缺失锚点和 17 次重复锚点的拒绝探针；原始包源码哈希保持不变：

| npm 版本 | 文本补丁周期 | 拒绝探针 |
|---|---|---|
| 0.5.3 | 通过 | 通过 |
| 0.5.4 | 通过 | 通过 |
| 0.5.5 | 通过 | 通过 |
| 0.5.7 | 通过 | 通过 |

哈希及 `scripts/verify-releases.mjs` 复现方法见[兼容性证据](docs/COMPATIBILITY.md)。
该矩阵只验证文本补丁，不代表四个版本的 Host 或 worker 全部验证通过。
0.5.7 的 arm64 worker 已单独构建并通过 grep 协议烟测。
升级上游支持范围时，请运行 `npm test` 与真实发行包验证脚本。

## 为什么不直接改上游

两个根因都是真实的上游缺口，都值得反馈：

1. **没有 `linux-arm64` 原生构建。** Rust 核心已在测试的 arm64 主机上构建成功，
   因此上游发布 arm64 产物可以直接解决运行时缺口。
2. **POSIX 的 bash 被标成 MSYS。** `bashEngine()` 只有两个分支，
   缺少「主机发行版自带 shell」这第三种，于是每个非 Windows 部署都看到一个
   Windows 专属标签。

在那些落地之前，准备工作区包副本是务实的选择。本仓库把这套补丁
做得小、声明式、可测试、可回滚。

## 兼容性

| | |
|---|---|
| 文本补丁矩阵 | `dsh-ops` 0.5.3、0.5.4、0.5.5、0.5.7 |
| 补丁目标 | 仅 `linux-arm64` |
| Host 迁移入口 | 仅 0.5.7 × DSH 0.3.0-rc.1；独立 worker 读写和真实文件操作周期通过，浏览器验收待完成 |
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
| [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) | 真实 npm 文本补丁矩阵与验证边界 |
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
它修补的是本地包副本，不再分发上游源码。完整归属声明见 [NOTICE](NOTICE)。

上游：[T-Auto/dsh-ops](https://github.com/T-Auto/dsh-ops) · MIT ·
Copyright © 2026 T-Auto and the dsh-ops contributors。
