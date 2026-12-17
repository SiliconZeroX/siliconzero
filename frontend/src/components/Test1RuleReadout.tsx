import { ShieldCheck } from "lucide-react";
import { useLocale } from "@/lib/locale";
import { rarityNames, test1Rules, matchesProfile, type BoardTotals } from "@/lib/test1Rules";
import type { NetlistProof } from "@/lib/tapeNetlist";

type Props = {
  tokenId: bigint;
  proof?: NetlistProof;
  asset?: boolean;
  conflict?: boolean;
};

export function Test1RuleReadout({ tokenId, asset, proof, conflict }: Props) {
  const { t } = useLocale();
  const row = test1Rules(tokenId);
  if (!row) return <p className="board-caution">{t("该编号不在 7,000 张有效 Test1 名单中，无法计算主板参数。", "This ID is outside the 7,000 eligible Test1 boards. No board data available.")}</p>;
  if (conflict || (proof && !matchesProfile(tokenId, row, proof))) return <p className="board-caution" role="alert">
    {t("实时网表与发行目录不一致，已暂停显示主板参数。", "Live netlist differs from the release catalog. Board data withheld.")}
  </p>;
  const name = rarityNames[row.slots - 1];
  return <div className="board-spec" data-board-rules={String(tokenId)}>
    <div className="board-spec-head">
      <span>{t("主板参数", "Board specifications")}</span>
      <span>{!asset && `#${tokenId} · `}{t(name[0], name[1])}</span>
    </div>
    <div className="board-spec-body">
      <div>
        <span>{t("初始算力", "Initial weight")}</span>
        <strong>{row.weight} <small>H/s</small></strong>
        <span>{row.nand} NAND + {row.latch} LATCH</span>
      </div>
      <div>
        <span>{t("生产槽位", "Production slots")}</span>
        <strong>{row.slots}
          <span className="board-slots" aria-hidden="true">{rarityNames.map((_, i) => <i key={i} data-open={i < row.slots}/>)}</span>
        </strong>
        <span>{t("按官方稀有度", "By official rarity")}</span>
      </div>
    </div>
    {!asset && !proof && <p className="board-source">{t("按发行目录试算，链上持有与登记状态需另行核验。", "Release catalog only. Verify ownership and registration separately.")}</p>}
  </div>;
}

export function BoardPortfolio({ totals, count }: { totals: BoardTotals | null; count: number }) {
  const { locale, t } = useLocale();
  const n = (v?: number) => v?.toLocaleString(locale === "zh" ? "zh-CN" : "en-US") ?? "—";
  return <div className="board-portfolio" data-rules-portfolio>
    <div>
      <strong><ShieldCheck size={16} />{t("已激活主板", "Active portfolio")}</strong>
      <p>{t("登记持续有效，无需重签。主网尚未启动结算。", "Existing registrations carry over. No new signature is needed. Mainnet settlement is pending.")}</p>
      {!totals && <p>{t("数据不完整，暂不汇总。", "Totals withheld until verification is complete.")}</p>}
    </div>
    <div><span>{t("有效主板", "Active boards")}</span><b>{n(count)}</b></div>
    <div><span>{t("初始总算力", "Initial weight")}</span><b>{n(totals?.weight)} <small>H/s</small></b></div>
    <div><span>{t("生产槽位", "Production slots")}</span><b>{n(totals?.slots)}</b></div>
  </div>;
}
