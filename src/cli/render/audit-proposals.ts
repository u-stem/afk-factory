import type { RenderEnv } from "@/cli/context";
import { flowLines } from "@/cli/lib/prose";
import type { Safe } from "@/cli/lib/safe";
import type { MarkKind } from "@/cli/lib/style";
import { toOneLine } from "@/cli/lib/text";
import { formatTable, markedCell } from "@/cli/table";
import type {
  AuditProposals,
  AuditProposalTreatment,
} from "@/shared/api-types";
import {
  AUDIT_COUNT_LABELS,
  AUDIT_SEVERITY_LABELS,
  AUDIT_TREATMENT_LABELS,
  noAuditProposalsText,
  recurrencesText,
} from "@/shared/audit-proposal-text";
import { formatDateTime } from "@/shared/date-format";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

// 扱いの印。未決は、あなたの決めが要るので `!`、対応すると決めたものは、進める途中なので `›`、見送ったものは `-` である。
const TREATMENT_MARKS: Record<AuditProposalTreatment, MarkKind> = {
  open: "attention",
  accepted: "running",
  dismissed: "idle",
};

type Report = Safe<AuditProposals>;
type Proposal = Report["proposals"][number];

// 監査の数の1行。結論が出ていない監査は、全体にだけ入る。改善案を読めなかった指摘があれば、その数を添える。
function auditsLine(report: Report): string {
  const { total, clean, found, unreadable } = report.audits;
  const labels = AUDIT_COUNT_LABELS;
  const base = `${labels.total}${total}件（${labels.clean}${clean}件、${labels.found}${found}件）`;
  return unreadable === 0
    ? base
    : `${base}、${labels.unreadable}${unreadable}件`;
}

/**
 * 改善案の一覧を、表にする。
 *
 * 1行が1つの案で、回数の多い順、同じなら最後が新しい順に並ぶ。重さは、案を挙げた指摘のうち、いちばん重いものである。
 * 先頭に、期間の監査の数を1行で添える。
 * 端末では、扱いの頭に印を付け、題を太字にする。番号と防げた段と最後は薄くする。
 * 幅が足りなければ、題を折る。それでも足りなければ、最後と扱いを、行の下の1行に移す。
 *
 * @param report 改善案の一覧。
 * @param env 端末の状態。
 * @returns 出力する行。案がなければ、ないことを伝える行が続く。
 */
export function renderAuditProposals(report: Report, env: RenderEnv): string[] {
  if (report.proposals.length === 0) {
    return [
      ...flowLines(auditsLine(report), { first: "", width: env.width }),
      noAuditProposalsText(report.audits.total),
    ];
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
          { text: proposal.stage, paint: env.style.dim },
          { text: proposal.title, paint: env.style.bold },
          {
            text: formatDateTime(
              new Date(proposal.lastAt),
              env.now,
              env.timeZone,
            ),
            paint: env.style.dim,
          },
          markedCell(
            env.style,
            TREATMENT_MARKS[proposal.treatment],
            AUDIT_TREATMENT_LABELS[proposal.treatment],
          ),
        ],
      })),
    ],
    {
      align: ["right", "right", "left", "left", "left", "left", "left"],
      flex: 4,
      indent: "",
      width: env.width,
      overflow: "wrap",
      fold: 5,
    },
  );
  return [
    ...flowLines(auditsLine(report), { first: "", width: env.width }),
    "",
    ...table,
  ];
}

/**
 * 1つの改善案の、根拠の一覧にする。
 *
 * 案の題と、防げた段、扱い、回数を見出しにして、案を挙げた監査を、新しい順に並べる。
 * 案から足したタスクが、生きていれば、見出しの次の行に、番号と状態を書く。
 * そのタスクが完了した後に案が再発していれば、同じ行の終わりに「修正後に2回」のように書く。
 * 監査の番号とタスクの番号は、`afkctl show` に渡せる。
 *
 * @param proposal 改善案。
 * @param env 端末の状態。
 * @returns 出力する行。
 */
export function renderAuditProposalEvidence(
  proposal: Proposal,
  env: RenderEnv,
): string[] {
  const when = (iso: string) =>
    formatDateTime(new Date(iso), env.now, env.timeZone);
  const line = (text: string) =>
    flowLines(text, { first: "", rest: "  ", width: env.width });
  return [
    ...flowLines(`#${proposal.number}  ${toOneLine(proposal.title)}`, {
      first: "",
      rest: "  ",
      width: env.width,
      paint: env.style.bold,
    }),
    ...line(
      `防げた段: ${proposal.stage}　扱い: ${AUDIT_TREATMENT_LABELS[proposal.treatment]}　${proposal.count}回（${when(proposal.firstAt)} から ${when(proposal.lastAt)}）`,
    ),
    ...(proposal.workItem === null
      ? []
      : line(
          `タスク: ${workItemRef(proposal.workItem.number)} ${STATUS_LABELS[proposal.workItem.status]}${proposal.recurrences > 0 ? `　${recurrencesText(proposal.recurrences)}` : ""}`,
        )),
    "",
    ...formatTable(
      proposal.evidence.map((line) => ({
        cells: [
          {
            text: `監査 ${workItemRef(line.workItemNumber)}`,
            paint: env.style.dim,
          },
          { text: line.pullRequest ?? "—" },
          { text: AUDIT_SEVERITY_LABELS[line.severity] },
          { text: line.fixTarget },
          { text: when(line.at) },
        ],
      })),
      {
        align: ["right", "left", "left", "left", "left"],
        flex: 3,
        indent: "",
        width: env.width,
        overflow: "wrap",
      },
    ),
  ];
}
