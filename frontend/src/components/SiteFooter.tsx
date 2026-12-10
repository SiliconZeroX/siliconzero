import { ArrowUpRight, Github } from "lucide-react";
import { useLocale } from "@/lib/locale";

const socialLinks = [
  {
    href: "https://x.com/SiliconZeroLab",
    zh: "SiliconZero 官方 X（Twitter）",
    en: "SiliconZero on X (Twitter)",
    icon: <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinejoin="round" strokeLinecap="round"><path d="M4 3.5h4.3L20 20.5h-4.3zM20 3.5l-6.8 7.9M4 20.5l6.8-7.9" /></svg>,
  },
  {
    href: "https://github.com/SiliconZeroX/siliconzero",
    zh: "SiliconZero GitHub 源码",
    en: "SiliconZero source on GitHub",
    icon: <Github size={16} strokeWidth={1.6} aria-hidden="true" />,
  },
  {
    href: "https://t.me/SiliconZeroLab",
    zh: "SiliconZero 官方 Telegram",
    en: "SiliconZero on Telegram",
    icon: <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinejoin="round" strokeLinecap="round"><path d="M21 4 3 10.8l5.1 2.1 2.4 5 3.1-2.6 4.1 3.2L21 4ZM8.1 12.9l8.8-5.1-5.7 6.2-.7 3.9" /></svg>,
  },
];

type SiteFooterProps = { status: string; compactStatus: string; href: string; linkLabel: string };

export function SiteFooter({ status, compactStatus, href, linkLabel }: SiteFooterProps) {
  const { t } = useLocale();

  return <footer className="footer">
    <div className="footer-brand">
      <strong>SiliconZero</strong>
      <div className="footer-socials">
        {socialLinks.map(({ href, zh, en, icon }) => {
          const label = t(zh, en);
          return <a key={href} href={href} target="_blank" rel="noopener noreferrer" aria-label={label} title={label}>{icon}</a>;
        })}
      </div>
    </div>
    <span className="footer-status" title={status}>
      <span className="footer-status-full">{status}</span>
      <span className="footer-status-compact">{compactStatus}</span>
    </span>
    <a className="footer-mode-link" href={href}>{linkLabel} <ArrowUpRight size={14} aria-hidden="true" /></a>
  </footer>;
}
