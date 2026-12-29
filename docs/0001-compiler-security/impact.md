# S04 · 审核 A 的依赖升级评估

**暂停在 T02。候选构建失败，禁止合并或部署。** 推荐先批准库调用适配与复测，再依据剩余问题决定改动范围。尚未修改业务代码，也未执行 T04 安全验收。

[基线](baseline.md) · [设计](design.md) · [验收要求](acceptance.md) · [计划](plan.md)

## 实际改动

比较 `20db8ed5` 与 `2bbdcbd2`。后者的依赖提交只改了两个文件，根清单的 29 个运行依赖和 27 个开发依赖数量不变。候选锁文件 SHA-256 为 `4ab35990b2a109f58b63ada595c46542e944bc08a7d0f785084de914736eecd1`。

| 检查 | 基线 | 候选 |
|---|---|---|
| compilers / compilers-types / lib-sourcify | 1.1.4 / 1.3.0 / 3.6.0 | 1.4.2 / 1.4.1 / 3.8.3 |
| 锁文件安装路径，排除根包 | 950 | 937，新增 4、移除 17、20 处版本变化 |
| Linux ARM64 安装包数 | 929 | 916 |
| npm ci 与 npm ls --all | 通过 | 通过，有引擎警告 |
| build、lint:tsc | 通过 | 同一处 TS2554 |
| lint / lint:eslint | 69 个格式问题文件，4 条 ESLint 警告 | 数量相同，lint 仍失败 |

锁文件同时解析出 bytecode-utils 1.7.3、ethers 6.17.0 和 solc 0.8.38。新制品使用官方 npm URL 和 integrity，保留既有未变更条目的来源。compilers、lib-sourcify 和 bytecode-utils 声明 Node 26.10.0。Node 22.22.0 默认配置可以安装，仍需核实严格引擎策略和目标平台运行结果。

## 回归对照

沿用[基线环境和安装参数](baseline.md)。Mocha dry-run 按文件路径和完整测试名核对，两组各 19 个文件、178 个唯一用例，清单一致。候选 TypeScript 构建失败后仍生成了 JS，运行结果只用于诊断。两组另用开启安装脚本的离线 npm ci 副本重新构建，基线通过，候选仍报同一处 TS2554。

| 命令 / 选择范围 | 基线通过 / 失败 | 候选通过 / 失败 |
|---|---:|---:|
| npm test | 144 / 34 | 81 / 97 |
| npm run test:unit（包含集成用例） | 144 / 34 | 81 / 97 |
| 仅单元目录 | 34 / 9 | 34 / 9 |
| 独立运行 verificationWorker，使用新缓存 | 10 / 0 | 4 / 6 |

[逐例对照 TSV](regression.tsv) 仅记录完整的 npm test。按文件和 Mocha 完整名称匹配失败项，确认通过数与清单剩余数量一致。两组 test:unit 的失败用例分别与各自 npm test 完全相同，不重复统计。首轮部分测试退出 137，日志出现存储空间不足。下表依据临时缓存移至独立目录后的完整重跑。

原有 34 项失败全部保留，新增 63 项。按用例归属分组，不能直接等同于独立缺陷数。

| 集成测试 | 用例数 | 新增失败 |
|---|---:|---:|
| 验证向量 | 36 | 24 |
| 合约详情 | 34 | 22 |
| JSON / metadata 验证 | 36 | 10 |
| 按链列表 / 全链查询 | 6 | 4 |
| Factory / 任务查询 | 6 | 3 |

单元目录的 9 个失败名称相同。清空缓存后无法离线补装会掩盖 Worker 差异，所以保留独立复测结果。测试命令均在隔离环境运行，未放开外部网络。

## 兼容性结论

1. **已确认的接口变化。** [Verification.ts](../../services/workers/Verification.ts#L593) 调用 `extractCallProtectionTransformation` 时传入两个字节码参数。3.8.3 的 `build/main/Verification/Transformations.d.ts` 第 31 行要求再传入语言和合约地址。当前仓库只有一处直接调用。[上游](https://github.com/argotorg/sourcify/blob/a103afb226bf2f65ac5f67b65479660339d1b92e/packages/lib-sourcify/src/Verification/Verification.ts#L652-L657) 已配套调整。
2. **可观察影响。** 候选的两个 Fe 用例都完成编译，在后续匹配中出现地址缺失相关错误，验证断言失败。独立 Worker 的 6 个失败中，5 个伴随匹配异常，另一个 IPFS 用例返回 `missing_source`。全量日志记录到 86 次地址相关匹配异常，同一用例可能触发多次。其余失败待适配后复测归类。
3. **建议 T03 首项。** 先用已有的语言与合约地址适配该调用，重跑构建、库合约、普通合约、Fe 与独立 Worker 用例。保留原有断言，单独核对 IPFS 测试数据及兼容性。当前只能确定至少一处适配，无法据此估算全部修复量。

## 后续范围与审核决定

| 事项 | 观察与建议 |
|---|---|
| 上游修复 | [#2933](https://github.com/argotorg/sourcify/pull/2933)、[#2920](https://github.com/argotorg/sourcify/pull/2920)、[#3074](https://github.com/argotorg/sourcify/pull/3074) 已进入候选发行线。上游 API 改动不会随 npm 安装同步。本地校验、链接隔离和文件保护留待 SEC 验收。 |
| 预置清单 | 测试优先覆盖 Fe 26.0.0-alpha.12、Solidity 测试向量及 Yul，分别维护 Linux AMD64 原生、JS 与测试 ARM64 制品。Vyper 0.1.0-beta.16、0.2.0、0.3.3、0.3.4、0.3.8、0.3.10、0.4.0、0.4.1b1、0.4.1 待补可信摘要。测试集合不能替代生产支持清单。 |
| 预装成本 | 至少涉及可信清单及准备流程、[四个挂载](../../docker-compose.yaml#L12)、[初始化](../../services/verification/VerificationService.ts#L92)与缺失版本行为。建议不支持的版本在入口拒绝，清单内文件缺失或摘要异常时任务失败，不回退到未核验制品。若需新增服务，另行评审。 |
| 未验收 | 原生 solc、Vyper、真实外部依赖、Core Space、eSpace、跨链、目标镜像、SEC-01 至 SEC-11 的整体验收均未完成。恢复生产仍需单独审查执行隔离和网络风险。 |

审核 A 需确认是否批准 T03 的最小适配、预置支持范围与错误行为。T04、T05 按[计划](plan.md)在授权后执行。保持 Draft。
