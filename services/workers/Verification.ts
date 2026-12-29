import { gte, lt } from "semver";
import {
  AuxdataStyle,
  decode as decodeBytecode,
  SolidityDecodedObject,
  splitAuxdata,
  VyperDecodedObject
} from "@ethereum-sourcify/bytecode-utils";
import {
  BytecodeMatchingResult,
  CompiledContractCborAuxdata,
  extractAuxdataTransformation,
  extractCallProtectionTransformation,
  extractConstructorArgumentsTransformation,
  extractImmutablesTransformation,
  extractLibrariesTransformation,
  StringMap,
  SolidityBugType,
  SourcifyChain,
  SourcifyLibError,
  Transformation,
  TransformationValues,
  VerificationError,
  VerificationExport,
  VerificationStatus,
  CompilationTarget
} from "@ethereum-sourcify/lib-sourcify";
import {
  VyperOutputContract,
  ImmutableReferences,
  SolidityOutputContract,
  FeOutputContract,
  SoliditySettings,
  Metadata
} from "@ethereum-sourcify/compilers-types";
import { AbstractCompilation } from "../compilation/AbstractCompilation";
import { SolidityCompilation } from "../compilation/SolidityCompilation";
import { VyperCompilation } from '../compilation/VyperCompilation';
import {
  blueprintDeployerBytecode,
  parseBlueprintPreamble,
} from "../utils/erc5202-util";
import { SolidityMetadataContract } from "../validation/SolidityMetadataContract";
import logger from "../log/logger";


function auxdataLacksMetadataOrIntegrityHash(
  auxdata: CompiledContractCborAuxdata[string],
  compilation: AbstractCompilation,
): boolean {
  try {
    if (
      compilation.auxdataStyle === AuxdataStyle.SOLIDITY &&
      gte(compilation.compilerVersion, '0.4.7')
    ) {
      const { ipfs, bzzr0, bzzr1 } = decodeBytecode(
        auxdata.value,
        compilation.auxdataStyle,
      ) as SolidityDecodedObject;
      return ipfs === undefined && bzzr0 === undefined && bzzr1 === undefined;
    } else if (
      compilation.auxdataStyle === AuxdataStyle.VYPER &&
      gte(
        (compilation as VyperCompilation).compilerVersionCompatibleWithSemver,
        '0.4.1',
      )
    ) {
      const { integrity } = decodeBytecode(
        auxdata.value,
        compilation.auxdataStyle,
      ) as VyperDecodedObject;
      return integrity === undefined;
    } else {
      return true;
    }
  } catch {
    return true;
  }
}

export class Verification {
  // Bytecodes
  private _onchainRuntimeBytecode?: string;
  private _onchainCreationBytecode?: string;

  // Transformations
  private runtimeTransformations: Transformation[] = [];
  private creationTransformations: Transformation[] = [];
  private runtimeTransformationValues: TransformationValues = {};
  private creationTransformationValues: TransformationValues = {};

  // Match status
  private runtimeMatch: VerificationStatus = null;
  private creationMatch: VerificationStatus = null;
  private runtimeLibraryMap?: StringMap;
  private creationLibraryMap?: StringMap;
  private blockNumber?: number;
  private txIndex?: number;
  private deployer?: string;

  constructor(
    public compilation: AbstractCompilation,
    private sourcifyChain: SourcifyChain,
    public address: string,
    private creatorTxHash?: string,
  ) {}

  async verifyWithBestEfforts() {
    const fullQualifyNames =
      await this.compilation.compileAndReturnContractFullQualifyNames();

    let compilationTarget: CompilationTarget | undefined;
    for (const fqn of fullQualifyNames) {
      this.compilation.compilationTarget = fqn;

      try {
        await this.verify();
        if (compilationTarget) {
          throw new SourcifyLibError({
            code: "invalid_compilation_target",
            compilationTargets: [] as string[],
          });
        }
        compilationTarget = fqn;
      } catch (e: any) {
        if (e.code === "bytecode_length_mismatch" || e.code === "no_match") {
          continue;
        }
        throw e;
      }
    }

    if (compilationTarget) {
      this.compilation.compilationTarget = compilationTarget;
      await this.verify();
    } else {
      throw new VerificationError({ code: "no_match" });
    }
  }

