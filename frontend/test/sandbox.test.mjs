import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    // Next resolves extensionless source paths while Node's plain ESM test runner requires the suffix.
    return nextResolve(specifier === "./protocolMath" && context.parentURL?.endsWith("/sandboxStore.ts") ? `${specifier}.ts` : specifier, context);
  },
});

const { createSandboxState, parseSandboxSnapshot, sandboxReducer: reduce } = await import("../src/lib/sandboxStore.ts");
const { ANNEAL_SECONDS, AUDIT_FEE, DAY, FLOW, HALVING_EPOCHS, HARD_CAP, SHIELD_CHARGE_SECONDS, SHIELD_MAX_SECONDS,
  chipHashrate, emissionThroughEpoch, estimateFabMining, fabQuote, freeTicketAvailable, genesisHashrate, getMpwBoardOptions, materialQuote,
  photoMaskCost, quoteFabCheckout, quoteFabMaterials, quoteIrisAudit, split, units } = await import("../src/lib/protocolMath.ts");

const choose = (state, ...actions) => actions.reduce(reduce, state);
const advance = (state, seconds) => reduce(state, { type: "ADVANCE", seconds });
const ownerChip = (state) => state.chips.find(({ owner }) => owner === "operator");
const chipAt = (state, id) => state.chips.find((chip) => chip.id === id);
const standardOrder = { type: "FAB", node: 3, gates: 48, depth: 12, area: 68, calibrate: true, mpw: true };
const seededFab = () => choose(createSandboxState(), { type: "FAUCET" }, standardOrder);

function silConserved(state) {
  const buckets = [state.balance, state.rivalBalance, state.burned, state.reforgeCredit, state.miningPool,
    state.tct1DividendPool, state.tct1DividendPending, state.aiPool, state.boardPending, state.hijackPending,
    state.mpwPending, state.dexSil, state.liquiditySIL, ...Object.values(state.mpwRentalCredits).map(({ SIL }) => SIL),
    state.securityReserve, ...Object.values(state.materialReserve), ...state.chips.flatMap((chip) => [chip.lockedSil, chip.pendingRewards]),
    ...state.audits.map(({ bond }) => bond), ...state.vesting.map(({ total, claimed }) => total - claimed)];
  assert.equal(units(buckets.reduce((total, amount) => total + amount, 0)), units(state.released + 1_000 * state.faucets));
}

test("all configured SIL and external basis-point splits conserve amounts and emission never exceeds the hard cap", () => {
  for (const flow of Object.values(FLOW)) {
    assert.equal(Object.values(flow).reduce((total, bps) => total + bps, 0), 10_000);
    for (const amount of [0, 1, 0.019999, 14.199999, 21_000_000]) {
      assert.equal(units(Object.values(split(amount, flow)).reduce((total, share) => total + share, 0)), amount);
    }
  }
  assert.equal(emissionThroughEpoch(144), 28_800);
  assert.equal(emissionThroughEpoch(HALVING_EPOCHS), 10_500_000);
  assert.equal(emissionThroughEpoch(HALVING_EPOCHS + 1), 10_500_100);
  assert.equal(emissionThroughEpoch(2 * HALVING_EPOCHS + 1), 15_750_050);
  assert.ok(emissionThroughEpoch(500 * HALVING_EPOCHS) <= HARD_CAP);
  silConserved(createSandboxState());
});

test("transferring Test1 removes the old owner's registration and blocks previously unclaimed flows", () => {
  let state = choose(createSandboxState(), { type: "STARTER_PACK", asset: "OKB" }, { type: "DISTRIBUTE_VAULT" });
  state = advance(state, 600);
  assert.ok(state.boardPending > 0);
  assert.ok(state.dividends.OKB > 0);
  state = reduce(state, { type: "TRANSFER_TCT1" });
  assert.equal(state.hashrate, 0);
  assert.equal(state.boardPending, 0);
  assert.equal(state.dividends.OKB, 0);
  assert.equal(state.motherboard.holder, null);
  assert.equal(freeTicketAvailable(state), false);
  state = choose(advance(state, 7_200), { type: "CLAIM_MINING" }, { type: "CLAIM_DIVIDENDS" });
  assert.equal(state.balance, 0);
  assert.equal(state.okb, 0.98);
  assert.equal(state.notice.kind, "error");
  silConserved(state);
});

test("fabrication uses exact gate materials and split, and the three melt paths preserve backing", () => {
  const priced = fabQuote(createSandboxState(), standardOrder);
  assert.equal(priced.cells, 3);
  assert.equal(priced.yieldPct, 100);
  assert.equal(priced.lockedPct, 60);
  const fabricated = seededFab();
  const chip = ownerChip(fabricated);
  const distribution = split(priced.silCost, FLOW.mounted);
  assert.equal(chip.lockedSil, distribution.locked);
  assert.equal(fabricated.burned, distribution.burn);
  assert.equal(fabricated.tct1DividendPool, distribution.tct1Dividend);
  assert.equal(fabricated.miningPool, createSandboxState().miningPool);
  assert.equal(fabricated.rentalCount, 1);
  assert.equal(fabricated.materials.StandardCell, 9);
  assert.equal(fabricated.materials.PhotoMask, 2);
  assert.equal(fabricated.materials.EDACalib, 1);
  silConserved(fabricated);

  const melt = (path) => reduce(fabricated, { type: "MELT", chipId: chip.id, path });
  const reforge = melt("reforge");
  assert.equal(reforge.rentalCount, 0);
  assert.equal(reforge.balance, fabricated.balance);
  assert.equal(reforge.reforgeCredit, chip.lockedSil);
  assert.equal(reforge.burned, fabricated.burned);
  const reuse = reduce(reforge, { type: "BUY_MATERIAL", material: "EDACalib" });
  assert.equal(reuse.balance, reforge.balance);
  assert.ok(reuse.reforgeCredit < reforge.reforgeCredit);
  silConserved(reuse);

  let annealed = melt("anneal");
  assert.equal(chipHashrate(annealed, ownerChip(annealed)), 0);
  assert.equal(annealed.rentalCount, 0);
  const claim = (state) => reduce(state, { type: "CLAIM_MELT", chipId: chip.id });
  annealed = advance(annealed, ANNEAL_SECONDS - 1);
  assert.equal(claim(annealed).notice.kind, "error");
  annealed = claim(advance(annealed, 1));
  assert.equal(annealed.balance, units(fabricated.balance + chip.lockedSil));
  assert.equal(annealed.burned, fabricated.burned);
  silConserved(annealed);

  const instant = melt("instant");
  assert.equal(instant.balance, units(fabricated.balance + chip.lockedSil * 0.85));
  assert.equal(instant.burned, units(fabricated.burned + chip.lockedSil * 0.15));
  silConserved(instant);
});

