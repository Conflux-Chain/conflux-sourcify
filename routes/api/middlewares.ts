import { compilerArtifacts, UnsupportedCompilerError } from "../../services/compiler/manifest";
import { Request, Response, NextFunction } from "express";
import {
  AlreadyVerifiedError,
  ChainNotFoundError,
  DuplicateVerificationRequestError,
  getChainId,
  InvalidParametersError as InvalidParameterError,
  InvalidParametersError,
} from "./errors";
import { validCompilerVersion, validFeInput } from "../../services/compiler/inputs";
import { getAddress } from "ethers";
import {
  FIELDS_TO_STORED_PROPERTIES,
  SUPPORTED_ADDITIONAL_INPUT_FIELDS
} from "../../services/store/Tables";
import { reduceAccessorStringToProperty } from "../../services/utils/util";
import { Services } from "../../services/services";
import type {
  Metadata,
  SolidityJsonInput,
  VyperJsonInput,
  FeJsonInput,
} from "@ethereum-sourcify/lib-sourcify";
import { ChainMap } from "../../server";
import logger from "../../services/log/logger";

export function validateChainId(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const chainMap = req.app.get("chains") as ChainMap;
  const keys = new Set(Object.keys(chainMap));
  if (!keys.has(req.params.chainId as string) || !chainMap[req.params.chainId as string]) {
    logger.info("Invalid chainId in params", {
      params: req.params,
    });
    throw new ChainNotFoundError(`Chain ${req.params.chainId} not found`);
  }
  next();
}

export function validateAddress(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const chainMap = req.app.get("chains") as ChainMap;
  const chain = chainMap?.[req.params.chainId as string];
  const rawAddressParam = req.params.address;
  const rawAddress = Array.isArray(rawAddressParam)
    ? rawAddressParam[0]
    : rawAddressParam;
  const looksLikeConfluxBase32 = /^cfx(test)?:/i.test(rawAddress ?? "");

  try {
    // Checksum the address
    req.params.address = getAddress(rawAddress as string);
  } catch (err: any) {
    logger.info("Invalid address in params", {
      errorMessage: err.message,
      errorStack: err.stack,
      method: req.method,
      path: req.originalUrl,
      chainId: req.params.chainId,
      chainName: chain?.name,
      corespace: chain?.corespace,
      rawAddress,
      looksLikeConfluxBase32,
      validator: "ethers.getAddress",
      params: req.params,
    });
    const expectedFormat =
      "Expected a 0x-prefixed 20-byte hex address (EVM format), e.g. 0x8af20b946f7a8660bfa3fa28e30db9359ca11d62";
    const base32Hint = looksLikeConfluxBase32
      ? " Conflux base32 addresses (cfx:/cfxtest:) are not accepted on this endpoint."
      : "";
    throw new InvalidParameterError(
      `Invalid address: ${req.params.address}. ${expectedFormat}.${base32Hint}`,
    );
  }

  next();
}

export function validateFieldsAndOmit(
  req: Request & { query: { fields?: string; omit?: string } },
  res: Response,
  next: NextFunction,
) {
  if (req.query.fields && req.query.omit) {
    throw new InvalidParametersError("Cannot specify both fields and omit");
  }

  const fields = req.query.fields?.split(",");
  const omits = req.query.omit?.split(",");

  const validateField = (fullField: string) => {
    const splitField = fullField.split(".");
    if (splitField.length > 2) {
      throw new InvalidParametersError(
        `Field selector cannot have more than one level subselectors: ${fullField}`,
      );
    }

    try {
      reduceAccessorStringToProperty(fullField, FIELDS_TO_STORED_PROPERTIES);
    } catch (e) {
      throw new InvalidParametersError(
        `Field selector ${fullField} is not a valid field`,
      );
    }
  };

  if (fields?.includes("all")) {
    if (fields.length > 1) {
      throw new InvalidParametersError(
        "Cannot specify 'all' with other fields",
      );
    }
    // If all is requested, overwrite the requested fields with all existing ones
    req.query.fields = Object.keys(FIELDS_TO_STORED_PROPERTIES).join(",");
  } else {
    fields?.forEach(validateField);
  }

  omits?.forEach(validateField);

  next();
}

