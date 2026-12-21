import { createHash } from "node:crypto";

const VERSION = "siliconzero/eda-acceptance/1";
const MAX_GATES = 256;

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function fields(object, names, type) {
  check(object && typeof object === "object" && !Array.isArray(object), type + " must be an object");
  for (const key of Object.keys(object)) check(names.includes(key), "Unknown " + type + " field: " + key);
  for (const key of names) check(Object.hasOwn(object, key), "Missing " + type + " field: " + key);
}

function text(value, name) {
  check(typeof value === "string" && value.trim() && value.length <= 120 && !/\p{C}/u.test(value),
    name + " must be a printable label of 1–120 characters");
}

function integer(x, max, name) {
  check(Number.isInteger(x) && x >= 0 && x <= max, name + " must be an integer in 0.." + max);
}

function validate(brief, net) {
  fields(brief, ["title", "sponsor", "acceptanceContact", "quotedBudget", "inputs", "truthTable", "maxGates", "maxDepth"], "brief");
  for (const key of ["title", "sponsor", "acceptanceContact", "quotedBudget"]) text(brief[key], key);
  const { inputs, truthTable } = brief;
  check(Array.isArray(inputs) && inputs.length >= 2 && inputs.length <= 6, "Expected 2–6 inputs");
  for (const label of inputs) text(label, "Input");
  check(new Set(inputs).size === inputs.length, "Duplicate input names");
  check(typeof truthTable === "string" && truthTable.length === 2 ** inputs.length && /^[01]+$/.test(truthTable),
    "truthTable needs exactly one binary digit for every input combination");
  integer(brief.maxGates, MAX_GATES, "maxGates");
  integer(brief.maxDepth, MAX_GATES, "maxDepth");

  fields(net, ["author", "gates", "output"], "candidate");
  text(net.author, "author");
  check(Array.isArray(net.gates) && net.gates.length <= MAX_GATES, "Expected at most 256 NAND gates");
  net.gates.forEach((pair, i) => {
    const wire = inputs.length + i;
    check(Array.isArray(pair) && pair.length === 2, "Wire " + wire + " needs two NAND inputs");
    for (const ref of pair) integer(ref, wire - 1, "Input to wire " + wire);
  });
  integer(net.output, inputs.length + net.gates.length - 1, "output");
}

// A bit represents one row of the truth table. Row 0 is the most significant bit.
// Up to 64 rows fit in a single BigInt, with explicit masking after each NAND.
function evaluate(n, { gates, output }) {
  const rows = 2 ** n;
  const mask = (1n << BigInt(rows)) - 1n;
  const words = Array(n).fill(0n);
  for (let row = 0; row < rows; row++) {
    for (let i = 0; i < n; i++) {
      words[i] = (words[i] << 1n) | BigInt((row >> (n - i - 1)) & 1);
    }
  }

  const nand = (x, y) => ~(x & y) & mask;
  const depths = Array(n).fill(0);
  for (const [a, b] of gates) {
    words.push(nand(words[a], words[b]));
    depths.push(1 + Math.max(depths[a], depths[b]));
  }

  // Trace backwards from the actual output, including non-terminal outputs.
  const active = new Set([output]);
  const dangling = [], duplicate = [], bypassable = [];
  for (let i = gates.length - 1; i >= 0; i--) {
    const wire = n + i;
    if (!active.has(wire)) {
      dangling.push(wire);
      continue;
    }
    for (const ref of gates[i]) active.add(ref);
  }

  // Try replacing one intermediate gate with a constant or a direct input wire.
  // This catches masked padding even if it is connected to the output.
  const scratch = words.slice();
  const seen = new Set(words.slice(0, n));
  for (let i = 0; i < gates.length; i++) {
    const wire = n + i;
    if (!active.has(wire)) continue;
    if (seen.has(words[wire])) {
      duplicate.push(wire);
      continue;
    }
    seen.add(words[wire]);
    if (wire === output) continue;
    const [a, b] = gates[i];
    for (const value of [0n, mask, words[a], words[b]]) {
      scratch[wire] = value;
      for (let j = i + 1; j < gates.length; j++) {
        const [x, y] = gates[j];
        scratch[n + j] = nand(scratch[x], scratch[y]);
      }
      if (scratch[output] === words[output]) {
        bypassable.push(wire);
        break;
      }
    }
    // Restore all intermediate signals for the next independent trial.
    for (let j = wire; j < words.length; j++) scratch[j] = words[j];
  }
  return { actual: words[output].toString(2).padStart(rows, "0"), depth: depths[output], dangling, duplicate, bypassable };
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

// The two schemas contain only scalars and arrays below the root.
function fingerprint(record) {
  return digest(JSON.stringify(record, Object.keys(record).sort()));
}

export function review(brief, net) {
  validate(brief, net);
  const { actual, depth, ...padding } = evaluate(brief.inputs.length, net);
  const mismatches = [];
  for (let i = 0; i < actual.length; i++) {
    if (actual[i] !== brief.truthTable[i]) {
      mismatches.push({
        inputs: i.toString(2).padStart(brief.inputs.length, "0"),
        expected: Number(brief.truthTable[i]),
        observed: Number(actual[i]),
      });
    }
  }
  const checks = {
    equivalent: mismatches.length === 0,
    gateLimit: net.gates.length <= brief.maxGates,
    depthLimit: depth <= brief.maxDepth,
    noPaddingDetected: Object.values(padding).every(ids => ids.length === 0),
  };
  const briefHash = fingerprint(brief);
  const candidateHash = fingerprint(net);
  return {
    version: VERSION,
    verdict: Object.values(checks).every(Boolean) ? "pass" : "reject",
    title: brief.title, sponsor: brief.sponsor, author: net.author,
    quotedBudget: brief.quotedBudget, binding: false,
    checks,
    gates: { used: net.gates.length, limit: brief.maxGates },
    depth: { used: depth, limit: brief.maxDepth },
    simulation: { inputs: brief.inputs, rows: actual.length, expected: brief.truthTable, actual, mismatches },
    padding,
    sha256: { brief: briefHash, candidate: candidateHash, pair: digest([VERSION, briefHash, candidateHash].join("\n")) },
  };
}
