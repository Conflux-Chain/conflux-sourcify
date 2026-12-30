import { expect } from "chai";
import { rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sinon from "sinon";
import { validCompilerVersion } from "../../services/compiler/inputs";
import { compilerArtifacts } from "../../services/compiler/manifest";
import { SolcLocal } from "../../services/compiler/SolcLocal";
import { FeLocal } from "../../services/compiler/FeLocal";
import { VyperLocal } from "../../services/compiler/VyperLocal";

describe("preinstalled compilers", () => {
  const version = "0.8.26+commit.8a97fa7a";
  const name = `soljson-v${version}.js`;
  const digest = createHash("sha256").update("fixture").digest("hex");
  const input = {
    language: "Solidity" as const,
    sources: {},
    settings: { outputSelection: {} },
  };
  const previous = process.env.COMPILER_MANIFEST;
  let root: string;
  let compiler: SolcLocal;
  let fetchStub: sinon.SinonStub;

  beforeEach(() => {
    root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "compiler-policy-")),
    );
    process.env.COMPILER_MANIFEST = path.join(root, "trusted.sha256");
    fs.writeFileSync(process.env.COMPILER_MANIFEST, `${digest}  js/${name}\n`);
    compiler = new SolcLocal(root, root);
    fetchStub = sinon.stub(globalThis, "fetch").rejects(new Error("offline"));
  });

  afterEach(() => {
    fetchStub.restore();
    if (previous === undefined) delete process.env.COMPILER_MANIFEST;
    else process.env.COMPILER_MANIFEST = previous;
    fs.rmSync(root, { recursive: true, force: true });
    expect(fetchStub.called).to.equal(false);
  });

  it("requires an exact manifest entry for each early soljson build", () => {
    for (const early of ["0.1.1+commit.6ff4cd6", "0.1.2+commit.d0d36e3"]) {
      expect(validCompilerVersion("Solidity", early)).to.equal(true);
      expect(() => compilerArtifacts("Solidity", early)).to.throw(
        "Unsupported compiler",
      );
      const file = `soljson-v${early}.js`;
      fs.writeFileSync(
        process.env.COMPILER_MANIFEST!,
        `${digest}  js/${file}\n`,
      );
      expect(compilerArtifacts("Solidity", early)).to.deep.equal([
        { repo: "js", name: file, digest },
      ]);
    }
    for (const other of ["0.1.1+commit.6ff4cd7", "0.1.3+commit.d0d36e3"]) {
      expect(validCompilerVersion("Solidity", other)).to.equal(false);
    }
  });

  it("fails closed on missing, malformed or duplicate trust records", async () => {
    const manifest = process.env.COMPILER_MANIFEST!;
    fs.unlinkSync(manifest);
    await rejects(compiler.compile(version, input, true), /ENOENT/);
    for (const text of ["", "invalid", `${digest}  js/${name}\n`.repeat(2)]) {
      fs.writeFileSync(manifest, text);
      await rejects(
        compiler.compile(version, input, true),
        /compiler manifest/,
      );
    }
  });

  it("rejects unlisted Fe and Vyper versions before downloading", async () => {
    await rejects(
      new FeLocal(root).compile("26.0.0-alpha.12", {
        language: "Fe",
        sources: { "src/lib.fe": { content: "// fixture" } },
        settings: {},
      }),
      /Unsupported compiler/,
    );
    await rejects(
      new VyperLocal(root).compile("0.3.10+commit.91361694", {
        language: "Vyper",
        sources: {},
        settings: { outputSelection: {} },
      }),
      /Unsupported compiler/,
    );
  });

  it("does not install a missing approved compiler", async () => {
    await rejects(compiler.compile(version, input, true), /ENOENT|missing/);
    expect(fs.existsSync(path.join(root, name))).to.equal(false);
  });

  it("leaves a mismatched file untouched and refuses to load it", async () => {
    const file = path.join(root, name);
    fs.writeFileSync(file, "// inert fixture");
    await rejects(compiler.compile(version, input, true), /digest/);
    expect(fs.readFileSync(file, "utf8")).to.equal("// inert fixture");
  });

  it("refuses a symlink even when its target has the approved digest", async () => {
    const marker = path.join(root, "marker");
    fs.writeFileSync(marker, "fixture");
    fs.symlinkSync(marker, path.join(root, name));
    await rejects(
      compiler.compile(version, input, true),
      /regular file|symlink/,
    );
    expect(fs.readFileSync(marker, "utf8")).to.equal("fixture");
  });
});
