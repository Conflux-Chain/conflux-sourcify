# S04 · 实施计划

[规格](spec.md) · [设计](design.md) · [验收](acceptance.md) · [ADR](../decisions.md)

基线 `20db8ed5751c759a2504321768cc4865d6688bde`。在同一 Draft PR 按任务提交，英文标题，每个提交可独立审查。审核 A、B 已批准。当前处于[补充验收](review.md#补充验收)，关键项仍缺测，保持 Draft。

## 第一阶段 · 依赖升级评估

- [x] **T01 基线**（[实测与缺口](baseline.md)）　从基线导出独立副本，固定 Node 22、npm、MySQL、编译器来源及摘要。按[验收流程](acceptance.md)记录安装、构建、检查和测试。区分历史失败与缺测。对应 AC01、02、04–08。
- [x] **T02 依赖**（[影响报告](impact.md)）　仅改 `package.json` 和 `package-lock.json`，精确锁定 ADR-0002 的组合。用相同环境重跑，比较传递依赖、用例名、错误和预装成本。影响报告独立提交。对应 AC01、02、07、11、12。

**审核 A 已批准**　依据[影响报告](impact.md)进入第二阶段。沿用 Node 22、原验证架构和上游固定版本。

## 第二阶段 · 适配与回归

- [x] **T03 最小适配**　已提交接口适配、输入校验、清单核验和只读挂载。按 ADR-0006 暂缓离线补丁。首批支持范围见 T07。对应 AC03、09、11。
- [ ] **T04 安全回归（部分通过）**　执行 SEC-01 至 SEC-11，记录独立的目录、权限与摘要证据，永久保留无害测试。对应 AC03、09。
- [ ] **T05 业务回归（部分通过）**　重复全套检查，确认真实多语言编译、重编译和结果回读，构建最终镜像并隔离冒烟。按 AC01 至 AC12 汇总差异和恢复清单。
- [x] **T06 分类告警与人工维护**　按 ADR-0007 复用现有渠道、统一去重，补充[人工维护手册](operations.md)。对应 AC13。不开发自动安装模块。

**审核 B 已批准**　审核版本 `e16e00fa`，继续 T04、T05。保留未通过和未验证项。合并、部署和生产恢复均需另行授权。

## 第三阶段 · 补充验收

- [x] **T04**　覆盖服务关闭时中断 Fe 编译，验证目录回收与外部标记不变。
- [x] **T05**　补测 AMD64 原生与 JS、Fe 和 Vyper 0.4.3。构建服务镜像并执行断网冒烟。
- [ ] **T04、T05 剩余项**　隔离回归结果见[补充记录](review.md#t07)。生产制品审批、原生 AMD64 复测与真实业务验证尚未完成。跟进复测中断项及未验证的隔离条件，复核审核 B 后的增量变更。

## T07

**编译器清单与快照已实施，待人工复核。** 见 [ADR-0009、0010](../decisions.md)、[设计](design.md#t07)和[验收](acceptance.md#t07)。沿用本 Draft PR，各项独立提交，配套测试随实现提交。

- [x] **T07.1 清单管理**　实现查询、添加和离线撤销。固定来源、完整版本和摘要。覆盖重复键、摘要变化及拒绝未审核例外。对应 AC14。
- [x] **T07.2 历史兼容**　按 ADR-0011 排除缺少运行时代码的构建，保留七位 commit 拒绝测试。对应 AC17。
- [x] **T07.3 首批清单**　逐项复核候选范围，历史摘要例外逐项独立审核。提交清单与来源规则，逐项审批记录内部留存，不提交二进制。对应 AC14、17。
- [x] **T07.4 宿主机预装**　实现首次、增量、全新安装和只读检查。测试独立复制、下载失败、空间不足和完整性失败。对应 AC15。
- [x] **T07.5 手工部署**　适配五个只读挂载的宿主路径。在隔离环境按[运维手册](operations.md#t09)演练快照安装、切换、撤销和回退。对应 AC15、16。
- [x] **T07.6 复测**　按历史完整版本集合和扩展候选逐项验收，再在目标镜像重跑 T04、T05。记录剩余失败及缺测。对应 AC17 和原有验收条件。

方案确认不授予制品信任或生产发布权限。验收通过前保持 Draft。

## T08

- [x] **T08.1 支持范围**　七个新增 Vyper 制品已获正式支持授权并写入清单，见 [ADR-0014](../decisions.md#adr-0014)。
- [x] **T08.2 浏览器导入**　修正两种 API 响应格式，用本地合约验证导入和回读。Vyper 按已审核清单映射版本。
- [x] **T08.3 存储冲突**　分别验证真实 MySQL 更新和零行写入时的错误及回滚。
- [x] **T08.4 离线回归**　默认套件覆盖全部离线用例。保留实时 RPC 的独立命令。
- [x] **T08.5 模拟验收**　按确认的替代方案在当前机器模拟 AMD64。原生硬件兼容性仍需部署前核实。
- [x] **T08.6 证据归档**　见[复核记录](review.md#t08)。由维护者决定是否验收。

## T09

**单一编译器管理命令实施计划** · 已实施，待人工复核。见[规格](spec.md#t09)、[设计](design.md#t09)、[决策](../decisions.md#adr-0016--编译器快照管理)和[验收](acceptance.md#t09)。

**目标**　首次安装和日常更新各用一条命令。普通失败保留已核验进度，选定成功后由部署人员手工重建服务。

**架构与约束**　Linux AMD64、Python 3 标准库、Git、curl、Compose v2。单文件 `scripts/compiler` 负责解析命令、清单、下载、快照和本地配置。不增加依赖、后台服务、Docker 控制权限或旧命令包装。Git 清单保持唯一授权来源。

**执行**　按审核选择使用 Superpowers 的 executing-plans 或 subagent-driven-development。每项先运行新增测试确认失败，再实施并重跑。统一命令为 `python3 -B -m unittest discover -s test/snapshots`。每项只提交对应文件，保持同一 Draft PR。

**复核重点**　短版本对应多个构建、仓库内链接或受跟踪路径、中途损坏的暂存文件、终端环境覆盖配置、回退目标含已撤销版本。

### Task 1: T09.1 · 单入口与清单（AC21）

- [x] 在 `test/snapshots/test_manifest.py`、`test_install.py` 改用单一加载器。新增 `test_cli.py`，确认新命令缺失时失败。断言帮助列出八个子命令，旧路径不存在。
- [x] 将 `scripts/update-compiler-manifest`、`scripts/install-compiler-snapshot`、`scripts/compiler_manifest.py` 合并到 `scripts/compiler` 并删除原文件。`main(argv)` 分派命令，`resolve_version(language, version, entries)` 仅返回唯一完整版本。
- [x] 验证 check 不写入、add 只接受官方摘要、revoke 离线移除同版本两种模式。歧义时列出候选且清单原文不变。提交 `refactor(compilers): consolidate management into one CLI`。

### Task 2: T09.2 · 存储和续装（AC18、AC19）

- [x] 在 `test/snapshots/test_install.py` 增加默认目录、外部目录、路径冲突和故障测试。模拟第 240 项失败，断言四次尝试后退出，重跑只下载 6 项。
- [x] 在 `scripts/compiler` 实现 `resolve_store(root, config)`、`download_verified(key, digest, target)` 和 `stage(store, commit, data, previous, fresh)`。仅允许根目录的 exec-compilers 或专用外部目录。使用排他锁、按清单摘要区分暂存、单文件校验后改名及整体验证。
- [x] 更新 `.gitignore` 和 `.dockerignore`。验证链接、跟踪冲突、并发、清单变化、半文件、篡改、磁盘不足和 404。超时、429、5xx 按 1、2、4 秒退避，限制 Retry-After。显式 --fresh 不复用。提交 `feat(compilers): resume verified downloads safely`。

### Task 3: T09.3 · 选择与回退（AC19、AC20）

- [x] 在 `test/snapshots/test_cli.py` 用临时检出验证首次选择、重复运行、旧部署迁移、配置写入失败、重复变量及终端覆盖。失败时旧配置须逐字节不变。
- [x] 在 `scripts/compiler` 让 install 和 update 共用 `sync`。用 `select_snapshot` 原子更新 .env 中的 COMPILER_SNAPSHOT 和 COMPILER_PREVIOUS_SNAPSHOT。保持无关配置及权限，拒绝覆盖并发修改，禁止输出凭据。
- [x] 验证 status 和 verify 只读。rollback 复查旧快照和最新清单，拒绝撤销项及摘要变化。重复同步不覆盖回退记录，不自动重启。提交 `feat(compilers): select and roll back verified snapshots`。

### Task 4: T09.4 · 运维与隔离验收（AC18–AC21）

- [x] 按[验收步骤](acceptance.md#t09)在临时检出验证故障恢复、默认及外部目录、Git 状态、Docker 构建排除项和五个只读挂载。确认重建前旧服务保持运行，重建后验证并回读。
- [x] 更新 `README.md`、`compilers/README.md` 和本目录 `operations.md`，只保留新命令及迁移说明。核对每条操作与 CLI 帮助一致。
- [x] 在 `review.md` 记录测试结果和限制，核对清单摘要不变、提交范围及远端 Draft 状态。提交 `docs(compilers): publish the single-command runbook and acceptance results`。不合并、不部署。

## T10

- [x] T10.1–2 在[运维手册](operations.md#首次部署)和 README 补齐全新部署、污染环境隔离、验收和失败恢复。
- [x] T10.3 从模板移除旧编译目录赋值，说明存储与选择的职责。
- [x] T10.4 使用配置端口的 HTTP 存活检查。
- [x] T10.5 无缓存构建应用层，隔离启动两个服务并核对镜像与挂载。见[验收记录](review.md#t10)。
