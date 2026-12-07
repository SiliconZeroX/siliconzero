import { createConfig, getPublicClient } from "@wagmi/core";
import { defineChain, fallback, http, isAddress, zeroAddress } from "viem";

const okb = { name: "OKB", symbol: "OKB", decimals: 18 } as const;

export const xLayer = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: okb,
  rpcUrls: { default: { http: ["https://rpc.xlayer.tech", "https://xlayerrpc.okx.com"] } },
  blockExplorers: { default: { name: "OKX Explorer", url: "https://www.okx.com/web3/explorer/xlayer" } },
});

export const xLayerTestnet = defineChain({
  id: 1952,
  name: "X Layer Testnet",
  nativeCurrency: okb,
  rpcUrls: { default: { http: ["https://testrpc.xlayer.tech/terigon", "https://xlayertestrpc.okx.com/terigon"] } },
  blockExplorers: { default: { name: "OKX Testnet Explorer", url: "https://www.okx.com/web3/explorer/xlayer-test" } },
  testnet: true,
});

const configuredTct1 = process.env.NEXT_PUBLIC_TCT1_ADDRESS?.trim();
export const TCT1_ADDRESS = configuredTct1 && isAddress(configuredTct1) && configuredTct1 !== zeroAddress
  ? configuredTct1
  : "0x0e91460d6823c711643e650a9a4c0cc21de41614";

const configuredRpcUrl = process.env.NEXT_PUBLIC_XLAYER_RPC_URL?.trim();
const mainnetRpcUrls = configuredRpcUrl
  ? [...new Set([configuredRpcUrl, ...xLayer.rpcUrls.default.http])]
  : xLayer.rpcUrls.default.http;

function publicTransport(urls: readonly string[]) {
  return fallback(urls.map((url) => http(url, { timeout: 6500, retryCount: 0 })), { retryCount: 0 });
}

const config = createConfig({
  chains: [xLayer, xLayerTestnet],
  transports: {
    [xLayer.id]: publicTransport(mainnetRpcUrls),
    [xLayerTestnet.id]: publicTransport(xLayerTestnet.rpcUrls.default.http),
  },
  multiInjectedProviderDiscovery: false,
  ssr: true,
});

export const xLayerClient = getPublicClient(config, { chainId: xLayer.id });
