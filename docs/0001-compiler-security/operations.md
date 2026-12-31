# 编译器快照运维 · Linux AMD64

**固定摘要例外见 [ADR-0012](../decisions.md#adr-0012) 和 [ADR-0014](../decisions.md#adr-0014)。** 部署人员在项目根目录手工执行命令。安装不会切换服务。发布另需审批。

## T07

### 准备新快照

准备 Git、Python 3、curl 和 Docker Compose v2。检出已获批的项目提交。脚本默认使用当前 `HEAD`，不会自动确认审批状态。安装时工作区必须干净。

首次安装在业务目录外创建专用存储目录，仅允许部署人员写入。

```bash
export COMPILER_STORE=/srv/verification-compilers
mkdir -p -m 700 "$COMPILER_STORE"
unset COMPILER_SNAPSHOT
scripts/install-compiler-snapshot
```

日常更新时，导出相同的 `COMPILER_STORE`，将 `COMPILER_SNAPSHOT` 设为在用快照的绝对路径。按需选择下列命令。

| 操作 | 命令 |
|---|---|
| 首次安装或普通更新 | `scripts/install-compiler-snapshot` |
| 事故后重建，不读取旧制品 | `scripts/install-compiler-snapshot --fresh` |
| 只检查选定的快照 | `scripts/install-compiler-snapshot --verify-only` |

可给上述任一命令加 `--commit`，传入审批记录中的完整项目提交号。例如 `scripts/install-compiler-snapshot --commit "$REVIEWED_SHA"`。提交号与当前 `HEAD` 不一致时立即停止。脚本不会切换提交，也不再读取旧的 `approved-commit` 文件。

普通更新先核验旧快照，再复制摘要相同的文件。记录新路径、清单摘要和复制、下载、校验数量。任何错误均停止发布。保留当前和上一份合格快照，另预留一份暂存空间。禁止清理在用目录和取证材料。

### 核验并切换

1. 将 `NEW_SNAPSHOT` 设为安装输出的绝对路径。执行下列检查。确认五个挂载指向同一目录且均为只读。

```bash
export COMPILER_SNAPSHOT="${NEW_SNAPSHOT:?请填写新快照绝对路径}"
scripts/install-compiler-snapshot --verify-only
docker compose config --format json | python3 -c '
import json, sys
for mount in json.load(sys.stdin)["services"]["verification"]["volumes"]:
    print(mount["source"], mount["target"], mount["read_only"])'
```

2. 用配套镜像在隔离环境验证受影响版本。发布获批后，运行 `docker compose up -d --no-deps --force-recreate verification`。
3. 检查五个挂载、启动日志、`/health` 和验证结果。记录镜像摘要、Git 提交、快照路径及清单摘要。为后续 Compose 操作保留所选路径。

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

## 收到未登记版本告警

1. 在开发分支运行 `scripts/update-compiler-manifest --check`，核对官方版本。
2. 将 `VERSION` 设为要添加的完整版本。运行 `scripts/update-compiler-manifest --add fe "$VERSION"`。核对平台、完整版本、来源和 SHA-256。缺少发布摘要时停止自动添加，按 [ADR-0009](../decisions.md) 处理。已有条目的摘要变化时停止并上报。
3. 提交清单 PR。审核合并后，按“准备新快照”执行日常更新，再核验并切换。
4. 发布成功后，请调用方重新提交失败的验证任务。

## 发现恶意制品或不可信来源

1. 立即停用受影响版本。若无法单独停用，暂停相关服务。若来源失信，同时停止从该来源下载。
2. 保存原文件、清单、日志和发布记录。禁止覆盖现场或按现场文件重算可信摘要。
3. 将 `VERSION` 设为待撤销的完整版本。在应急分支运行 `scripts/update-compiler-manifest --revoke fe "$VERSION"`。此操作只移除清单条目。撤销 Solidity 完整版本时同时移除对应的 Native 和 JS。
4. 检查相同摘要和来源的其他条目。若来源失信，在部署侧阻断该来源，并审查脚本中的固定来源映射。移除无法核实的条目。禁止回退到受影响的快照。
5. 提交紧急 PR。审核合并后，在获批的新提交上运行 `scripts/install-compiler-snapshot --fresh`。若仍需从失信来源下载，停止安装。
6. 按下文核验并切换快照。确认服务已拒绝撤销版本，再恢复受影响的流量。

## 回退

核对上一份快照的发布资格和撤销记录。保持项目检出在最新获批的提交上，不能切回旧快照的代码版本，否则可能遗漏后续撤销。将 `COMPILER_SNAPSHOT` 设为上一份快照的绝对路径，运行 `scripts/install-compiler-snapshot --verify-only`。脚本核对原始 Git 清单，并确认所有条目仍被最新审批允许。保留相关 Git 历史。核验通过后，用配套镜像和该完整快照重建容器。没有合格快照时保持停用。

## 清单位置

Git 中唯一的授权清单为 `compilers/linux-amd64/compiler-manifest.sha256`。安装时脚本将获批原文复制到快照并逐字节比对。不要修改部署副本。拒绝重复键、摘要冲突、缺失或额外制品以及符号链接。
