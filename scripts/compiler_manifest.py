"""Linux AMD64 release names and the one manifest format used by both tools."""
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import quote, unquote

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = Path("compilers/linux-amd64/compiler-manifest.sha256")
SOLC = "https://binaries.soliditylang.org"
REPOS = {"fe": "argotorg/fe", "vyper": "vyperlang/vyper"}
PLATFORMS = {"js": "bin", "bin": "linux-amd64"}
NO_RUNTIME = {"0.1.1+commit.6ff4cd6", "0.1.2+commit.d0d36e3"}
SEMVER = r"[0-9]+\.[0-9]+\.[0-9]+"
HEX = r"[0-9a-f]{64}"


def keys(language, version):
    if language == "solidity" and re.fullmatch(
            SEMVER + r"\+commit\.[0-9a-f]{8}", version):
        return [f"js/soljson-v{version}.js", f"bin/solc-linux-amd64-v{version}"]
    if language == "fe" and re.fullmatch(SEMVER + r"(?:-[a-z0-9]+(?:\.[a-z0-9]+)*)?", version):
        return [f"fe/fe-{version}-fe_linux_amd64"]
    if language == "vyper" and re.fullmatch(
            SEMVER + r"[a-z0-9.-]*(?:\+commit\.[0-9a-f]{7,8})?", version):
        return [f"vyper/vyper.{version}.linux"]
    raise ValueError(f"Invalid compiler version: {language} {version}")


def identify(key):
    for folder, language, prefix, suffix in (
        ("bin", "solidity", "solc-linux-amd64-v", ""),
        ("js", "solidity", "soljson-v", ".js"),
        ("fe", "fe", "fe-", "-fe_linux_amd64"),
        ("vyper", "vyper", "vyper.", ".linux"),
    ):
        if key.startswith(folder + "/" + prefix) and key.endswith(suffix):
            version = key[len(folder + prefix) + 1:len(key) - len(suffix)]
            if key in keys(language, version):
                return language, version
    raise ValueError(f"Invalid artifact: {key}")


def source(key):
    language, version = identify(key)
    folder, name = key.split("/")
    if language == "solidity":
        return f"{SOLC}/{PLATFORMS[folder]}/{quote(name)}"
    tag = version.split("+")[0]
    asset = "fe_linux_amd64" if language == "fe" else name
    return f"https://github.com/{REPOS[language]}/releases/download/v{tag}/{quote(asset)}"


def parse(data):
    entries = {}
    for line in data.decode("ascii").split("\n"):
        if not line:
            continue
        digest, _, key = line.partition("  ")
        if not re.fullmatch(HEX, digest) or key in entries:
            raise ValueError(f"Invalid or duplicate manifest entry: {key}")
        identify(key)
        entries[key] = digest
    if not entries:
        raise ValueError("Empty compiler manifest")
    for key in entries:
        if key.startswith("bin/") and keys(*identify(key))[0] not in entries:
            raise ValueError(f"Missing matching JS for {key}")
    return entries


def render(entries):
    data = "".join(f"{entries[k]}  {k}\n" for k in sorted(entries)).encode("ascii")
    parse(data)
    return data


def curl(url, *args):
    return subprocess.check_output([
        "curl", "-q", "--fail", "--silent", "--show-error", "--location",
        "--proto", "=https", "--max-redirs", "5", "--max-time", "180",
        "--retry", "2", *args, url,
    ])


def solc_index(folder, index):
    builds = {}
    for item in index["builds"]:
        if item.get("prerelease"):
            continue
        version = item["longVersion"]
        if version in NO_RUNTIME:
            continue
        key = folder + "/" + item["path"]
        if key != keys("solidity", version)[int(folder == "bin")] or key in builds:
            raise ValueError(f"Unexpected Solidity build: {key}")
        builds[key] = re.sub("^0x", "", item["sha256"])
    for short, name in index["releases"].items():
        if folder == "js" and name in {f"soljson-v{v}.js" for v in NO_RUNTIME}:
            continue
        key = folder + "/" + name
        if key not in builds or identify(key)[1].split("+")[0] != short:
            raise ValueError(f"Inconsistent Solidity release: {name}")
    return builds


def github_index(language, releases):
    for release in releases:
        tag = release["tag_name"]
        if release["draft"] or not tag.startswith("v"):
            continue
        for asset in release["assets"]:
            name = asset["name"]
            if language == "fe" and name == "fe_linux_amd64":
                version = tag[1:]
            elif language == "vyper" and name.startswith("vyper.") and name.endswith(".linux"):
                version = name[6:-6]
            else:
                continue
            key = keys(language, version)[0]
            if unquote(asset["browser_download_url"]) != unquote(source(key)) or (
                    tag != "v" + version.split("+")[0]):
                raise ValueError(f"Unexpected release: {tag} {name}")
            digest = asset.get("digest")
            if digest and not re.fullmatch("sha256:" + HEX, digest):
                raise ValueError(f"Unknown digest: {key}")
            yield key, digest[7:] if digest else None


def catalog(language):
    if language == "solidity":
        items = {}
        for folder, platform in PLATFORMS.items():
            index = json.loads(curl(f"{SOLC}/{platform}/list.json"))
            items.update(solc_index(folder, index))
    else:
        items = {}
        for page in range(1, 101):
            url = f"https://api.github.com/repos/{REPOS[language]}/releases?per_page=100&page={page}"
            releases = json.loads(curl(url))
            for key, digest in github_index(language, releases):
                if key in items:
                    raise ValueError(f"Duplicate release: {key}")
                items[key] = digest
            if len(releases) < 100:
                break
        else:
            raise ValueError("Too many release pages")
    if not items or any(d is not None and not re.fullmatch(HEX, d) for d in items.values()):
        raise ValueError(f"Invalid release index: {language}")
    return items
