import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

function whitepaperRevision(language: "ZH" | "EN"): string {
  const pdf = join(__dirname, "public", `SiliconZero-Whitepaper-v1.0-${language}.pdf`);
  return createHash("sha256").update(readFileSync(pdf)).digest("hex").slice(0, 12);
}

const config: NextConfig = {
  output: "export",
  poweredByHeader: false,
  trailingSlash: true,
  basePath: process.env.NEXT_PUBLIC_BASE_PATH ?? "",
  env: {
    NEXT_PUBLIC_WHITEPAPER_ZH_REVISION: whitepaperRevision("ZH"),
    NEXT_PUBLIC_WHITEPAPER_EN_REVISION: whitepaperRevision("EN"),
  },
};

export default config;
