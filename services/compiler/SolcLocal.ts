import { compilerArtifacts, verifyArtifact } from "./manifest";
import {
  SolidityOutput,
  ISolidityCompiler,
  SolidityJsonInput,
} from "@ethereum-sourcify/lib-sourcify";
import { useSolidityCompiler } from "@ethereum-sourcify/compilers";

export class SolcLocal implements ISolidityCompiler {
  constructor(
    public solcRepoPath: string,
    public solJsonRepoPath: string,
  ) {}

  async compile(
    version: string,
    solcJsonInput: SolidityJsonInput,
    forceEmscripten: boolean = false,
  ): Promise<SolidityOutput> {
    version = version.replace("-ci.", "-nightly.");
    const artifacts = compilerArtifacts("Solidity", version, forceEmscripten);
    for (const file of artifacts) {
      await verifyArtifact(
        file.repo === "bin" ? this.solcRepoPath : this.solJsonRepoPath,
        file,
      );
    }
    return await useSolidityCompiler(
      this.solcRepoPath,
      this.solJsonRepoPath,
      version,
      solcJsonInput,
      artifacts[0].repo === "js",
    );
  }
}
