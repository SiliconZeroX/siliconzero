import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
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

export default config;
