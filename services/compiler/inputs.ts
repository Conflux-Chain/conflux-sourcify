import {
  isValidVyperVersion,
  type FeJsonInput,
} from "@ethereum-sourcify/compilers-types";
import semver from "semver";

export function validCompilerVersion(
  language: string,
  version: string,
): boolean {
  if (typeof version !== "string") return false;
  // The official soljson index uses seven hex digits for these two builds.
  if (
    language === "Solidity" &&
    (version === "0.1.1+commit.6ff4cd6" || version === "0.1.2+commit.d0d36e3")
  )
    return true;
  switch (language) {
    case "Solidity":
    case "Yul":
      return /^\d+\.\d+\.\d+(-nightly\.\d{4}\.\d+\.\d+)?\+commit\.[a-f0-9]{8}$/.test(
        version,
      );
    case "Fe":
      return (
        semver.valid(version) === version &&
        semver.gte(version, "26.0.0-alpha.12")
      );
    case "Vyper":
      return isValidVyperVersion(version);
    default:
      return false;
  }
}

// Accept only the inline files supported by Fe. The compiler owns the manifest.
export function validFeInput({ sources, settings }: FeJsonInput): boolean {
  if (
    settings !== undefined &&
    (!settings ||
      typeof settings !== "object" ||
      Array.isArray(settings) ||
      Object.keys(settings).length)
  )
    return false;
  const entries = Object.entries(sources);
  return (
    entries.length > 0 &&
    entries.every(
      ([key, file]) =>
        key.startsWith("src/") &&
        key.endsWith(".fe") &&
        !/[\\:]/.test(key) &&
        !key.includes("\0") &&
        key.split("/").every((part) => part && part !== "." && part !== "..") &&
        typeof file?.content === "string" &&
        Object.keys(file).length === 1,
    )
  );
}