  async verify({
    forceEmscripten = false,
  }: { forceEmscripten?: boolean } = {}): Promise<void> {
    logger.info("Verifying contract", {
      address: this.address,
      chainId: this.chainId,
    });

    try {
      // fetch once
      if (!this._onchainRuntimeBytecode) {
        this._onchainRuntimeBytecode = await this.sourcifyChain.getBytecode(
          this.address,
        );
      }
    } catch (e: any) {
      throw new VerificationError({
        code: "cannot_fetch_bytecode",
        address: this.address,
        chainId: this.chainId.toString(),
      });
    }

    if (this.onchainRuntimeBytecode === "0x") {
      if (!this.creatorTxHash) {
        throw new VerificationError({
          code: "contract_not_deployed",
          address: this.address,
          chainId: this.chainId.toString()
        });
      }

      const creatorTx = await this.sourcifyChain.getTx(this.creatorTxHash);
      const blockNumber = creatorTx.blockNumber || undefined;
      this._onchainRuntimeBytecode = await this.sourcifyChain.getBytecode(
        this.address, blockNumber
      );

      if (this.onchainRuntimeBytecode === "0x") {
        throw new VerificationError({
          code: "contract_not_deployed",
          address: this.address,
          chainId: this.chainId.toString()
        });
      }
    }

    // Compile the contract
    await this.compilation.compile(forceEmscripten);

    // Before proceeding with the verification, check if the onchain auxdata doesn't match the recompiled auxdata
    // If it doesn't, we try to find perfect metadata and recompile the contract with the new sources
    await this.checkForPerfectMetadata(forceEmscripten);

    const compiledRuntimeBytecode = this.compilation.runtimeBytecode;
    const compiledCreationBytecode = this.compilation.creationBytecode;

    if (compiledRuntimeBytecode === "0x" || compiledCreationBytecode === "0x") {
      throw new VerificationError({
        code: "compiled_bytecode_is_zero",
      });
    }

    // Early bytecode length check:
    // - For Solidity: bytecode lengths must match exactly, except for extra file input bug or no metadata onchain
    // - For Vyper: recompiled bytecode must not be longer than onchain as Vyper appends immutables at deployment
    // We cannot do an early check for creation bytecode length mismatch because
    // creation bytecode length can differ due to constructor arguments being appended at the end
    if (
      this.compilation.language === 'Vyper' &&
      compiledRuntimeBytecode.length > this.onchainRuntimeBytecode.length
    ) {
      throw new VerificationError({
        code: 'bytecode_length_mismatch',
      });
    }
    if (
      this.compilation.language === 'Solidity' &&
      compiledRuntimeBytecode.length !== this.onchainRuntimeBytecode.length
    ) {
      // Before throwing the bytecode length mismatch error, check for Solidity extra file input bug
      const solidityBugType = this.handleSolidityExtraFileInputBug();
      if (solidityBugType === SolidityBugType.EXTRA_FILE_INPUT_BUG) {
        throw new VerificationError({
          code: 'extra_file_input_bug',
        });
      }

      // Before throwing the bytecode length mismatch error, check if onchain bytecode has no Solidity metadata
      // If the onchain bytecode has no metadata, we can still verify it as a partial match
      // See https://github.com/argotorg/sourcify/issues/2374
      let noSolidityMetadataInOnchainBytecode = false;
      try {
        const decodedOnchainAuxdata = decodeBytecode(
          this.onchainRuntimeBytecode,
          AuxdataStyle.SOLIDITY,
        );
        if (
          !decodedOnchainAuxdata.ipfs &&
          !decodedOnchainAuxdata.bzzr0 &&
          !decodedOnchainAuxdata.bzzr1
        ) {
          noSolidityMetadataInOnchainBytecode = true;
        }
      } catch (err: any) {
        // If decoding fails, assume no metadata is present
        noSolidityMetadataInOnchainBytecode = true;
      }
      // If there is no Solidity metadata in onchain bytecode, we can proceed with verification as a partial match
      if (!noSolidityMetadataInOnchainBytecode) {
        throw new VerificationError({
          code: 'bytecode_length_mismatch',
        });
      }
    }

    // We need to manually generate the auxdata positions because they are not automatically produced during compilation
    // Read more: https://docs.sourcify.dev/blog/finding-auxdatas-in-bytecode/
    try {
      await this.compilation.generateCborAuxdataPositions();
    } catch {
      // Continue verification even if cbor auxdata positions cannot be generated
      // In case of an auxdata transformation, the error will be thrown later
    }

    // Try to match onchain runtime bytecode with compiled runtime bytecode
    try {
      logger.debug("Matching with runtime bytecode", {
        chain: this.chainId,
        address: this.address,
      });
      await this.matchWithRuntimeBytecode();
    } catch (e: any) {
      logger.warn("Error matching with runtime bytecode", {
        chain: this.chainId,
        address: this.address,
        error: e.message,
      });
    }

    if (
      this.compilation instanceof SolidityCompilation &&
      this.runtimeMatch === null
    ) {
      // Handle Solidity extra file input bug
      let solidityBugType = this.handleSolidityExtraFileInputBug();
      if (solidityBugType === SolidityBugType.EXTRA_FILE_INPUT_BUG) {
        throw new VerificationError({
          code: "extra_file_input_bug",
        });
      }

      // Handle Solidity IR output ordering bug
      solidityBugType =
        await this.handleSolidityIROutputOrderingBug(forceEmscripten);
      if (solidityBugType === SolidityBugType.IR_OUTPUT_ORDERING_BUG) {
        return await this.verify({ forceEmscripten: true });
      }
    }

    // Try to match onchain creation bytecode with compiled creation bytecode
    if (this.creatorTxHash) {
      try {
        logger.debug("Matching with creation tx", {
          chain: this.chainId,
          address: this.address,
          creatorTxHash: this.creatorTxHash,
        });

        // fetch once
        if (!this._onchainCreationBytecode) {
          // Get creation transaction data
          const creatorTx = await this.sourcifyChain.getTx(this.creatorTxHash);
          this.blockNumber = creatorTx.blockNumber || undefined;
          this.deployer = creatorTx.from;

          const { creationBytecode, txReceipt } =
            await this.sourcifyChain.getContractCreationBytecodeAndReceipt(
              this.address,
              this.creatorTxHash,
              creatorTx,
            );
          this._onchainCreationBytecode = creationBytecode;
          this.txIndex = txReceipt.index;
        }
      } catch (e: any) {
        logger.warn("Error matching with creation tx", {
          chain: this.chainId,
          address: this.address,
          creatorTxHash: this.creatorTxHash,
          error: e.message,
        });
        this.creatorTxHash = undefined;
      }
    }

    // If we found the onchain creation bytecode, we try to match it with the compiled creation bytecode
    if (this._onchainCreationBytecode) {
      logger.debug('Matching with creation tx', {
        chain: this.chainId,
        address: this.address,
        creatorTxHash: this.creatorTxHash,
      });
      try {
        await this.matchWithCreationTx();
      } catch (e: any) {
        logger.debug('Error matching with creation tx', {
          chain: this.chainId,
          address: this.address,
          creatorTxHash: this.creatorTxHash,
          error: e.message,
        });
      }
    }

    if (this.creationMatch !== null || this.runtimeMatch !== null) {
      logger.info("Verified contract", {
        address: this.address,
        chainId: this.chainId,
        runtimeMatch: this.runtimeMatch,
        creationMatch: this.creationMatch,
      });
      return;
    }

    throw new VerificationError({
      code: "no_match",
    });
  }