test("all manufacturing nodes require and use the same mask quantities in quotes, automatic purchases, and fabrication", () => {
  for (const [node, required] of [1, 1, 2, 2, 4, 6].entries()) {
    const state = reduce(createSandboxState(), { type: "FAUCET" });
    state.materials.PhotoMask = required - 1;
    const order = { ...standardOrder, node, gates: 16, mpw: false };
    assert.equal(photoMaskCost(node), required);
    assert.equal(fabQuote(state, order).masks, required);
    const maskQuote = quoteFabMaterials(state, order).items.find(({ material }) => material === "PhotoMask");
    assert.deepEqual([maskQuote.required, maskQuote.available, maskQuote.missing], [required, required - 1, 1]);

    const blocked = reduce(state, order);
    assert.equal(blocked.notice.kind, "error");
    assert.deepEqual({ ...blocked, notice: state.notice }, state);
    const bought = reduce(state, { ...order, type: "AUTO_BUY_FAB_MATERIALS" });
    assert.equal(bought.materials.PhotoMask, required);
    assert.equal(bought.sold.PhotoMask, 1);
    assert.equal(bought.materialReserve.PhotoMask, maskQuote.cost);
    const fabricated = reduce(bought, order);
    assert.equal(ownerChip(fabricated).blackbox, node >= 4);
    assert.equal(ownerChip(fabricated).shieldUntil, 0);
    assert.equal(fabricated.materials.PhotoMask, 0);
    assert.equal(fabricated.materialReserve.PhotoMask, 0);
    silConserved(fabricated);
  }
});

test("an uncalibrated miss recovers one Scrap and calibrated standalone backing decays by 3% a day", () => {
  const order = { ...standardOrder, node: 0, gates: 2, mpw: false };
  const start = reduce(createSandboxState(), { type: "FAUCET" });
  const missed = reduce(start, { ...order, calibrate: false });
  assert.equal(ownerChip(missed), undefined);
  assert.equal(missed.materials.Scrap, start.materials.Scrap + 1);
  assert.equal(missed.materials.EDACalib, start.materials.EDACalib);
  const failure = split(fabQuote(start, order).silCost, FLOW.failure);
  assert.equal(missed.burned, failure.burn);
  assert.equal(missed.miningPool, start.miningPool);
  assert.equal(missed.tct1DividendPool, failure.tct1Dividend);
  assert.equal(missed.aiPool, start.aiPool + failure.ai);
  silConserved(missed);

  const calibrated = reduce(start, order);
  const created = ownerChip(calibrated);
  assert.equal(created.lockedSil, fabQuote(start, order).silCost * 0.5);
  assert.equal(calibrated.tct1DividendPool, fabQuote(start, order).silCost * 0.2);
  const tomorrow = advance(calibrated, DAY);
  assert.equal(chipHashrate(tomorrow, ownerChip(tomorrow)), units(created.baseHashrate * 0.97));
  assert.equal(ownerChip(tomorrow).lockedSil, created.lockedSil);
  silConserved(tomorrow);
});

test("IRIS commit/reveal is delayed, prevents self-submission and vests half of isolated backing", () => {
  const start = createSandboxState();
  let state = reduce(start, { type: "COMMIT_IRIS", chipId: "bb-07", vector: "161", useTicket: true });
  assert.equal(freeTicketAvailable(state), false);
  const reveal = { type: "REVEAL_IRIS", auditId: state.audits[0].id, vector: 161 };
  assert.equal(reduce(state, reveal).notice.kind, "error");
  state = advance(state, 1);
  assert.equal(reduce(state, { ...reveal, vector: "162" }).notice.kind, "error");
  state = reduce(state, reveal);
  assert.equal(chipAt(state, "bb-07").status, "slashed");
  assert.equal(chipAt(state, "bb-07").lockedSil, 0);
  assert.equal(state.balance, 0);
  assert.equal(state.vesting[0].total, 75);
  assert.equal(state.burned, 30);
  assert.equal(state.miningPool, start.miningPool);
  assert.equal(state.tct1DividendPool, 45);
  state = reduce(advance(state, ANNEAL_SECONDS / 2), { type: "CLAIM_VESTING" });
  assert.equal(state.balance, 37.5);
  assert.equal(state.tct1DividendPending, 45);
  state = reduce(advance(state, ANNEAL_SECONDS / 2), { type: "CLAIM_VESTING" });
  assert.equal(state.balance, 75);
  silConserved(state);

  let missed = choose(start, { type: "FAUCET" }, { type: "COMMIT_IRIS", chipId: "bb-07", vector: 500, useTicket: false });
  missed = reduce(advance(missed, 1), { type: "REVEAL_IRIS", auditId: missed.audits[0].id, vector: 500 });
  assert.equal(missed.audits[0].status, "miss");
  assert.equal(missed.burned, 5);
  assert.equal(missed.rivalBalance, 5);
  silConserved(missed);

  const ownBlackbox = choose(start, { type: "FAUCET" }, { ...standardOrder, node: 4, mpw: false });
  const blocked = reduce(ownBlackbox, { type: "COMMIT_IRIS", chipId: ownerChip(ownBlackbox).id, vector: 161, useTicket: true });
  assert.equal(blocked.notice.kind, "error");
  assert.equal(ownerChip(blocked).lockedSil, ownerChip(ownBlackbox).lockedSil);
});

