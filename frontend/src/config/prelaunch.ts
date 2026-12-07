import { type Address, getAddress, isAddress, isAddressEqual, zeroAddress } from "viem";
import { TCT1_ADDRESS } from "./chains";

function contractAddress(configured: string | undefined): Address | null {
  const address = configured?.trim();
  if (!address || !isAddress(address) || isAddressEqual(address, zeroAddress)) return null;
  return getAddress(address);
}

function deploymentBlock(configured: string | undefined): bigint | null {
  const block = configured?.trim();
  return block && /^\d{1,20}$/.test(block) ? BigInt(block) : null;
}

const registry = contractAddress(process.env.NEXT_PUBLIC_REGISTRY_ADDRESS);
const genesisSetting = process.env.NEXT_PUBLIC_GENESIS_VAULT_ADDRESS?.trim();
const genesis = contractAddress(genesisSetting);

export const liveDeployment = registry && !isAddressEqual(registry, TCT1_ADDRESS)
  ? {
      registry,
      genesis,
      invalidGenesis: Boolean(genesisSetting && (!genesis || isAddressEqual(registry, genesis) || isAddressEqual(genesis, TCT1_ADDRESS))),
      registryDeploymentBlock: deploymentBlock(process.env.NEXT_PUBLIC_REGISTRY_DEPLOYMENT_BLOCK),
    }
  : null;

export const liveDeploymentConfigured = liveDeployment !== null;
