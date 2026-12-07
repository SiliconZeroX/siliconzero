import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useLocale } from "@/lib/locale";
import type { Log, useSandboxStore } from "@/lib/sandboxStore";
import { sandboxLogText } from "@/lib/sandboxText";

export type Sandbox = ReturnType<typeof useSandboxStore>;
export type PanelProps = Pick<Sandbox, "state" | "dispatch">;

const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export function fmt(value: number, digits?: number) {
  return digits === undefined ? numberFormat.format(value) : value.toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function SectionTitle({ icon: Icon, title, description, action }: { icon: LucideIcon; title: string; description?: string; action?: ReactNode }) {
  return <div className="section-head">
    <div className="section-label"><span className="section-icon"><Icon size={17} /></span><div><h2>{title}</h2>{description && <p>{description}</p>}</div></div>
    {action}
  </div>;
}

export function Metric({ label, value, detail, icon: Icon, tone = "cyan" }: { label: string; value: ReactNode; detail: ReactNode; icon: LucideIcon; tone?: "cyan" | "amber" | "green" | "violet" }) {
  return <article className={`surface metric tone-${tone}`}><div className="metric-label"><Icon size={15} /><span>{label}</span></div><div className="metric-value">{value}</div><div className="metric-detail">{detail}</div></article>;
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return <div className="stat"><span>{label}</span><strong>{value}</strong></div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function ActivityRecords({ logs, terminal = false }: { logs: readonly Log[]; terminal?: boolean }) {
  const { locale } = useLocale();
  return <ol className={terminal ? "activity-list terminal-list" : "activity-list"}>
    {logs.map((log) => {
      const { detail, type } = sandboxLogText(log, locale);
      return <li key={log.id}><i className="status-dot" /><span>{detail}</span><small>{type}</small></li>;
    })}
  </ol>;
}

export function shortAddress(value: string) {
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}
