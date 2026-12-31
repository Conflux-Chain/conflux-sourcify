import { compilerArtifacts, verifyArtifact } from "./manifest";
import type {
  IFeCompiler,
  FeJsonInput,
  FeOutput,
} from "@ethereum-sourcify/lib-sourcify";
import { useFeCompiler } from "@ethereum-sourcify/compilers";
import { validFeInput } from "./inputs";

export class FeLocal implements IFeCompiler {
  constructor(private feRepoPath: string) {}

  async compile(version: string, feJsonInput: FeJsonInput): Promise<FeOutput> {
    if (!validFeInput(feJsonInput)) throw new Error("Invalid Fe input");
    const [file] = compilerArtifacts("Fe", version);
    await verifyArtifact(this.feRepoPath, file);
    return await useFeCompiler(this.feRepoPath, version, feJsonInput);
  }
}