test("Metal Shield consumes one item only on eligible active owned blackboxes and charges up to 144 hours", () => {
  const funded = reduce(createSandboxState(), { type: "FAUCET" });
  const order = { ...standardOrder, gates: 16, mpw: false };
  const fabricated = reduce(funded, { ...order, node: 4 });
  const chip = ownerChip(fabricated);
  const charge = { type: "CHARGE_METAL_SHIELD", chipId: chip.id };
  const openFab = reduce(funded, order);
  const annealed = reduce(fabricated, { type: "MELT", chipId: chip.id, path: "anneal" });
  for (const [state, chipId] of [[openFab, ownerChip(openFab).id], [fabricated, "bb-02"], [annealed, chip.id], [fabricated, "missing"]]) {
    const blocked = reduce(state, { ...charge, chipId });
    assert.equal(blocked.notice.kind, "error");
    assert.deepEqual({ ...blocked, notice: state.notice }, state);
  }

  const first = reduce(fabricated, charge);
  assert.equal(chipAt(first, chip.id).shieldUntil, first.now + SHIELD_CHARGE_SECONDS);
  assert.equal(first.materials.MetalShield, 0);
  assert.equal(reduce(first, charge).notice.kind, "error");

  let charged = reduce(first, { type: "BUY_MATERIAL", material: "MetalShield", quantity: 4 });
  const shieldProceeds = charged.materialReserve.MetalShield;
  charged = reduce(charged, charge);
  assert.equal(chipAt(charged, chip.id).shieldUntil, charged.now + 2 * SHIELD_CHARGE_SECONDS);
  charged = reduce(charged, charge);
  assert.equal(chipAt(charged, chip.id).shieldUntil, charged.now + SHIELD_MAX_SECONDS);
  const atCap = reduce(charged, charge);
  assert.equal(chipAt(atCap, chip.id).shieldUntil, chipAt(charged, chip.id).shieldUntil);
  assert.equal(atCap.materials.MetalShield, 1);
  assert.equal(atCap.miningPool, units(first.miningPool + shieldProceeds - atCap.materialReserve.MetalShield));
  silConserved(atCap);

  const elapsed = advance(atCap, 12 * 3_600);
  const toppedUp = reduce(elapsed, charge);
  assert.equal(chipAt(toppedUp, chip.id).shieldUntil, toppedUp.now + SHIELD_MAX_SECONDS);
  assert.equal(chipAt(toppedUp, chip.id).shieldUntil - chipAt(elapsed, chip.id).shieldUntil, 12 * 3_600);
  assert.equal(toppedUp.materials.MetalShield, 0);
  silConserved(toppedUp);

  const expired = advance(toppedUp, SHIELD_MAX_SECONDS + 1);
  const recharged = choose(expired, { type: "BUY_MATERIAL", material: "MetalShield" }, charge);
  assert.equal(chipAt(recharged, chip.id).shieldUntil, expired.now + SHIELD_CHARGE_SECONDS);
  silConserved(recharged);

  const restored = parseSandboxSnapshot(JSON.stringify({ ...fabricated, redline: 4 }));
  assert.equal(restored.redline, 3);
  assert.equal(chipAt(reduce(restored, charge), chip.id).shieldUntil, restored.now + SHIELD_CHARGE_SECONDS);
  assert.equal(reduce(restored, { type: "COMMIT_IRIS", chipId: "bb-07", vector: 161, useTicket: true }).audits.length, 1);
});

test("IRIS shield pricing consumes two paid packs and escrows double SIL until expiration, while a free ticket bypasses both", () => {
  const start = createSandboxState();
  const funded = reduce(start, { type: "FAUCET" });
  const shielded = chipAt(funded, "bb-02");
  const paid = { type: "COMMIT_IRIS", chipId: shielded.id, vector: 500, useTicket: false };
  assert.equal(shielded.shieldUntil, funded.now + SHIELD_CHARGE_SECONDS);
  assert.deepEqual(quoteIrisAudit(funded, shielded, false), { shielded: true, packs: 2, feeSil: 2 * AUDIT_FEE, ticketAvailable: true });
  const blocked = reduce(funded, paid);
  assert.match(blocked.notice.message, /2 × IRIS Pack/);
  assert.deepEqual({ ...blocked, notice: funded.notice }, funded);

  const stocked = reduce(funded, { type: "BUY_MATERIAL", material: "IRISPack" });
  const withoutCash = { ...stocked, balance: AUDIT_FEE, reforgeCredit: 1_000 };
  const insufficientCash = reduce(withoutCash, paid);
  assert.match(insufficientCash.notice.message, /20 SIL/);
  assert.deepEqual({ ...insufficientCash, notice: withoutCash.notice }, withoutCash);

  const committed = reduce(stocked, paid);
  assert.equal(committed.balance, stocked.balance - 2 * AUDIT_FEE);
  assert.equal(committed.materials.IRISPack, 0);
  assert.equal(committed.materialReserve.IRISPack, 0);
  assert.equal(committed.miningPool, units(stocked.miningPool + stocked.materialReserve.IRISPack));
  assert.equal(committed.audits[0].bond, 2 * AUDIT_FEE);
  assert.equal(freeTicketAvailable(committed), true);
  const missed = reduce(advance(committed, 1), { type: "REVEAL_IRIS", auditId: committed.audits[0].id, vector: 500 });
  assert.equal(missed.burned - committed.burned, AUDIT_FEE);
  assert.equal(missed.rivalBalance - committed.rivalBalance, AUDIT_FEE);
  silConserved(missed);

  const oneSecondBefore = advance(funded, SHIELD_CHARGE_SECONDS - 1);
  assert.equal(quoteIrisAudit(oneSecondBefore, shielded, false).packs, 2);
  const expiry = advance(oneSecondBefore, 1);
  assert.equal(expiry.now, shielded.shieldUntil);
  assert.deepEqual(quoteIrisAudit(expiry, shielded, false), { shielded: false, packs: 1, feeSil: AUDIT_FEE, ticketAvailable: true });
  const normal = reduce(expiry, paid);
  assert.equal(normal.balance, expiry.balance - AUDIT_FEE);
  assert.equal(normal.materials.IRISPack, 0);
  assert.equal(normal.audits[0].bond, AUDIT_FEE);
  silConserved(normal);

  const empty = { ...start, materials: { ...start.materials, IRISPack: 0 },
    miningPool: start.miningPool + start.materialReserve.IRISPack,
    materialReserve: { ...start.materialReserve, IRISPack: 0 } };
  const free = { ...paid, vector: 249, useTicket: true };
  assert.deepEqual(quoteIrisAudit(empty, shielded, true), { shielded: true, packs: 0, feeSil: 0, ticketAvailable: true });
  const ticket = reduce(empty, free);
  assert.equal(ticket.balance, 0);
  assert.equal(ticket.materials.IRISPack, 0);
  assert.equal(ticket.audits[0].bond, 0);
  assert.equal(freeTicketAvailable(ticket), false);
  assert.equal(reduce(ticket, { ...free, chipId: "bb-07" }).notice.kind, "error");
  const hit = reduce(advance(ticket, 1), { type: "REVEAL_IRIS", auditId: ticket.audits[0].id, vector: 249 });
  assert.equal(hit.audits[0].status, "hit");
  silConserved(hit);
});

