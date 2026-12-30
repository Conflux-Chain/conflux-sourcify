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
4. 审核 A 确认支持清单、历史版本缺口、缺失版本的 API 与任务错误契约，以及预装和初始化的改造边界。不得静默缩减支持范围。

服务为每个 Piscina 池创建私有临时根目录，只向该池设置临时目录环境变量。编译器照常为每次编译创建和删除子目录。重复调用 [close()](../../services/verification/VerificationService.ts#L103) 共用一次关闭操作，主线程等待线程退出后回收本池目录。限制见 [ADR-0008](../decisions.md)。

## 告警与维护

[清单与文件检查](../../services/compiler/manifest.ts)只上报分类及版本或制品标识。Worker 通过 Piscina 消息把事件交给主进程，与 API 共用[同一组计数和去重状态](../../services/compiler/alerts.ts)。主进程按渠道 ID 调用已有通知管理器，不等待通知完成。只在部署侧[人工维护快照](operations.md)。

## 验证与回退

测试使用独立数据库、本地链、临时仓库和无害文件。保持两次测试的环境一致。详见[验收方法](acceptance.md)。

升级不兼容时停止扩大变更，可在测试副本恢复基线锁文件重测。生产恢复必须另行核验镜像、仓库来源、权限和剩余网络风险，不得复用未经核验的历史缓存。
