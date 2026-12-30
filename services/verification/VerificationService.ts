import {
  SolidityJsonInput,
  VyperJsonInput,
  FeJsonInput,
  VerificationExport,
  CompilationTarget,
  Metadata,
} from "@ethereum-sourcify/lib-sourcify";
import { ConflictError, NotFoundError } from "../../common/errors";
import { asyncLocalStorage } from "../../common/async-context";
import { VerificationJobId } from "../../routes/types";
import Piscina from "piscina";
import fs from "node:fs";
import path from "path";
import { filename as verificationWorkerFilename } from "../workers/verificationWorker";
import { v4 as uuidv4 } from "uuid";
import os from "os";
import {
  VerifyError,
  VerifyErrorExport,
  VerifyFromConfluxscanInput,
  type VerifyFromJsonInput,
  VerifyFromMetadataInput,
  type VerifyOutput,
} from "../workers/workerTypes";
import { ConfluxscanResult } from "../utils/confluxscan-util";
import { StoreService } from "../store/StoreService";
import { ChainMap } from "../../server";
import { ChainInstance } from "../../config/Loader";
import { compilerAlerts } from "../compiler/alerts";
import { readManifest } from "../compiler/manifest";
import { keccak256 } from "ethers";
import { matchBytesIgnoreCase, validABIEncoded } from "../utils/util";
import logger from "../log/logger";
import { getCreatorTx } from "../utils/contract-creation-util";

export interface VerificationOptions {
  chains: ChainMap;
  solcRepoPath: string;
  solJsonRepoPath: string;
  vyperRepoPath: string;
  feRepoPath: string;
  workerIdleTimeout?: number;
  concurrentVerificationsPerWorker?: number;
}

export class VerificationService {
  private chains: ChainMap;
  private store: StoreService;
  private workerPool: Piscina;
  private readonly workerTempDir: string;
  private closing?: Promise<void>;
  private runningTasks: Set<Promise<void>> = new Set();
  public runningTaskIds: Set<string> = new Set();

  constructor(options: VerificationOptions, store: StoreService) {
    this.chains = options.chains;
    this.store = store;

    const chains = Object.entries(options.chains).reduce(
      (acc, [chainId, chain]) => {
        acc[chainId] = chain.getSourcifyChainObj();
        return acc;
      },
      {} as Record<string, ChainInstance>,
    );

    const poolOptions = {
      filename: path.resolve(__dirname, "../workers/workerWrapper.js"),
      workerData: {
        fullpath: verificationWorkerFilename,
        solcRepoPath: options.solcRepoPath,
        solJsonRepoPath: options.solJsonRepoPath,
        vyperRepoPath: options.vyperRepoPath,
        feRepoPath: options.feRepoPath,
        chains,
      },
      minThreads: os.availableParallelism() * 0.5,
      maxThreads: os.availableParallelism() * 1.5,
      idleTimeout: options.workerIdleTimeout || 30000,
      concurrentTasksPerWorker: options.concurrentVerificationsPerWorker || 5,
    };
    // Each compiler still creates its own private workspace below this pool root.
    const root = fs.mkdtempSync(path.resolve(os.tmpdir(), "verification-"));
    this.workerTempDir = root;
    try {
      this.workerPool = new Piscina({
        ...poolOptions,
        env: { ...process.env, TMPDIR: root, TMP: root, TEMP: root },
      });
    } catch (error) {
      fs.rmdirSync(root);
      throw error;
    }
    this.workerPool.on("message", compilerAlerts.handle);
  }

  public async init() {
    readManifest();
    return true;
  }

  public close() {
    return (this.closing ??= this.stopWorkers());
  }

  private async stopWorkers() {
    // Wait for thread exit before removing workspaces left by interrupted tasks.
    await this.workerPool.destroy();
    try {
      await Promise.all(this.runningTasks);
    } finally {
      await fs.promises.rm(this.workerTempDir, { recursive: true, force: true });
    }
  }