test("Metal Shield leaves the high-voltage probe material cost and allocation unchanged", () => {
  const shielded = createSandboxState();
  const plain = structuredClone(shielded);
  chipAt(plain, "bb-02").shieldUntil = 0;
  const probe = { type: "PROBE", chipId: "bb-02", vector: 9 };
  const current = reduce(shielded, probe);
  assert.equal(current.materials.HighVoltageProbe, 0);
  assert.equal(current.materials.IRISPack, shielded.materials.IRISPack);
  assert.equal(chipAt(current, "bb-02").hijackUntil, current.now + DAY);
  chipAt(current, "bb-02").shieldUntil = 0;
  assert.deepEqual(current, reduce(plain, probe));
  silConserved(current);
});

test("Test1-exclusive fees never reward active chips and follow live motherboard registration on later settlement", () => {
  const fabricated = seededFab();
  const amount = fabricated.tct1DividendPool;
  assert.ok(amount > 0);
  const noDividendFixture = { ...fabricated, tct1DividendPool: 0 };
  const live = advance(fabricated, 600);
  const liveWithoutDividend = advance(noDividendFixture, 600);
  assert.equal(live.tct1DividendPool, 0);
  assert.equal(live.tct1DividendPending, amount);
  assert.deepEqual(live.chips, liveWithoutDividend.chips);
  assert.equal(live.boardPending, liveWithoutDividend.boardPending);
  const rewardClaim = { type: "CLAIM_MINING" };
  const paid = reduce(live, rewardClaim);
  assert.equal(units(paid.balance - reduce(liveWithoutDividend, rewardClaim).balance), amount);
  assert.equal(paid.tct1DividendPending, 0);
  silConserved(paid);

  const transferred = reduce(live, { type: "TRANSFER_TCT1" });
  assert.equal(transferred.tct1DividendPending, 0);
  assert.equal(transferred.tct1DividendPool, amount);
  assert.equal(transferred.miningPool, units(live.miningPool + live.boardPending + live.mpwPending));
  const inactive = advance(transferred, 600);
  const inactiveWithoutDividend = advance({ ...transferred, tct1DividendPool: 0 }, 600);
  assert.deepEqual(inactive.chips, inactiveWithoutDividend.chips);
  assert.equal(inactive.tct1DividendPool, amount);
  assert.equal(inactive.tct1DividendPending, 0);
  assert.equal(reduce(inactive, rewardClaim).balance, reduce(inactiveWithoutDividend, rewardClaim).balance);
  silConserved(inactive);

  const registered = reduce(inactive, { type: "REGISTER_RIVAL" });
  const nextOwner = advance(registered, 600);
  const nextWithoutDividend = advance({ ...registered, tct1DividendPool: 0 }, 600);
  assert.deepEqual(nextOwner.chips, nextWithoutDividend.chips);
  assert.equal(nextOwner.tct1DividendPool, 0);
  assert.equal(nextOwner.tct1DividendPending, 0);
  assert.equal(units(nextOwner.rivalBalance - nextWithoutDividend.rivalBalance), amount);
  silConserved(nextOwner);
});

test("loading a saved v2 demo preserves its general ledger and initializes the new Test1-only balances", () => {
  const snapshot = seededFab();
  const oldSnapshot = {
    ...snapshot,
    motherboard: { ...snapshot.motherboard, tokenId: 421 },
    chips: snapshot.chips.map(({ mpwBoardId: _boardId, ...chip }) => chip),
    miningPool: units(snapshot.miningPool + snapshot.tct1DividendPool),
  };
  delete oldSnapshot.tct1DividendPool;
  delete oldSnapshot.tct1DividendPending;
  delete oldSnapshot.mpwRentalCredits;
  const migrated = parseSandboxSnapshot(JSON.stringify(oldSnapshot));
  assert.equal(migrated.miningPool, oldSnapshot.miningPool);
  assert.equal(migrated.tct1DividendPool, 0);
  assert.equal(migrated.tct1DividendPending, 0);
  assert.deepEqual(migrated.chips, snapshot.chips);
  assert.deepEqual(migrated.motherboard, snapshot.motherboard);
  assert.equal(migrated.rentalCount, 1);
  assert.deepEqual(migrated.mpwRentalCredits, snapshot.mpwRentalCredits);
  assert.equal(migrated.balance, snapshot.balance);
  silConserved(migrated);
  assert.deepEqual(parseSandboxSnapshot(JSON.stringify(snapshot)), snapshot);
});

test("old saves restore uncharged chips and keep paid shield deadlines after new saves", () => {
  let state = choose(createSandboxState(), { type: "FAUCET" }, { ...standardOrder, node: 4, gates: 16, mpw: false });
  const chip = ownerChip(state);
  // Recreate an older save from when the sandbox had an adjustable boundary.
  state = { ...advance(state, 1), redline: 4 };
  const previousVoteTime = state.now;
  state = reduce(state, { ...standardOrder, node: 4, gates: 16, mpw: false, type: "AUTO_BUY_FAB_MATERIALS" });
  state = reduce(state, { ...standardOrder, node: 4, gates: 16, mpw: false });
  const opened = ownerChip(state);
  assert.notEqual(opened.id, chip.id);
  assert.equal(opened.blackbox, false);
  const legacy = { ...state, votes: [{ node: 4, time: previousVoteTime, tokenId: state.motherboard.tokenId }],
    chips: state.chips.map(({ blackbox: _blackbox, shieldUntil: _shield, ...entry }) => entry) };
  const restored = parseSandboxSnapshot(JSON.stringify(legacy));
  assert.equal(restored.redline, 3);
  assert.ok(restored.chips.every(({ shieldUntil }) => shieldUntil === 0));
  assert.equal(chipAt(restored, "bb-02").blackbox, true);
  assert.equal(chipAt(restored, chip.id).blackbox, true);
  assert.equal(chipAt(restored, opened.id).blackbox, false);
  silConserved(restored);

  const charged = reduce(restored, { type: "CHARGE_METAL_SHIELD", chipId: chip.id });
  assert.equal(chipAt(charged, chip.id).shieldUntil, charged.now + SHIELD_CHARGE_SECONDS);
  assert.deepEqual(parseSandboxSnapshot(JSON.stringify(charged)), charged);
});

