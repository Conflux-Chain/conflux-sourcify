# Conflux Sourcify

Conflux Sourcify is a Sourcify-compatible smart contract source code verification service. It supports contract verification and lookup on Conflux Core Space, Conflux eSpace, and configured EVM networks.

## Requirements

- Git, curl and Python 3.7+ on a Linux AMD64 host
- Docker
- Docker Compose v2 or later
- An accessible MySQL service

Run the following command to check the Docker Compose version:

```bash
docker compose version
```

This project uses the `docker compose` subcommand instead of the legacy `docker-compose` command.

## Deployment

For incident recovery, follow the [first deployment runbook](docs/0001-compiler-security/operations.md#首次部署) before reusing a path. Keep old evidence separate.

### 1. Clone the Repository

Replace `<repository-url>` with the Git repository URL:

```bash
git clone <repository-url> /path-to-sourcify
cd /path-to-sourcify
```

### 2. Configure Environment Variables

Docker Compose reads the `.env` file from the project root. Copy the template and then update it as needed:

```bash
install -m 600 .env-template .env
```

The MySQL settings are required and must contain valid database connection information:

```dotenv
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USERNAME=root
MYSQL_PASSWORD=your-password
MYSQL_DATABASE=verification
```

Make sure the target database exists and that the configured user has permission to read, write, and create tables in it.

The following settings are optional and show their default values. Refer to `config/Config.ts` for the complete configuration:

```dotenv
SERVER_PORT=17651
SERVER_MAX_FILE_SIZE=31457280
SERVER_ENABLE_PROFILE=

HTTP_PROXY=

CHAIN_1_RPC_1=http://test.confluxrpc.com
CHAIN_1_RPC_2=http://test-internal.confluxrpc.com
CHAIN_71_RPC_1=http://evmtestnet.confluxrpc.com
CHAIN_71_RPC_2=http://evmtestnet-internal.confluxrpc.com
CHAIN_1029_RPC_1=http://main.confluxrpc.com
CHAIN_1029_RPC_2=http://main-internal.confluxrpc.com
CHAIN_1030_RPC_1=http://evm.confluxrpc.com
CHAIN_1030_RPC_2=http://evm-internal.confluxrpc.com
CHAIN_8888_RPC_1=http://net8888cfx.confluxrpc.com/
CHAIN_8889_RPC_1=http://net8889eth.confluxrpc.com/
```

To enable DingTalk or Telegram alerts, or to access an Etherscan API that requires authentication, configure the `DINGTALK_*`, `TELEGRAM_*`, and `ETHERSCAN_API_KEY` variables as needed.

### 3. Preinstall trusted compilers

Use a clean, approved checkout. Leave all compiler settings unset for
the default `exec-compilers/` directory. To use external storage, set only
`COMPILER_STORE` in the local `.env` before installation. The tool records
`COMPILER_SNAPSHOT` for the next container and `COMPILER_PREVIOUS_SNAPSHOT`
for rollback. Do not export these variables. Inspect the selection with
`./scripts/compiler status`. Running containers keep their existing mounts.

```bash
./scripts/compiler install &&
./scripts/compiler verify &&
docker compose --env-file .env config --quiet
```

Compose requires the selected snapshot even to parse a build command.

| Snapshot entry | Read-only location inside verification |
| --- | --- |
| `bin/` | `/verification/solc-repo/bin` |
| `js/` | `/verification/solc-repo/js` |
| `vyper/` | `/verification/vyper-repo` |
| `fe/` | `/verification/fe-repo` |
| `compiler-manifest.sha256` | `/verification/compiler-manifest.sha256` |

Direct Node runs use the five configuration paths above. Point them to the
same verified snapshot. Never edit live files or populate missing files from
requests. Recreate the verification container to change snapshots.

### Compiler alerts

Compiler events go to the application log. To also send notifications, set
`COMPILER_ALERT_CHANNELS` to a comma-separated list of enabled channel IDs
(`dingrobot`, `tgrobot`). Leave it empty to disable direct notifications.
Each process groups requests for unlisted releases into ten-minute summaries.
Missing files and integrity failures trigger an immediate alert, with identical
reports suppressed for ten minutes. See the [operator guide](docs/0001-compiler-security/operations.md)
for triage, manual installation and rollback.

### 4. Build and start verification

```bash
docker compose --env-file .env build --pull --no-cache verification &&
docker compose --env-file .env up -d --no-build --pull never verification
docker compose ps -a
```

Wait for a healthy status. Use the configured port if it differs from 17651.

```bash
curl -fsS http://127.0.0.1:17651/health
curl -fsS http://127.0.0.1:17651/chains
```

### 5. Start the monitor

Follow the [runbook](docs/0001-compiler-security/operations.md#首次部署)
to check the five mounts and verify known contracts before starting the monitor.

```bash
docker compose --env-file .env up -d --no-build --pull never monitor
docker compose ps -a
docker compose logs --tail=100 monitor
```

Confirm both image IDs and chain progress before admitting traffic.

## Running Containers

The deployment starts the following containers:

1. `verification`: Handles smart contract verification requests.
2. `monitor`: Synchronizes verification data for contract methods submitted by users.

## Stop and Restart

```bash
docker compose stop verification monitor
docker compose start verification monitor
```

To stop and remove the containers:

```bash
docker compose down
```
