import { proposalPath } from "@/client/features/proposals/lib/proposal-path";
import type { AuditProposal, AuditSeverity } from "@/shared/api-types";
import {
  AUDIT_OFF_TEXT,
  AUDIT_SEVERITY_LABELS,
  NO_AUDIT_PROPOSALS_TEXT,
  recurrencesText,
} from "@/shared/audit-proposal-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

/**
 * 案を置く区切りの並び。画面の上から下の順である。
 *
 * - `critical`: 重さが「重大」の案。1回挙がっただけでも、畳まずに見せる
 * - `again`: 案から足したタスクが完了した後に、また挙がった案
 * - `repeated`: 2つ以上の監査が挙げた案
 * - `once`: 1つの監査だけが挙げた案
 * - `linked`: タスクにして、その後は挙がっていない案
 * - `dismissed`: 見送った案
 */
const PROPOSAL_SECTIONS = [
  "critical",
  "again",
  "repeated",
  "once",
  "linked",
  "dismissed",
] as const;

/** 案を置く区切り。 */
export type ProposalSectionId = (typeof PROPOSAL_SECTIONS)[number];

/** 区切りの見出し。詳細の、題の上のラベルにも使う。 */
export const PROPOSAL_SECTION_LABELS = {
  critical: "重大",
  again: "修正後に繰り返し",
  repeated: "繰り返し",
  once: "1回だけ",
  linked: "タスクにした",
  dismissed: "見送った",
} as const satisfies Record<ProposalSectionId, string>;

// 初めは見出しだけを出す区切り。決めることがないか、急いで決めなくてよい案である。
const FOLDED: ReadonlySet<ProposalSectionId> = new Set([
  "once",
  "linked",
  "dismissed",
]);

/** 区切りを決めるのに読む、案の項目。一覧の案も、詳細の案も持つ。 */
type SectionFacts = Pick<
  AuditProposal,
  "treatment" | "recurrences" | "count" | "severity"
> & { readonly workItem: object | null };

/**
 * 案を置く区切りを決める。
 *
 * @param proposal サーバーが返した案。
 */
export function sectionOf(proposal: SectionFacts): ProposalSectionId {
  if (proposal.treatment === "dismissed") return "dismissed";
  if (proposal.workItem !== null && proposal.recurrences === 0) return "linked";
  if (proposal.severity === "critical") return "critical";
  if (proposal.recurrences > 0) return "again";
  return proposal.count > 1 ? "repeated" : "once";
}

/**
 * 重さの文字。
 *
 * @param severity 案を挙げた指摘のうち、いちばん重い重さ。
 */
export function severityText(severity: AuditSeverity): string {
  return `重さ ${AUDIT_SEVERITY_LABELS[severity]}`;
}

/**
 * 防げた段の文字。札のように、ラベルを付けられない所で使う。
 *
 * @param stage 問題を防げた、ファクトリーの段。
 * @returns 「検証で防げた」のような文字。どの段でも防げなければ undefined。
 */
export function preventedText(
  stage: AuditProposal["stage"],
): string | undefined {
  return stage === "該当なし" ? undefined : `${stage}で防げた`;
}

/** 一覧の行に出すもの。部品は、これを描くだけである。 */
export type ProposalRowView = {
  /** 案の番号。 */
  readonly number: number;
  /** 行が開く詳細のパス。行を見分けるのにも使う。 */
  readonly path: string;
  readonly title: string;
  /** 行の左に出す回数。修正後に繰り返した案は修正後の回数、ほかは案を挙げた監査の数である。 */
  readonly count: number;
  /** 行の右に添える文字。いつもと同じなら undefined。 */
  readonly note: string | undefined;
};

// 行の右に添える文字。多くの案は「軽微」なので、軽微は言わない。見出しが言うことは、もう一度言わない。
function noteOf(
  proposal: AuditProposal,
  section: ProposalSectionId,
): string | undefined {
  if (section === "linked" && proposal.workItem !== null) {
    const { number, status } = proposal.workItem;
    return `${workItemRef(number)} ${STATUS_LABELS[status]}`;
  }
  if (section === "critical") {
    return proposal.recurrences > 0
      ? recurrencesText(proposal.recurrences)
      : undefined;
  }
  return proposal.severity === "minor"
    ? undefined
    : severityText(proposal.severity);
}

function toRow(
  proposal: AuditProposal,
  section: ProposalSectionId,
): ProposalRowView {
  return {
    number: proposal.number,
    path: proposalPath(proposal.number),
    title: proposal.title,
    count: countOf(proposal, section),
    note: noteOf(proposal, section),
  };
}

function countOf(proposal: AuditProposal, section: ProposalSectionId): number {
  return section === "again" ? proposal.recurrences : proposal.count;
}

/** 一覧の区切り1つ。 */
export type ProposalSectionView = {
  readonly id: ProposalSectionId;
  /** 初めは見出しだけを出すか。 */
  readonly folds: boolean;
  readonly rows: readonly ProposalRowView[];
};

/** 提案の一覧の組み立て。 */
export type ProposalListModel = {
  /** 案が1件もないときの文。あれば、一覧の代わりに出す。 */
  readonly emptyText: string | undefined;
  /** 上から順に並べる区切り。行のない区切りは含めない。 */
  readonly sections: readonly ProposalSectionView[];
};

/**
 * 提案の一覧を組み立てる。
 *
 * 案は、行に出す回数の多い順に並べる。同じ回数なら、サーバーが返した順(最後に挙がった日の新しい順)を保つ。
 * 案がなければ、設定の「マージした PR の監査」が切のときは、切であることを伝える。切る前の監査の案が残っていれば、案を並べる。
 *
 * @param input `proposals` は、サーバーが返した、すべての期間の案。`enabled` は、設定の「マージした PR の監査」が入か。
 */
export function proposalListModel(input: {
  readonly proposals: readonly AuditProposal[];
  readonly enabled: boolean;
}): ProposalListModel {
  const { proposals, enabled } = input;
  if (proposals.length === 0) {
    return {
      emptyText: enabled ? NO_AUDIT_PROPOSALS_TEXT : AUDIT_OFF_TEXT,
      sections: [],
    };
  }
  return {
    emptyText: undefined,
    sections: PROPOSAL_SECTIONS.map((id) => ({
      id,
      folds: FOLDED.has(id),
      rows: proposals
        .filter((proposal) => sectionOf(proposal) === id)
        .toSorted((a, b) => countOf(b, id) - countOf(a, id))
        .map((proposal) => toRow(proposal, id)),
    })).filter(({ rows }) => rows.length > 0),
  };
}