test("probe redirects only future credits within its 24-hour window despite repeated settlements", () => {
  let state = createSandboxState();
  state = advance(state, 600);
  const target = "bb-07";
  const principal = chipAt(state, target).lockedSil;
  const oldRewards = chipAt(state, target).pendingRewards;
  state = reduce(state, { type: "PROBE", chipId: target, vector: 7 });
  assert.equal(chipAt(state, target).pendingRewards, oldRewards);
  assert.equal(state.hijackPending, 0);
  let redirected = 0;
  for (let i = 0; i < 144; i++) {
    state = advance(state, 600);
    assert.ok(state.hijackPending > 0);
    redirected = units(redirected + state.hijackPending);
    state = reduce(state, { type: "CLAIM_MINING" });
  }
  assert.equal(state.now, chipAt(state, target).hijackUntil);
  const gross = chipAt(state, target).pendingRewards - oldRewards + redirected;
  assert.ok(Math.abs(redirected - gross * 0.25) < 0.00015);
  assert.ok(redirected > 0);
  state = advance(state, 600);
  assert.equal(state.now, chipAt(state, target).hijackUntil + 600);
  assert.equal(state.hijackPending, 0);
  assert.equal(chipAt(state, target).lockedSil, principal);
  silConserved(state);
});

test("PQC dominance, duplicate rejection, weighting, licensing and the external mock receipt settle once", () => {
  const start = choose(createSandboxState(), { type: "FAUCET" }, { type: "CRISIS", active: true });
  const state = reduce(start, { type: "REPLAY_PROOF", track: "pqc" });
  const witness = state.points.find(({ owner }) => owner === "operator");
  assert.ok(witness.delta > 0);
  assert.equal(state.balance - start.balance, 72);
  assert.ok(state.points.find(({ id }) => id === "pqc-baseline").superseded);
  assert.ok(chipAt(state, "bb-07").superseded);
  assert.equal(reduce(state, { type: "REPLAY_PROOF", track: "pqc" }).notice.kind, "error");
  const rejected = reduce(state, { type: "SUBMIT_PROOF", track: "pqc", gates: 158, depth: 9, area: 83 });
  assert.equal(rejected.notice.kind, "error");
  const routed = reduce(state, { type: "ROUTE_BOUNTY", pointId: witness.id });
  assert.equal(routed.treasury.BEM, 2);
  assert.match(routed.bountyReceipts[0].reference, /^utxo:demo:/);
  const duplicate = reduce(routed, { type: "ROUTE_BOUNTY", pointId: witness.id });
  assert.equal(duplicate.treasury.BEM, 2);
  assert.equal(duplicate.notice.kind, "error");
  const licensed = choose(routed, { type: "BUY_BLUEPRINT", blueprintId: "ntt-mask" }, { type: "LIST_BLUEPRINT", pointId: witness.id, price: 43 });
  const activeLicense = licensed.blueprints.find(({ id }) => id === "ntt-mask");
  assert.equal(activeLicense.owned, true);
  assert.equal(licensed.rivalBalance, 57.6);
  assert.equal(licensed.burned, 10.8);
  silConserved(licensed);
});

test("BEM staking, sample vault split, material velocity and the seven-day window use distinct asset balances", () => {
  const start = createSandboxState();
  const staked = reduce(start, { type: "STAKE_BEM", active: true });
  assert.equal(materialQuote(staked, "IRISPack"), units(materialQuote(start, "IRISPack") * 0.8));
  assert.equal(materialQuote(staked, "StandardCell"), materialQuote(start, "StandardCell"));
  const stock = choose(staked, { type: "FAUCET" }, { type: "BUY_MATERIAL", material: "IRISPack", quantity: 3 });
  assert.ok(materialQuote(stock, "IRISPack") > materialQuote(staked, "IRISPack"));
  assert.ok(materialQuote(advance(stock, 5 * 3_600), "IRISPack") < materialQuote(staked, "IRISPack"));
  const filled = choose(stock, { type: "STARTER_PACK", asset: "OKB" }, { type: "STARTER_PACK", asset: "BEM" });
  assert.deepEqual(filled.treasury, { OKB: 0.02, BEM: 2 });
  assert.equal(filled.materials.StandardCell, stock.materials.StandardCell + 8);
  const settled = reduce(filled, { type: "DISTRIBUTE_VAULT" });
  assert.deepEqual(settled.dividends, { OKB: 0.004, BEM: 0.4 });
  assert.deepEqual(settled.liquidity, { OKB: 0.003, BEM: 0.3 });
  assert.equal(settled.vaultBurned, 18);
  silConserved(settled);
  const late = reduce(advance(start, 7 * DAY), { type: "STARTER_PACK", asset: "OKB" });
  assert.equal(late.notice.kind, "error");
});

test("MPW fees accrue for the landlord and defender drill can be patched without touching backing", () => {
  const fabricated = choose(createSandboxState(), { type: "FAUCET" }, { type: "TRANSFER_TCT1" }, { type: "REGISTER_RIVAL" }, standardOrder);
  const chip = ownerChip(fabricated);
  assert.equal(fabricated.rentalCount, 1);
  assert.equal(chip.mpwLandlord, "rival");
  assert.equal(chip.mpwFeeBps, 1_200);
  assert.equal(fabricated.treasury.OKB, 0.0002);
  assert.equal(fabricated.rivalAssets.OKB, 0.0098);
  const flagged = reduce(fabricated, { type: "DEMO_PATCH_DRILL", chipId: chip.id });
  assert.equal(ownerChip(flagged).hijackRecipient, "rival");
  const patched = reduce(flagged, { type: "PATCH", chipId: chip.id });
  assert.equal(ownerChip(patched).hijackUntil, 0);
  assert.equal(ownerChip(patched).lockedSil, chip.lockedSil);
  assert.equal(patched.burned, units(fabricated.burned + 5));
  silConserved(patched);
});