export function validateStandardJsonInput(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.body.stdJsonInput) {
    throw new InvalidParametersError("Standard JSON input is required.");
  }

  const stdJsonInput = req.body.stdJsonInput as
    | SolidityJsonInput
    | VyperJsonInput
    | FeJsonInput;
  if (!stdJsonInput.language) {
    throw new InvalidParametersError(
      "Standard JSON input must contain a language field.",
    );
  }
  if (
    !stdJsonInput.sources ||
    typeof stdJsonInput.sources !== "object" ||
    Array.isArray(stdJsonInput.sources)
  ) {
    throw new InvalidParametersError(
      "Standard JSON input must contain a sources field.",
    );
  }
  if (
    Object.values(stdJsonInput.sources).some(
      (source) => !source?.content || typeof source.content !== "string",
    )
  ) {
    throw new InvalidParametersError(
      "Standard JSON input must contain a content field for each source.",
    );
  }

  // Reject any top-level field we don't store in the database. Fields we don't persist
  // can still change the compiler output (e.g. Vyper's `interfaces`), which would make
  // the contract impossible to recompile from stored data. We only accept the core
  // fields plus the additional input fields the DB can store. This mirrors the DB
  // `validate_additional_input` CHECK constraint and surfaces a clear 400 instead of a
  // generic 500 from the constraint.
  const allowedTopLevelFields = [
    "language",
    "sources",
    "settings",
    ...SUPPORTED_ADDITIONAL_INPUT_FIELDS,
  ];
  const unsupportedFields = Object.keys(stdJsonInput).filter(
    (field) => !allowedTopLevelFields.includes(field),
  );
  if (unsupportedFields.length > 0) {
    throw new InvalidParametersError(
      `Standard JSON input contains unsupported top-level field(s): ${unsupportedFields.join(
        ", ",
      )}. Only the following top-level fields are supported: ${allowedTopLevelFields.join(
        ", ",
      )}.`,
    );
  }

  next();
}

export function validateContractIdentifier(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (typeof req.body.contractIdentifier !== "string" || !req.body.contractIdentifier) {
    throw new InvalidParametersError("Contract identifier is required");
  }

  const splitIdentifier = req.body.contractIdentifier.split(":");
  if (splitIdentifier.length < 2) {
    throw new InvalidParametersError(
      "The contractIdentifier must consist of the file path and the contract name separated by a ':'.",
    );
  }

  next();
}

export function validateCompilerVersion(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  let compilerVersion = req.body.compilerVersion;
  if (typeof compilerVersion !== "string" || !compilerVersion) {
    throw new InvalidParametersError("Compiler version is required.");
  }

  if (compilerVersion.startsWith("v")) {
    compilerVersion = compilerVersion.slice(1);
  }

  const language = req.body.stdJsonInput?.language;
  if (!validCompilerVersion(language, compilerVersion)) {
    throw new InvalidParametersError("Invalid compiler version or language.");
  }

  req.body.compilerVersion = compilerVersion;
  next();
}

function requireSupportedCompiler(language: string, version: string) {
  try {
    compilerArtifacts(language, version);
  } catch (error) {
    if (error instanceof UnsupportedCompilerError) {
      throw new InvalidParametersError(error.message);
    }
    throw error;
  }
}

export function validateCompilerAvailability(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  requireSupportedCompiler(req.body.stdJsonInput.language, req.body.compilerVersion);
  next();
}

export function validateMetadata(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.body.metadata) {
    throw new InvalidParametersError("Metadata is required.");
  }

  const metadata = req.body.metadata as Metadata;
  if (!metadata.compiler) {
    throw new InvalidParametersError("Metadata must contain a compiler field.");
  }
  if (typeof metadata.compiler.version !== "string" || !metadata.compiler.version) {
    throw new InvalidParametersError(
      "Metadata must contain a compiler.version field.",
    );
  }
  if (!metadata.language) {
    throw new InvalidParametersError("Metadata must contain a language field.");
  }
  if (!metadata.settings) {
    throw new InvalidParametersError("Metadata must contain a settings field.");
  }
  if (!metadata.settings.compilationTarget) {
    throw new InvalidParametersError(
      "Metadata must contain a settings.compilationTarget field.",
    );
  }
  if (!metadata.sources) {
    throw new InvalidParametersError("Metadata must contain a sources field.");
  }

  requireSupportedCompiler(
    metadata.language,
    metadata.compiler.version.replace(/^v/, "").replace("-ci.", "-nightly."),
  );
  next();
}

