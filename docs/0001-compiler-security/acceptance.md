# S04 · 验收方法

[验收标准](spec.md) · [任务状态](plan.md)

## 对照流程

1. 两份干净源码使用同一 Node 22、npm、平台和可信编译器集合。记录 Git 版本、锁文件摘要、配置和制品摘要。禁止生产配置、现场样本及真实业务凭据。
2. 每组使用可销毁的独立 MySQL 和本地 Hardhat。先验证连接目标与测试账号权限。[ServerFixture](../../test/helpers/ServerFixture.ts) 会[清空多张表](../../test/helpers/helpers.ts)。T01、T02 的旧初始化用例会删除缓存，只能使用可销毁副本。T03 起挂载四个只读仓库与独立清单。
3. 分别运行 `npm ci`、`npm ls --all`、`npm run build`、`npm run lint`、`npm run test:unit`、`npm test`。记录附加参数。lint 若提前退出，分别跑 ESLint 和 tsc。
4. 核对 [Mocha 全局匹配](../../.mocharc.json) 和实际套件。基线有 8 个单元、11 个集成测试文件。按完整用例名对比，重复发现的套件不累计。区分失败、跳过、未注册、未执行、模拟和真实编译。
5. 最终在目标架构镜像重跑关键流程。只提交脱敏摘要，记录每项预期、结果、限制和复测版本。

## 安全验收 · T04

按 [README](../../README.md#preinstall-trusted-compilers) 预置可信测试制品。在断网容器中完成构建，设置 FE_REPO 和 COMPILER_MANIFEST，另运行 `node --test test/security/fe-workspace.cjs`。使用空白任务目录、无害标记文件和专用编译器副本。每次核对返回状态、目录快照和制品摘要。

| ID | 场景与断言 |
|---|---|
| SEC-01 | 干净安装后实际运行包与 ADR-0002 一致 |
| SEC-02 | 正常多文件编译只写本次工作目录，外部标记保持不变 |
| SEC-03 | 文件集合含非法路径时整批拒绝，无部分落盘 |
| SEC-04 | 用户文件中的符号链接被拒绝，链接目标不受影响 |
| SEC-05 | 并发同名源文件各自产生预期结果，互不可见 |
| SEC-06 | 不支持的版本被拒绝，无编译进程启动 |
| SEC-07 | 正常和失败请求前后编译器清单与摘要一致 |
| SEC-08 | 专用副本摘要不匹配时拒绝启动，记录失败原因 |
| SEC-09 | 受支持制品缺失时安全失败，不下载、不替换 |
| SEC-10 | 成功、异常、超时及取消后仅清理所属任务 |
| SEC-11 | 以实际验证身份确认四类仓库只读，不能新增、替换或删除测试标记 |

SEC-10 的[关闭用例](../../test/security/fe-workspace.cjs#L114)在真实 Worker 内写完 Fe 项目文件后暂停，重复调用服务关闭。要求任务被拒绝，私有目录消失，外部标记不变。该用例不覆盖整个进程被强杀。

## 业务验收 · T05

| 范围 | 必须核对 |
|---|---|
| Fe、Vyper | 单文件、多文件、历史版本、构造参数、存储布局 |
| Solidity、Yul | 原生与 JS、重新编译、库、不可变量、现有 Yul 用例 |
| API 和存储 | JSON、metadata、工厂合约、任务状态、错误响应、完整与部分匹配、MySQL 回读 |
| Conflux | Core Space、eSpace、跨链验证、创建交易，标注本地数据与真实运行边界 |

SEC 或关键业务缺测不得判为通过。恢复前另核对可信仓库重建、凭据处置、镜像和权限、隔离遗留风险及回退制品。本轮不执行恢复。

Linux AMD64 补测使用 Vyper `0.4.3+commit.bff19ea2`。校验[官方附件](https://github.com/vyperlang/vyper/releases/tag/v0.4.3)并按[维护手册](operations.md)预置。构建后在断网副本绑定一次性 MySQL，执行 `./node_modules/.bin/mocha --no-config --timeout 90000 --exit test/security/vyper-verification.cjs`。该测试会重置数据库。检查本地部署、验证任务、精确匹配和回读。独立统计，保留原有历史用例。

## 告警验收 · T06

在无外网且无真实凭据的测试副本构建后，执行 `./node_modules/.bin/mocha --no-config --require ts-node/register --timeout 60000 --exit test/unit/compilerAlerts.spec.ts`。使用[模拟渠道和真实线程](../../test/unit/compilerAlerts.spec.ts)验证 AC13。

- 非法版本无通知。合法未登记版本在窗口结束后才汇总，保留至多 20 个标识及超额请求数。
- 缺失、摘要错误和文件类型或权限异常分别通知。同一故障跨 Worker 和主线程去重，窗口届满后允许再次通知。
- 未配置渠道时不外发。通知发送失败时仍返回原检查错误。不得用生产渠道验证。
