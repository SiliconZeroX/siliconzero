import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { bytesToHex, getAddress, zeroAddress } from "viem";

export function argumentsFor(names) {
  const options = Object.fromEntries(names.map((name) => [name, { type: "string" }]));
  return parseArgs({
    allowPositionals: true,
    options: { ...options, help: { type: "boolean" }, "self-test": { type: "boolean" } },
  });
}

export function uint(value, label, bits = 256, min = 0n) {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) throw new Error(`${label} must be a decimal unsigned integer.`);
  const n = BigInt(value);
  if (n < min || n >= 1n << BigInt(bits)) throw new Error(`${label} is out of range for uint${bits}.`);
  return n;
}

export function address(value, label) {
  if (!/^0x[0-9a-f]{40}$/i.test(value ?? "")) throw new Error(`${label} must be an EVM address.`);
  const result = getAddress(value);
  if (result === zeroAddress) throw new Error(`${label} must be nonzero.`);
  return result;
}

export function bytes32(value, label) {
  if (!/^0x[0-9a-f]{64}$/i.test(value ?? "")) throw new Error(`${label} must be a 32-byte hex value.`);
  return value.toLowerCase();
}

export function endpoint(value, label) {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) || url.username || url.password) {
    throw new Error(`${label} requires HTTPS or a local HTTP endpoint.`);
  }
  return url;
}

export const newSalt = () => bytesToHex(randomBytes(32));
const stringify = (data) => JSON.stringify(data, (_, value) => typeof value === "bigint" ? String(value) : value, 2);
export const print = (data) => console.log(stringify(data));

function privatePath(file) {
  if (!file?.endsWith(".private.json")) throw new Error("Use a path ending in .private.json for an unrevealed preimage.");
  return resolve(file);
}

// The preimage must remain out of terminal logs and the repository until reveal.
export async function savePrivate(file, data) {
  const path = privatePath(file);
  await writeFile(path, stringify(data) + "\n", { flag: "wx", mode: 0o600 });
  return path;
}

export async function loadPrivate(file, kind) {
  const data = JSON.parse(await readFile(privatePath(file), "utf8"));
  if (data?.format !== kind) throw new Error("Unexpected preimage file format.");
  return data;
}

export function requireLaterBlock(options) {
  const committed = uint(options["commit-block"], "--commit-block");
  const head = uint(options["current-block"], "--current-block");
  if (head <= committed) throw new Error("Reveal needs a block strictly after the commit block.");
}

export const transaction = (to, from, data) => ({ to, from, value: "0", data });

export async function run(main) {
  try { await main(); }
  catch (error) {
    console.error(error.shortMessage ?? error.message);
    process.exitCode = 1;
  }
}
