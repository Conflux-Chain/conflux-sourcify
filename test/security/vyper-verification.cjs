// Opt-in smoke test with a disposable database, local Hardhat and a trusted Linux x64 release.
const chai = require("chai");
const sinon = require("sinon");
const fs = require("node:fs");
const path = require("node:path");
const { LocalChainFixture } = require("../helpers/LocalChainFixture");
const { ServerFixture } = require("../helpers/ServerFixture");
const { assertJobVerification } = require("../helpers/assertions");
const {
  deployFromBytecodeForCreatorTxHash,
  hookIntoVerificationWorkerRun,
} = require("../helpers/helpers");

// Fixed creation bytecode from Vyper 0.4.3, Shanghai, test.vy.
const bytecode =
  "0x61008a61000f60003961008a6000f35f3560e01c63c605f76c8118610082573461008657602080608052600c6040527f48656c6c6f20576f726c6421000000000000000000000000000000000000000060605260408160800181518152602082015160208201528051806020830101601f825f03163682375050601f19601f8251602001011690509050810190506080f35b5f5ffd5b5f80fd85582005b754c58b2e540a14aba6f16717ab2c30edc74936c8985d77b152cd97887e07188a8000a1657679706572830004030034";

describe("Vyper 0.4.3 verification", () => {
  const chain = new LocalChainFixture();
  const server = new ServerFixture();
  const sandbox = sinon.createSandbox();
  const pause = hookIntoVerificationWorkerRun(sandbox, server);
  afterEach(() => sandbox.restore());

  it("matches the local deployment and reads it back", async () => {
    const { resolveWorkers } = pause();
    const { contractAddress, txHash } =
      await deployFromBytecodeForCreatorTxHash(chain.localSigner, bytecode);
    const content = fs.readFileSync(
      path.join(__dirname, "../sources/vyper/testcontract/test.vy"),
      "utf8",
    );
    const response = await chai
      .request(server.server.app)
      .post(`/verify/${chain.chainId}/${contractAddress}`)
      .send({
        stdJsonInput: {
          language: "Vyper",
          sources: { "test.vy": { content } },
          settings: {
            evmVersion: "shanghai",
            outputSelection: { "*": ["evm.bytecode"] },
          },
        },
        compilerVersion: "0.4.3+commit.bff19ea2",
        contractIdentifier: "test.vy:test",
        creationTransactionHash: txHash,
      });
    await assertJobVerification(
      server,
      response,
      resolveWorkers,
      chain.chainId,
      contractAddress,
      // The creation bytecode includes the Vyper integrity hash.
      "exact_match",
    );
  });
});
