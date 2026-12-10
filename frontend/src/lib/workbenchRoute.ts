const sandboxRoutes = ["overview", "litho", "iris", "pqc", "mpw", "eda"] as const;
const mainnetSections = [...sandboxRoutes, "ip"] as const;

export type SandboxRoute = typeof sandboxRoutes[number];
export type WorkbenchRoute = SandboxRoute | "xlayer";
export type MainnetSection = typeof mainnetSections[number];

function requestedSection(hash: string) {
  return hash.slice(1).split("?", 1)[0];
}

export function resolveMainnetSection(hash: string): MainnetSection {
  const section = requestedSection(hash);
  return mainnetSections.find((entry) => entry === section) ?? "overview";
}

export function readMpwBoardId(hash: string) {
  const [section, query] = hash.slice(1).split("?", 2);
  if (section !== "litho") return undefined;
  const value = new URLSearchParams(query).get("mpw");
  if (!value || !/^\d{1,78}$/.test(value)) return undefined;
  const tokenId = BigInt(value);
  return tokenId < (1n << 256n) ? tokenId.toString() : undefined;
}

export function mpwRentHref(tokenId: string) {
  return `#litho?mpw=${encodeURIComponent(tokenId)}`;
}

export function isExplicitJudgeDemo(search: string) {
  return new URLSearchParams(search).get("demo") === "1";
}

export function resolveWorkbenchRoute(search: string, hash: string, mainnetConfigured: boolean): WorkbenchRoute {
  const demo = new URLSearchParams(search).get("demo");
  const requested = requestedSection(hash);
  if (demo !== "1" && (mainnetConfigured || demo === "0" || requested === "xlayer")) return "xlayer";
  return sandboxRoutes.find((route) => route === requested) ?? "overview";
}
