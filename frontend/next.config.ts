import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

const whitepaperVersion = "1.2";

function whitepaperRevision(language: "ZH" | "EN"): string {
  const pdf = join(__dirname, "public", `SiliconZero-Whitepaper-v${whitepaperVersion}-${language}.pdf`);
  return createHash("sha256").update(readFileSync(pdf)).digest("hex").slice(0, 12);
}

const config: NextConfig = {
  output: "export",
  poweredByHeader: false,
  trailingSlash: true,
  basePath: process.env.NEXT_PUBLIC_BASE_PATH ?? "",
  env: {
    NEXT_PUBLIC_WHITEPAPER_VERSION: whitepaperVersion,
    NEXT_PUBLIC_WHITEPAPER_ZH_REVISION: whitepaperRevision("ZH"),
    NEXT_PUBLIC_WHITEPAPER_EN_REVISION: whitepaperRevision("EN"),
  },
};

// Keep old bookmarks working without shipping the device-only experiment.
function redirectLegacyPilot() {
  const target = join(__dirname, "public", "season0");
  mkdirSync(target, { recursive: true });
  for (const file of ["style.css", "season.js", "ui.js"]) {
    const path = join(target, file);
    if (existsSync(path)) {
      const source = join(__dirname, "..", "experiments", "season0", file);
      if (!readFileSync(path).equals(readFileSync(source))) throw Error("Unexpected file in generated season0 output: " + file);
      unlinkSync(path);
    }
  }
  writeFileSync(join(target, "index.html"), `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0;url=../#season"><title>SiliconZero</title>
<a href="../#season">SiliconZero · X Layer</a></html>`);
}

export default function nextConfig(phase: string) {
  if (phase === "phase-production-build" || phase === "phase-development-server") redirectLegacyPilot();
  return config;
}
