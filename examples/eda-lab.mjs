#!/usr/bin/env node
import { readFile, stat, writeFile } from "node:fs/promises";
import { bytesToHex } from "viem";
import { argumentsFor, print, run } from "./common.mjs";
import { optimize, score, verify } from "./eda-sdk.mjs";
import { synthesizeMul } from "./mul4x6.mjs";

await run(async () => {
  const { values, positionals } = argumentsFor(["netlist", "track", "verify-rpc", "out", "name", "author"]);
  const [mode] = positionals;
  if (values.help) return console.log([
    "node eda-lab.mjs score --track PoD-Mul4x6|PoD-AES-SBox --netlist FILE [--verify-rpc URL]",
    "node eda-lab.mjs optimize --track TRACK --netlist FILE --out NEW.tapnet",
    "node eda-lab.mjs synthesize --out FILE.tapnet",
    "node eda-lab.mjs entry --netlist FILE --name LABEL --author ALIAS",
    "Scoring is local unless --verify-rpc is supplied. The RPC will see the complete circuit.",
  ].join("\n"));
  if (positionals.length !== 1 || !["score", "optimize", "synthesize", "entry"].includes(mode)) throw Error("See --help");
  if (mode === "synthesize") {
    if (!values.out?.endsWith(".tapnet")) throw Error("Supply a new .tapnet file");
    const bytes = synthesizeMul();
    const result = score("PoD-Mul4x6", bytes);
    await writeFile(values.out, bytes, { flag: "wx" });
    return print(result);
  }
  const path = values.netlist;
  const file = path && await stat(path);
  if (!file || !file.isFile() || file.size > 5392) throw Error("Supply a bounded --netlist file");
  const bytes = await readFile(path);
  if (mode === "optimize") {
    if (!values.out?.endsWith(".tapnet")) throw Error("Supply a new .tapnet file");
    const { baseline, result, candidate } = optimize(values.track, bytes);
    await writeFile(values.out, candidate, { flag: "wx" });
    return print({ baseline, result });
  }
  if (mode === "entry") {
    const { name, author } = values;
    if (![name, author].every(s => s && /^[\p{L}\p{N}_.-][\p{L}\p{N} ._-]{0,39}$/u.test(s))) throw Error("Supply a public name and author (1-40 characters)");
    const { challenge001, hash } = score("PoD-Mul4x6", bytes);
    if (!challenge001) throw Error("Challenge 001 needs <194 gates and depth <=27.");
    const target = new URL("../challenges/submissions/" + hash.slice(2) + ".json", import.meta.url);
    await writeFile(target, JSON.stringify({ name, author, netlist: bytesToHex(bytes) }, null, 2) + "\n", { flag: "wx" });
    return print({ file: target.pathname.split("/").at(-1), hash });
  }
  print(values["verify-rpc"] ? await verify(values.track, bytes, values["verify-rpc"]) : score(values.track, bytes));
});
