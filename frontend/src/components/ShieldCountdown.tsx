import { useLocale } from "@/lib/locale";

export function ShieldCountdown({ seconds }: { seconds: number }) {
  const { t } = useLocale();
  const remaining = Math.max(0, Math.ceil(seconds));
  const hours = Math.floor(remaining / 3_600);
  const minutes = Math.floor(remaining / 60) % 60;
  const displaySeconds = remaining % 60;
  const clock = [hours, minutes, displaySeconds].map((part) => String(part).padStart(2, "0")).join(":");

  return <span
    className="shield-countdown"
    role="timer"
    aria-label={t(
      `护盾剩余 ${hours} 小时 ${minutes} 分 ${displaySeconds} 秒`,
      `Shield remaining: ${hours} hours, ${minutes} minutes, ${displaySeconds} seconds`,
    )}
  >{clock}</span>;
}
