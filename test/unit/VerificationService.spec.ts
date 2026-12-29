import { VerificationService } from "../../services/verification/VerificationService";
import { Chain } from "../../services/chain/Chain";
import { ChainMap } from "../../server";
import { expect } from "chai";
import { loadConfig } from "../../config/Loader";
import sinon from "sinon";
import { ConfluxscanResult } from "../../services/utils/confluxscan-util";

describe("VerificationService", function() {
  const sandbox = sinon.createSandbox();

  function createMockStorageService(testVerificationId: string) {
    const mockStorageService = {
      storeVerificationJob: () => {
      },
      setJobError: () => {
      }
    } as any;

    sinon.stub(mockStorageService, 'storeVerificationJob').resolves(testVerificationId);
    sinon.stub(mockStorageService, 'setJobError').resolves();

    return mockStorageService;
  }

  function mockWorkerPoolError(verificationService: VerificationService) {
    const workerPoolStub = sandbox.stub(
      verificationService["workerPool"],
      "run"
    );
    workerPoolStub.rejects(new Error("Worker pool error"));
    return workerPoolStub;
  }

  it("should initialize compilers", async function() {
    const config = loadConfig();
    const service = new VerificationService(
      {
        chains: {},
        solcRepoPath: config.solc.solcBinRepo,
        solJsonRepoPath: config.solc.solcJsRepo,
        vyperRepoPath: config.vyper.vyperRepo,
        feRepoPath: config.fe.feRepo,
      },
      createMockStorageService("test-init"),
    );
    const fetchStub = sinon.stub(globalThis, "fetch").rejects();
    try {
      expect(await service.init()).to.equal(true);
      sinon.assert.notCalled(fetchStub);
    } finally {
      fetchStub.restore();
      await service.close();
    }
  });

  it("should handle workerPool.run errors and set job error as internal_error", async function() {
    const verificationId = "test-verification-id";
    const mockStorageService = createMockStorageService(verificationId);

    const config = loadConfig();
    const chainMap: ChainMap = {};
    for (const chainObj of Object.values(config.chains)) {
      chainMap[chainObj.chainId.toString()] = new Chain(chainObj);
    }
    const verificationService = new VerificationService(
      {
        chains: chainMap,
        solcRepoPath: config.solc.solcBinRepo,
        solJsonRepoPath: config.solc.solcJsRepo,
        vyperRepoPath: config.vyper.vyperRepo,
        feRepoPath: config.fe.feRepo,
        workerIdleTimeout: 3000,
        concurrentVerificationsPerWorker: 1
      },
      mockStorageService
    );

    mockWorkerPoolError(verificationService);

    const mockConfluxscanResult: ConfluxscanResult = {
      ContractName: "TestContract",
      SourceCode: "contract TestContract {}",
      ABI: "[]",
      CompilerVersion: "v0.8.26+commit.8a97fa7a",
      OptimizationUsed: "0",
      Runs: "200",
      ConstructorArguments: "",
      EVMVersion: "default",
      Library: "",
      LicenseType: "",
      Proxy: "0",
      Implementation: "",
      SwarmSource: ""
    };

    // Call the method that should handle worker errors
    verificationService.verifyFromConfluxscanViaWorker(
      "test-endpoint",
      1,
      "0x1234567890123456789012345678901234567890",
      mockConfluxscanResult
    );

    // Wait for the async task to complete
    await new Promise((resolve) => setTimeout(resolve, 1));

    // Verify the job error was set with internal_error
    expect(mockStorageService.setJobError.calledOnce).to.equal(true);

    // The setJobError call has args: ["setJobError", [verificationId, Date, errorExport]]
    const args = mockStorageService.setJobError.getCall(0).args;
    expect(args[0]).to.equal(verificationId);
    expect(args[1]).to.be.instanceOf(Date);
    expect(args[2]).to.deep.include({
      customCode: "internal_error"
    });
    expect(args[2].errorId).to.be.a("string");
  });
});