  public async verifyFromJsonInputViaWorker(
    verificationEndpoint: string,
    chainId: number,
    address: string,
    jsonInput: SolidityJsonInput | VyperJsonInput | FeJsonInput,
    compilerVersion: string,
    compilationTarget: CompilationTarget,
    creationTransactionHash?: string,
    constructorArguments?: string,
    licenseType?: number,
    contractLabel?: string,
  ): Promise<VerificationJobId> {
    const verificationId = await this.store.storeVerificationJob(
      new Date(),
      chainId,
      address,
      verificationEndpoint,
    );

    const input: VerifyFromJsonInput = {
      chainId,
      address,
      jsonInput,
      compilerVersion,
      compilationTarget,
      creationTransactionHash,
      constructorArguments,
      licenseType,
      contractLabel,
      traceId: asyncLocalStorage.getStore()?.traceId,
    };

    this.runInBackground(
      verificationId,
      this.verifyViaWorker(verificationId, "verifyFromJsonInput", input)
    );

    return verificationId;
  }

  public async verifyFromMetadataViaWorker(
    verificationEndpoint: string,
    chainId: number,
    address: string,
    metadata: Metadata,
    sources: Record<string, string>,
    creationTransactionHash?: string,
  ): Promise<VerificationJobId> {
    const verificationId = await this.store.storeVerificationJob(
      new Date(),
      chainId,
      address,
      verificationEndpoint,
    );

    const input: VerifyFromMetadataInput = {
      chainId,
      address,
      metadata,
      sources,
      creationTransactionHash,
      traceId: asyncLocalStorage.getStore()?.traceId,
    };

    this.runInBackground(
      verificationId,
      this.verifyViaWorker(verificationId, "verifyFromMetadata", input)
    );

    return verificationId;
  }

  public async verifyFromConfluxscanViaWorker(
    verificationEndpoint: string,
    chainId: number,
    address: string,
    confluxscanResult: ConfluxscanResult
  ): Promise<VerificationJobId> {
    const verificationId = await this.store.storeVerificationJob(
      new Date(),
      chainId,
      address,
      verificationEndpoint
    );

    const input: VerifyFromConfluxscanInput = {
      chainId,
      address,
      confluxscanResult,
      traceId: asyncLocalStorage.getStore()?.traceId
    };

    this.runInBackground(
      verificationId,
      this.verifyViaWorker(verificationId, "verifyFromConfluxscan", input)
    );

    return verificationId;
  }

  public async verifyFromCrossChainViaWorker(
    verificationEndpoint: string,
    chainId: number,
    address: string,
    linkChainIds?: number[],
    creationTransactionHash?: string
  ): Promise<VerificationJobId> {
    const verificationId = await this.store.storeVerificationJob(
      new Date(),
      chainId,
      address,
      verificationEndpoint,
    );

    const chain = this.chains[chainId];
    const bytecode = await chain.getBytecode(address);

    if (bytecode === "0x") {
      await this.store.setJobError(verificationId, new Date(), {
        customCode: "contract_not_deployed",
        errorId: uuidv4(),
      });
      return verificationId;
    }

    let foundCreationTxHash = creationTransactionHash || undefined;
    let creationBytecode: string | undefined;
    try {
      foundCreationTxHash =
        foundCreationTxHash ||
        (await getCreatorTx(chain, address)) ||
        undefined;
      creationBytecode = foundCreationTxHash
        ? (await chain.getContractCreationBytecodeAndReceipt(address, foundCreationTxHash)).creationBytecode
        : undefined;
    } catch (error: any) {
      // Creation lookup errors are part of the verification job result.  Do
      // not reject the HTTP request: clients poll the job and need the actual
      // reason (for example an address/transaction mismatch).
      await this.store.setJobError(verificationId, new Date(), {
        customCode: "internal_error",
        errorId: uuidv4(),
        creationTransactionHash: foundCreationTxHash,
        errorData: {
          message: error?.message || String(error),
          address,
          creationTransactionHash: foundCreationTxHash,
        },
      } as any);
      return verificationId;
    }

    await this.store
      .insertNewSimilarContract(
        chainId,
        address,
        keccak256(bytecode),
        linkChainIds,
        creationBytecode,
        {
          verificationId,
          finishTime: new Date(),
        },
      )
      .catch((error) => {
        let errorExport: VerifyErrorExport;
        if (error instanceof NotFoundError) {
          errorExport = {
            customCode: "no_similar_match_found",
            errorId: uuidv4(),
          };
        } else {
          errorExport = {
            customCode: "internal_error",
            errorId: uuidv4(),
          };
          this.logInternalErrorPath("verify_from_crosschain_insert_similar_contract", {
            verificationId,
            chainId,
            address,
            linkChainIds,
            hasCreationBytecode: !!creationBytecode,
            foundCreationTxHash,
            error,
            errorId: errorExport.errorId,
          });
        }
        return this.store.setJobError(verificationId, new Date(), errorExport);
      });

    return verificationId;
  }

