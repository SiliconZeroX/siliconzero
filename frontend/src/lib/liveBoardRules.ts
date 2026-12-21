import { type Address, isAddressEqual, parseAbi, zeroAddress } from "viem";
import { TCT1_ADDRESS, xLayerClient as client } from "@/config/chains";
import { TEST1_DIRECTORY_HASH } from "@/data/test1Catalog";
import { TEST1_COLLECTION } from "./tapeNetlist";

const poolAbi = parseAbi(["function boardRules() view returns (address)"]);
export const boardRulesAbi = parseAbi([
  "function REGISTRY() view returns (address)",
  "function DIRECTORY_HASH() view returns (bytes32)",
  "function ready() view returns (bool)",
  "function genesisHashrate(uint256 tokenId) view returns (uint256)",
]);

// Resolve the adapter through the bound pools. A missing or inconsistent link must
// never make a legacy Registry capacity or reward weight eligible for settlement.
export async function readVerifiedBoardRules(registry: Address, pools: readonly Address[], blockNumber: bigint) {
  const links = await Promise.all(pools.map(address =>
    client.readContract({ address, abi: poolAbi, functionName: "boardRules", blockNumber })));
  const address = links[0];
  if (!isAddressEqual(TCT1_ADDRESS, TEST1_COLLECTION) || !address || isAddressEqual(address, zeroAddress)
    || links.some(link => !isAddressEqual(link, address))) throw Error("Inconsistent Test1 rules");
  const contract = { address, abi: boardRulesAbi, blockNumber } as const;
  const [ownerRegistry, directory, ready] = await Promise.all([
    client.readContract({ ...contract, functionName: "REGISTRY" }),
    client.readContract({ ...contract, functionName: "DIRECTORY_HASH" }),
    client.readContract({ ...contract, functionName: "ready" }),
  ]);
  if (!ready || !isAddressEqual(ownerRegistry, registry) || directory.toLowerCase() !== "0x" + TEST1_DIRECTORY_HASH) {
    throw Error("Unexpected Test1 release or Registry");
  }
  return address;
}
