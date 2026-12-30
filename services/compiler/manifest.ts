import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  findFePlatform,
  findSolcPlatform,
  findVyperPlatform,
} from "@ethereum-sourcify/compilers";
import { reportCompilerIssue } from "./alerts";
import { validCompilerVersion } from "./inputs";

type Repository = "fe" | "vyper" | "bin" | "js";
type Artifact = { repo: Repository; name: string; digest: string };

// The deployment supplies this file separately from the four read-only repositories.
export function readManifest() {
  try {
    return loadManifest();
  } catch (error) {
    reportCompilerIssue("manifest", "compiler-manifest");
    throw error;
  }
}

function loadManifest() {
  const file = process.env.COMPILER_MANIFEST || "./compiler-manifest.sha256";
  if (!fs.lstatSync(file).isFile())
    throw new Error("Invalid compiler manifest");
  const trusted = new Map<string, string>();
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line) continue;
    const match =
      /^([a-f0-9]{64}) {2}((?:fe|vyper|bin|js)\/[a-zA-Z0-9._+-]+)$/.exec(line);
    if (!match || trusted.has(match[2]))
      throw new Error("Invalid compiler manifest");
    trusted.set(match[2], match[1]);
  }
  if (!trusted.size) throw new Error("Empty compiler manifest");
  return trusted;
}

export class UnsupportedCompilerError extends Error {}

export function compilerArtifacts(
  language: string,
  version: string,
  forceJs = false,
): Artifact[] {
  const unsupported = new UnsupportedCompilerError(
    "Unsupported compiler version or platform",
  );
  if (!validCompilerVersion(language, version)) throw unsupported;
  const manifest = readManifest();
  function artifact(repo: Repository, name: string): Artifact {
    const digest = manifest.get(`${repo}/${name}`);
    if (!digest) {
      const release = version.length <= 96 ? version : "long-version";
      reportCompilerIssue("unlisted", `${language} ${release} ${repo}`);
      throw unsupported;
    }
    return { repo, name, digest };
  }
  if (language === "Fe") {
    const platform = findFePlatform();
    if (!platform) throw unsupported;
    return [artifact("fe", `fe-${version}-${platform}`)];
  }
  if (language === "Vyper") {
    const platform = findVyperPlatform();
    if (!platform) throw unsupported;
    return [artifact("vyper", `vyper.${version}.${platform}`)];
  }

  // Upstream can fall back to JS even on native platforms. Verify both before use.
  const js = artifact("js", `soljson-v${version}.js`);
  const platform = findSolcPlatform();
  const binary = `solc-${platform}-v${version}`;
  return !forceJs && platform && manifest.has(`bin/${binary}`)
    ? [artifact("bin", binary), js]
    : [js];
}

class DigestMismatch extends Error {}

export async function verifyArtifact(repoPath: string, artifact: Artifact) {
  try {
    await checkArtifact(repoPath, artifact);
  } catch (error) {
    const reason =
      error instanceof DigestMismatch
        ? "digest"
        : (error as NodeJS.ErrnoException).code === "ENOENT"
          ? "missing"
          : "unsafe";
    reportCompilerIssue(reason, `${artifact.repo}/${artifact.name}`);
    throw error;
  }
}

async function checkArtifact(repoPath: string, artifact: Artifact) {
  const file = path.resolve(repoPath, artifact.name);
  const stat = await fs.promises.lstat(file);
  if (!stat.isFile() || (await fs.promises.realpath(file)) !== file) {
    throw new Error("Compiler must be a regular file without symlinks");
  }
  const hash = createHash("sha256");
  const handle = await fs.promises.open(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW,
  );
  try {
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      hash.update(chunk);
    }
  } finally {
    await handle.close();
  }
  if (hash.digest("hex") !== artifact.digest)
    throw new DigestMismatch("Compiler digest mismatch");
  if (artifact.repo !== "js") await fs.promises.access(file, fs.constants.X_OK);
}
