import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { decodeFunctionData, encodeFunctionResult, getAddress, parseAbi, toFunctionSelector, zeroAddress } from "viem";

const makeAddress = (value) => getAddress(`0x${value.toString(16).padStart(40, "0")}`);
const [collection, registry, genesis, mining, materials, sil, fab, arena, bem, buyer] = Array.from({ length: 10 }, (_, index) => makeAddress(index + 100));
Object.assign(process.env, {
  NEXT_PUBLIC_TCT1_ADDRESS: collection, NEXT_PUBLIC_REGISTRY_ADDRESS: registry, NEXT_PUBLIC_GENESIS_VAULT_ADDRESS: genesis,
  NEXT_PUBLIC_MATERIALS_ADDRESS: materials, NEXT_PUBLIC_SIL_ADDRESS: sil, NEXT_PUBLIC_FAB_ENGINE_ADDRESS: fab,
  NEXT_PUBLIC_BEM_ADDRESS: bem, NEXT_PUBLIC_XLAYER_RPC_URL: "http://127.0.0.1:4980",
});

const sources = new URL("../src/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) return next(new URL(`${specifier.slice(2)}.ts`, sources).href, context);
    if (specifier.startsWith("./") && context.parentURL?.startsWith(sources.href)) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(url)) return next(url.href, context);
    }
    return next(specifier, context);
  },
});

test("the materials checkout verifies topology, freezes quotes and authorizes exact wallet payments", async () => {
  const { readMaterialQuote, sendMaterialAction } = await import("../src/lib/liveMaterials.ts");
  const selectors = new Map();
  const state = { start: 0n, timestamp: 100n, quote: 30n, silAllowance: 0n, bemAllowance: 0n, materialsArena: arena };
  const simulatedPayments = [];
  const calls = [];

  function register(address, signature, result) {
    const abi = parseAbi([`function ${signature}`]);
    const name = abi[0].name;
    const selector = toFunctionSelector(abi[0]);
    selectors.set(`${address.toLowerCase()}:${selector}`, ({ data, value }) => encodeFunctionResult({
      abi, functionName: name, result: result(decodeFunctionData({ abi, data }).args ?? [], BigInt(value ?? 0)),
    }));
  }
  const constant = (address, signature, result) => register(address, signature, () => result);
  const link = (address, name, target) => constant(address, `${name}() view returns (address)`, target);
  for (const [contract, links] of [
    [registry, { collection, miningPool: mining, arena, dividendPool: zeroAddress, externalDividendPool: zeroAddress }],
    [genesis, { miners: mining }], [mining, { genesis, registry, sil, source: fab }],
    [materials, { genesis, sil, engine: fab, mining, bem }],
    [sil, { genesis }], [fab, { boards: registry, materials }],
  ]) for (const [name, target] of Object.entries(links)) link(contract, name, target);

  register(materials, "arena() view returns (address)", () => state.materialsArena);
  constant(registry, "registeredCount() view returns (uint256)", 1n);
  constant(registry, "totalRegisteredWeight() view returns (uint256)", 2n);
  register(genesis, "genesisStartTime() view returns (uint256)", () => state.start);
  register(genesis, "genesisLocked() view returns (bool)", () => state.start > 0n);
  register(genesis, "isGenesisLive() view returns (bool)", () => state.start > 0n && state.timestamp >= state.start);
  register(materials, "quote(uint256 id, address buyer) view returns (uint256)", (args) => {
    assert.deepEqual(args, [2n, buyer]);
    return state.quote;
  });
  constant(materials, "balanceOf(address buyer, uint256 id) view returns (uint256)", 3n);
  constant(materials, "starterOkb() view returns (uint256)", 20n);
  constant(materials, "starterBem() view returns (uint256)", 200_000_000n);
  constant(bem, "decimals() view returns (uint8)", 8);
  for (const asset of [sil, bem]) {
    constant(asset, "balanceOf(address buyer) view returns (uint256)", 900_000_000n);
    register(asset, "allowance(address buyer, address spender) view returns (uint256)", () => asset === bem ? state.bemAllowance : state.silAllowance);
    register(asset, "approve(address spender, uint256 amount) returns (bool)", (args) => {
      assert.deepEqual(args, [materials, asset === bem ? 200_000_000n : 30n]);
      simulatedPayments.push(asset === bem ? "approve BEM" : "approve SIL");
      return true;
    });
  }
  register(materials, "buy(uint256 id, uint256 cap, bool credit)", (args) => {
    assert.deepEqual(args, [2n, 30n, false]);
    simulatedPayments.push("buy material");
  });
  register(materials, "mintGenesisStarterPack(bool payBem) payable", ([payBem], value) => {
    assert.equal(value, payBem ? 0n : 20n);
    simulatedPayments.push(payBem ? "starter BEM" : "starter OKB");
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (resource, options) => {
    assert.equal(new URL(typeof resource === "string" ? resource : resource.url).hostname, "127.0.0.1");
    const { id, method, params } = JSON.parse(options?.body ?? await resource.text());
    let result;
    switch (method) {
      case "eth_chainId": result = "0xc4"; break;
      case "eth_getBlockByNumber": result = { number: "0xabc", timestamp: `0x${state.timestamp.toString(16)}` }; break;
      case "eth_getCode": result = "0x60016000"; break;
      case "eth_call": {
        const call = params[0];
        const handler = selectors.get(`${call.to.toLowerCase()}:${call.data.slice(0, 10)}`);
        assert.ok(handler, JSON.stringify(call));
        result = handler(call);
        break;
      }
      default: assert.fail(`Unexpected RPC method ${method}`);
    }
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), { headers: { "content-type": "application/json" } });
  };
  const connection = { account: buyer, chainId: 196, kind: "okx", provider: {
    async request({ method, params }) {
      if (method === "eth_accounts") return [buyer];
      if (method === "eth_chainId") return "0xc4";
      assert.equal(method, "eth_sendTransaction");
      calls.push(params[0]);
      return `0x${"12".repeat(32)}`;
    },
  } };
  const send = (mode, quote) => sendMaterialAction(mode, quote, connection, () => connection);
  try {
    const prelaunch = await readMaterialQuote(2n, buyer);
    assert.equal(prelaunch.genesisState, "unscheduled");
    assert.equal(prelaunch.starterOpen, false);
    await assert.rejects(send("buy", prelaunch), /temporarily unavailable/);
    assert.equal(calls.length, 0);

    state.start = 90n;
    const quote = await readMaterialQuote(2n, buyer);
    assert.equal(quote.starterOpen, true);
    assert.equal(quote.stock, 3n);
    await assert.rejects(send("buy", quote), /approval is required/);
    await send("approve", quote);
    state.silAllowance = 30n;
    state.quote = 31n;
    await assert.rejects(send("buy", quote), /Price or balance changed/);
    state.quote = 28n;
    await send("buy", quote);
    await send("starter", quote);
    await send("approveBem", quote);
    state.bemAllowance = 200_000_000n;
    await send("starterBem", quote);

    state.timestamp = state.start + 604_800n;
    await assert.rejects(send("starter", quote), /Starter terms changed/);
    state.materialsArena = zeroAddress;
    await assert.rejects(readMaterialQuote(2n, buyer), /Materials links could not be verified/);
    assert.deepEqual(simulatedPayments, ["approve SIL", "buy material", "starter OKB", "approve BEM", "starter BEM"]);
    assert.deepEqual(calls.map(({ to }) => getAddress(to)), [sil, materials, materials, bem, materials]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