  public isRunning(verificationId: string): boolean {
    return this.runningTaskIds.has(verificationId);
  }

  private verifyViaWorker(
    verificationId: VerificationJobId,
    functionName: string,
    input:
      | VerifyFromJsonInput
      | VerifyFromMetadataInput
      | VerifyFromConfluxscanInput,
  ): Promise<void> {
    const { constructorArguments, licenseType, contractLabel } = input as any;
    return this.workerPool
      .run(input, { name: functionName })
      .then((output: VerifyOutput) => {
        if (output.verificationExport) {
          if (constructorArguments) {
            if (!validABIEncoded(constructorArguments)) {
              throw new VerifyError({
                customCode: "constructor_args_not_abi_encoded",
                errorId: uuidv4()
              });
            }

            const expectValue =
              output.verificationExport.transformations?.creation.values
                .constructorArguments || "";
            logger.info("Check constructor arguments", {
              address: output.verificationExport.address,
              chainId: output.verificationExport.chainId,
              constructorArguments,
              expectValue
            });

            if (!matchBytesIgnoreCase(constructorArguments, expectValue)) {
              throw new VerifyError({
                customCode: "constructor_args_not_match",
                errorId: uuidv4()
              });
            }
          }
          return output.verificationExport;
        } else if (output.errorExport) {
          throw new VerifyError(output.errorExport);
        }
        const errorMessage = `The worker did not return a verification export nor an error export. This should never happen.`;
        throw new Error(errorMessage);
      })
      .then((verification: VerificationExport) => {
        return this.store.storeVerification(
          verification,
          {
            verificationId,
            finishTime: new Date()
          },
          licenseType,
          contractLabel
        );
      })
      .catch((error) => {
        let errorExport: VerifyErrorExport;
        if (error instanceof VerifyError) {
          // error comes from the verification worker
          logger.debug("Received verification error from worker", {
            verificationId,
            errorExport: {
              ...error.errorExport,
              // Don't log the full bytecodes because it's too long
              onchainRuntimeCode: error.errorExport?.onchainRuntimeCode
                ? error.errorExport.onchainRuntimeCode.slice(0, 200) + "..."
                : error.errorExport?.onchainRuntimeCode,
              recompiledRuntimeCode: error.errorExport?.recompiledRuntimeCode
                ? error.errorExport.recompiledRuntimeCode.slice(0, 200) + "..."
                : error.errorExport?.recompiledRuntimeCode,
              onchainCreationCode: error.errorExport?.onchainCreationCode
                ? error.errorExport.onchainCreationCode.slice(0, 200) + "..."
                : error.errorExport?.onchainCreationCode,
              recompiledCreationCode: error.errorExport?.recompiledCreationCode
                ? error.errorExport.recompiledCreationCode.slice(0, 200) + "..."
                : error.errorExport?.recompiledCreationCode
            }
          });
          errorExport = error.errorExport;
        } else if (error instanceof ConflictError) {
          // returned by StorageService if match already exists and new one is not better
          errorExport = {
            customCode: "already_verified",
            errorId: uuidv4()
          };
        } else {
          errorExport = {
            customCode: "internal_error",
            errorId: uuidv4()
          };
          this.logInternalErrorPath("verify_via_worker_unexpected_error", {
            verificationId,
            functionName,
            inputChainId: (input as any)?.chainId,
            inputAddress: (input as any)?.address,
            inputTraceId: (input as any)?.traceId,
            error,
            errorId: errorExport.errorId
          });
        }

        return this.store.setJobError(verificationId, new Date(), errorExport);
      });
  }

  private logInternalErrorPath(path: string, context: Record<string, unknown>) {
    logger.error("Verification internal_error path triggered", {
      internalErrorPath: path,
      ...context,
    });
  }

  private runInBackground(verificationId: string, promise: Promise<void>): void {
    const task = promise.finally(() => {
      this.runningTaskIds.delete(verificationId);
      this.runningTasks.delete(task);
    });
    this.runningTaskIds.add(verificationId);
    this.runningTasks.add(task);
  }
}
