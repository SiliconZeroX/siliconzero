// Candidate G01 only. Addresses come from a trusted deployment manifest, never from a listing.
// Each operation reads one block. Preparation also dry-runs eth_call and returns unsigned data only.
import { encodeAbiParameters, encodeFunctionData, isAddress, isAddressEqual, keccak256, parseAbi, parseAbiParameters, zeroAddress, zeroHash,
  type Address, type Hex, type PublicClient } from "viem";

export const chipAbi = parseAbi([
  "function boards() view returns (address)",
  "function boardRules() view returns (address)",
  "function REGISTRY() view returns (address)",
  "function chipNFT() view returns (address)",
  "function exchange() view returns (address)",
  "function sil() view returns (address)",
  "function materials() view returns (address)",
  "function balanceOf(address) view returns (uint256)",
  "function balanceOf(address,uint256) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256)",
  "function getApproved(uint256) view returns (address)",
  "function isApprovedForAll(address,address) view returns (bool)",
  "function registrationVersion(uint256) view returns (uint32)",
  "function quoteSpec(uint8,uint8,uint32) view returns (uint256,uint16,uint256,uint256,uint64,uint64)",
  "function mpwInfo(uint256) view returns (address,uint8,uint16,uint16,bool)",
  "function usedSlots(uint256) view returns (uint256)",
  "function quoteExternalFee(uint8,bool,bool,bool) view returns (uint256)",
  "function requestSpecPinned((uint32 gates,uint8 node,bool calibrated,bool mounted,bool payBem,uint256 motherboard,uint256 credit,bytes32 blueprint) order,uint8 lanes,uint256 maxSil,uint32 generation,uint64 expectedPolicy,bytes32 expectedLease) payable returns (uint256)",
  "function batches(uint256) view returns (uint64,uint64,uint16,uint8)",
  "function resolveFabrication(uint256) returns (bool)",
  "function cancelUnfulfilled(uint256)",
  "function factory() view returns (address)",
  "function ownerOf(uint256) view returns (address)",
  "function tradeState(uint256) view returns (bytes32)",
  "function deliveryReady(uint256) view returns (bool)",
  "function manufacturerOf(uint256) view returns (address)",
  "function orderedAt(uint256) view returns (uint64)",
  "function issuedAt(uint256) view returns (uint64)",
  "function lockedSilOf(uint256) view returns (uint256)",
  "function design(uint8,uint8,uint32) pure returns (bytes32)",
  "function designOf(uint256) view returns (bytes32)",
  "function safeTransferFrom(address,address,uint256)",
  "function chips() view returns (address)",
  "function currency() view returns (address)",
  "function listings(uint256) view returns (uint256,address,uint64,uint256,bytes32)",
  "function orders(uint256) view returns (address,uint64,uint8,address,uint64,bytes32,uint256,uint256)",
  "function list(uint256,uint256,uint64) returns (uint256)",
  "function cancelListing(uint256,uint256)",
  "function buy(uint256,uint256,uint256)",
  "function minimumLockedSil(uint256) view returns (uint256)",
  "function firstEligibleId(uint256) view returns (uint256)",
  "function placeOrderWithFloor(address,bytes32,uint256,uint64,uint256) returns (uint256)",
  "function declineOrder(uint256)",
  "function deliver(uint256,uint256)",
  "function refundExpired(uint256,address)",
]);

