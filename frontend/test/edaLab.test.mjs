import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { keccak256, stringToHex } from "viem";
import {
  EDA_ROUTER, EDA_TRACKS, buildEdaEntry, buildReferenceNetlist, edaDemoReducer, edaDesignsForTrack, edaOutputAt,
  initialEdaDemoState, localEdaDesign, parseEdaAmount, passesEdaChallenge,
} from "../src/lib/edaBounty.ts";
import { EdaProofMismatch, verifyEdaMainnet } from "../src/lib/edaMainnet.ts";
import { routingMetrics, simplifyNetlist } from "../src/lib/netlistMetrics.ts";

const { entries } = JSON.parse(readFileSync(new URL("../src/data/challenge.json", import.meta.url), "utf8"));
const track = "PoD-Mul4x6";
const selected = edaDesignsForTrack(track, entries).find(entry => entry.name === "Balanced");
const salt = "0x" + "ac".repeat(32);
const publish = amount => edaDemoReducer(initialEdaDemoState, { type: "publish", form: {
  track, maxGates: 194, maxDepth: 27, maxArea: 776, asset: "BEM", amount,
} });

test("experimental metrics and output depths come from rechecked bytes, with no example masquerading as a win", () => {
  const designs = edaDesignsForTrack(track, entries);
  const baseline = designs.find(d => d.kind === "reference");
  const trimmed = designs.find(d => d.name === "Trim");
  assert.deepEqual(selected.metrics, { gates: 194, depth: 27, area: 776 });
  assert.deepEqual([baseline.metrics.depth, trimmed.metrics.depth], [93, 91]);
  assert.deepEqual(selected.outputDepths, [2, 5, 11, 16, 19, 21, 23, 25, 27, 26]);
  assert.notEqual(routingMetrics(selected.netlist).wireSpan, routingMetrics(trimmed.netlist).wireSpan);
  assert.equal(passesEdaChallenge(selected), false);
  assert.equal(passesEdaChallenge({ track, metrics: { gates: 193, depth: 27 } }), true);
  assert.equal(passesEdaChallenge({ track, metrics: { gates: 193, depth: 28 } }), false);
  assert.equal(designs.filter(d => d.kind === "submission").every(passesEdaChallenge), true);
  assert.equal(localEdaDesign("PoD-AES-SBox", "wrong.tapnet", selected.netlist), null);
  assert.equal(localEdaDesign(track, "invalid.tapnet", "0xz1"), null);
  assert.equal(localEdaDesign(track, "oversized.tapnet", "0x" + "00".repeat(2705)), null);
  const invalid = selected.netlist.slice(0, -12) + "00".repeat(6);
  const badEntries = [{ ...selected, netlist: invalid, hash: keccak256(invalid) }, { ...selected, hash: "0x00" }];
  assert.deepEqual(edaDesignsForTrack(track, badEntries), [baseline]);
});

test("an uploaded design is committed byte for byte and cannot be substituted on reveal", () => {
  const state = publish(parseEdaAmount("2", "BEM"));
  const commitment = edaDemoReducer(state, { type: "commit", salt, netlist: selected.netlist });
  const attempted = edaDemoReducer(commitment, { type: "commit", salt });
  assert.equal(attempted, commitment);
  assert.equal(edaDemoReducer(commitment, { type: "reveal" }), commitment);
  const next = edaDemoReducer(commitment, { type: "advance" });
  const tampered = { ...next, commit: { ...next.commit, netlist: buildReferenceNetlist(track) } };
  assert.equal(edaDemoReducer(tampered, { type: "reveal" }).invalidSolution, true);
  const { outcome } = edaDemoReducer(next, { type: "reveal" });
  assert.equal(outcome.netlist, selected.netlist);
  assert.equal(outcome.hash, selected.hash);
  assert.equal(outcome.reward, 170_000_000n);
  assert.equal(outcome.fee, 30_000_000n);
});

test("both simplification candidates pass exhaustive rechecks and a balanced circuit remains unchanged", () => {
  for (const [id, gates, depth] of [["PoD-Mul4x6", 194, 91], ["PoD-AES-SBox", 386, 71]]) {
    const original = buildReferenceNetlist(id);
    const candidate = localEdaDesign(id, "simplified", simplifyNetlist(original));
    assert.deepEqual(candidate.metrics, { gates, depth, area: gates * 4 });
    assert.deepEqual(candidate.outputMasks, localEdaDesign(id, "original", original).outputMasks);
  }
  assert.equal(simplifyNetlist(selected.netlist), selected.netlist);
});

