# Linux AMD64 compiler candidates

[ADR-0012](../docs/decisions.md#adr-0012) and [ADR-0014](../docs/decisions.md#adr-0014) record the approved digest exceptions. Deployment approval is pending. The release operator must use an independently approved Git revision. Do not derive trust from installed files.

The [manifest](linux-amd64/compiler-manifest.sha256) contains only SHA-256 digests and artifact keys. The tool derives official download URLs from those keys.

## Commands

Run [scripts/compiler](../scripts/compiler) from the repository root.
See the [runbook](../docs/0001-compiler-security/operations.md#t09) before deployment.

| Command | Action |
|---|---|
| `./scripts/compiler check` | Compare official releases without editing. |
| `./scripts/compiler add LANGUAGE VERSION` | Propose a release with published digests. |
| `./scripts/compiler revoke LANGUAGE VERSION` | Remove a version offline for review. |
| `./scripts/compiler install` or `./scripts/compiler update` | Prepare and select a verified snapshot. Use `--fresh` to skip reuse. |
| `./scripts/compiler status` | Show selection and progress. |
| `./scripts/compiler verify` | Verify the selection against the approved checkout. |
| `./scripts/compiler rollback` | Select the previous snapshot if still authorized. |

Install, update and verify default to HEAD. Use `--commit SHA` to require
an exact match. Recreate the service manually after approval.

## Official sources

| Artifact | Official metadata | Match |
|---|---|---|
| Solidity JS | [bin](https://binaries.soliditylang.org/bin/list.json) | Exact non-prerelease build path and SHA-256 |
| Solidity native | [linux-amd64](https://binaries.soliditylang.org/linux-amd64/list.json) | Same full version as the approved JS build |
| Fe | [Releases](https://github.com/argotorg/fe/releases) | Exact tag, Linux AMD64 asset and digest |
| Vyper | [Releases](https://github.com/vyperlang/vyper/releases) | Exact tag, Linux asset including build ID and digest |

A missing release digest blocks automatic addition. For reviewed legacy exceptions retain the asset identity, size, independent download evidence and approval scope in the internal release record. An internally pinned digest does not attest to the original publisher. A changed digest requires investigation.
