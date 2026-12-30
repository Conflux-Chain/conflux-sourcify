import { rejects, throws } from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect } from "chai";
import sinon from "sinon";
import { CompilerAlerts, compilerAlerts } from "../../services/compiler/alerts";
import { defaultManager } from "../../services/alert/manager";
import { Severity } from "../../services/alert/formatter/types";
import {
  compilerArtifacts,
  readManifest,
  verifyArtifact,
} from "../../services/compiler/manifest";
import { VerificationService } from "../../services/verification/VerificationService";
import type { StoreService } from "../../services/store/StoreService";

describe("compiler alerts", () => {
  const sandbox = sinon.createSandbox();
  const version = "0.8.26+commit.8a97fa7a";
  const windowMs = 10 * 60 * 1000;
  const previous = process.env.COMPILER_MANIFEST;
  const channels = process.env.COMPILER_ALERT_CHANNELS;
  let root: string;
  let manifest: string;
  let send: sinon.SinonStub;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "alerts-")));
    manifest = path.join(root, "trusted.sha256");
    fs.writeFileSync(
      manifest,
      `${"a".repeat(64)}  js/soljson-v${version}.js\n`,
    );
    process.env.COMPILER_MANIFEST = manifest;
    process.env.COMPILER_ALERT_CHANNELS = "test,test";
    sandbox
      .stub(compilerAlerts, "handle")
      .callsFake(new CompilerAlerts().handle);
    send = sandbox.stub().resolves();
    sandbox.stub(defaultManager(), "channel").returns({
      name: () => "test",
      type: () => "dingtalk",
      send,
    });
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.COMPILER_MANIFEST;
    else process.env.COMPILER_MANIFEST = previous;
    if (channels === undefined) delete process.env.COMPILER_ALERT_CHANNELS;
    else process.env.COMPILER_ALERT_CHANNELS = channels;
    sandbox.restore();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("ignores invalid versions and batches repeated unlisted releases", () => {
    const clock = sandbox.useFakeTimers();
    throws(() => compilerArtifacts("Solidity", "invalid"));
    clock.tick(windowMs);
    sinon.assert.notCalled(send);
    const other = "0.8.25+commit.b61c2a91";
    for (let i = 0; i < 3; i++)
      throws(() => compilerArtifacts("Solidity", other));
    sinon.assert.notCalled(send);
    clock.tick(windowMs);
    sinon.assert.calledOnce(send);
    const note = send.firstCall.args[0];
    expect(note.severity).to.equal(Severity.Low);
    expect(note.content).to.include(other).and.include("x3");
  });

  it("alerts immediately for a missing file and separately for integrity and type errors", async () => {
    const clock = sandbox.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout"],
    });
    const [file] = compilerArtifacts("Solidity", version, true);
    const target = path.join(root, file.name);
    await rejects(verifyArtifact(root, file), /ENOENT/);
    await rejects(verifyArtifact(root, file), /ENOENT/);
    sinon.assert.calledOnce(send);
    expect(send.firstCall.args[0].severity).to.equal(Severity.Medium);
    clock.tick(windowMs);
    await rejects(verifyArtifact(root, file), /ENOENT/);
    fs.writeFileSync(target, "private fixture");
    await rejects(verifyArtifact(root, file), /digest/);
    fs.unlinkSync(target);
    fs.symlinkSync(manifest, target);
    await rejects(verifyArtifact(root, file), /regular file/);
    sinon.assert.callCount(send, 4);
    for (const call of send.getCalls().slice(2)) {
      expect(call.args[0].severity).to.equal(Severity.High);
      expect(call.args[0].content).to.include(version).and.not.include(root);
    }
    clock.tick(windowMs);
  });

  it("limits a summary to 20 releases even for many distinct requests", () => {
    const clock = sandbox.useFakeTimers();
    for (let i = 0; i < 25; i++) {
      throws(() => compilerArtifacts("Solidity", `1.0.${i}+commit.12345678`));
    }
    clock.tick(windowMs);
    sinon.assert.calledOnce(send);
    expect(send.firstCall.args[0].content).to.include("Other requests: 5");
  });

  it("deduplicates worker and main thread manifest failures together", async () => {
    const service = new VerificationService(
      {
        chains: {},
        solcRepoPath: root,
        solJsonRepoPath: root,
        feRepoPath: root,
        vyperRepoPath: root,
      },
      {} as StoreService,
    );
    try {
      fs.writeFileSync(manifest, "invalid");
      const pool = service["workerPool"];
      const event = once(pool, "message");
      await rejects(
        pool.run(
          {},
          {
            filename: require.resolve("../../services/compiler/manifest"),
            name: "readManifest",
          },
        ),
        /Invalid compiler manifest/,
      );
      await event;
      sinon.assert.calledOnce(send);
      throws(readManifest, /Invalid compiler manifest/);
      sinon.assert.calledOnce(send);
    } finally {
      await service.close();
    }
  });

  it("reports missing execute permission without running a file", async () => {
    const name = "fe-fixture";
    const digest = createHash("sha256").update("fixture").digest("hex");
    fs.writeFileSync(path.join(root, name), "fixture");
    sandbox
      .stub(fs.promises, "access")
      .rejects(Object.assign(new Error("denied"), { code: "EACCES" }));
    await rejects(verifyArtifact(root, { repo: "fe", name, digest }), /denied/);
    sinon.assert.calledOnce(send);
    expect(send.firstCall.args[0].severity).to.equal(Severity.High);
    expect(send.firstCall.args[0].title).to.include("unsafe");
  });

  it("sends no external notification without an explicit channel", () => {
    delete process.env.COMPILER_ALERT_CHANNELS;
    fs.writeFileSync(manifest, "invalid");
    throws(readManifest, /Invalid compiler manifest/);
    sinon.assert.notCalled(send);
  });

  it("preserves the manifest error if a notification channel fails", () => {
    send.rejects(new Error("delivery failed"));
    fs.writeFileSync(manifest, "invalid");
    throws(readManifest, /Invalid compiler manifest/);
    sinon.assert.calledOnce(send);
    expect(send.firstCall.args[0].severity).to.equal(Severity.High);
  });
});
