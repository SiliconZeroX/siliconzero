#!/usr/bin/env node
import { readFile, stat, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { review } from "./review.mjs";

const usage = "node check.mjs --brief FILE --candidate FILE [--out NEW-REPORT.json]";

async function input(path) {
  const file = await stat(path);
  if (!file.isFile() || file.size > 65_536) throw new Error("Expected a regular JSON file of at most 64 KiB");
  const source = await readFile(path, "utf8");
  try {
    return JSON.parse(source.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Invalid JSON in " + path);
  }
}

try {
  const { values } = parseArgs({ options: {
    brief: { type: "string" }, candidate: { type: "string" },
    out: { type: "string" }, help: { type: "boolean" },
  } });
  if (values.help) console.log(usage);
  else {
    if (!values.brief || !values.candidate) throw new Error(usage);
    const report = review(await input(values.brief), await input(values.candidate));
    const json = JSON.stringify(report, null, 2) + "\n";
    if (values.out !== undefined) await writeFile(values.out, json, { flag: "wx" });
    process.stdout.write(json);
    process.exitCode = report.verdict === "pass" ? 0 : 1;
  }
} catch (error) {
  console.error(JSON.stringify({ verdict: "invalid", error: error.message }));
  process.exitCode = 2;
}
