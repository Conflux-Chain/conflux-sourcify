import { compilerArtifacts, verifyArtifact } from "./manifest";
import {
  IVyperCompiler,
  VyperJsonInput,
  VyperOutput,
} from "@ethereum-sourcify/lib-sourcify";
import { useVyperCompiler } from "@ethereum-sourcify/compilers";

export class VyperLocal implements IVyperCompiler {
  constructor(private vyperRepoPath: string) {}

  async compile(
    version: string,
    vyperJsonInput: VyperJsonInput,
  ): Promise<VyperOutput> {
    const [file] = compilerArtifacts("Vyper", version);
    await verifyArtifact(this.vyperRepoPath, file);
    return await useVyperCompiler(this.vyperRepoPath, version, vyperJsonInput);
  }
}