type Reader = Pick<PublicClient, "getChainId" | "getBlock" | "readContract" | "call">;
type Deployment = Readonly<Record<"registry" | "fab" | "nft" | "market" | "sil", Address>>;
type Spec = { node: number; lanes: 1 | 2 };
type MountedSpec = Spec & { motherboard: bigint; payBem: boolean };
type Trade = { tokenId: bigint; owner: Address; state: Hex };
type Ask = { price: bigint; expiresAt: bigint };
export type ChipAction =
  | (MountedSpec & { kind: "requestSpecPinned"; gates: number; calibrated: boolean;
      credit: bigint; blueprint: Hex; holder: Address; rentBps: number; externalFee: bigint;
      maxSil: bigint; expectedPolicy: bigint; expectedLease: Hex })
  | { kind: "approveChip"; tokenId: bigint; enabled: boolean }
  | { kind: "approveSil"; spender: "fab" | "market"; amount: bigint }
  | { kind: "resolveFabrication" | "cancelUnfulfilled"; tokenId: bigint }
  | (Trade & { kind: "safeTransferFrom"; recipient: Address })
  | (Trade & Ask & { kind: "list" })
  | { kind: "cancelListing"; tokenId: bigint; listingId: bigint }
  | (Trade & { kind: "buy"; listingId: bigint; maxPrice: bigint })
  | (Spec & Ask & { kind: "placeOrderWithFloor"; manufacturer: Address; minimumLockedSil: bigint })
  | ((Trade | { tokenId: bigint }) & { kind: "deliver"; orderId: bigint })
  | { kind: "declineOrder"; orderId: bigint }
  | { kind: "refundExpired"; orderId: bigint; recipient: Address };

function check(ok: boolean, reason: string) {
  if (!ok) throw new Error(reason);
}
function uint(value: bigint, bits = 256, min = 1n) {
  check(typeof value === "bigint" && value >= min && value < (1n << BigInt(bits)), "Invalid uint");
  return value;
}
function address(value: Address) {
  check(isAddress(value) && !isAddressEqual(value, zeroAddress), "Invalid address");
  return value;
}
function validSpec({node, lanes}: Spec) {
  check(Number.isInteger(node) && node >= 0 && node <= 5 && (lanes === 1 || lanes === 2), "Invalid G01 recipe");
}

