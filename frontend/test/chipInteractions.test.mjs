import assert from "node:assert/strict";
import test from "node:test";
import { decodeFunctionData, encodeAbiParameters, keccak256, parseAbiParameters, zeroAddress, zeroHash } from "viem";
import { chipAbi, chipInteractions } from "../src/lib/chipInteractions.ts";

const addr = (digit) => "0x" + digit.repeat(40);
const d = { fab: addr("1"), registry: addr("2"), nft: addr("3"), market: addr("4"), sil: addr("5") };
const maker = addr("6"), buyer = addr("7"), state = "0x" + "ab".repeat(32), design = "0x" + "cd".repeat(32);
const trade = { tokenId: 25n, owner: maker, state };
const list = { ...trade, kind: "list", price: 99n, expiresAt: 800n };
const buy = { ...trade, kind: "buy", listingId: 17n, maxPrice: 100n };
function lease(rentBps) {
  return keccak256(encodeAbiParameters(parseAbiParameters("uint256,address,uint16,uint32"),
    [421n, maker, rentBps, 9]));
}
const request = {
  kind: "requestSpecPinned", node: 3, lanes: 2, gates: 112, calibrated: true, payBem: false,
  motherboard: 421n, credit: 4n, blueprint: zeroHash, holder: maker, rentBps: 1200,
  externalFee: 30n, maxSil: 450n, expectedPolicy: 2n, expectedLease: lease(1200),
};
const order = { kind: "placeOrderWithFloor", manufacturer: maker, node: 3, lanes: 2, price: 101n,
  expiresAt: 901n, minimumLockedSil: 50n };
const deliver = { ...trade, kind: "deliver", orderId: 77n };
const refund = { kind: "refundExpired", orderId: 77n, recipient: buyer };

