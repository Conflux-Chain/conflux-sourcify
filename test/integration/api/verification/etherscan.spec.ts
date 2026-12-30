import { expect, use, request } from "chai";
import chaiHttp from "chai-http";
import sinon from "sinon";

import {
  hookIntoVerificationWorkerRun,
  unusedAddress,
} from "../../../helpers/helpers";
import { LocalChainFixture } from "../../../helpers/LocalChainFixture";
import { ServerFixture } from "../../../helpers/ServerFixture";
import { assertJobVerification } from "../../../helpers/assertions";
import {
  mockConfluxscanApi,
  UNVERIFIED_CONTRACT_RESPONSE,
  INVALID_API_KEY_RESPONSE,
  RATE_LIMIT_REACHED_RESPONSE,
  SOLC_1_1_CONTRACT_RESPONSE,
} from "../../../helpers/etherscanResponseMocks";
import vyper from "../../verification-cases/testdata/vyper/auxdata-0.3.8-different-version.json";
import {
  testAlreadyBeingVerified,
  testAlreadyVerified,
} from "../../../helpers/common-tests";

use(chaiHttp);

describe("POST /verify/confluxscan/:chainId/:address", function () {
  const chainFixture = new LocalChainFixture();
  const serverFixture = new ServerFixture();
  const sandbox = sinon.createSandbox();
  const makeWorkersWait = hookIntoVerificationWorkerRun(sandbox, serverFixture);
  const testChainId = 31337;
  const input = chainFixture.defaultContractJsonInput;
  const source = input.sources["project:/contracts/Storage.sol"];
  const standard = (data: unknown) => `{${JSON.stringify(data)}}`;
  function storageResponse(sourceCode: string) {
    return {
      status: "1",
      message: "OK",
      result: [
        {
          ContractName: "Storage",
          SourceCode: sourceCode,
          CompilerVersion:
            "v" + chainFixture.defaultContractMetadataObject.compiler.version,
          OptimizationUsed: "0",
          Runs: "200",
          EVMVersion: input.settings.evmVersion,
        },
      ],
    };
  }
  const SINGLE_CONTRACT_RESPONSE = storageResponse(source.content);
  const MULTIPLE_CONTRACT_RESPONSE = storageResponse(
    JSON.stringify({
      "Other.sol": { content: "contract Other {}" },
      "Storage.sol": source,
    }),
  );
  const STANDARD_JSON_CONTRACT_RESPONSE = storageResponse(
    standard({
      ...input,
      sources: { "Storage.sol": source },
    }),
  );
  const STANDARD_JSON_CONTRACT_EXACT_MATCH_RESPONSE = storageResponse(
    standard(input),
  );

  let vyperAddress: string;
  before(async () => {
    // Keep the actual worker, compiler, JSON-RPC calls and database. Only the
    // explorer HTTP response is mocked. Hardhat hosts both contracts.
    Object.assign(serverFixture.server.chains[testChainId], {
      confluxscanApi: { apiURL: "https://explorer.invalid" },
    });
    const tx = await chainFixture.localSigner.sendTransaction({
      data: vyper.onchain.creationBytecode,
    });
    vyperAddress = (await tx.wait())!.contractAddress!;
  });

  function vyperResponse(json: boolean) {
    const data = vyper.input.stdJsonInput;
    return {
      status: "1",
      message: "OK",
      result: [
        {
          ContractName: "test",
          CompilerVersion: "vyper:0.3.8",
          EVMVersion: data.settings.evmVersion,
          SourceCode: json
            ? standard({
                ...data,
                settings: {
                  ...data.settings,
                  outputSelection: { "test.vy": ["abi"] },
                },
              })
            : data.sources["test.vy"].content,
        },
      ],
    };
  }

  afterEach(async () => {
    sandbox.restore();
  });

  it("should import a contract from Etherscan via single contract response", async () => {
    const testAddress = chainFixture.defaultContractAddress;
    const expectedStatus = "match";

    const { resolveWorkers } = makeWorkersWait();
    mockConfluxscanApi(
      serverFixture.server.chains[testChainId],
      testAddress,
      SINGLE_CONTRACT_RESPONSE,
    );

    const verifyRes = await request(serverFixture.server.app)
      .post(`/verify/confluxscan/${testChainId}/${testAddress}`)
      .send({});

    await assertJobVerification(
      serverFixture,
      verifyRes,
      resolveWorkers,
      testChainId,
      testAddress,
      expectedStatus,
    );
  });

  it("should import a contract from Etherscan via multiple contract response", async () => {
    const testAddress = chainFixture.defaultContractAddress;
    const expectedStatus = "match";

    const { resolveWorkers } = makeWorkersWait();
    mockConfluxscanApi(
      serverFixture.server.chains[testChainId],
      testAddress,
      MULTIPLE_CONTRACT_RESPONSE,
    );

    const verifyRes = await request(serverFixture.server.app)
      .post(`/verify/confluxscan/${testChainId}/${testAddress}`)
      .send({});

    await assertJobVerification(
      serverFixture,
      verifyRes,
      resolveWorkers,
      testChainId,
      testAddress,
      expectedStatus,
    );
  });

  it("should import a contract from Etherscan via standard json contract response", async () => {
    const testAddress = chainFixture.defaultContractAddress;
    const expectedStatus = "match";

    const { resolveWorkers } = makeWorkersWait();
    mockConfluxscanApi(
      serverFixture.server.chains[testChainId],
      testAddress,
      STANDARD_JSON_CONTRACT_RESPONSE,
    );

    const verifyRes = await request(serverFixture.server.app)
      .post(`/verify/confluxscan/${testChainId}/${testAddress}`)
      .send({});

    await assertJobVerification(
      serverFixture,
      verifyRes,
      resolveWorkers,
      testChainId,
      testAddress,
      expectedStatus,
    );
  });

  it("should surface unsupported compiler version when Etherscan returns solc 1.1", async () => {
    const testAddress = "0x1111111111111111111111111111111111111111";

    const { resolveWorkers } = makeWorkersWait();
    mockConfluxscanApi(
      serverFixture.server.chains[testChainId],
      testAddress,
      SOLC_1_1_CONTRACT_RESPONSE,
    );

    const verifyRes = await request(serverFixture.server.app)
      .post(`/verify/confluxscan/${testChainId}/${testAddress}`)
      .send({});

    expect(verifyRes.status).to.equal(202);
    expect(verifyRes.body).to.have.property("verificationId");

    await resolveWorkers();

    const jobStatusRes = await request(serverFixture.server.app).get(
      `/verify/${verifyRes.body.verificationId}`,
    );

    expect(jobStatusRes.status).to.equal(200);
    expect(jobStatusRes.body.isJobCompleted).to.be.true;
    expect(jobStatusRes.body.error).to.exist;
    expect(jobStatusRes.body.error.customCode).to.equal(
      "unsupported_compiler_version",
    );
  });

  it("should import a contract from Etherscan via vyper single contract response", async () => {
    const testAddress = vyperAddress;
    const expectedStatus = "match";

    const { resolveWorkers } = makeWorkersWait();
    mockConfluxscanApi(
      serverFixture.server.chains[testChainId],
      testAddress,
      vyperResponse(false),
    );

    const verifyRes = await request(serverFixture.server.app)
      .post(`/verify/confluxscan/${testChainId}/${testAddress}`)
      .send({});

    await assertJobVerification(
      serverFixture,
      verifyRes,
      resolveWorkers,
      testChainId,
      testAddress,
      expectedStatus,
      false,
    );
  });

  it("should import a contract from Etherscan via vyper standard json contract response", async () => {
    const testAddress = vyperAddress;
    const expectedStatus = "match";

    const { resolveWorkers } = makeWorkersWait();
    mockConfluxscanApi(
      serverFixture.server.chains[testChainId],
      testAddress,
      vyperResponse(true),
    );

    const verifyRes = await request(serverFixture.server.app)
      .post(`/verify/confluxscan/${testChainId}/${testAddress}`)
      .send({});

    await assertJobVerification(
      serverFixture,
      verifyRes,
      resolveWorkers,
      testChainId,
      testAddress,
      expectedStatus,
      false,
    );
  });

  it("should allow for using a custom api key", async () => {
    const apiKey = "TEST";
    const testAddress = chainFixture.defaultContractAddress;
    const expectedStatus = "match";

    const { resolveWorkers } = makeWorkersWait();
    mockConfluxscanApi(
      serverFixture.server.chains[testChainId],
      testAddress,
      SINGLE_CONTRACT_RESPONSE,
      apiKey,
    );

    const verifyRes = await request(serverFixture.server.app)
      .post(`/verify/confluxscan/${testChainId}/${testAddress}`)
      .send({ apiKey });

    await assertJobVerification(
      serverFixture,
      verifyRes,
      resolveWorkers,
      testChainId,
      testAddress,
      expectedStatus,
    );
  });

  it("should return a 404 if the contract is not verified on Etherscan", async () => {
    const coreChainId = 1; // Core Space response envelope
    const testAddress = unusedAddress;

    mockConfluxscanApi(
      serverFixture.server.chains[coreChainId],
      testAddress,
      UNVERIFIED_CONTRACT_RESPONSE,
    );

    const verifyRes = await request(serverFixture.server.app)
      .post(`/verify/confluxscan/${coreChainId}/${testAddress}`)
      .send({});

    expect(verifyRes.status).to.equal(404);
    expect(verifyRes.body.customCode).to.equal("not_confluxscan_verified");
    expect(verifyRes.body).to.have.property("errorId");
    expect(verifyRes.body).to.have.property("message");
  });

  it("should return a 502 if an invalid api key is provided", async () => {
    const coreChainId = 1; // Core Space response envelope
    const apiKey = "TEST";
    const testAddress = chainFixture.defaultContractAddress;

    const scope = mockConfluxscanApi(
      serverFixture.server.chains[coreChainId],
      testAddress,
      INVALID_API_KEY_RESPONSE,
      apiKey,
    );

    const verifyRes = await request(serverFixture.server.app)
      .post(`/verify/confluxscan/${coreChainId}/${testAddress}`)
      .send({ apiKey });

    scope.done();
    expect(verifyRes.status).to.equal(502);
    expect(verifyRes.body.customCode).to.equal("confluxscan_request_failed");
    expect(verifyRes.body).to.have.property("errorId");
    expect(verifyRes.body).to.have.property("message");
  });

  it("should return a 429 if the Etherscan API rate limit is reached", async () => {
    const coreChainId = 1; // Core Space response envelope
    const testAddress = chainFixture.defaultContractAddress;

    mockConfluxscanApi(
      serverFixture.server.chains[coreChainId],
      testAddress,
      RATE_LIMIT_REACHED_RESPONSE,
    );

    const verifyRes = await request(serverFixture.server.app)
      .post(`/verify/confluxscan/${coreChainId}/${testAddress}`)
      .send({});

    expect(verifyRes.status).to.equal(429);
    expect(verifyRes.body.customCode).to.equal("confluxscan_limit");
    expect(verifyRes.body).to.have.property("errorId");
    expect(verifyRes.body).to.have.property("message");
  });

  it("should return a 429 if the contract is being verified at the moment already", async () => {
    const testAddress = chainFixture.defaultContractAddress;
    mockConfluxscanApi(
      serverFixture.server.chains[testChainId],
      testAddress,
      SINGLE_CONTRACT_RESPONSE,
    );

    await testAlreadyBeingVerified(
      serverFixture,
      makeWorkersWait,
      `/verify/confluxscan/${testChainId}/${testAddress}`,
      {},
    );
  });

  it("should return a 409 if the contract is already verified", async () => {
    // Must be an exact match for this test
    const testAddress = chainFixture.defaultContractAddress;
    mockConfluxscanApi(
      serverFixture.server.chains[testChainId],
      testAddress,
      STANDARD_JSON_CONTRACT_EXACT_MATCH_RESPONSE,
    );

    await testAlreadyVerified(
      serverFixture,
      makeWorkersWait,
      `/verify/confluxscan/${testChainId}/${testAddress}`,
      {},
      testChainId,
      testAddress,
    );
  });

  it("should return a 400 when the address is invalid", async function () {
    const invalidAddress =
      chainFixture.defaultContractAddress.slice(0, 41) + "G";

    const verifyRes = await request(serverFixture.server.app)
      .post(`/verify/confluxscan/${chainFixture.chainId}/${invalidAddress}`)
      .send({});

    expect(verifyRes.status).to.equal(400);
    expect(verifyRes.body.customCode).to.equal("invalid_parameter");
    expect(verifyRes.body).to.have.property("errorId");
    expect(verifyRes.body).to.have.property("message");
  });

  it("should return a 400 when the chain is not found", async function () {
    const chainMap = serverFixture.server.chains;
    sandbox.stub(chainMap, testChainId).value(undefined);

    const verifyRes = await request(serverFixture.server.app)
      .post(
        `/verify/confluxscan/${testChainId}/${chainFixture.defaultContractAddress}`,
      )
      .send({});

    expect(verifyRes.status).to.equal(400);
    expect(verifyRes.body.customCode).to.equal("unsupported_chain");
    expect(verifyRes.body).to.have.property("errorId");
    expect(verifyRes.body).to.have.property("message");
  });
});
