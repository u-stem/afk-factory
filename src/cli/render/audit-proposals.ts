import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { toOneLine } from "@/cli/lib/text";
import { formatTable } from "@/cli/table";
import type { AuditProposals } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";

type Report = Safe<AuditProposals>;
type Proposal = Report["proposals"][number];

// 指摘の重さの呼び名。指摘の見出しの印(`【重大】` など)と同じ語である。
const SEVERITY_LABELS: Readonly<Record<Proposal["severity"], string>> = {
  critical: "重大",
  moderate: "中",
  minor: "軽微",
};

// 直す所の呼び名は、API の語(日本語)をそのまま使う。扱いは、画面の言葉で出す。
const TREATMENT_LABELS: Readonly<Record<Proposal["treatment"], string>> = {
  open: "未決",
  accepted: "対応する",
  dismissed: "見送る",
};

/**
 * 期間の中に、監査が挙げた改善の案がないときの文。
 *
 * @param report 改善の案の一覧。監査の数を、文に添える。
 */
export function noAuditProposalsText(report: Report): string {
  return report.audits.total === 0
    ? "この期間に、監査はありません。"
    : "この期間に、監査が挙げた改善の案はありません。";
}

// 監査の数の1行。結論が出ていない監査は、全体にだけ入る。改善の案を読めなかった指摘があれば、その数を添える。
function auditsLine(report: Report): string {
  const { total, clean, found, unreadable } = report.audits;
  const base = `監査 ${total} 件（問題なし ${clean} 件、指摘あり ${found} 件）`;
  return unreadable === 0 ? base : `${base}、読めなかった指摘 ${unreadable} 件`;
}

/**
 * 改善の案の一覧を、表にする。
 *
 * 1行が1つの案で、回数の多い順、同じなら最後が新しい順に並ぶ。重さは、案を挙げた指摘のうち、いちばん重いものである。
 * 先頭に、期間の監査の数を1行で添える。
 *
 * @param report 改善の案の一覧。
 * @param env 端末の状態。
 * @returns 出力する行。案がなければ、ないことを伝える行が続く。
 */
export function renderAuditProposals(report: Report, env: RenderEnv): string[] {
  if (report.proposals.length === 0) {
    return [auditsLine(report), noAuditProposalsText(report)];
  }
  const header = ["番号", "回数", "重さ", "防げた段", "題", "最後"];
  const table = formatTable(
    [
      { cells: header.map((text) => ({ text, paint: env.style.dim })) },
      ...report.proposals.map((proposal) => ({
        cells: [
          { text: `#${proposal.number}`, paint: env.style.dim },
          { text: String(proposal.count) },
          { text: SEVERITY_LABELS[proposal.severity] },
          { text: proposal.stage },
          { text: proposal.title, paint: env.style.bold },
          {
            text: formatDateTime(
              new Date(proposal.lastAt),
              env.now,
              env.timeZone,
            ),
          },
        ],
      })),
    ],
    {
      align: ["right", "right", "left", "left", "left", "left"],
      flex: 4,
      indent: "",
      width: env.width,
    },
  );
  return [auditsLine(report), "", ...table];
}

/**
 * 1つの改善の案の、根拠の一覧にする。
 *
 * 案の題と、防げた段、扱い、回数を見出しにして、案を挙げた監査を、新しい順に並べる。
 * 監査の番号は、`afkctl show` に渡せる。
 *
 * @param proposal 改善の案。
 * @param env 端末の状態。
 * @returns 出力する行。
 */
export function renderAuditProposalEvidence(
  proposal: Proposal,
  env: RenderEnv,
): string[] {
  const when = (iso: string) =>
    formatDateTime(new Date(iso), env.now, env.timeZone);
  return [
    env.style.bold(`#${proposal.number}  ${toOneLine(proposal.title)}`),
    `防げた段: ${proposal.stage}　扱い: ${TREATMENT_LABELS[proposal.treatment]}　${proposal.count} 回（${when(proposal.firstAt)} から ${when(proposal.lastAt)}）`,
    "",
    ...formatTable(
      proposal.evidence.map((line) => ({
        cells: [
          { text: `監査 #${line.workItemNumber}`, paint: env.style.dim },
          { text: line.pullRequest ?? "—" },
          { text: SEVERITY_LABELS[line.severity] },
          { text: line.fixTarget },
          { text: when(line.at) },
        ],
      })),
      {
        align: ["right", "left", "left", "left", "left"],
        flex: 1,
        indent: "",
        width: env.width,
      },
    ),
  ];
}
