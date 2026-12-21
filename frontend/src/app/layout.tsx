import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-mono/600.css";
import "./globals.css";
import "./optical.css";
import "./module-polish.css";
import "./test1-boards.css";
import "./chip-studio.css";
import "./season.css";

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const siteTitle = "SiliconZero 零硅协议 · Open Silicon Workbench";
const description = "Verify TapeCode-Test1 netlists on X Layer and explore SiliconZero’s fabrication, audit and design workbench in the judge sandbox.";
const cover = { url: "/siliconzero-social-cover.png", width: 1200, height: 630, alt: "SiliconZero’s white ring and cyan S mark beside a silicon wafer" };
const siteIcon = { url: `${basePath}/siliconzero-icon.png`, sizes: "192x192", type: "image/png" };

export const metadata: Metadata = {
  metadataBase: new URL("https://siliconzero.xyz"),
  title: siteTitle,
  description,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: "/",
    title: siteTitle,
    description,
    siteName: "SiliconZero",
    images: [cover],
  },
  twitter: { card: "summary_large_image", title: siteTitle, description, images: [cover] },
  icons: { icon: siteIcon, apple: { ...siteIcon } },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
