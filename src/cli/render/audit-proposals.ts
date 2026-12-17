import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { toOneLine } from "@/cli/lib/text";
import { formatTable } from "@/cli/table";
import type { AuditProposals } from "@/shared/api-types";
import {
  AUDIT_COUNT_LABELS,
  AUDIT_RECURRED_TEXT,
  AUDIT_SEVERITY_LABELS,
  AUDIT_TREATMENT_LABELS,
  noAuditProposalsText,
} from "@/shared/audit-proposal-text";
import { formatDateTime } from "@/shared/date-format";
import { STATUS_LABELS } from "@/shared/work-item-labels";

type Report = Safe<AuditProposals>;
type Proposal = Report["proposals"][number];

// 監査の数の1行。結論が出ていない監査は、全体にだけ入る。改善の案を読めなかった指摘があれば、その数を添える。
function auditsLine(report: Report): string {
  const { total, clean, found, unreadable } = report.audits;
  const labels = AUDIT_COUNT_LABELS;
  const base = `${labels.total}${total}件（${labels.clean}${clean}件、${labels.found}${found}件）`;
  return unreadable === 0
    ? base
    : `${base}、${labels.unreadable}${unreadable}件`;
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
    return [auditsLine(report), noAuditProposalsText(report.audits.total)];
  }
  const header = ["番号", "回数", "重さ", "防げた段", "題", "最後", "扱い"];
  const table = formatTable(
    [
      { cells: header.map((text) => ({ text, paint: env.style.dim })) },
      ...report.proposals.map((proposal) => ({
        cells: [
          { text: `#${proposal.number}`, paint: env.style.dim },
          { text: String(proposal.count) },
          { text: AUDIT_SEVERITY_LABELS[proposal.severity] },
          { text: proposal.stage },
          { text: proposal.title, paint: env.style.bold },
          {
            text: formatDateTime(
              new Date(proposal.lastAt),
              env.now,
              env.timeZone,
            ),
          },
          { text: AUDIT_TREATMENT_LABELS[proposal.treatment] },
        ],
      })),
    ],
    {
      align: ["right", "right", "left", "left", "left", "left", "left"],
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
 * 案から足した作業項目が、生きていれば、見出しの次の行に、番号と状態を書く。
 * その項目が完了した後に案が再発していれば、同じ行の終わりに「完了後に再発」と書く。
 * 監査の番号と作業項目の番号は、`afkctl show` に渡せる。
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
    `防げた段: ${proposal.stage}　扱い: ${AUDIT_TREATMENT_LABELS[proposal.treatment]}　${proposal.count}回（${when(proposal.firstAt)} から ${when(proposal.lastAt)}）`,
    ...(proposal.workItem === null
      ? []
      : [
          `作業項目: #${proposal.workItem.number} ${STATUS_LABELS[proposal.workItem.status]}${proposal.recurred ? `　${AUDIT_RECURRED_TEXT}` : ""}`,
        ]),
    "",
    ...formatTable(
      proposal.evidence.map((line) => ({
        cells: [
          { text: `監査 #${line.workItemNumber}`, paint: env.style.dim },
          { text: line.pullRequest ?? "—" },
          { text: AUDIT_SEVERITY_LABELS[line.severity] },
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