test("external MPW offers keep their own tier, capacity and price quotes separate from the personal board", () => {
  const state = createSandboxState();
  const options = getMpwBoardOptions(state);
  assert.equal(new Set(options.map(({ tokenId }) => tokenId)).size, 4);
  assert.deepEqual(options.filter(({ isExternal }) => isExternal).map(({ tokenId, title, yieldBonus, totalSlots, availableSlots, feeBps }) =>
    [tokenId, title, yieldBonus, totalSlots, availableSlots, feeBps]), [
    [421, "Flagship EUV", 20, 5, 5, 1200],
    [1024, "Immersion DUV", 15, 3, 3, 1000],
    [2048, "Advanced DUV", 10, 2, 2, 1000],
  ]);

  for (const board of options.filter(({ isExternal }) => isExternal)) {
    const input = { ...standardOrder, mpwBoardId: board.tokenId, calibrate: false };
    const quote = fabQuote(state, input);
    assert.equal(quote.mpwBoard.id, board.id);
    assert.equal(quote.mpwAvailable, true);
    assert.equal(quote.yieldPct, 65 + board.yieldBonus);
    assert.equal(quote.lockedPct, 60);
    assert.equal(quote.mpwRoyaltyBps, board.feeBps);
    assert.equal(quote.mpwFeeOkb, 0.01);
    assert.equal(quote.mpwFeeBem, 1);
    assert.equal(fabQuote(state, { ...input, node: 4 }).lockedPct, 50);
  }
  assert.equal(fabQuote(state, standardOrder).mpwBoard.isOwned, true);
  assert.equal(fabQuote(state, standardOrder).mpwRoyaltyBps, 0);
  assert.equal(fabQuote(state, { ...standardOrder, mpwBoardId: 99999 }).mpwAvailable, false);
});

test("external rentals charge and settle per listing, enforce independent capacity, and free slots after melt", () => {
  const order = { ...standardOrder, gates: 16 };
  const funded = choose(createSandboxState(), { type: "FAUCET" }, { type: "CRAFT" }, { type: "BUY_MATERIAL", material: "PhotoMask", quantity: 2 });
  let state = choose(funded, { ...order, mpwBoardId: 421, asset: "OKB" }, { ...order, mpwBoardId: "mpw-2048", asset: "BEM" });
  assert.equal(state.rentalCount, 0);
  assert.deepEqual(state.treasury, { OKB: 0.0002, BEM: 0.02 });
  assert.deepEqual(state.rivalAssets, { OKB: 0, BEM: 0 });
  assert.deepEqual(state.mpwRentalCredits["mpw-421"], { SIL: 0, OKB: 0.0098, BEM: 0 });
  assert.deepEqual(state.mpwRentalCredits["mpw-2048"], { SIL: 0, OKB: 0, BEM: 0.98 });
  const chipByBoard = (boardId) => state.chips.find((chip) => chip.mpwBoardId === boardId);
  const flagship = chipByBoard("mpw-421");
  const advanced = chipByBoard("mpw-2048");
  assert.equal(flagship.mpwFeeBps, 1200);
  assert.equal(advanced.mpwFeeBps, 1000);
  assert.equal(advanced.lockedSil, units(fabQuote(funded, order).silCost * 0.60));
  state = advance(state, 600);
  for (const chip of [flagship, advanced]) {
    const landlord = state.mpwRentalCredits[chip.mpwBoardId].SIL;
    const gross = units(landlord + chipAt(state, chip.id).pendingRewards);
    assert.ok(landlord > 0);
    assert.equal(landlord, split(gross, { landlord: chip.mpwFeeBps, tenant: 10000 - chip.mpwFeeBps }).landlord);
  }
  assert.equal(state.mpwRentalCredits["mpw-1024"].SIL, 0);
  assert.equal(state.mpwPending, 0);
  silConserved(state);

  state = reduce(state, { ...order, mpwBoardId: 2048, asset: "OKB" });
  const options = () => getMpwBoardOptions(state);
  assert.equal(options().find(({ tokenId }) => tokenId === 2048).availableSlots, 0);
  assert.equal(options().find(({ tokenId }) => tokenId === 421).availableSlots, 4);
  assert.equal(options().find(({ tokenId }) => tokenId === 1024).availableSlots, 3);
  const blocked = reduce(state, { ...order, mpwBoardId: 2048 });
  assert.match(blocked.notice.message, /no available MPW slots/i);
  assert.deepEqual({ ...blocked, notice: state.notice }, state);
  state = reduce(state, { type: "MELT", chipId: advanced.id, path: "reforge" });
  assert.equal(options().find(({ tokenId }) => tokenId === 2048).availableSlots, 1);
  assert.equal(options().find(({ tokenId }) => tokenId === 421).availableSlots, 4);
  assert.deepEqual(parseSandboxSnapshot(JSON.stringify(state)), state);
  silConserved(state);
});

test("auto-buy purchases exactly the shortage at marginal VRGDA prices and fails atomically when short of SIL", () => {
  const start = createSandboxState();
  const short = {
    ...start,
    materials: { ...start.materials, StandardCell: 4, PhotoMask: 0, EDACalib: 0 },
    sold: { ...start.sold, StandardCell: 20, PhotoMask: 3 },
  };
  const input = { ...standardOrder, type: "AUTO_BUY_FAB_MATERIALS", gates: 128 };
  const quote = quoteFabMaterials(short, input);
  const cells = units(Array.from({ length: 4 }, (_, index) => materialQuote(short, "StandardCell", index))
    .reduce((total, price) => total + price, 0));
  const mask = units(materialQuote(short, "PhotoMask") + materialQuote(short, "PhotoMask", 1));
  assert.deepEqual(quote.items.map(({ material, required, available, missing, cost }) => [material, required, available, missing, cost]), [
    ["StandardCell", 8, 4, 4, cells], ["PhotoMask", 2, 0, 2, mask],
  ]);
  assert.ok(cells > 4 * materialQuote(short, "StandardCell"));
  assert.equal(quote.totalSil, units(cells + mask));
  assert.equal(quote.affordable, false);

  const onlyOneItemAffordable = { ...short, balance: cells };
  const blocked = reduce(onlyOneItemAffordable, input);
  assert.equal(blocked.notice.kind, "error");
  assert.deepEqual({ ...blocked, notice: onlyOneItemAffordable.notice }, onlyOneItemAffordable);

  const funded = reduce(short, { type: "FAUCET" });
  const bought = reduce(funded, input);
  const manual = choose(funded, { type: "BUY_MATERIAL", material: "StandardCell", quantity: 4 }, { type: "BUY_MATERIAL", material: "PhotoMask", quantity: 2 });
  assert.equal(bought.balance, units(funded.balance - quote.totalSil));
  assert.equal(bought.balance, manual.balance);
  assert.deepEqual(bought.materials, manual.materials);
  assert.deepEqual(bought.materialReserve, manual.materialReserve);
  assert.deepEqual(bought.sold, manual.sold);
  assert.equal(bought.materials.EDACalib, 0);
  assert.equal(bought.milestones.fabricated, false);
  assert.equal(quoteFabMaterials(bought, input).hasMissing, false);
  assert.equal(reduce(bought, input).balance, bought.balance);
  assert.equal(reduce(funded, { ...input, gates: 0 }).notice.kind, "error");
  silConserved(bought);
});

