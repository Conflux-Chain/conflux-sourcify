// Run after npm run build in a disposable, offline container with a trusted Fe release.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { useFeCompiler } = require("@ethereum-sourcify/compilers");
const { FeLocal } = require("../../services/compiler/FeLocal");
const {
  input,
} = require("../integration/verification-cases/testdata/fe/multi_file.json");
const { compilerVersion: version, stdJsonInput: sources } = input;

test("Fe workspace lifecycle", async (t) => {
  const repo = process.env.FE_REPO;
  assert.ok(repo, "FE_REPO must point to the read-only test repository");
  const compiler = new FeLocal(repo);
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), "fe-test-"));
  const saved = process.env.TMPDIR;
  process.env.TMPDIR = parent;
  t.after(async () => {
    if (saved === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = saved;
    await fs.rm(parent, { recursive: true, force: true });
  });
  const marker = path.join(parent, "marker");
  await fs.writeFile(marker, "unchanged");
  const checkCleanup = async () => {
    assert.deepEqual(await fs.readdir(parent), ["marker"]);
    assert.equal(await fs.readFile(marker, "utf8"), "unchanged");
  };

  await t.test(
    "rejects a non-source entry before creating a workspace",
    async (t) => {
      const create = t.mock.method(fs, "mkdtemp");
      const invalid = structuredClone(sources);
      invalid.sources["src/notes.txt"] = { content: "fixture" };
      await assert.rejects(
        compiler.compile(version, invalid),
        /Invalid Fe input/,
      );
      assert.equal(create.mock.callCount(), 0);
      await checkCleanup();
    },
  );

  await t.test(
    "overlapping modules use distinct private directories",
    async (t) => {
      const create = t.mock.method(fs, "mkdtemp");
      const write = t.mock.method(fs, "writeFile");
      const second = structuredClone(sources);
      for (const file of Object.values(second.sources)) {
        file.content = file.content.replaceAll("Counter", "OtherCounter");
      }
      const [first, other] = await Promise.all([
        compiler.compile(version, sources),
        compiler.compile(version, second),
      ]);
      assert.deepEqual(Object.keys(first.contracts["src/counter.fe"]), [
        "Counter",
      ]);
      assert.deepEqual(Object.keys(other.contracts["src/counter.fe"]), [
        "OtherCounter",
      ]);
      const roots = await Promise.all(
        create.mock.calls.map((call) => call.result),
      );
      assert.equal(new Set(roots).size, 2);
      for (const root of roots) {
        assert.equal(path.dirname(root), parent);
        const files = write.mock.calls
          .map((call) => call.arguments[0])
          .filter((name) => name.startsWith(root + path.sep));
        assert.deepEqual(
          files.map((name) => path.relative(root, name)).sort(),
          ["fe.toml", "src/counter.fe", "src/lib.fe"],
        );
      }
      assert.equal(write.mock.callCount(), 6);
      await checkCleanup();
    },
  );

  await t.test("cleans up a normal compiler diagnostic", async () => {
    const invalid = structuredClone(sources);
    invalid.sources["src/lib.fe"].content = "invalid syntax";
    await assert.rejects(
      compiler.compile(version, invalid),
      /Fe compiler error/,
    );
    await checkCleanup();
  });

  await t.test(
    "upstream cleans up after a short compiler timeout",
    async () => {
      // This low-level API exposes the timeout. Verify the artifact before calling it.
      const {
        compilerArtifacts,
        verifyArtifact,
      } = require("../../services/compiler/manifest");
      await verifyArtifact(repo, compilerArtifacts("Fe", version)[0]);
      await assert.rejects(
        useFeCompiler(repo, version, sources, 1),
        /timed out/,
      );
      await checkCleanup();
    },
  );

  await t.test("shutdown cleans up an interrupted Fe workspace", async () => {
    const {
      VerificationService,
    } = require("../../services/verification/VerificationService");
    const service = new VerificationService(
      {
        chains: {},
        solcRepoPath: repo,
        solJsonRepoPath: repo,
        feRepoPath: repo,
        vyperRepoPath: repo,
      },
      {},
    );
    const pool = service.workerPool;
    const ready = once(pool, "message", { signal: AbortSignal.timeout(30000) });
    const task = pool.run(
      { version, sources },
      { filename: require.resolve("./paused-fe-worker.cjs") },
    );
    try {
      const [{ workspace }] = await Promise.race([ready, task]);
      assert.ok(workspace.startsWith(parent + path.sep));
      await fs.access(path.join(workspace, "src", "counter.fe"));
    } finally {
      const interrupted = assert.rejects(task, /Terminating worker thread/);
      await Promise.all([service.close(), service.close()]);
      await interrupted;
    }
    await checkCleanup();
  });
});