function fake(overrides = {}) {
  const values = {
    boards: d.registry, boardRules: addr("8"), REGISTRY: d.registry, chipNFT: d.nft, exchange: d.market,
    sil: d.sil, factory: d.fab, chips: d.nft, currency: d.sil,
    quoteSpec: [440n, 14, 2n, 6256000n, 86400n, 2n], mpwInfo: [maker, 2, 1000, 1200, true],
    usedSlots: 1n, registrationVersion: 9, quoteExternalFee: 30n, batches: [1n, 500n, 14, 2],
    minimumLockedSil: 50n, firstEligibleId: 25n, manufacturerOf: maker, orderedAt: 10n, issuedAt: 20n, lockedSilOf: 50n,
    materials: addr("9"), balanceOf: 1100n, allowance: 0n, getApproved: zeroAddress, isApprovedForAll: false,
    ownerOf: maker, tradeState: state, listings: [17n, maker, 800n, 99n, state],
    design, designOf: design, deliveryReady: true, orders: [buyer, 10n, 1, maker, 901n, design, 101n, 0n],
    ...overrides,
  };
  const calls = [];
  const api = chipInteractions({
    getChainId: async () => overrides.chain ?? 196,
    getBlock: async () => ({ number: 19n, timestamp: overrides.now ?? 500n }),
    readContract: async ({ blockNumber, functionName, args, address }) => {
      assert.equal(blockNumber, 19n);
      if (functionName === "quoteSpec" || functionName === "design") assert.deepEqual(args, [3, 2, 1]);
      if (functionName === "balanceOf" && address === values.materials) return 10n + args[1];
      if (functionName === "registrationVersion") assert.equal(address, d.registry);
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
  assert.equal(decoded.functionName, ["approveSil", "approveChip"].includes(action.kind) ? "approve" : action.kind);
  return decoded.args;
}

test("G01 quote and mounted request pin per-lane gates, generation, max cost and policy in ABI order", async () => {
  const api = fake();
  assert.deepEqual(await api.quoteSpec(request), { cost: 440n, cells: 14, masks: 2n, weight: 6256000n,
    duration: 86400n, expectedPolicy: 2n, maxGates: 112, blockNumber: 19n });
  assert.deepEqual(await api.quoteMounted(buyer, request), { ...await api.quoteSpec(request), holder: maker,
    rentBps: 1200, externalFee: 30n, registrationVersion: 9, expectedLease: lease(1200),
    yieldBps: 7500, usedSlots: 1n, slots: 2 });
  assert.deepEqual(await decode(api, buyer, request, d.fab, 30n), [
    { gates: 112, node: 3, calibrated: true, mounted: true, payBem: false, motherboard: 421n, credit: 4n, blueprint: zeroHash },
    2, 450n, 1, 2n, lease(1200),
  ]);
  await decode(api, buyer, { ...request, payBem: true }, d.fab);
  await decode(fake({ quoteExternalFee: 0n }), maker,
    { ...request, externalFee: 0n, rentBps: 0, expectedLease: lease(0) }, d.fab);
});

test("G01 preparation fails closed on stale external fees, policy, board changes, cap or invalid input", async () => {
  for (const patch of [{ gates: 113 }, { gates: 0 }, { lanes: 3 }, { node: -1 }, { node: 6 }, { maxSil: 439n },
    { credit: 441n }, { credit: -1n }, { blueprint: "0xaa" }, { expectedPolicy: 1n }, { externalFee: 0n },
    { rentBps: 1000 }, { holder: buyer }, { motherboard: 0n }, { expectedLease: zeroHash }]) {
    const api = fake();
    await assert.rejects(api.prepare(buyer, { ...request, ...patch }));
    assert.equal(api.calls.length, 0);
  }
  await assert.rejects(fake({ usedSlots: 2n }).prepare(buyer, request), /board/);
  await assert.rejects(fake({ registrationVersion: 10 }).prepare(buyer, request), /board/);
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
  const api = fake({ getApproved: d.market });
  assert.equal((await api.order(77n)).buyer, buyer);
  assert.deepEqual(await decode(api, buyer, order, d.market), [maker, design, 101n, 901n, 50n]);
  await assert.rejects(api.prepare(buyer, { ...order, minimumLockedSil: 0n }), /uint/);
  await assert.rejects(api.prepare(buyer, { ...order, node: 4 }), /non-open/);
  assert.deepEqual(await decode(api, maker, deliver, d.market), [77n, 25n]);
  const byId = { kind: "deliver", tokenId: 25n, orderId: 77n };
  assert.deepEqual(await decode(api, maker, byId, d.market), [77n, 25n]);
  await assert.rejects(fake().prepare(maker, byId), /Delivery/);
  await assert.rejects(fake({ getApproved: d.market, ownerOf: buyer }).prepare(maker, byId), /Delivery/);
  await assert.rejects(fake({ getApproved: d.market, tradeState: zeroHash }).prepare(maker, byId), /Delivery/);
  for (const options of [{ deliveryReady: false }, { designOf: state }, { now: 901n },
    { lockedSilOf: 49n }, { firstEligibleId: 26n }, { manufacturerOf: buyer }, { orderedAt: 9n }, { issuedAt: 10n }]) {
    await assert.rejects(fake({ getApproved: d.market, ...options }).prepare(maker, deliver), /Delivery/);
  }
  await assert.rejects(api.prepare(buyer, refund), /Refund/);
  await assert.rejects(fake({ now: 901n }).prepare(maker, refund), /Refund/);
  assert.deepEqual(await decode(fake({ now: 901n }), buyer, refund, d.market), [77n, buyer]);
  const decline = { kind: "declineOrder", orderId: 77n };
  assert.deepEqual(await decode(api, maker, decline, d.market), [77n]);
  await assert.rejects(api.prepare(buyer, decline), /Decline/);
  await assert.rejects(fake({ now: 901n }).prepare(maker, decline), /Decline/);
});

test("pilot inventory reads actor balances and approvals, never grants unrestricted SIL", async () => {
  assert.deepEqual(await fake().inventory(buyer), {
    materials: addr("9"), balance: 1100n, cells: 11n, masks: 12n, calibrations: 13n,
    fabAllowance: 0n, marketAllowance: 0n, blockNumber: 19n,
  });
  for (const spender of ["fab", "market"]) {
    const grant = { kind: "approveSil", spender, amount: 101n };
    assert.deepEqual(await decode(fake(), buyer, grant, d.sil), [d[spender], 101n]);
    assert.deepEqual(await decode(fake({ allowance: 5n }), buyer, { ...grant, amount: 0n }, d.sil), [d[spender], 0n]);
    await assert.rejects(fake({ allowance: 5n }).prepare(buyer, grant), /Revoke/);
    await assert.rejects(fake().prepare(buyer, { ...grant, amount: 1101n }), /exceeds/);
    await assert.rejects(fake().prepare(buyer, { ...grant, spender: maker }), /spender/);
  }
});

test("pilot NFT approval is limited to one owned chip and the configured exchange", async () => {
  const approve = { kind: "approveChip", tokenId: 25n, enabled: true };
  assert.deepEqual(await decode(fake(), maker, approve, d.nft), [d.market, 25n]);
  assert.deepEqual(await decode(fake({ getApproved: d.market, tradeState: zeroHash }), maker,
    { ...approve, enabled: false }, d.nft), [zeroAddress, 25n]);
  await assert.rejects(fake().prepare(buyer, approve), /owner/);
  await assert.rejects(fake({ tradeState: zeroHash }).prepare(maker, approve), /Stale/);
  await assert.rejects(fake({ getApproved: buyer }).prepare(maker, approve), /Stale/);
  await assert.rejects(fake({ isApprovedForAll: true }).prepare(maker, { ...approve, enabled: false }), /collection/);
});
