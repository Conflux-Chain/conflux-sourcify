# S04 · 技术设计

[规格](spec.md) · [选项与取舍](../decisions.md) · [计划](plan.md)

## 依赖与本地职责

| 边界 | 设计 | 兼容性检查 |
|---|---|---|
| API | 保留现有错误契约，按需同步上游 Server 校验 | JSON、metadata、查询及异步任务一致 |
| Worker 与 Compilation | 保留 [Worker](../../services/workers/verificationWorker.ts) 和[本地编译模型](../../services/compilation/) | 类型、版本规范化、重复编译、匹配结果 |
| [编译器适配器](../../services/compiler/) | 沿用 compile 接口，优先复用发行包 | Fe、Vyper、solc、solc-js 输出和错误语义 |
| 存储 | 维持现有 MySQL 结构 | metadata、布局、字节码、API 回读 |

核对上游 [Fe 工作目录限制](https://github.com/argotorg/sourcify/pull/2933)、[Solidity 工作目录隔离](https://github.com/argotorg/sourcify/pull/2920)、[路径及版本校验](https://github.com/argotorg/sourcify/pull/3074)。包版本只能证明引入发行变更。本地 API 和 Compilation 以验收结果为准。

## 文件与仓库

1. 写入前验证全部输入。以每次调用的私有目录为边界，禁止跟随用户文件链接。成功、异常、取消和超时都清理该次任务的文件。
2. 部署准备阶段按类型、版本、平台、执行模式登记可信制品和独立验证的摘要。无法建立信任的版本暂不上架。
3. 运行期只读挂载四类仓库。缺失或摘要不符时不执行、不补装，返回可追踪的失败。原生和 JS 模式均须受同一策略约束。
4. T07 固定首批覆盖下限。缺少可信制品或验证样例时记录缺口，不得静默缩减支持范围。

服务为每个 Piscina 池创建私有临时根目录，只向该池设置临时目录环境变量。编译器照常为每次编译创建和删除子目录。重复调用 [close()](../../services/verification/VerificationService.ts#L103) 共用一次关闭操作，主线程等待线程退出后回收本池目录。限制见 [ADR-0008](../decisions.md)。

## 告警与维护

[清单与文件检查](../../services/compiler/manifest.ts)只上报分类及版本或制品标识。Worker 通过 Piscina 消息把事件交给主进程，与 API 共用[同一组计数和去重状态](../../services/compiler/alerts.ts)。主进程按渠道 ID 调用已有通知管理器，不等待通知完成。只在部署侧[人工维护快照](operations.md)。

## 验证与回退

测试使用独立数据库、本地链、临时仓库和无害文件。保持两次测试的环境一致。详见[验收方法](acceptance.md)。

升级不兼容时停止扩大变更，可在测试副本恢复基线锁文件重测。生产恢复必须另行核验镜像、仓库来源、权限和剩余网络风险，不得复用未经核验的历史缓存。

## T07

### 首批候选与验收下限

冻结内部需求基线，按语言和完整版本去重。以集合差核对缺失项，按执行模式统计制品数。将稳定扩展候选、缺证据的版本和仅供回归的版本分开记录。发布摘要、来源及例外证据随审核记录保留。生产目录、实际使用记录及逐项差异仅在内部核对。

- **Solidity**　按 [JS](https://binaries.soliditylang.org/bin/list.json) 和 [Native](https://binaries.soliditylang.org/linux-amd64/list.json) 索引的 `longVersion` 配对。检查 `releases` 和非预发布的 `builds`。仅有 JS 时直接用 JS。缺少匹配 JS 的 Native 暂缓。按 ADR-0011 排除缺少运行时代码的早期构建。
- **[Fe](https://github.com/argotorg/fe/releases) 和 [Vyper](https://github.com/vyperlang/vyper/releases)**　按官方仓库、完整标签、平台和附件名匹配。预发布版本须单独列明需求。历史例外逐项记录附件 ID、大小、取样时间、证据及审核人。默认拒绝无发布摘要的自动添加。

### 变更、安装和启用

1. `scripts/update-compiler-manifest` 从固定官方来源查询。检查模式只输出差异。添加或撤销仅修改 Git 工作区的 `compilers/linux-amd64/compiler-manifest.sha256`。沿用[服务格式](../../services/compiler/manifest.ts#L25)，按键排序。重复键或已有摘要变化时停止，不自动覆盖。撤销无需联网。
2. 部署人员对照审批记录核对 conflux-sourcify 提交，确认工作区干净后手工运行安装脚本。脚本默认从当前 `HEAD` 导出清单原文，可用 `--commit` 核对完整提交号。脚本逐字节核对部署副本。忽略未审批的候选输出。禁止从请求或告警读取下载地址。
3. `scripts/install-compiler-snapshot` 在业务目录外新建独立目录。首次或 `--fresh` 仅从可信来源按固定摘要获取。普通更新只从发布记录确认的在用可信快照复制相同键和摘要的普通文件。复制前重新计算摘要，异常时停止。无可信复用记录时不猜测目录。
4. 核验 `bin/`、`js/`、`fe/`、`vyper/` 和 `compiler-manifest.sha256`。检查路径各级无软链接、文件独立、集合完全相符、原生文件可执行及全部摘要一致。失败时不交付快照。只检查模式依据在用发布记录核验，不下载、不写入。
5. 发布获批后，部署人员将[五个只读挂载](../../docker-compose.yaml#L18)的宿主来源绑定到同一快照的实际绝对路径，保留容器内路径。使用配套镜像重建容器。验证成功后记录镜像摘要、快照路径、Git 提交和清单摘要。禁止按目录时间推断在用快照。回退须另查撤销记录。

## T08

[ADR-0013](../decisions.md#adr-0013--浏览器导入与离线回归) 规定浏览器版本解析及离线测试边界。导入 Vyper 时从只读清单解析唯一完整版本。编译前仍按平台查找制品并校验摘要。HTTP 模拟覆盖 Core Space 和兼容 Etherscan 的接口格式。成功路径使用本地 Hardhat 部署，保留真实 Worker、编译和数据库读写。单独运行实时链测试。
