import chai from "chai";
import { findContractCreationTxByBinarySearch } from "../../services/utils/contract-creation-util";
import { loadConfig } from "../../config/Loader";
import { Chain } from "../../services/chain/Chain";
import type { ChainMap } from "../../server";

describe("findContractCreationTxByBinarySearch", function () {
  const config = loadConfig();
  const sourcifyChainsMap: ChainMap = {};
  for (const chainObj of Object.values(config.chains)) {
    sourcifyChainsMap[chainObj.chainId.toString()] = new Chain(chainObj);
  }

  it("should find contract creation transaction using binary search for a live chain", async function () {
    // Create a copy of the mainnet chain
    const mainnetChain = Object.create(
      Object.getPrototypeOf(sourcifyChainsMap[1029]),
      Object.getOwnPropertyDescriptors(sourcifyChainsMap[1029]),
    );
    // remove all creation tx fetching methods
    mainnetChain.fetchContractCreationTxUsing = undefined;

    const sourcifyChain = new Chain(mainnetChain);

    const creatorTx = await findContractCreationTxByBinarySearch(
      sourcifyChain,
      "0x8b8689C7F3014A4D86e4d1D0daAf74A47f5E0f27", // USDT
    );

    chai
      .expect(creatorTx)
      .to.equal(
        "0x42d4059aa135b60981faff017cdc413a6bcdd8473002411bdc292de21680040b",
      );
  });
});