export function chipInteractions(client: Reader, deployment: Deployment) {
  const d = { ...deployment };
  const keys = [d.registry, d.fab, d.nft, d.market, d.sil].map((v) => address(v).toLowerCase());
  check(new Set(keys).size === keys.length, "Duplicate deployment address");

  async function snapshot(height?: bigint) {
    check(await client.getChainId() === 196, "Wrong chain");
    const { number: blockNumber, timestamp: now } = await client.getBlock(
      height === undefined ? { blockTag: "latest" } : { blockNumber: height },
    );
    check(height === undefined || height === blockNumber, "Wrong snapshot block");
    const contract = (target: Address) => ({ address: target, abi: chipAbi, blockNumber });
    const fab = contract(d.fab), nft = contract(d.nft), market = contract(d.market);
    const [registry, rules, chip, exchange, currency, factory, collection, payment] = await Promise.all([
      client.readContract({ ...fab, functionName: "boards" }),
      client.readContract({ ...fab, functionName: "boardRules" }),
      client.readContract({ ...fab, functionName: "chipNFT" }),
      client.readContract({ ...fab, functionName: "exchange" }),
      client.readContract({ ...fab, functionName: "sil" }),
      client.readContract({ ...nft, functionName: "factory" }),
      client.readContract({ ...market, functionName: "chips" }),
      client.readContract({ ...market, functionName: "currency" }),
    ]);
    check(isAddressEqual(registry, d.registry) && isAddressEqual(chip, d.nft) && isAddressEqual(exchange, d.market)
      && isAddressEqual(currency, d.sil) && isAddressEqual(factory, d.fab) && isAddressEqual(collection, d.nft)
      && isAddressEqual(payment, d.sil) && isAddressEqual(await client.readContract({
        ...contract(address(rules)), functionName: "REGISTRY" }), d.registry), "Deployment mismatch");

    async function quoteSpec(spec: Spec) {
      validSpec(spec);
      const [cost, cells, masks, weight, duration, expectedPolicy] = await client.readContract({
        ...fab, functionName: "quoteSpec", args: [spec.node, spec.lanes, 1],
      });
      return { cost, cells, masks, weight, duration, expectedPolicy, maxGates: cells * 16 / spec.lanes, blockNumber };
    }
    async function inventory(actor: Address) {
      address(actor);
      const sil = contract(d.sil);
      const [materials, balance, fabAllowance, marketAllowance] = await Promise.all([
        client.readContract({ ...fab, functionName: "materials" }),
        client.readContract({ ...sil, functionName: "balanceOf", args: [actor] }),
        client.readContract({ ...sil, functionName: "allowance", args: [actor, d.fab] }),
        client.readContract({ ...sil, functionName: "allowance", args: [actor, d.market] }),
      ]);
      const shop = contract(address(materials));
      const [cells, masks, calibrations] = await Promise.all([1n, 2n, 3n].map(id =>
        client.readContract({ ...shop, functionName: "balanceOf", args: [actor, id] }),
      ));
      return { blockNumber, balance, fabAllowance, marketAllowance, cells, masks, calibrations, materials };
    }
    async function quoteMounted(actor: Address, spec: MountedSpec) {
      const q = await quoteSpec(spec);
      const args = [uint(spec.motherboard)] as const;
      const [[holder, slots, bonus, fee, open], usedSlots, registrationVersion] = await Promise.all([
        client.readContract({ ...fab, functionName: "mpwInfo", args }),
        client.readContract({ ...fab, functionName: "usedSlots", args }),
        client.readContract({ ...contract(d.registry), functionName: "registrationVersion", args }),
      ]);
      const rented = !isAddressEqual(address(actor), address(holder));
      check((!rented || open) && usedSlots < BigInt(slots), "Stale board terms");
      check(typeof spec.payBem === "boolean" && (rented || spec.node > 3 || !spec.payBem), "Invalid fee selection");
      const externalFee = await client.readContract({
        ...fab, functionName: "quoteExternalFee", args: [spec.node, spec.node > 3, rented, spec.payBem],
      });
      check((externalFee > 0n) === (rented || spec.node > 3), "External fee mismatch");
      const rentBps = rented ? fee : 0;
      const expectedLease = keccak256(encodeAbiParameters(
        parseAbiParameters("uint256,address,uint16,uint32"), [spec.motherboard, holder, rentBps, registrationVersion],
      ));
      return { ...q, holder, rentBps, externalFee, slots, usedSlots, registrationVersion, expectedLease, yieldBps: 6500 + bonus };
    }
    async function production(id: bigint) {
      const [orderedAt, readyAt, cells, lanes] = await client.readContract({ ...fab, functionName: "batches", args: [uint(id)] });
      check((lanes === 1 || lanes === 2) && readyAt > orderedAt, "Unknown batch");
      return { orderedAt, readyAt, cells, lanes, blockNumber };
    }
    async function ownership(id: bigint) {
      const [owner, state] = await Promise.all([
        client.readContract({ ...nft, functionName: "ownerOf", args: [uint(id)] }),
        client.readContract({ ...nft, functionName: "tradeState", args: [id] }),
      ]);
      return { tokenId: id, owner, state, blockNumber };
    }
    async function listing(id: bigint) {
      const [listingId, seller, expiresAt, price, state] = await client.readContract({
        ...market, functionName: "listings", args: [uint(id)],
      });
      return { listingId, seller, expiresAt, price, state, blockNumber };
    }
    async function order(id: bigint) {
      const args = [uint(id)] as const;
      const [row, minimumLockedSil, firstEligibleId] = await Promise.all([
        client.readContract({ ...market, functionName: "orders", args }),
        client.readContract({ ...market, functionName: "minimumLockedSil", args }),
        client.readContract({ ...market, functionName: "firstEligibleId", args }),
      ]);
      const [buyer, openedAt, status, manufacturer, expiresAt, design, price, deliveredId] = row;
      return { buyer, openedAt, status, manufacturer, expiresAt, design, price, deliveredId,
        minimumLockedSil, firstEligibleId, blockNumber };
    }
    return { fab, nft, market, blockNumber, now, inventory, quoteSpec, quoteMounted, production, ownership, listing, order };
  }

  async function prepare(actor: Address, input: ChipAction) {
    address(actor);
    const a = { ...input };
    const s = await snapshot();
    const { market, nft, now, blockNumber } = s;
    const abi = chipAbi;
    async function preview(to: Address, data: Hex, value = 0n) {
      // Contract validation remains authoritative for pending state, entropy, approvals and balances.
      await client.call({ account: actor, blockNumber, to, data, value });
      return { chainId: 196, blockNumber, account: actor, to, data, value } as const;
    }
    if ("price" in a) {
      uint(a.price);
      check(uint(a.expiresAt, 64) > now, "Expired");
    }
    if ("state" in a) {
      const current = await s.ownership(a.tokenId);
      check(current.state !== zeroHash && current.state === a.state && isAddressEqual(current.owner, address(a.owner))
        && (a.kind === "buy") !== isAddressEqual(actor, current.owner), "Stale trade or wrong owner");
    }
    switch (a.kind) {
      case "approveSil": {
        check(a.spender === "fab" || a.spender === "market", "Invalid spender");
        const spender = d[a.spender];
        const amount = uint(a.amount, 256, 0n);
        if (amount !== 0n) {
          const sil = { address: d.sil, abi, blockNumber };
          const [balance, current] = await Promise.all([
            client.readContract({ ...sil, functionName: "balanceOf", args: [actor] }),
            client.readContract({ ...sil, functionName: "allowance", args: [actor, spender] }),
          ]);
          check(amount <= balance && amount < (1n << 256n) - 1n, "Approval exceeds available SIL");
          check(current === 0n, "Revoke existing allowance first");
        }
        return preview(d.sil, encodeFunctionData({ abi, functionName: "approve", args: [spender, amount] }));
      }
      case "approveChip": {
        const args = [uint(a.tokenId)] as const;
        const [current, approved, operator] = await Promise.all([
          s.ownership(a.tokenId),
          client.readContract({ ...nft, functionName: "getApproved", args }),
          client.readContract({ ...nft, functionName: "isApprovedForAll", args: [actor, d.market] }),
        ]);
        check(typeof a.enabled === "boolean" && isAddressEqual(current.owner, actor), "Wrong chip owner");
        check(!operator, "Revoke collection-wide approval separately");
        check(a.enabled ? current.state !== zeroHash && isAddressEqual(approved, zeroAddress)
          : isAddressEqual(approved, d.market), "Stale chip approval");
        return preview(d.nft, encodeFunctionData({ abi, functionName: "approve",
          args: [a.enabled ? d.market : zeroAddress, a.tokenId] }));
      }
      case "requestSpecPinned": {
        const q = await s.quoteMounted(actor, a);
        check(q.expectedPolicy === uint(a.expectedPolicy, 64) && q.cost <= uint(a.maxSil)
          && uint(a.credit, 256, 0n) <= q.cost, "Stale fabrication quote");
        check(Number.isInteger(a.gates) && a.gates >= 1 && a.gates <= q.maxGates
          && typeof a.calibrated === "boolean" && /^0x[0-9a-f]{64}$/i.test(a.blueprint), "Invalid order");
        check(isAddressEqual(q.holder, address(a.holder)) && q.rentBps === a.rentBps
          && q.expectedLease === a.expectedLease, "Stale board terms");
        check(q.externalFee === a.externalFee, "External fee mismatch");
        const order = { gates: a.gates, node: a.node, calibrated: a.calibrated, mounted: true, payBem: a.payBem,
          motherboard: a.motherboard, credit: a.credit, blueprint: a.blueprint };
        return preview(d.fab, encodeFunctionData({ abi, functionName: a.kind,
          args: [order, a.lanes, a.maxSil, 1, a.expectedPolicy, a.expectedLease] }), a.payBem ? 0n : q.externalFee);
      }
      case "resolveFabrication":
      case "cancelUnfulfilled":
        check((await s.production(a.tokenId)).readyAt <= now, "Production pending");
        return preview(d.fab, encodeFunctionData({ abi, functionName: a.kind, args: [a.tokenId] }));
      case "safeTransferFrom":
        check(!keys.includes(address(a.recipient).toLowerCase()) && !isAddressEqual(actor, a.recipient), "Invalid recipient");
        return preview(d.nft, encodeFunctionData({ abi, functionName: a.kind, args: [actor, a.recipient, a.tokenId] }));
      case "list":
        return preview(d.market, encodeFunctionData({ abi, functionName: a.kind, args: [a.tokenId, a.price, a.expiresAt] }));
      case "cancelListing":
      case "buy": {
        const ask = await s.listing(a.tokenId);
        check(ask.listingId === uint(a.listingId) && isAddressEqual(ask.seller, a.kind === "buy" ? a.owner : actor),
          "Stale listing");
        if (a.kind === "cancelListing") return preview(d.market, encodeFunctionData({
          abi, functionName: a.kind, args: [a.tokenId, a.listingId],
        }));
        check(ask.state === a.state && ask.expiresAt > now && ask.price <= uint(a.maxPrice), "Stale listing");
        return preview(d.market, encodeFunctionData({ abi, functionName: a.kind, args: [a.tokenId, a.listingId, a.maxPrice] }));
      }
      case "placeOrderWithFloor": {
        validSpec(a);
        check(a.node <= 3 && !isAddressEqual(address(a.manufacturer), actor)
          && !isAddressEqual(a.manufacturer, market.address), "Invalid manufacturer or non-open design");
        const design = await client.readContract({ ...nft, functionName: "design", args: [a.node, a.lanes, 1] });
        check(design !== zeroHash, "Invalid design");
        return preview(d.market, encodeFunctionData({ abi, functionName: a.kind,
          args: [a.manufacturer, design, a.price, a.expiresAt, uint(a.minimumLockedSil)] }));
      }
      case "declineOrder":
      case "refundExpired":
      case "deliver": {
        const order = await s.order(a.orderId);
        check(order.status === 1, "Order not funded");
        if (a.kind === "refundExpired") {
          check(now >= order.expiresAt && isAddressEqual(actor, order.buyer)
            && !isAddressEqual(address(a.recipient), d.market), "Refund unavailable");
          return preview(d.market, encodeFunctionData({ abi, functionName: a.kind, args: [a.orderId, a.recipient] }));
        }
        if (a.kind === "declineOrder") {
          check(now < order.expiresAt && isAddressEqual(actor, order.manufacturer), "Decline unavailable");
          return preview(d.market, encodeFunctionData({ abi, functionName: a.kind, args: [a.orderId] }));
        }
        check(now < order.expiresAt && isAddressEqual(actor, order.manufacturer)
          && a.tokenId >= order.firstEligibleId, "Delivery unavailable");
        if (!("state" in a)) {
          const current = await s.ownership(a.tokenId);
          check(current.state !== zeroHash && isAddressEqual(current.owner, actor), "Delivery unavailable");
        }
        const args = [a.tokenId] as const;
        const [maker, orderedAt, issuedAt, design, ready, locked, approved, operator] = await Promise.all([
          client.readContract({ ...nft, functionName: "manufacturerOf", args }),
          client.readContract({ ...nft, functionName: "orderedAt", args }),
          client.readContract({ ...nft, functionName: "issuedAt", args }),
          client.readContract({ ...nft, functionName: "designOf", args }),
          client.readContract({ ...nft, functionName: "deliveryReady", args }),
          client.readContract({ ...s.fab, functionName: "lockedSilOf", args }),
          client.readContract({ ...nft, functionName: "getApproved", args }),
          client.readContract({ ...nft, functionName: "isApprovedForAll", args: [actor, d.market] }),
        ]);
        check(isAddressEqual(maker, actor) && orderedAt >= order.openedAt && issuedAt > order.openedAt
          && design === order.design && ready && locked >= order.minimumLockedSil
          && (isAddressEqual(approved, d.market) || operator), "Delivery unavailable");
        return preview(d.market, encodeFunctionData({ abi, functionName: a.kind, args: [a.orderId, a.tokenId] }));
      }
      default: throw new Error("Unknown action");
    }
  }
  return {
    inventory: async (actor: Address, blockNumber?: bigint) => (await snapshot(blockNumber)).inventory(actor),
    quoteSpec: async (spec: Spec) => (await snapshot()).quoteSpec(spec),
    quoteMounted: async (actor: Address, spec: MountedSpec) => (await snapshot()).quoteMounted(actor, spec),
    production: async (id: bigint) => (await snapshot()).production(id),
    ownership: async (id: bigint) => (await snapshot()).ownership(id),
    listing: async (id: bigint) => (await snapshot()).listing(id),
    order: async (id: bigint) => (await snapshot()).order(id),
    prepare,
  };
}
