// Run from the reviewed checkout. Only bounded JSON data is accepted, never contributor code.
import { readFile, writeFile, readdir, lstat } from "node:fs/promises";
const bytesToHex = b => "0x" + Buffer.from(b).toString("hex");
const hexToBytes = s => Buffer.from(s.slice(2), "hex");
import { score } from "../examples/eda-sdk.mjs";
import { synthesizeMul } from "../examples/mul4x6.mjs";

const submissions = new URL("./submissions/", import.meta.url);
const output = new URL("../frontend/src/data/challenge.json", import.meta.url);
const entries = [];
function add(track, kind, name, author, bytes) {
  const { hash, challenge001 } = score(track, bytes);
  if (entries.some(e => e.hash === hash)) throw Error("Duplicate circuit " + hash);
  if (kind === "submission" && !challenge001) throw Error("Challenge 001 target missed");
  entries.push({ track, kind, name, author, netlist: bytesToHex(bytes), hash });
}
for (const [track, file] of [["PoD-Mul4x6", "mul4x6"], ["PoD-AES-SBox", "aes-sbox"]]) {
  add(track, "reference", "Reference", "SiliconZero", await readFile(new URL("../examples/fixtures/" + file + ".tapnet", import.meta.url)));
}
add("PoD-Mul4x6", "example", "Trim", "SiliconZero", synthesizeMul(false));
add("PoD-Mul4x6", "example", "Balanced", "SiliconZero", synthesizeMul());
const files = (await readdir(submissions)).filter(n => n !== ".gitkeep").sort();
if (files.length > 100) throw Error("Maximum of 100 reviewed entries per edition");
for (const file of files) {
  if (!/^[a-f0-9]{64}\.json$/.test(file)) throw Error("Invalid submission filename");
  const path = new URL(file, submissions);
  const info = await lstat(path);
  if (!info.isFile() || info.size > 6400) throw Error("Invalid submission file");
  const row = JSON.parse(await readFile(path, "utf8"));
  if (Object.keys(row).sort().join() !== "author,name,netlist" ||
      ![row.author, row.name].every(x => typeof x === "string" && /^[\p{L}\p{N}_.-][\p{L}\p{N} ._-]{0,39}$/u.test(x)) ||
      !/^0x(?:[0-9a-f]{2})+$/.test(row.netlist)) throw Error("Invalid submission fields");
  add("PoD-Mul4x6", "submission", row.name, row.author, hexToBytes(row.netlist));
  if (file !== entries.at(-1).hash.slice(2) + ".json") throw Error("Filename must match keccak256");
}
const json = JSON.stringify({ version: 1, entries }, null, 2) + "\n";
if (process.argv.includes("--write")) await writeFile(output, json);
else if (json !== (await readFile(output, "utf8")).replaceAll("\r\n", "\n")) throw Error("Run node challenges/build.mjs --write");
console.log("Reviewed benchmark entries:", entries.length);