  private async checkForPerfectMetadata(forceEmscripten: boolean) {
    try {
      const [, onchainAuxdata] = splitAuxdata(
        this.onchainRuntimeBytecode,
        AuxdataStyle.SOLIDITY,
      );
      const [, recompiledAuxdata] = splitAuxdata(
        this.compilation.runtimeBytecode,
        AuxdataStyle.SOLIDITY,
      );
      if (
        this.compilation instanceof SolidityCompilation &&
        onchainAuxdata !== recompiledAuxdata
      ) {
        const solidityMetadataContract = new SolidityMetadataContract(
          this.compilation.metadata,
          Object.keys(this.compilation.jsonInput.sources).map((source) => ({
            path: source,
            content: this.compilation.jsonInput.sources[source].content,
          })),
        );
        if (
          await solidityMetadataContract.tryToFindPerfectMetadata(
            this.onchainRuntimeBytecode,
          )
        ) {
          this.compilation = await solidityMetadataContract.createCompilation(
            this.compilation.compiler,
          );
          await this.compilation.compile(forceEmscripten);
        }
      }
    } catch (e) {
      // If we fail to find perfect metadata, we proceed with the verification
    }
  }

  handleSolidityExtraFileInputBug(): SolidityBugType {
    // Case when extra unused files in compiler input cause different bytecode
    // See issues:
    //   https://github.com/ethereum/sourcify/issues/618
    //   https://github.com/ethereum/solidity/issues/14250
    //   https://github.com/ethereum/solidity/issues/14494
    const [, deployedAuxdata] = splitAuxdata(
      this.onchainRuntimeBytecode,
      AuxdataStyle.SOLIDITY,
    );
    const [, recompiledAuxdata] = splitAuxdata(
      this.compilation.runtimeBytecode,
      AuxdataStyle.SOLIDITY,
    );
    // Metadata hashes match but bytecodes don't match.
    if (
      deployedAuxdata === recompiledAuxdata &&
      (this.compilation.jsonInput.settings as SoliditySettings).optimizer
        ?.enabled
    ) {
      return SolidityBugType.EXTRA_FILE_INPUT_BUG;
    }
    return SolidityBugType.NONE;
  }

