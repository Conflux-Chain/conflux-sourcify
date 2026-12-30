# S04 · 审核 B 与补充验收

**审核 B 已批准，审核版本为 `e16e00fa`。** 已进入补充验收。[T07 方案](plan.md#t07)已确认。制品审批、历史 Vyper 和逐版本验证仍未完成，保持 Draft。合并、部署和生产恢复均需另行授权。

[计划](plan.md) · [验收矩阵](acceptance.md) · [决策](../decisions.md) · [升级前对照](regression.tsv)

## 补充验收

基于 `b091030d` 的工作目录修复与 `db50a69f` 的 Vyper 用例。镜像构建输入和测试副本对照 `db50a69f` 的 247 个跟踪文件，内容一致。所有运行测试使用隔离回环网络，无生产配置或通知渠道。

| 条件 | 结果 |
|---|---|
| SEC-10 | [Fe 用例](../../test/security/fe-workspace.cjs#L114)在写入完成后暂停。修改前关闭服务遗留一个工作目录，修改后两次并发关闭只保留外部标记。5 个 Fe 子用例和 14 项定向测试均通过。未覆盖进程被强杀 |
| AC01、02、07 | ARM64 离线安装、构建、依赖树、tsc 通过。ESLint 4 个原有警告。新测试格式通过。首次全量运行在关闭期间因 `bufferutil.c:155` 断言中断，退出码 134。新数据库重跑 `npm test`，171 通过、26 失败，失败名与审核 B 完全一致。中断原因未定 |
| AC04、06 | AMD64 模拟环境中，Fe 单文件和多文件、原生 solc、Yul 共 6 项通过。改用仅登记 JS 的清单，另 3 项通过。观测到 solc 0.8.4 和 0.8.26 使用原生进程或加载对应 soljson。slim 测试环境单独提供 Hardhat 清理所需的子进程列表 |
| AC05 部分通过 | [Vyper 0.4.3](../../test/security/vyper-verification.cjs) 独立测试通过。Linux 附件 `vyper.0.4.3+commit.bff19ea2.linux` 与[官方 SHA-256](https://github.com/vyperlang/vyper/releases/tag/v0.4.3) `c986ec370f18d20ee8f8607b25c504c2795d73211662a05c3a1114a6320db0db` 一致。带观测钩子的 slim 复测有一次停在版本检查，无钩子时在 slim 和完整基础镜像均通过。超时原因未定 |

### AC10 · 镜像通过本地冒烟

用原 [Dockerfile](../../Dockerfile) 构建 Linux AMD64 镜像。Docker Hub 标签查询连接重置，按已记录摘要拉取后以 BuildKit 命名上下文指定本地 Node 22.22.0 trixie 镜像。基础镜像 ID 为 `sha256:8b3f4c67ef5f3cdbfdffef84f3def3db8016068b7f0a592eae47ccbdc1821d37`。服务镜像 ID 为 `sha256:f0d308caefed7bc3be3d299b6e47f256c04d1b3081dd9362795f9b3394fb777c`，未推送。镜像内 VerificationService.js 与本地构建摘要一致。

以 1536 MiB 限制启动服务，四个仓库和清单均只读。使用一次性 MySQL 8.0.46 和 Hardhat 31337。`/health`、`/chains` 返回 200。提交下列 5 次验证均返回 202，任务查询和合约回读均为 200。MySQL 有 5 条已验证记录。Worker 池目录无残留文件，关闭退出码为 0，6 个制品复核一致。

| 本地部署 | 创建代码匹配 | 运行时代码匹配 |
|---|---|---|
| Fe 26.0.0-alpha.12 单文件、多文件 | match | match |
| Solidity 0.8.26 多段 auxdata | exact_match | exact_match |
| Yul 0.8.26 | match | match |
| Vyper 0.4.3 | exact_match | match |

**仍待确认**　[九个历史 Vyper 版本](impact.md#后续范围与审核决定)缺少独立可信摘要，原有 13 项仍在入口返回 400。其余 13 项失败为外部浏览器 11、实时链 1、数据库冲突断言 1。生产版本覆盖、真实 Conflux 业务、同身份进程隔离、ADR-0006 的出站风险及偶发中断仍需复核。测试镜像与测试清单仅用于本地验收。

## 审核 B 时的变更与回归

| 提交 | 结果 |
|---|---|
| `02cd58b1` | [匹配调用](../../services/workers/Verification.ts#L593)传入语言、地址。构建恢复，独立 Worker 从 4/10 到 9/10 |
| `ae78a5a5` | [源码获取](../../services/validation/SolidityMetadataContract.ts#L204)仅对配置网关使用可信选项，限制 CID 并保留哈希校验。模拟网关取回和缺失用例均通过，Worker 10/10 |
| `f18cd579` | [输入校验](../../services/compiler/inputs.ts)拒绝不规范的 Fe 文件集合和错误版本。入口测试从 8 通过、5 失败到 13 全通过 |
| `f0fbd5a1` | [初始化](../../services/verification/VerificationService.ts#L98)仅读部署清单。[入口](../../routes/api/middlewares.ts#L240)拒绝未支持版本，适配器按[清单](../../services/compiler/manifest.ts)逐次校验文件。5 项[策略测试](../../test/unit/compilerPolicy.spec.ts)通过 |
| `4607805c` | [Compose](../../docker-compose.yaml)固定路径并挂载四个只读仓库和清单。[预置步骤](../../README.md#preinstall-trusted-compilers) |
| `b563d635` | [Fe 独立测试](../../test/security/fe-workspace.cjs)的 4 个子用例通过 |

沿用[基线环境](baseline.md)，测试禁止外网。两份副本的业务与测试文件逐字节对照 `b563d635`。一份按基线禁用安装脚本，另一份离线执行完整安装。均使用一次性 MySQL 和本地 Hardhat。回归使用 28 个 solc-js 和 1 个 Fe ARM64，测试清单 SHA-256 为 `ac0d44b6c3ad07e5cc686ea35ce94221aab24473abf06bf78347dd1c189177a3`。

| 版本 | npm test 通过 / 失败 | 说明 |
|---|---:|---|
| `20db8ed5` | 144 / 34 | 升级前 |
| `2bbdcbd2` | 81 / 97 | 构建失败后的诊断结果 |
| `ae78a5a5` | 144 / 34 | 原有断言，失败名与基线完全一致 |
| `b563d635` | 164 / 26 | 原有 178 项全部注册，新增 12 项全通过。原有 7 个 Worker 用例恢复，1 个初始化用例改验仅读清单 |

`npm run test:unit` 同样执行 190 项，失败名称完全相同。仅单元目录为 54 通过、1 失败。保留与基线相同的测试占位配置，否则 dry-run 会漏掉浏览器接口用例。全量 26 项失败为实时链 1、外部浏览器接口 11、数据库冲突断言 1、Vyper 13。**Vyper 失败阶段改变**，当前平台和清单不支持这些制品，入口全部返回 400，未达到预期 202。不能据此确认 Vyper 兼容性。

## 审核 B 时的 T06 分类告警与人工维护

`ca5932c4` 在断网 Linux ARM64 副本上使用 Node 22.22.0、一次性 MySQL 和本地 Hardhat。沿用上轮清单，复核 29 份制品摘要一致。

- **AC13 通过**　27 项定向测试全部通过，含 7 项[告警测试](../../test/unit/compilerAlerts.spec.ts)。真实 Piscina 线程与主线程共享去重结果。渠道使用替身，未发送真实通知，未验证外部送达。补装与回退见[维护手册](operations.md)。
- **全量回归仍未通过**　`npm test` 共 197 项，171 通过、26 失败。21 个文件覆盖上轮全部 190 项及新增 7 项。失败名称与 `b563d635` 完全一致，13 项 Vyper 仍在入口返回 400。
- 离线安装、构建、tsc 通过。ESLint 维持 4 个警告，局部 Prettier 检查通过。另跑 Fe 工作目录测试，4 个子用例通过。下列缺口仍保留。

## 审核 B 时的安全证据

| 条件 | 结果与限制 |
|---|---|
| SEC-01 | npm ci 安装 916 个包，npm ls --all 通过。实际版本 1.4.2 / 1.4.1 / 3.8.3，锁摘要同 T02。保留 Node 引擎警告 |
| SEC-02、03、05 | 两次并发编译使用不同临时目录，相同路径产出不同合约。记录每次两份源文件和固定清单的写入，外层标记不变。非法集合在创建目录前被拒绝 |
| SEC-04 | Fe 只接收内联文本，拒绝链接字段。测试仓库的链接文件即使目标摘要匹配也被拒绝。未证明同身份进程并发改变源目录时的安全性 |
| SEC-06、08、09 | 未列入清单、摘要错误、文件缺失均在上游调用前拒绝。专用副本内容不变，fetch 替身未调用。原生自检失败的联网分支另见 ADR-0006 |
| SEC-07、11 | 29 个测试制品复核一致。解析 Compose 配置后，在同版 Node 测试容器以 UID 0 验证四个目录的新增、覆盖、改名、删除均返回 EROFS，清单拒绝写打开。部署时不得原地更新宿主快照 |
| SEC-10 | Fe 成功、语法错误、上游 1 ms 超时后仅保留外部标记。强制取消未验收 |

## 审核 B 时的业务验收与恢复前提

- **AC01、02、07**　构建、tsc 和依赖树通过。ESLint 维持 4 个警告，Prettier 仍报告基线相同的 69 个文件，整体 lint 未通过。按名称无新增失败。
- **AC04、06**　真实 Fe 单文件、多文件及现有 Yul、Solidity 库合约用例通过。另在 Linux AMD64 模拟环境用 Node 22.22.0 slim 验证 solc 0.8.26 原生进程与强制 JS 编译 Storage.sol，创建和运行字节码分别为 351、323 字节，逐字节一致。AMD64 对照仅覆盖编译。
- **AC03、05、08、09**　尚需独立可信的 Vyper 发布摘要、完整生产版本清单、目标平台全链验证与取消清理。未接入真实 Core Space、eSpace、跨链或外部 API。只读挂载是必需条件。
- **AC10**　AMD64 Dockerfile 静态检查无警告。ARM64 临时副本以 479 个生产依赖启动，回环访问 `/health` 和 `/chains` 均为 200，正常关闭。Docker 剩余 2.5 GB，前次完整基础镜像拉取曾耗尽空间，本次未构建最终镜像。需在有足够空间的 AMD64 构建环境复测。
- **AC11、12**　待人工审查版本覆盖。上线前另行核验可信快照来源、挂载与凭据处置，复核隔离和剩余网络风险。回退只使用经过同等审核的镜像与配套只读制品，禁止复用历史缓存。
