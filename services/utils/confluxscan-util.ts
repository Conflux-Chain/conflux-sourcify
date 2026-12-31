import {
  ISolidityCompiler,
  IVyperCompiler,
  SolidityJsonInput,
  Sources,
  VyperJsonInput
} from "@ethereum-sourcify/lib-sourcify";
import {
  ChainNotFoundError,
  ConfluxscanLimitError,
  ConfluxscanRequestFailedError,
  MalformedConfluxscanResponseError,
  NotConfluxscanVerifiedError,
} from "../../routes/api/errors";
import SolidityParser from "@solidity-parser/parser";
import { Chain } from "../chain/Chain";
import axios, { HttpStatusCode } from "axios";
import logger from "../log/logger";
import { SolidityCompilation } from "../compilation/SolidityCompilation";
import { VyperCompilation } from "../compilation/VyperCompilation";
import { readManifest } from "../compiler/manifest";
import { validCompilerVersion } from "../compiler/inputs";

// Explorer tags lack a commit. Never choose between two approved builds
// of the same release, or treat a remote version list as authorization.
export const getVyperCompilerVersion = (
  compilerString: string,
): string | undefined => {
  if (!compilerString.startsWith("vyper:")) return undefined;
  const tag = compilerString.slice("vyper:".length);
  const normalized = tag.replace(/^(\d+\.\d+\.\d+)b(\d+)$/, "$1-beta.$2");
  const matches = [];
  for (const key of readManifest().keys()) {
    const version = /^vyper\/vyper\.(.+)\.linux$/.exec(key)?.[1];
    if (!version || !validCompilerVersion("Vyper", version)) continue;
    const release = version.split("+")[0];
    if (version === tag || release === tag || release === normalized) {
      matches.push(version);
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
};

export type ConfluxscanResult = {
  SourceCode: string;
  ABI: string;
  ContractName: string;
  ContractFileName?: string;
  CompilerVersion: string;
  OptimizationUsed: string;
  Runs: string;
  ConstructorArguments: string;
  EVMVersion: string;
  Library: string;
  LicenseType: string;
  Proxy: string;
  Implementation: string;
  SwarmSource: string;
};

export const parseConfluxscanJsonInput = (sourceCodeObject: string) => {
  // Confluxscan wraps the json object: {{ ... }}
  return JSON.parse(sourceCodeObject.slice(1, -1));
};

export const isConfluxscanMultipleFilesObject = (sourceCodeObject: string) => {
  try {
    return Object.keys(JSON.parse(sourceCodeObject)).length > 0;
  } catch (e) {
    return false;
  }
};

export const isConfluxscanJsonInput = (sourceCodeObject: string) => {
  if (sourceCodeObject.startsWith("{{")) {
    return true;
  }
  return false;
};

export const getSolcJsonInputFromConfluxscanResult = (
  confluxscanResult: ConfluxscanResult,
  sources: Sources,
): SolidityJsonInput => {
  const generatedSettings = {
    optimizer: {
      enabled: confluxscanResult.OptimizationUsed === "1",
      runs: parseInt(confluxscanResult.Runs),
    },
    outputSelection: {
      "*": {
        "*": ["metadata", "evm.deployedBytecode.object"],
      },
    },
    evmVersion:
      confluxscanResult.EVMVersion.toLowerCase() !== "default"
        ? confluxscanResult.EVMVersion
        : undefined,
    libraries: {}, // TODO: Check the library format
  };
  logger.debug(
    "confluxscan-util: generated compiler setting from confluxscan result",
    generatedSettings,
  );
  const solcJsonInput = {
    language: "Solidity",
    sources,
    settings: generatedSettings,
  };
  return solcJsonInput;
};

export const getContractPathFromSourcesOrThrow = (
  contractName: string,
  sources: Sources,
): string => {
  logger.debug(
    "confluxscan-util: Parsing sources for finding the contract path",
    { contractName },
  );
  let contractPath: string | undefined;
  const startTime = Date.now();
  for (const [path, { content }] of Object.entries(sources)) {
    try {
      const ast = SolidityParser.parse(content);
      SolidityParser.visit(ast, {
        ContractDefinition: (node) => {
          if (node.name === contractName) {
            contractPath = path;
            return false; // Stop visiting
          }
        },
      });
    } catch (error) {
      // Just continue, because the relevant contract might be in a different source file.
      logger.warn(
        "confluxscan-util: Error parsing source code. Ignoring this source.",
        { path, error },
      );
    }
  }
  logger.debug("confluxscan-util: Parsing for all sources done", {
    contractName,
    contractPath,
    timeInMs: Date.now() - startTime,
  });

  if (contractPath === undefined) {
    throw new MalformedConfluxscanResponseError(
      "The sources returned by Confluxscan don't include the expected contract definition.",
    );
  }

  return contractPath;
};

export const getVyperJsonInputFromSingleFileResult = (
  confluxscanResult: ConfluxscanResult,
  sources: VyperJsonInput["sources"],
): VyperJsonInput => {
  const generatedSettings = {
    outputSelection: {
      "*": ["evm.deployedBytecode.object"],
    },
    evmVersion:
      confluxscanResult.EVMVersion !== "Default"
        ? (confluxscanResult.EVMVersion as any)
        : undefined,
    search_paths: ["."],
  };
  return {
    language: "Vyper",
    sources,
    settings: generatedSettings,
  };
};

export interface ProcessedConfluxscanResult {
  compilerVersion: string;
  jsonInput: SolidityJsonInput;
  contractPath: string;
  contractName: string;
}

export const fetchFromConfluxscan = async (
  chain: Chain,
  address: string,
  apiKey?: string,
): Promise<ConfluxscanResult> => {
  if (!chain?.confluxscanApi) {
    const errorMessage = `Requested chain ${chain?.chainId} is not supported for importing from Confluxscan.`;
    throw new ChainNotFoundError(errorMessage);
  }

  const url = chain.corespace
    ? `${chain.confluxscanApi.apiURL}/contract/getsourcecode?address=${address}`
    : `${chain.confluxscanApi.apiURL}/api?module=contract&action=getsourcecode&address=${address}`;
  const usedApiKey =
    apiKey || process.env[chain.confluxscanApi.apiKeyEnvName || ""];
  logger.debug("Fetching from Confluxscan", {
    url,
    chainId: chain.chainId,
    address,
  });
  let response;
  try {
    response = await axios({
      method: "GET",
      url: `${url}&apikey=${usedApiKey || ""}`,
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      timeout: 30000,
      family: 4
    });
  } catch (e) {
    throw new ConfluxscanRequestFailedError(
      `Request to ${url}&apiKey=XXX failed.`,
    );
  }
  logger.debug("Fetched from Confluxscan", {
    url,
    chainId: chain.chainId,
    address,
  });

  if (response.status !== HttpStatusCode.Ok) {
    logger.warn("Confluxscan API error", {
      url,
      chainId: chain.chainId,
      address,
      status: response.status,
      response: JSON.stringify(response),
    });
    throw new ConfluxscanRequestFailedError(
      `Confluxscan API responded with an error. Status code: ${response.status}.`,
    );
  }

  let resultJson = await response.data;
  resultJson = toEspaceResult(resultJson, chain.corespace);
  if (
    resultJson.message === "NOTOK" &&
    resultJson.result.includes("rate limit reached")
  ) {
    logger.info("Confluxscan Rate Limit", {
      url,
      chainId: chain.chainId,
      address,
      resultJson,
    });
    throw new ConfluxscanLimitError(
      "Confluxscan API rate limit reached, try later.",
    );
  }

  if (resultJson.message === "NOTOK") {
    logger.warn("Confluxscan API error", {
      url,
      chainId: chain.chainId,
      address,
      resultJson,
    });
    throw new ConfluxscanRequestFailedError(
      "Error in Confluxscan API response. Result message: " + resultJson.result,
    );
  }

  if (resultJson.result[0].SourceCode === "") {
    logger.info("Contract not found on Confluxscan", {
      url,
      chainId: chain.chainId,
      address,
    });
    throw new NotConfluxscanVerifiedError(
      "This contract is not verified on Confluxscan.",
    );
  }

  return resultJson.result[0] as ConfluxscanResult;
};

const processSolidityResultFromConfluxscan = (
  contractResultJson: ConfluxscanResult,
): ProcessedConfluxscanResult => {
  const sourceCodeObject = contractResultJson.SourceCode;
  const contractName = contractResultJson.ContractName;
  const contractFileName = contractResultJson.ContractFileName;

  const compilerVersion =
    contractResultJson.CompilerVersion.charAt(0) === "v"
      ? contractResultJson.CompilerVersion.slice(1)
      : contractResultJson.CompilerVersion;

  let solcJsonInput: SolidityJsonInput;
  let contractPath: string | undefined;
  // SourceCode can be the Solidity code if there is only one contract file, or the json object if there are multiple files
  if (isConfluxscanJsonInput(sourceCodeObject)) {
    logger.debug("Confluxscan solcJsonInput contract found");
    solcJsonInput = parseConfluxscanJsonInput(sourceCodeObject);
    if (solcJsonInput?.settings) {
      // Tell compiler to output metadata and bytecode
      solcJsonInput.settings["outputSelection"] = {
        "*": {
          "*": ["metadata", "evm.deployedBytecode.object"],
        },
      };
    }
    contractPath =
      contractFileName ||
      getContractPathFromSourcesOrThrow(contractName, solcJsonInput.sources);
  } else if (isConfluxscanMultipleFilesObject(sourceCodeObject)) {
    logger.debug("Confluxscan Solidity multiple file contract found");
    const sources = JSON.parse(sourceCodeObject) as Sources;
    solcJsonInput = getSolcJsonInputFromConfluxscanResult(
      contractResultJson,
      sources,
    );
    contractPath = getContractPathFromSourcesOrThrow(contractName, sources);
  } else {
    logger.debug("Confluxscan Solidity single file contract found");
    contractPath = contractResultJson.ContractName + ".sol";
    const sources = {
      [contractPath]: {
        content: sourceCodeObject,
      },
    };
    solcJsonInput = getSolcJsonInputFromConfluxscanResult(
      contractResultJson,
      sources,
    );
  }

  return {
    compilerVersion,
    jsonInput: solcJsonInput,
    contractPath,
    contractName,
  };
};

const processVyperResultFromConfluxscan = async (
  contractResultJson: ConfluxscanResult,
): Promise<ProcessedConfluxscanResult> => {
  const sourceCodeProperty = contractResultJson.SourceCode;

  const compilerVersion = getVyperCompilerVersion(
    contractResultJson.CompilerVersion,
  );
  if (!compilerVersion) {
    const errorMessage =
      "Could not map the Vyper version from Confluxscan to a valid compiler version.";
    throw new MalformedConfluxscanResponseError(errorMessage);
  }

  let contractName: string;
  let contractPath: string;
  let vyperJsonInput: VyperJsonInput;
  if (isConfluxscanJsonInput(sourceCodeProperty)) {
    logger.debug("Confluxscan vyperJsonInput contract found");

    const parsedJsonInput = parseConfluxscanJsonInput(sourceCodeProperty);

    // Confluxscan derives the ContractName from the @title natspec. Therefore, we cannot use the ContractName to find the contract path.
    contractPath = Object.keys(parsedJsonInput.settings.outputSelection)[0];

    // contractPath can be also be "*" or "<unknown>", in the case of "<unknown>" both contractPath and contractName will be "<unknown>"
    if (contractPath === "*") {
      // in the case of "*", we extract the contract path from the sources using `ContractName`
      contractPath = Object.keys(parsedJsonInput.sources).find((source) =>
        source.includes(contractResultJson.ContractName),
      )!;
      if (!contractPath) {
        const errorMessage =
          "The json input sources in the response from Confluxscan don't include the expected contract.";
        throw new MalformedConfluxscanResponseError(errorMessage);
      }
    }

    // We need to use the name from the contractPath, because VyperCheckedContract uses it for selecting the compiler output.
    contractName = contractPath.split("/").pop()!.split(".")[0];

    vyperJsonInput = {
      language: "Vyper",
      sources: parsedJsonInput.sources,
      settings: parsedJsonInput.settings,
    };
  } else {
    logger.debug("Confluxscan Vyper single file contract found");

    // Since the ContractName from Confluxscan is derived from the @title natspec, it can contain spaces.
    // To be safe we also remove \n and \r characters
    contractName = contractResultJson.ContractName.replace(/\s+/g, "")
      .replace(/\n/g, "")
      .replace(/\r/g, "");
    contractPath = contractName + ".vy";

    // The Vyper compiler has a bug where it throws if there are \r characters in the source code:
    // https://github.com/vyperlang/vyper/issues/4297
    const sourceCode = sourceCodeProperty.replace(/\r/g, "");
    const sources = {
      [contractPath]: { content: sourceCode },
    };

    vyperJsonInput = getVyperJsonInputFromSingleFileResult(
      contractResultJson,
      sources,
    );
  }

  if (!vyperJsonInput.settings) {
    const errorMessage =
      "Couldn't get Vyper compiler settings from Confluxscan.";
    throw new MalformedConfluxscanResponseError(errorMessage);
  }

  return {
    compilerVersion,
    jsonInput: vyperJsonInput,
    contractPath,
    contractName,
  };
};

const isVyperResult = (
  confluxscanResult: ConfluxscanResult,
): boolean => {
  return confluxscanResult.CompilerVersion.startsWith("vyper");
};

function toEspaceResult(json: any, corespace?: boolean) {
  if (!corespace) {
    return json;
  }

  json["status"] = json.code === 0 ? "1" : "0";
  json["result"] = json.data;
  delete json["code"];
  delete json["data"];

  return json;
}

export async function getCompilationFromEtherscanResult(
  etherscanResult: ConfluxscanResult,
  solc: ISolidityCompiler,
  vyperCompiler: IVyperCompiler,
): Promise<SolidityCompilation | VyperCompilation> {
  let compilation: SolidityCompilation | VyperCompilation;
  if (isVyperResult(etherscanResult)) {
    const processedResult =
      await processVyperResultFromConfluxscan(etherscanResult);
    compilation = new VyperCompilation(
      vyperCompiler,
      processedResult.compilerVersion,
      processedResult.jsonInput as VyperJsonInput,
      {
        path: processedResult.contractPath,
        name: processedResult.contractName,
      },
    );
  } else {
    const processedResult = processSolidityResultFromConfluxscan(etherscanResult);
    compilation = new SolidityCompilation(
      solc,
      processedResult.compilerVersion,
      processedResult.jsonInput as SolidityJsonInput,
      {
        path: processedResult.contractPath,
        name: processedResult.contractName,
      },
    );
  }
  return compilation;
}