  async handleSolidityIROutputOrderingBug(
    forceEmscripten: boolean,
  ): Promise<SolidityBugType> {
    // Handle Solidity specific verification bug cases
    const settings = this.compilation.jsonInput.settings as SoliditySettings;

    // Handle when <0.8.21 and with viaIR and with optimizer disabled
    // See issues:
    //   https://github.com/ethereum/sourcify/issues/1088
    if (
      !forceEmscripten && // Enter this case only if we are not already forcing Emscripten
      lt(this.compilation.compilerVersion, "0.8.21") &&
      !settings.optimizer?.enabled &&
      settings.viaIR
    ) {
      logger.info("Force Emscripten compiler", {
        address: this.address,
        chainId: this.chainId,
      });

      // Try to verify again with Emscripten
      return SolidityBugType.IR_OUTPUT_ORDERING_BUG;
    }

    return SolidityBugType.NONE;
  }

  private async matchBytecodes(
    isCreation: boolean,
    populatedRecompiledBytecode: string,
  ): Promise<BytecodeMatchingResult> {
    // Here we use bytecodes from the context because they are already processed
    const onchainBytecode = isCreation
      ? this.onchainCreationBytecode
      : this.onchainRuntimeBytecode;

    const cborAuxdata = isCreation
      ? this.compilation.creationBytecodeCborAuxdata
      : this.compilation.runtimeBytecodeCborAuxdata;

    const linkReferences = isCreation
      ? this.compilation.creationLinkReferences
      : this.compilation.runtimeLinkReferences;

    const result: BytecodeMatchingResult = {
      match: null,
      transformations: [],
      transformationValues: {},
      populatedRecompiledBytecode,
    };

    // Library transformations can be in both the runtime bytecode and creation bytecode, hence done here in `matchBytecodes` method.
    const librariesTransformationResult = extractLibrariesTransformation(
      populatedRecompiledBytecode,
      onchainBytecode,
      linkReferences,
    );
    const libraryMap = librariesTransformationResult.libraryMap;
    populatedRecompiledBytecode =
      librariesTransformationResult.populatedRecompiledBytecode;

    // Direct bytecode match
    const doBytecodesMatch = isCreation
      ? onchainBytecode.startsWith(populatedRecompiledBytecode)
      : populatedRecompiledBytecode === onchainBytecode;

    if (doBytecodesMatch) {
      // If there is perfect match but auxdata doesn't contain any metadata / integrity hash, return partial match
      if (
        !cborAuxdata ||
        Object.keys(cborAuxdata).length === 0 ||
        Object.values(cborAuxdata).some((auxdata) =>
          auxdataLacksMetadataOrIntegrityHash(auxdata, this.compilation),
        )
      ) {
        result.match = 'partial';
      } else {
        result.match = 'perfect';
      }

      result.libraryMap = libraryMap;
      result.transformations = librariesTransformationResult.transformations;
      result.transformationValues =
        librariesTransformationResult.transformationValues;
      return result;
    }

    // If bytecodes don't match and no auxdata to ignore, return null
    if (!cborAuxdata || Object.keys(cborAuxdata).length === 0) {
      return result;
    }

    const auxdataTransformationResult = extractAuxdataTransformation(
      populatedRecompiledBytecode,
      onchainBytecode,
      cborAuxdata,
    );

    result.populatedRecompiledBytecode =
      auxdataTransformationResult.populatedRecompiledBytecode;

    /* eslint-disable indent */
    const doPopulatedBytecodesMatch = isCreation
      ? onchainBytecode.startsWith(
          auxdataTransformationResult.populatedRecompiledBytecode,
        )
      : auxdataTransformationResult.populatedRecompiledBytecode ===
        onchainBytecode;
    /* eslint-enable indent */

    // ERC5202 contract verification
    let doBlueprintBytecodesMatch;
    const initCode = Buffer.from(
      this.compilation.creationBytecode.slice(2),
      "hex",
    );
    if (isCreation) {
      const blueprintBytecode = blueprintDeployerBytecode(initCode);
      doBlueprintBytecodesMatch = blueprintBytecode.equals(
        Buffer.from(onchainBytecode.slice(2), "hex"),
      );
      if (doBlueprintBytecodesMatch) {
        result.populatedRecompiledBytecode = `0x${blueprintBytecode.toString("hex")}`;
      }
    } else {
      const runtimeCode = Buffer.from(onchainBytecode.slice(2), "hex");
      try {
        const { initCode: parsedInitCode } =
          parseBlueprintPreamble(runtimeCode);
        doBlueprintBytecodesMatch = parsedInitCode.equals(initCode);
      } catch (e) {
        if (e instanceof Error) {
          logger.info(`Check blueprint deployment.`, e.message);
        } else {
          throw e;
        }
      }
    }

    if (doPopulatedBytecodesMatch || doBlueprintBytecodesMatch) {
      result.match = "partial";
      result.libraryMap = libraryMap;
      result.transformations = [
        ...result.transformations,
        ...librariesTransformationResult.transformations,
        ...auxdataTransformationResult.transformations,
      ];
      result.transformationValues = {
        ...result.transformationValues,
        ...librariesTransformationResult.transformationValues,
        ...auxdataTransformationResult.transformationValues,
      };
    }

    return result;
  }

