# 编译器快照运维 · Linux AMD64

**固定摘要例外见 [ADR-0012](../decisions.md#adr-0012) 和 [ADR-0014](../decisions.md#adr-0014)。** 部署人员在项目根目录手工执行命令。安装不会切换服务。发布另需审批。

## T09

以下命令均在项目根目录执行。准备 Git、Python 3、curl、Docker Compose v2 和服务所需的本地 `.env`。部署机使用获批提交，安装前确认工作区干净。

| 我要做什么 | 执行命令 | 接下来 |
|---|---|---|
| 首次下载 | `./scripts/compiler install` | 成功后人工启用 |
| 同步已审核版本 | `./scripts/compiler update` | 有变更才重建服务 |
| 查看所选快照和下载进度 | `./scripts/compiler status` | 不改变配置 |
| 复核所选快照 | `./scripts/compiler verify` | 失败时停止发布 |
| 查询上游新版本 | `./scripts/compiler check` | 不改清单，不下载二进制 |
| 添加或撤销 | `./scripts/compiler add` 或 `revoke`，后接语言和版本 | 在开发分支修改清单，提交审核 |
| 事故后全新下载 | `./scripts/compiler update --fresh` | 不复用旧文件，成功后人工启用 |
| 选回上一快照 | `./scripts/compiler rollback` | 核对目标后人工启用 |

使用部署账号管理目录和配置。路径使用绝对路径，只含英文字母、数字、斜杠、点、下划线和短横线。配置每行一项，不加引号。不要并行编辑。不要用其他环境文件覆盖选择。

### 首次安装

```bash
./scripts/compiler install
```

默认自动创建项目根目录的 `exec-compilers/`。每份完整快照约 3.2 GiB，更新前预留一份完整副本的空间。无需手工建目录、复制路径或设置 `COMPILER_SNAPSHOT`。成功时显示制品数量、清单摘要和选定路径。首次安装失败时不要启动服务。

**部署会清空项目目录时**，先在本地 `.env` 中配置一次外部路径，例如 `COMPILER_STORE=/srv/verification-compilers`。保留该目录和本地配置。不要对默认存储所在的检出执行 `git clean -fdx`，该命令会删除被忽略的制品和配置。

### 从旧脚本迁移

记录当前容器的五个挂载。沿用原外部存储目录时，将其绝对路径写入 `.env` 的 `COMPILER_STORE`，并将已核实的在用快照绝对路径写入 `COMPILER_SNAPSHOT`。清除当前终端的同名覆盖后核验。

```bash
unset COMPILER_STORE COMPILER_SNAPSHOT COMPILER_PREVIOUS_SNAPSHOT
unset COMPOSE_ENV_FILES COMPOSE_DISABLE_ENV_FILE
./scripts/compiler verify
./scripts/compiler status
```

核验失败先查明原因。不要按目录时间猜测在用快照。迁移后由工具维护选择记录。

### 日常更新或下载中断

```bash
./scripts/compiler update
```

使用当前获批 HEAD。需要核对指定提交时，用 `./scripts/compiler update --commit "$REVIEWED_SHA"` 代替上面的命令。已有相同快照且校验通过时无需重建。

- 网络中断、429、5xx 最多重试三次。仍失败时先恢复网络，再重跑原命令。首次安装重跑 `install`。普通模式会复核已完成的文件，只补缺失项。
- 404 时核对版本和官方附件。空间不足时先扩容。提示已有任务运行时等待结束。不要删除暂存文件或在用快照。
- 摘要不符、异常链接或权限错误时停止发布，保留现场。不要手工改摘要或把半成品移入正式目录。
- 配置写入失败时检查 `.env` 权限、重复项和终端变量。纠正后重跑。禁止将暂存目录交给 Compose。

### 收到缺少版本的告警

在开发分支确认语言和版本。以下以 Vyper 为例，版本号换成告警中的实际版本。

```bash
./scripts/compiler check
./scripts/compiler add vyper 0.4.3
git diff -- compilers/linux-amd64/compiler-manifest.sha256
```

有多个构建时按提示提供完整版本。缺少发布摘要时按例外流程复核。审核合并后在部署机检出获批提交，执行 `./scripts/compiler update` 并人工启用。验证通过后通知调用方重试。

### 撤销版本或应急重建

发现污染时先停用受影响范围并保全证据。来源失信时先阻断该来源。开发分支可离线撤销，以下版本仅为示例。

```bash
./scripts/compiler revoke fe 26.0.0-alpha.12
git diff -- compilers/linux-amd64/compiler-manifest.sha256
```

撤销只改 Git 清单，不会使在运行的服务立即停用该版本。Solidity 同一完整版本的两种模式一起撤销。审核合并后在部署机检出获批提交。

- 普通下架执行 `./scripts/compiler update`。
- 怀疑污染时确认保留条目均来自可信来源，再执行 `./scripts/compiler update --fresh`。每次全新重建都重新下载全部制品。成功后清空回退指针，旧快照仍保留。

人工启用后确认撤销版本被拒绝、保留版本可以验证，再恢复流量。

### 回退

```bash
./scripts/compiler status
./scripts/compiler rollback
```

保留最新获批 HEAD。上一份选定快照可能从未运行，先对照发布记录。含撤销项、摘要变化或没有合格快照时停止。回退成功后使用配套镜像人工启用。

### 人工启用与确认

先确认选定路径和审批记录一致。先运行以下命令，核对五项来源与选定路径一致，且均为只读。

```bash
docker compose --env-file .env config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["verification"]["volumes"])'
```

下列命令只重建 verification，可能短暂中断服务。

```bash
./scripts/compiler verify &&
docker compose --env-file .env up -d --no-deps --force-recreate verification &&
docker compose --env-file .env ps verification &&
docker inspect --format '{{range .Mounts}}{{println .Source .Destination .RW}}{{end}}' "$(docker compose --env-file .env ps -q verification)"
```

任一步失败都会停止后续命令。确认服务健康，五个编译器挂载来自同一选定快照且 `RW` 均为 `false`。用已知合约验证并回读。记录提交号、镜像摘要及快照路径。重建失败时先确认实际运行状态，不要仅凭 `status` 判断发布成功。

## 启用通知

默认只写应用日志。要接收直接通知，在部署环境设置 `COMPILER_ALERT_CHANNELS=dingrobot`、`tgrobot` 或 `dingrobot,tgrobot`，同时启用[对应渠道](../../config/Config.ts#L276)并通过现有方式提供凭据。留空可关闭编译器直接通知。全局渠道开关 `DINGTALK_ENABLE` 和 `TELEGRAM_ENABLE` 按非空值判断，禁用时清空或移除。若另有日志转发，检查是否重复推送。

## 收到告警后

| 事件 | 级别 | 处理 |
|---|---|---|
| `Unlisted compiler requests` | 低 · info | 版本格式合法，但所需制品未登记。核实官方发布、平台、需求量和支持范围，再决定是否新增。请求次数不能证明版本真实存在 |
| `missing` | 中 · warn | 清单已登记但文件缺失。核对部署快照、挂载和发布记录。无法解释的缺失按完整性事件处理 |
| `digest`、`unsafe`、`manifest` | 高 · error | 摘要、文件类型、权限、读取或清单异常。暂停使用相关快照，保留原文件、清单、日志和部署记录，交由安全人员核查。禁止覆盖现场或按现有文件重算可信摘要 |

[告警模块](../../services/compiler/alerts.ts)按进程汇总 API 和 Worker 事件。首次未登记需求触发 10 分钟窗口，到期列出前 20 个不同标识及各自次数，其余仅计请求总数。超过 96 字符的版本合并为 `long-version`。非法版本不告警。文件与清单故障首次立即通知，之后 10 分钟内同平台、同制品、同原因去重。

通知异步发送，无持久队列。各副本独立计数，重启会丢失窗口状态。启动失败时通知可能来不及送达。排查时检查启动日志、渠道初始化和投递失败日志。
