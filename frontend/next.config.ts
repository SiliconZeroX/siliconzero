import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

// Package the standalone pilot without publishing fixtures, test scripts or reports.
function publishPilotAssets() {
  const source = join(__dirname, "..", "experiments", "season0");
  const target = join(__dirname, "public", "season0");
  mkdirSync(target, { recursive: true });
  let html = readFileSync(join(source, "index.html"), "utf8").replaceAll('href="/#litho"', 'href="../#litho"');
  for (const file of ["style.css", "season.js", "ui.js"]) {
    const bytes = readFileSync(join(source, file));
    const revision = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    writeFileSync(join(target, file), bytes);
    html = html.replace(`="${file}"`, `="${file}?v=${revision}"`);
  }
  writeFileSync(join(target, "index.html"), html);
}

export default function nextConfig(phase: string) {
  if (phase === "phase-production-build" || phase === "phase-development-server") publishPilotAssets();
  return config;
}