test("public export requires the challenge threshold, excludes local metadata and follows the submission schema", () => {
  // This mock targets the export form only. The actual examples are deliberately unranked.
  const mock = { ...selected, kind: "local", name: "private.tapnet", metrics: { ...selected.metrics, gates: 193 } };
  assert.equal(buildEdaEntry(selected, "Design", "Name"), null);
  assert.equal(buildEdaEntry({ ...selected, kind: "local" }, "Design", "Name"), null);
  assert.equal(buildEdaEntry(mock, "Bad/name", "Name"), null);
  assert.equal(buildEdaEntry(mock, "Design", ""), null);
  const file = buildEdaEntry(mock, "乘法器", "Student-1");
  assert.equal(file.filename, selected.hash.slice(2) + ".json");
  assert.deepEqual(JSON.parse(file.json), { author: "Student-1", name: "乘法器", netlist: selected.netlist });
});

test("the interactive probe reads the optimized multiplier and AES output words in little-endian pin order", () => {
  for (let vector = 0; vector < 1024; ++vector) {
    assert.equal(edaOutputAt(selected, vector), (vector & 15) * (vector >> 4));
  }
  const aes = edaDesignsForTrack("PoD-AES-SBox", entries)[0];
  assert.equal(edaOutputAt(aes, 0x53), 0xed);
  assert.equal(edaOutputAt(aes, 0xff), 0x16);
  assert.throws(() => edaOutputAt(aes, 256));
});

test("the sandbox floors the 15% fee in BEM base units and permits a replacement after a rejected design", () => {
  assert.equal(parseEdaAmount("1.000000001", "BEM"), 0n);
  assert.equal(parseEdaAmount("0.000000000000000001", "OKB"), 1n);
  const amount = parseEdaAmount("0.00000001", "BEM");
  assert.equal(amount, 1n);
  const run = (s, action) => edaDemoReducer(s, action);
  const failed = [{ type: "commit", salt }, { type: "advance" }, { type: "reveal" }].reduce(run, publish(amount));
  assert.equal(failed.invalidSolution, true);
  const retried = [{ type: "commit", salt, netlist: selected.netlist }, { type: "advance" }, { type: "reveal" }].reduce(run, failed);
  assert.equal(retried.invalidSolution, false);
  assert.equal(retried.outcome.reward, amount);
  assert.equal(retried.outcome.fee, 0n);
});

// Pinned read-only observations of the two public fixtures, without a network dependency in CI.
const observations = [
  [78672084n, "0x5b64854da6cc495012def16c5bd1913c8ac7db1c79d3276e14f9d22f3f6b709e"],
  [78672085n, "0xa64968cd04d7b6389d48e7ebd5e28cfdb506d28cd0097eac786cd57408eacdd9"],
];
for (const [index, spec] of EDA_TRACKS.entries()) {
  test(`${spec.id} RPC attestation checks a single block and refuses swapped verifier, metrics or structure`, async () => {
    const design = localEdaDesign(spec.id, "reference", buildReferenceNetlist(spec.id));
    const [blockNumber, hash] = observations[index];
    const { gates, depth, area } = design.metrics;
    const verify = (chain = 196, address = spec.address, result = [hash, gates, depth, area]) => {
      const client = {
        getChainId: async () => chain,
        getBlockNumber: async () => blockNumber,
        readContract: async call => {
          assert.equal(call.address, EDA_ROUTER);
          assert.equal(call.blockNumber, blockNumber);
          assert.equal(call.args[0], keccak256(stringToHex(spec.id)));
          if (call.functionName === "verifiers") return address;
          assert.equal(chain, 196);
          assert.equal(address, spec.address);
          assert.equal(call.functionName, "verify");
          assert.equal(call.args[1], design.netlist);
          return result;
        },
      };
      return verifyEdaMainnet(client, EDA_ROUTER, spec, design);
    };
    assert.equal((await verify()).structuralHash, hash);
    await assert.rejects(verify(1952), EdaProofMismatch);
    await assert.rejects(verify(196, EDA_TRACKS[1 - index].address), EdaProofMismatch);
    await assert.rejects(verify(196, spec.address, [design.hash, gates, depth, area]), EdaProofMismatch);
    await assert.rejects(verify(196, spec.address, [hash, gates, depth + 1, area]), EdaProofMismatch);
  });
}
