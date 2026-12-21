import assert from "node:assert/strict";
import test from "node:test";
import { decodeFunctionData, zeroAddress, zeroHash } from "viem";
import { chipAbi, chipInteractions } from "../src/lib/chipInteractions.ts";

const addr = (digit) => "0x" + digit.repeat(40);
const d = { fab: addr("1"), registry: addr("2"), nft: addr("3"), market: addr("4"), sil: addr("5") };
const maker = addr("6"), buyer = addr("7"), state = "0x" + "ab".repeat(32), design = "0x" + "cd".repeat(32);
const trade = { tokenId: 25n, owner: maker, state };
const list = { ...trade, kind: "list", price: 99n, expiresAt: 800n };
const buy = { ...trade, kind: "buy", listingId: 17n, maxPrice: 100n };
const request = {
  kind: "requestSpec", node: 3, lanes: 2, gates: 112, calibrated: true, payBem: false,
  motherboard: 421n, credit: 4n, blueprint: zeroHash, holder: maker, rentBps: 1200,
  externalFee: 30n, maxSil: 450n, expectedPolicy: 2n,
};
const order = { kind: "placeOrder", manufacturer: maker, node: 3, lanes: 2, price: 101n, expiresAt: 901n };
const deliver = { ...trade, kind: "deliver", orderId: 77n };
const refund = { kind: "refundExpired", orderId: 77n, recipient: buyer };

function fake(overrides = {}) {
  const values = {
    boards: d.registry, boardRules: addr("8"), REGISTRY: d.registry, chipNFT: d.nft, exchange: d.market,
    sil: d.sil, factory: d.fab, chips: d.nft, currency: d.sil,
    quoteSpec: [440n, 14, 2n, 6256000n, 86400n, 2n], mpwInfo: [maker, 2, 1000, 1200, true],
    usedSlots: 1n, quoteExternalFee: 30n, batches: [1n, 500n, 14, 2],
    ownerOf: maker, tradeState: state, listings: [17n, maker, 800n, 99n, state],
    design, designOf: design, deliveryReady: true, orders: [buyer, 10n, 1, maker, 901n, design, 101n, 0n],
    ...overrides,
  };
  const calls = [];
  const api = chipInteractions({
    getChainId: async () => overrides.chain ?? 196,
    getBlock: async () => ({ number: 19n, timestamp: overrides.now ?? 500n }),
    readContract: async ({ blockNumber, functionName, args }) => {
      assert.equal(blockNumber, 19n);
      if (functionName === "quoteSpec" || functionName === "design") assert.deepEqual(args, [3, 2, 1]);
      assert.ok(functionName in values, functionName);
      return values[functionName];
    },
    call: async (parameters) => {
      assert.equal(parameters.blockNumber, 19n);
      calls.push(parameters);
      if (overrides.revert) throw new Error("Contract reverted");
      return { data: "0x" };
    },
  }, d);
  return { ...api, calls };
}

async function decode(api, actor, action, to, value = 0n) {
  const prepared = await api.prepare(actor, action);
  assert.equal(prepared.chainId, 196);
  assert.equal(prepared.to, to);
  assert.equal(prepared.value, value);
  assert.deepEqual(api.calls.at(-1), { account: actor, blockNumber: 19n, to, value, data: prepared.data });
  const decoded = decodeFunctionData({ abi: chipAbi, data: prepared.data });
  assert.equal(decoded.functionName, action.kind);
  return decoded.args;
}

test("G01 quote and mounted request pin per-lane gates, generation, max cost and policy in ABI order", async () => {
  const api = fake();
  assert.deepEqual(await api.quoteSpec(request), { cost: 440n, cells: 14, masks: 2n, weight: 6256000n,
    duration: 86400n, expectedPolicy: 2n, maxGates: 112, blockNumber: 19n });
  assert.deepEqual(await api.quoteMounted(buyer, request), { ...await api.quoteSpec(request), holder: maker,
    rentBps: 1200, externalFee: 30n });
  assert.deepEqual(await decode(api, buyer, request, d.fab, 30n), [
    { gates: 112, node: 3, calibrated: true, mounted: true, payBem: false, motherboard: 421n, credit: 4n, blueprint: zeroHash },
    2, 450n, 1, 2n,
  ]);
  await decode(api, buyer, { ...request, payBem: true }, d.fab);
  await decode(fake({ quoteExternalFee: 0n }), maker, { ...request, externalFee: 0n, rentBps: 0 }, d.fab);
});

