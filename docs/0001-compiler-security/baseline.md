# T01 · 升级前基线

源码为 `20db8ed5751c759a2504321768cc4865d6688bde` 的独立 Git 导出。比较方法见[验收方法](acceptance.md)。这里只记录仓库基线，不代表历史生产版本。

## 可复核环境

- Linux ARM64，`node:22.22.0-trixie`，npm 10.9.4，MySQL 8.0.46。测试使用隔离的回环网络、一次性数据库和本地 Hardhat。外部 API 仅提供测试占位值，无真实密钥。
- 使用官方 npm 源和锁定的 integrity 执行 `npm ci --ignore-scripts` 做构建与测试。另取空目录验证带安装脚本的 `npm ci --offline` 和 `npm ls --all`。离线 node-gyp 首次无法下载头文件，指定镜像内 `npm_config_nodedir=/usr/local` 后通过。
- 锁文件 SHA-256 为 `0c79ce9fb6bda429327fa1cf218c0a9a1def5f3b20b1435e1e68d330b353040b`。安装 929 个包。解析到 compilers 1.1.4、compilers-types 1.3.0、lib-sourcify 3.6.0。
- [Fe 26.0.0-alpha.12](https://github.com/argotorg/fe/releases/tag/v26.0.0-alpha.12) Linux ARM64 官方附件校验通过，SHA-256 为 `c438c7b74446dbff14ba4993ff844a6767b3b6d14af9e33ae924ebe5f510092d`。Solidity 使用[官方清单](https://binaries.soliditylang.org/bin/list.json)核验的 solc-js。每次给测试独立副本。
- 共核验 2 个 Fe、28 个 solc-js、19 个原生 solc 文件。按相对路径排序，逐行写入小写 SHA-256、两个空格、相对路径、LF 的清单摘要为 `4eeba328df0f2025399f4ad7156b58591bfdd34af784de2072c28eb01037df09`。制品准备不代表全部执行。

## 实测

| 检查 | 结果 |
|---|---|
| build、lint:tsc、npm ls --all | 通过 |
| lint | Prettier 报告 69 个文件，与业务变更分开处理 |
| lint:eslint | 0 错误、4 警告 |
| npm run test:unit | 全局配置也加载集成用例，144 通过、34 失败，包含 Fe 单文件及多文件、Solidity JSON、metadata 和 Yul 成功用例 |
| 仅单元目录 | 34 通过、9 失败 |
| 仅 verificationWorker，独立新缓存 | 10 通过、0 失败 |

仅单元目录使用 `mocha --no-config --require ts-node/register --timeout 120000 --exit "test/unit/**/*.spec.ts"`。单独验证 Worker 时改为 `test/unit/verificationWorker.spec.ts`。初始化测试会删除编译缓存，断网后不能补装，因此保留两种结果。

## 缺口

- 混合套件中 34 项失败分布为实时链 1、外部浏览器接口 11、Vyper 13、数据库断言 1、初始化及 Worker 8。分类按测试名，不能据此认定全部由环境造成。
- Docker 存储不足导致 Linux AMD64 镜像拉取失败。ARM64 上未验证原生 solc。9 个 Vyper 历史版本的 GitHub 发行附件没有可用摘要，未执行。需要独立可信校验来源及受支持的运行平台。
- `npm test` 首轮退出 137，改用独立宿主临时缓存、顺序重跑。完整重跑 144 项通过、34 项失败，结果见[审核 A](impact.md)。外部网络和生产服务不在测试范围内。