  private async matchWithRuntimeBytecode() {
    // Check if is a library with call protection
    const callProtectionTransformationResult =
      extractCallProtectionTransformation(
        this.compilation.runtimeBytecode,
        this.onchainRuntimeBytecode,
        this.compilation.language,
        this.address,
      );

    // Handle immutable references
    const immutablesTransformationResult = extractImmutablesTransformation(
      callProtectionTransformationResult.populatedRecompiledBytecode,
      this.onchainRuntimeBytecode,
      this.compilation.immutableReferences,
      this.compilation.auxdataStyle,
    );

    const matchBytecodesResult = await this.matchBytecodes(
      false,
      immutablesTransformationResult.populatedRecompiledBytecode,
    );

    this.runtimeTransformations = [
      ...callProtectionTransformationResult.transformations,
      ...immutablesTransformationResult.transformations,
      ...matchBytecodesResult.transformations,
    ];
    this.runtimeTransformationValues = {
      ...callProtectionTransformationResult.transformationValues,
      ...immutablesTransformationResult.transformationValues,
      ...matchBytecodesResult.transformationValues,
    };

    this.runtimeMatch = matchBytecodesResult.match;
    this.runtimeLibraryMap = matchBytecodesResult.libraryMap;
  }

  private async matchWithCreationTx() {
    const matchBytecodesResult = await this.matchBytecodes(
      true,
      this.compilation.creationBytecode,
    );

    if (
      matchBytecodesResult.match === "partial" ||
      matchBytecodesResult.match === "perfect"
    ) {
      const constructorTransformationResult =
        extractConstructorArgumentsTransformation(
          matchBytecodesResult.populatedRecompiledBytecode,
          this.onchainCreationBytecode,
          this.compilation.contractCompilerOutput?.abi || [],
        );
      this.creationTransformations = [
        ...matchBytecodesResult.transformations,
        ...constructorTransformationResult.transformations,
      ];
      this.creationTransformationValues = {
        ...matchBytecodesResult.transformationValues,
        ...constructorTransformationResult.transformationValues,
      };
      this.creationMatch = matchBytecodesResult.match;
      this.creationLibraryMap = matchBytecodesResult.libraryMap;
    } else {
      this.creationMatch = matchBytecodesResult.match;
    }
  }

