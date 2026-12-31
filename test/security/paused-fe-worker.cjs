// Run in a disposable Piscina thread. Stop at a deterministic point before fe build.
const fs = require("node:fs/promises");
const path = require("node:path");
const { parentPort } = require("node:worker_threads");
const { FeLocal } = require("../../services/compiler/FeLocal");

module.exports = async ({ version, sources }) => {
  const writeFile = fs.writeFile;
  fs.writeFile = async (file, ...args) => {
    await writeFile(file, ...args);
    if (path.basename(file) === "fe.toml") {
      parentPort.postMessage({ workspace: path.dirname(file) });
      await new Promise(() => {});
    }
  };
  try {
    await new FeLocal(process.env.FE_REPO).compile(version, sources);
  } finally {
    fs.writeFile = writeFile;
  }
};