test("auto-buy prices the licensed blueprint and reuses the same non-withdrawable re-forge credit", () => {
  const chip = seededFab();
  const melted = reduce(chip, { type: "MELT", chipId: ownerChip(chip).id, path: "reforge" });
  const licensed = reduce(melted, { type: "BUY_BLUEPRINT", blueprintId: "ntt-mask" });
  const depleted = { ...licensed, materials: { ...licensed.materials, StandardCell: 0, PhotoMask: 0 } };
  const order = { ...standardOrder, type: "AUTO_BUY_FAB_MATERIALS", blueprintId: "ntt-mask" };
  const quote = quoteFabMaterials(depleted, order);
  assert.equal(quote.items[0].missing, 9);
  assert.equal(quote.creditUsed, quote.totalSil);
  assert.equal(quote.walletCost, 0);
  const state = reduce(depleted, order);
  assert.equal(state.balance, depleted.balance);
  assert.equal(state.reforgeCredit, units(depleted.reforgeCredit - quote.totalSil));
  assert.equal(state.materials.StandardCell, 9);
  silConserved(state);
});

test("one-click checkout purchases exactly the deficits and books fabrication, re-forge, license, and MPW fees together", () => {
  const made = seededFab();
  const state = reduce(made, { type: "MELT", chipId: ownerChip(made).id, path: "reforge" });
  state.materials.StandardCell = 1;
  state.materials.PhotoMask = 0;
  const order = { ...standardOrder, type: "CHECKOUT_FAB", node: 4, mpwBoardId: 421, asset: "BEM" };
  const checkout = quoteFabCheckout(state, order);
  const { items } = checkout.materials;
  assert.deepEqual(items.map(({ material, missing }) => [material, missing]), [["StandardCell", 2], ["PhotoMask", 4]]);
  const price = (material, quantity) => units(Array.from({ length: quantity }, (_, sold) => materialQuote(state, material, sold))
    .reduce((total, value) => total + value, 0));
  assert.equal(checkout.materials.totalSil, units(price("StandardCell", 2) + price("PhotoMask", 4)));
  assert.equal(checkout.totalSil, units(checkout.fabrication.silCost + checkout.materials.totalSil));
  assert.equal(checkout.creditUsed, state.reforgeCredit);
  assert.equal(checkout.walletCost, units(checkout.totalSil - state.reforgeCredit));
  assert.deepEqual([checkout.asset, checkout.licenseFee, checkout.rentalFee, checkout.assetCost], ["BEM", 4, 1, 5]);
  assert.equal(checkout.ready, true);
  assert.equal(quoteFabCheckout(state, order, false).problem, "missing-materials");
  assert.equal(reduce(state, { ...order, type: "FAB" }).notice.kind, "error");

  const fabricated = reduce(state, order);
  assert.equal(fabricated.notice.kind, "success");
  assert.equal(fabricated.balance, units(state.balance - checkout.walletCost));
  assert.equal(fabricated.reforgeCredit, 0);
  assert.equal(fabricated.bem, state.bem - checkout.assetCost);
  assert.equal(fabricated.treasury.BEM, 4.02);
  assert.equal(fabricated.mpwRentalCredits["mpw-421"].BEM, 0.98);
  assert.deepEqual([fabricated.materials.StandardCell, fabricated.materials.PhotoMask, fabricated.materials.EDACalib], [0, 0, 0]);
  assert.deepEqual([fabricated.sold.StandardCell, fabricated.sold.PhotoMask, fabricated.sold.EDACalib], [2, 4, 0]);
  assert.equal(fabricated.miningPool, units(state.miningPool + checkout.materials.totalSil));
  assert.equal(ownerChip(fabricated).lockedSil, split(checkout.fabrication.silCost, FLOW.standalone).locked);
  assert.deepEqual(fabricated.logs.slice(0, 2).map(({ type }) => type), ["FAB COMPLETE", "MATERIALS"]);
  silConserved(fabricated);
});

test("invalid one-click order leaves funds, inventory, and journal intact, while an accepted yield miss spends the checkout", () => {
  const funded = reduce(createSandboxState(), { type: "FAUCET" });
  const state = { ...funded, materials: { ...funded.materials, StandardCell: 0, PhotoMask: 0 } };
  const order = { ...standardOrder, type: "CHECKOUT_FAB", node: 4, mpwBoardId: 421, asset: "OKB" };
  const quote = quoteFabCheckout(state, order);
  const inactive = reduce(state, { type: "SOFT_STAKE", active: false });

  const full = choose(funded, { ...standardOrder, mpwBoardId: 2048 }, { ...standardOrder, mpwBoardId: 2048 });
  assert.equal(getMpwBoardOptions(full).find(({ tokenId }) => tokenId === 2048).availableSlots, 0);
  const cases = [
    [{ ...state, balance: quote.materials.totalSil }, order, "insufficient-sil"],
    [{ ...state, okb: 0.04 }, order, "insufficient-asset"],
    [{ ...state, materials: { ...state.materials, EDACalib: 0 } }, order, "missing-calibration"],
    [state, { ...order, node: 10 }, "invalid-node"],
    [state, { ...order, depth: 10_001 }, "invalid-metrics"],
    [state, { ...order, blueprintId: "ntt-mask" }, "invalid-blueprint"],
    [state, { ...order, asset: "USD" }, "invalid-asset"],
    [inactive, { ...order, mpwBoardId: undefined }, "mpw-unavailable"],
    [full, { ...order, mpwBoardId: 2048 }, "mpw-full"],
  ];
  for (const [before, input, problem] of cases) {
    const quoted = quoteFabCheckout(before, input);
    assert.equal(quoted.ready, false);
    assert.equal(quoted.problem, problem);
    const rejected = reduce(before, input);
    assert.equal(rejected.notice.kind, "error");
    assert.deepEqual({ ...rejected, notice: before.notice }, before);
  }

  const miss = { ...order, node: 0, gates: 2, calibrate: false, mpw: false };
  const accepted = quoteFabCheckout(state, miss);
  const scrapped = reduce(state, miss);
  assert.equal(accepted.ready, true);
  assert.equal(scrapped.notice.kind, "info");
  assert.equal(ownerChip(scrapped), undefined);
  assert.equal(scrapped.materials.Scrap, state.materials.Scrap + 1);
  assert.equal(scrapped.balance, units(state.balance - accepted.totalSil));
  assert.deepEqual([scrapped.sold.StandardCell, scrapped.sold.PhotoMask, scrapped.sold.EDACalib], [1, 1, 0]);
  assert.equal(scrapped.tct1DividendPool, split(accepted.fabrication.silCost, FLOW.failure).tct1Dividend);
  assert.equal(scrapped.milestones.fabricated, false);
  silConserved(scrapped);
});

