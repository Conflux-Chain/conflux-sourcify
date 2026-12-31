# 编译器快照运维 · Linux AMD64

**固定摘要例外见 [ADR-0012](../decisions.md#adr-0012) 和 [ADR-0014](../decisions.md#adr-0014)。** 部署人员在项目根目录手工执行命令。安装不会切换服务。发布另需审批。

## 首次部署

**默认不用配置任何编译器路径。** 在可信的 Linux AMD64 主机准备 Git、Python 3.7+、curl、Docker 和 Compose v2 或更新版本。预留两份快照约 6.4 GiB，另留镜像和构建空间。准备可用的 MySQL 数据库和备份。服务启动时可能建表。每一步成功后再继续。

### 旧环境曾受污染时

1. 保持入口关闭。记录旧项目名、容器 ID、镜像 ID、挂载和日志，按事件流程保全证据。宿主机完整性未确认时换用可信主机。
2. 确认旧 verification 和 monitor 都已停用，不会自动重启。目录改名不会停止容器。不要在旧目录执行脚本或删除容器。
3. 若在原主机原路径重建，确认归档目标不存在，再将旧目录改名。示例以 /srv 为部署父目录，请替换为实际位置。禁止将旧目录用作构建上下文、编译器来源或回退目标。

```bash
cd /srv && test ! -e verification.old && test ! -L verification.old &&
mv -T verification verification.old
```

4. 新项目使用独立的 Compose 项目名，例如在新 `.env` 中写入 `COMPOSE_PROJECT_NAME=verification-clean`。核对终端没有同名覆盖。项目名只隔离容器名称等资源。两个服务仍使用宿主网络，检查端口占用和重复同步。构建前保全旧镜像，两个项目共用本机的 `verification:latest` 标签。

### 1. 准备代码和配置

以下以 /srv 下的全新目录为例。在可信来源取得获批提交号，检出并核对。不要复制旧环境的配置、依赖或构建产物。

```bash
git clone https://github.com/Conflux-Chain/conflux-sourcify.git /srv/verification
cd /srv/verification
git checkout --detach "${REVIEWED_SHA:?请先设置获批的完整项目提交号}"
git rev-parse HEAD
git status --short
install -m 600 .env-template .env
```

仅首次创建 `.env`。填写数据库地址、专用账号和密码，核对服务端口、RPC、代理及通知渠道。事故恢复时使用轮换后的凭据。不要把凭据放在命令行或提交到 Git。

### 2. 选择存储位置

**通常跳过这一步。** 默认存放在项目根目录的 `exec-compilers/`。如果发布时会删除整个检出目录，在首次安装前将 `COMPILER_STORE=/srv/verification-compilers` 写入本地 `.env`，并单独保留该配置。

| 变量 | 谁维护 | 改变什么 |
|---|---|---|
| `COMPILER_STORE` | 运维可选 | 指定宿主机存放全部快照和下载进度的根目录。外部目录须为部署账号专用的绝对路径。改值不会搬迁文件或切换服务，原选择在新目录外会导致核验失败 |
| `COMPILER_SNAPSHOT` | 工具自动写入 | 指向一份已选快照。Compose 下次创建容器时从这里挂载四个目录及清单。普通更新也从这里核验并复用文件 |
| `COMPILER_PREVIOUS_SNAPSHOT` | 工具自动写入 | 记录上一次选择，供 rollback 重新核验。首次安装和成功执行 --fresh 后没有该项。它不证明该快照曾运行 |

例如首次安装选中 A，更新到 B 后当前为 B、上一份为 A。此时原容器仍使用 A。手工重建后才使用 B。执行 rollback 且 A 仍获授权时，两项互换，仍需重建。重复同步相同清单不会覆盖回退记录。

不要手工填写两个选择字段，不要在终端 export 这三个变量。用 `./scripts/compiler status` 查看选择，用 `docker inspect` 确认实际挂载。唯一的手工导入场景见[旧版可信快照迁移](#从旧脚本迁移)。

### 3. 安装和构建

```bash
./scripts/compiler install &&
./scripts/compiler verify &&
docker compose --env-file .env config --quiet &&
docker compose --env-file .env build --pull --no-cache verification
```

必须先安装。缺少选定路径时 Compose 无法解析配置，连 build 也会失败。两个服务共用此镜像。安装失败按[续装步骤](#日常更新或下载中断)处理。构建失败时保持服务停止，修复后重跑构建，禁止直接启动本机旧标签。

### 4. 启动并验收

仅执行[人工启用与确认](#人工启用与确认)中的第一条挂载查询，确认路径后返回此处。以下使用默认端口，自定义端口时相应替换。

```bash
docker compose --env-file .env up -d --no-build --pull never verification
docker compose ps -a
docker compose logs --tail=100 verification
```

等待 verification 显示 healthy，再检查实际挂载、接口和业务结果。

```bash
docker inspect --format '{{range .Mounts}}{{println .Source .Destination .RW}}{{end}}' "$(docker compose ps -q verification)"
curl -fsS http://127.0.0.1:17651/health
curl -fsS http://127.0.0.1:17651/chains
```

五项来源须属于选定快照，RW 均为 false。健康检查只确认 HTTP 可用。用已知合约验证 Fe 单文件和多文件、Vyper、Solidity Native 和 JS，并回读结果。确认通过后启动 monitor。

```bash
docker compose --env-file .env up -d --no-build --pull never monitor
docker compose ps -a
docker compose logs --tail=100 monitor
docker inspect --format '{{.Name}} {{.Image}}' $(docker compose ps -q verification monitor)
```

确认两个容器使用同一新镜像，检查实际链同步进度和告警。记录项目提交、镜像 ID、快照路径及清单摘要后再恢复流量。

**启动或验收失败时**，保持流量关闭，保存日志及容器状态。核对新项目名后运行 `docker compose stop monitor verification` 停止新服务。首次安装没有可回退的可信快照。排除故障后从失败步骤重试，禁止重新启动已污染环境。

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

首次部署见[安装和构建](#3-安装和构建)。不要在部署检出执行 `git clean -fdx`，它会删除本地配置和默认存储中的快照。

### 从旧脚本迁移

仅用于未受污染且由旧版快照工具生成的完整快照。四个可写目录不适用。记录当前容器的五个挂载。沿用原外部存储目录时，将其绝对路径写入 `.env` 的 `COMPILER_STORE`，并将已核实的在用快照绝对路径写入 `COMPILER_SNAPSHOT`。清除当前终端的同名覆盖后核验。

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