  get status() {
    return {
      runtimeMatch: this.runtimeMatch,
      creationMatch: this.creationMatch,
    };
  }

  get onchainRuntimeBytecode() {
    if (!this._onchainRuntimeBytecode) {
      throw new VerificationError({
        code: "onchain_runtime_bytecode_not_available",
      });
    }
    return this._onchainRuntimeBytecode;
  }

  get onchainCreationBytecode() {
    if (!this._onchainCreationBytecode) {
      throw new VerificationError({
        code: "onchain_creation_bytecode_not_available",
      });
    }
    return this._onchainCreationBytecode;
  }

  get transformations() {
    return {
      runtime: {
        list: this.runtimeTransformations,
        values: this.runtimeTransformationValues,
      },
      creation: {
        list: this.creationTransformations,
        values: this.creationTransformationValues,
      },
    };
  }

  get deploymentInfo() {
    return {
      blockNumber: this.blockNumber,
      txIndex: this.txIndex,
      deployer: this.deployer,
      txHash: this.creatorTxHash,
    };
  }

  get libraryMap() {
    return {
      runtime: this.runtimeLibraryMap,
      creation: this.creationLibraryMap,
    };
  }

  get chainId() {
    return this.sourcifyChain.chainId;
  }

  /**
   * Create a plain serializable object from the verification result
   */
  export(): VerificationExport {
    let onchainRuntimeBytecode: string | undefined;
    try {
      onchainRuntimeBytecode = this.onchainRuntimeBytecode;
    } catch {
      // pass
    }
    let onchainCreationBytecode: string | undefined;
    try {
      onchainCreationBytecode = this.onchainCreationBytecode;
    } catch {
      // pass
    }

    let compilerOutputSources: Record<string, { id: number }> | undefined;
    if (this.compilation.compilerOutput?.sources) {
      if (
        this.compilation.language === 'Solidity' &&
        lt(this.compilation.compilerVersion, '0.3.6')
      ) {
        // In Solidity versions < 0.3.6 there is no id in sources
        compilerOutputSources = undefined;
      } else {
        compilerOutputSources = {};
        for (const source of Object.keys(
          this.compilation.compilerOutput.sources,
        )) {
          const id = this.compilation.compilerOutput.sources[source].id;
          compilerOutputSources[source] = {
            // In older solidity versions, source ids were strings, so we parse them to numbers
            id: typeof id === 'number' ? id : parseInt(id, 10),
          };
        }
      }
    }

    let contractCompilerOutput:
      | SolidityOutputContract
      | VyperOutputContract
      | FeOutputContract
      | undefined;
    try {
      contractCompilerOutput = this.compilation.contractCompilerOutput;
    } catch {
      // pass
    }

    let recompiledRuntimeBytecode: string | undefined;
    try {
      recompiledRuntimeBytecode = this.compilation.runtimeBytecode;
    } catch {
      // pass
    }

    let recompiledCreationBytecode: string | undefined;
    try {
      recompiledCreationBytecode = this.compilation.creationBytecode;
    } catch {
      // pass
    }

    let runtimeBytecodeCborAuxdata: CompiledContractCborAuxdata | undefined;
    try {
      runtimeBytecodeCborAuxdata = this.compilation.runtimeBytecodeCborAuxdata;
    } catch {
      // pass
    }

    let creationBytecodeCborAuxdata: CompiledContractCborAuxdata | undefined;
    try {
      creationBytecodeCborAuxdata =
        this.compilation.creationBytecodeCborAuxdata;
    } catch {
      // pass
    }

    let metadata: Metadata | undefined;
    try {
      metadata = this.compilation.metadata;
    } catch {
      // pass
    }

    let immutableReferences: ImmutableReferences | undefined;
    try {
      immutableReferences = this.compilation.immutableReferences;
    } catch {
      // pass
    }

    // Surface every top-level standard JSON input field used for compilation other than
    // language/sources/settings (e.g. Vyper's `storage_layout_overrides`) so consumers can
    // persist them.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { language, sources, settings, ...additionalInput } =
      this.compilation.jsonInput;

    return {
      address: this.address,
      chainId: this.chainId,
      status: this.status,
      onchainRuntimeBytecode,
      onchainCreationBytecode,
      transformations: this.transformations,
      deploymentInfo: this.deploymentInfo,
      libraryMap: this.libraryMap,
      compilation: {
        language: this.compilation.language,
        compilationTarget: this.compilation.compilationTarget,
        compilerVersion: this.compilation.compilerVersion,
        sources: this.compilation.sources,
        compilerOutput: { sources: compilerOutputSources },
        contractCompilerOutput: {
          abi: contractCompilerOutput?.abi,
          userdoc: contractCompilerOutput?.userdoc,
          devdoc: contractCompilerOutput?.devdoc,
          storageLayout:
            (contractCompilerOutput as SolidityOutputContract)?.storageLayout ||
            (contractCompilerOutput as VyperOutputContract)?.layout
              ?.storage_layout,
          transientStorageLayout: (
            contractCompilerOutput as SolidityOutputContract
          )?.transientStorageLayout,
          evm: {
            bytecode: {
              sourceMap: (
                contractCompilerOutput as
                  | SolidityOutputContract
                  | VyperOutputContract
              )?.evm?.bytecode?.sourceMap,
              linkReferences: (contractCompilerOutput as SolidityOutputContract)
                ?.evm?.bytecode?.linkReferences,
            },
            deployedBytecode: {
              sourceMap:
                contractCompilerOutput?.evm?.deployedBytecode?.sourceMap,
              linkReferences: (contractCompilerOutput as SolidityOutputContract)
                ?.evm?.deployedBytecode?.linkReferences,
            },
          },
        },
        runtimeBytecode: recompiledRuntimeBytecode,
        creationBytecode: recompiledCreationBytecode,
        runtimeBytecodeCborAuxdata,
        creationBytecodeCborAuxdata,
        immutableReferences: immutableReferences,
        metadata,
        jsonInput: { settings },
        ...(Object.keys(additionalInput).length > 0 ? { additionalInput } : {}),
        compilationTime: this.compilation.compilationTime,
      },
    };
  }
}