test("estimated 25nm production uses recurring mining and net rental share; SIL payback includes material shortages", () => {
  const state = createSandboxState();
  const order = { ...standardOrder, mpwBoardId: 421 };
  const board = state.motherboard;
  const baseWeight = state.chips.reduce((total, chip) => total + chipHashrate(state, chip), genesisHashrate(board.netlistScore, board.tier));
  const newWeight = units(3.2 * (35 + order.gates / 4) * 1.1);
  const gross = units((28_800 * 0.85) * newWeight / (baseWeight + newWeight));
  const expected = split(gross, { landlord: 1200, miner: 8800 }).miner;
  const estimate = estimateFabMining(state, order);
  assert.equal(estimate.silPerDay, expected);
  assert.equal(estimate.paybackDays, fabQuote(state, order).silCost / expected);

  const shortage = { ...state, miningPool: 99_999, materials: { ...state.materials, PhotoMask: 0 } };
  const checkout = quoteFabCheckout(shortage, order);
  const extraCosts = estimateFabMining(shortage, order, checkout);
  assert.equal(extraCosts.silPerDay, expected);
  assert.equal(extraCosts.paybackDays, checkout.totalSil / expected);
  assert.ok(extraCosts.paybackDays > estimate.paybackDays);
  assert.deepEqual(estimateFabMining(state, { ...order, depth: 0 }), { silPerDay: 0, paybackDays: null });
  assert.deepEqual(estimateFabMining(state, { ...order, mpwBoardId: 999 }), { silPerDay: 0, paybackDays: null });
});

test("quick-start verification, activation and fabrication flags follow successful user actions only", () => {
  const initial = createSandboxState();
  assert.ok(Object.values(initial.milestones).every((done) => !done));
  assert.equal(initial.motherboard.holder, initial.wallet);

  const checked = reduce(initial, { type: "MARK_TEST1_VERIFIED" });
  assert.equal(checked.milestones.test1Verified, true);
  assert.equal(checked.milestones.test1Activated, false);
  const transferred = reduce(initial, { type: "TRANSFER_TCT1" });
  assert.equal(reduce(transferred, { type: "SOFT_STAKE", active: true }).milestones.test1Activated, false);
  assert.equal(reduce(initial, { type: "SOFT_STAKE" }).milestones.test1Activated, false);
  const activated = reduce(checked, { type: "SOFT_STAKE", active: true });
  assert.equal(activated.milestones.test1Activated, true);

  const funded = reduce(activated, { type: "FAUCET" });
  assert.equal(funded.milestones.fabricated, false);
  const missed = choose(initial, { type: "FAUCET" }, { ...standardOrder, node: 0, gates: 2, mpw: false, calibrate: false });
  assert.equal(missed.milestones.fabricated, false);
  const made = reduce(funded, standardOrder);
  assert.equal(made.milestones.fabricated, true);
  assert.deepEqual(parseSandboxSnapshot(JSON.stringify(made)).milestones, made.milestones);

  const old = { ...made };
  delete old.milestones;
  const migrated = parseSandboxSnapshot(JSON.stringify(old));
  assert.ok(Object.values(migrated.milestones).every((done) => !done));
  assert.deepEqual(migrated.chips, made.chips);
  assert.deepEqual(reduce(made, { type: "RESET" }).milestones, initial.milestones);
});

test("quick-start audit progress requires a resolved eligible audit or probe", () => {
  const initial = createSandboxState();
  const committed = reduce(initial, { type: "COMMIT_IRIS", chipId: "bb-07", vector: 161, useTicket: true });
  const reveal = { type: "REVEAL_IRIS", auditId: committed.audits[0].id, vector: 161 };
  assert.equal(committed.milestones.audited, false);
  assert.equal(reduce(committed, reveal).milestones.audited, false);
  const revealable = advance(committed, 1);
  assert.equal(reduce(revealable, { ...reveal, vector: 999 }).milestones.audited, false);
  assert.equal(reduce(advance(committed, 3600), reveal).milestones.audited, false);
  assert.equal(reduce(revealable, reveal).milestones.audited, true);
  assert.equal(reduce(initial, { type: "PROBE", chipId: "bb-07", vector: "" }).milestones.audited, false);
  assert.equal(reduce(initial, { type: "PROBE", chipId: "bb-07", vector: 7 }).milestones.audited, true);
});

test("quick-start PQC and dividends require acceptance and a positive TCT1 payout", () => {
  const initial = createSandboxState();
  const rejected = reduce(initial, { type: "SUBMIT_PROOF", track: "pqc", gates: 240, depth: 40, area: 240 });
  assert.equal(rejected.milestones.pqcSubmitted, false);
  const accepted = reduce(initial, { type: "REPLAY_PROOF", track: "pqc" });
  assert.equal(accepted.milestones.pqcSubmitted, true);
  assert.equal(accepted.milestones.dividendClaimed, false);
  assert.equal(reduce(initial, { type: "CLAIM_DIVIDENDS" }).milestones.dividendClaimed, false);
  const baseMining = reduce(advance(initial, 600), { type: "CLAIM_MINING" });
  assert.ok(baseMining.balance > 0);
  assert.equal(baseMining.milestones.dividendClaimed, false);

  const paidFromVault = choose(initial, { type: "STARTER_PACK", asset: "OKB" }, { type: "DISTRIBUTE_VAULT" });
  assert.equal(paidFromVault.milestones.dividendClaimed, false);
  const externalClaim = reduce(paidFromVault, { type: "CLAIM_DIVIDENDS" });
  assert.equal(externalClaim.milestones.dividendClaimed, true);
  const fundedPool = advance(seededFab(), 600);
  assert.ok(fundedPool.tct1DividendPending > 0);
  assert.equal(reduce(fundedPool, { type: "CLAIM_MINING" }).milestones.dividendClaimed, true);
});