test("G01 preparation fails closed on stale external fees, policy, board changes, cap or invalid input", async () => {
  for (const patch of [{ gates: 113 }, { gates: 0 }, { lanes: 3 }, { node: -1 }, { node: 6 }, { maxSil: 439n },
    { credit: 441n }, { credit: -1n }, { blueprint: "0xaa" }, { expectedPolicy: 1n }, { externalFee: 0n },
    { rentBps: 1000 }, { holder: buyer }, { motherboard: 0n }]) {
    const api = fake();
    await assert.rejects(api.prepare(buyer, { ...request, ...patch }));
    assert.equal(api.calls.length, 0);
  }
  await assert.rejects(fake({ usedSlots: 2n }).prepare(buyer, request), /board/);
  await assert.rejects(fake({ mpwInfo: [maker, 2, 1000, 1200, false] }).prepare(buyer, request), /board/);
});

test("wrong chains, missing addresses and mismatched registry or market prevent reads and preparation", async () => {
  assert.throws(() => chipInteractions({}, { ...d, fab: zeroAddress }), /address/);
  assert.throws(() => chipInteractions({}, { ...d, market: d.sil }), /Duplicate/);
  await assert.rejects(fake({ chain: 1952 }).ownership(25n), /chain/);
  for (const key of ["boards", "REGISTRY", "chipNFT", "exchange", "sil", "factory", "chips", "currency"]) {
    await assert.rejects(fake({ [key]: buyer }).prepare(buyer, buy), /Deployment mismatch/);
  }
});

test("production minimum time is inclusive, contract dry run decides final readiness", async () => {
  assert.equal((await fake().production(25n)).readyAt, 500n);
  for (const kind of ["resolveFabrication", "cancelUnfulfilled"]) {
    const action = { kind, tokenId: 25n };
    assert.deepEqual(await decode(fake(), maker, action, d.fab), [25n]);
    await assert.rejects(fake({ now: 499n }).prepare(maker, action), /pending/);
    await assert.rejects(fake({ revert: true }).prepare(maker, action), /reverted/);
  }
});

test("NFT transfer, list, cancel and purchase pin owner, transfer state and listing", async () => {
  const api = fake();
  assert.equal((await api.ownership(25n)).owner, maker);
  assert.equal((await api.listing(25n)).listingId, 17n);
  assert.deepEqual(await decode(api, maker, { ...trade, kind: "safeTransferFrom", recipient: buyer }, d.nft), [maker, buyer, 25n]);
  assert.deepEqual(await decode(api, maker, list, d.market), [25n, 99n, 800n]);
  assert.deepEqual(await decode(api, maker, { kind: "cancelListing", tokenId: 25n, listingId: 17n }, d.market), [25n, 17n]);
  assert.deepEqual(await decode(api, buyer, buy, d.market), [25n, 17n, 100n]);
  for (const options of [{ ownerOf: buyer }, { tradeState: zeroHash }, { tradeState: design },
    { listings: [17n, maker, 800n, 99n, design] }, { now: 800n }]) {
    await assert.rejects(fake(options).prepare(buyer, buy), /Stale/);
  }
  await assert.rejects(api.prepare(maker, buy), /wrong owner/);
  await assert.rejects(api.prepare(buyer, { ...buy, listingId: 16n }), /Stale/);
  await assert.rejects(api.prepare(buyer, { ...buy, maxPrice: 98n }), /Stale/);
  await assert.rejects(api.prepare(maker, { ...list, expiresAt: 1n << 64n }), /uint/);
  await assert.rejects(api.prepare(maker, { ...list, price: 1n << 256n }), /uint/);
});

test("orders only accept open designs, fresh delivery or buyer refunds from the expiry boundary", async () => {
  const api = fake();
  assert.equal((await api.order(77n)).buyer, buyer);
  assert.deepEqual(await decode(api, buyer, order, d.market), [maker, design, 101n, 901n]);
  await assert.rejects(api.prepare(buyer, { ...order, node: 4 }), /non-open/);
  assert.deepEqual(await decode(api, maker, deliver, d.market), [77n, 25n]);
  for (const options of [{ deliveryReady: false }, { designOf: state }, { now: 901n }]) {
    await assert.rejects(fake(options).prepare(maker, deliver), /Delivery/);
  }
  await assert.rejects(api.prepare(buyer, refund), /Refund/);
  await assert.rejects(fake({ now: 901n }).prepare(maker, refund), /Refund/);
  assert.deepEqual(await decode(fake({ now: 901n }), buyer, refund, d.market), [77n, buyer]);
});
