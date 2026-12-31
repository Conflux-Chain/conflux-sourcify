# Linux AMD64 compiler candidates

[ADR-0012](../docs/decisions.md#adr-0012) and [ADR-0014](../docs/decisions.md#adr-0014) record the approved digest exceptions. Deployment approval is pending. The release operator must use an independently approved Git revision. Do not derive trust from installed files.

The [manifest](linux-amd64/compiler-manifest.sha256) contains only SHA-256 digests and artifact keys. The scripts derive official download URLs from those keys.

## Commands

Run both scripts from the repository root. Follow the [runbook](../docs/0001-compiler-security/operations.md#t07) to configure the compiler store and select an approved revision before installation.

| Script | Usage |
|---|---|
| [`scripts/update-compiler-manifest`](../scripts/update-compiler-manifest) | Use `--check` to compare releases without editing. Use `--add LANGUAGE FULL_VERSION` or `--revoke LANGUAGE FULL_VERSION` to propose a manifest change. |
| [`scripts/install-compiler-snapshot`](../scripts/install-compiler-snapshot) | Stage from `HEAD` by default. Add `--commit SHA` to require an exact match with the reviewed commit. Use `--fresh` to download all artifacts again or `--verify-only` to check the selected snapshot. Installation does not switch the running service. |

## Official sources

| Artifact | Official metadata | Match |
|---|---|---|
| Solidity JS | [bin](https://binaries.soliditylang.org/bin/list.json) | Exact non-prerelease build path and SHA-256 |
| Solidity native | [linux-amd64](https://binaries.soliditylang.org/linux-amd64/list.json) | Same full version as the approved JS build |
| Fe | [Releases](https://github.com/argotorg/fe/releases) | Exact tag, Linux AMD64 asset and digest |
| Vyper | [Releases](https://github.com/vyperlang/vyper/releases) | Exact tag, Linux asset including build ID and digest |

A missing release digest blocks automatic addition. For reviewed legacy exceptions retain the asset identity, size, independent download evidence and approval scope in the internal release record. An internally pinned digest does not attest to the original publisher. A changed digest requires investigation.