export function validateSources(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.body.sources) {
    throw new InvalidParametersError("Sources is required");
  }

  next();
}

export function validateAndNormalizeFeInput(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const stdJsonInput = req.body.stdJsonInput;
  if (stdJsonInput?.language !== "Fe") {
    return next();
  }

  const sources = stdJsonInput.sources as Record<string, { content: string }>;
  const keys = Object.keys(sources);
  const withSrc = keys.filter((k) => k.startsWith("src/"));

  // Reject mixed paths (some with src/, some without)
  // Fe's file structure is based on this convention https://fe-lang.org/ingots/project-structure/
  if (withSrc.length > 0 && withSrc.length < keys.length) {
    throw new InvalidParametersError(
      'Fe sources must either all have a "src/" prefix or none. Mixed paths are not allowed.',
    );
  }

  // If no keys have src/ prefix: add it to all keys
  if (withSrc.length === 0) {
    const normalized: Record<string, { content: string }> = {};
    for (const [k, v] of Object.entries(sources)) {
      normalized[`src/${k}`] = v;
    }
    req.body.stdJsonInput = { ...stdJsonInput, sources: normalized };
  }

  if (!validFeInput(req.body.stdJsonInput)) {
    throw new InvalidParametersError("Invalid Fe sources or settings.");
  }

  // Normalize contractIdentifier for Fe:
  // - Must include a colon, e.g. "src/lib.fe:Counter" or "src/counter.fe:Counter"
  // - Path must start with "src/" and end with ".fe"
  const ci: string | undefined = req.body.contractIdentifier;
  if (typeof ci === "string" && ci) {
    const colonIdx = ci.lastIndexOf(":");
    if (colonIdx === -1) {
      throw new InvalidParametersError(
        'For Fe contracts, contractIdentifier must include the source file path, e.g. "src/lib.fe:Counter" or "src/counter.fe:Counter".',
      );
    } else {
      let contractPath = ci.slice(0, colonIdx);
      const contractName = ci.slice(colonIdx + 1);
      if (!contractPath.startsWith("src/")) {
        contractPath = `src/${contractPath}`;
      }
      if (
        !Object.prototype.hasOwnProperty.call(
          req.body.stdJsonInput.sources,
          contractPath,
        )
      ) {
        throw new InvalidParametersError(
          'For Fe contracts, contractIdentifier path must be a "src/**/*.fe" path ' +
          '(e.g. "src/lib.fe:Counter" or "src/counter.fe:Counter").',
        );
      }
      req.body.contractIdentifier = `${contractPath}:${contractName}`;
    }
  }

  next();
}

export async function checkIfAlreadyVerified(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const { address, chainId } = req.params;
  const chain = getChainId(chainId as string);
  const services = req.app.get("services") as Services;
  const contract = await services.store.getContract(chain, address as string);
  if (
    contract.runtimeMatch === "exact_match" &&
    contract.creationMatch === "exact_match"
  ) {
    throw new AlreadyVerifiedError(
      `Contract ${address} on chain ${chainId} is already verified with runtimeMatch and creationMatch both being exact matches.`,
    );
  }

  next();
}

export async function checkIfJobIsAlreadyRunning(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const { address, chainId } = req.params;
  const chain = getChainId(chainId as string);
  const services = req.app.get("services") as Services;
  const jobs = await services.store.getVerificationJobsByChainAndAddress(
    chain,
    address as string,
  );
  if (
    jobs.length > 0 &&
    jobs.some(
      (job) =>
        !job.isJobCompleted &&
        services.verification.isRunning(job.verificationId),
    )
  ) {
    logger.warn("Contract already being verified", { chainId, address });
    throw new DuplicateVerificationRequestError(
      `Contract ${address} on chain ${chainId} is already being verified`,
    );
  }

  next();
}

export async function validateFuncSelectorHash(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { hash } = req.params;

  if (!/^0x[a-fA-F0-9]{8}$/.test(hash as string)) {
    throw new InvalidParameterError(`Invalid func selector hash: ${hash}, it's like 0x11223344.`);
  }

  next();
}
