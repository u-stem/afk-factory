import { proposalPath } from "@/client/features/proposals/lib/proposal-path";
import type {
  AuditProposal,
  AuditProposalState,
  AuditSeverity,
} from "@/shared/api-types";
import {
  AUDIT_OFF_TEXT,
  AUDIT_PROPOSAL_STATE_LABELS,
  AUDIT_SEVERITY_LABELS,
  NO_AUDIT_PROPOSALS_TEXT,
  recurrencesText,
} from "@/shared/audit-proposal-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

// 案の状態ごとの区切り。画面の上から下の順である。`startsOpen` は、初めから行を出すか。
// 初めに見出しだけを出すのは、まだ何も起きていない案と、直さない案である。
const SECTIONS = [
  { id: "candidate", startsOpen: true },
  { id: "linked", startsOpen: true },
  { id: "once", startsOpen: false },
  { id: "dismissed", startsOpen: false },
] as const satisfies readonly {
  readonly id: AuditProposalState;
  readonly startsOpen: boolean;
}[];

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
  /** 案を挙げた監査の数。 */
  readonly count: number;
  /** 行の右に添える文字。いつもと同じなら undefined。 */
  readonly note: string | undefined;
  /** 控えめに描くか。直し終えて、また挙がっていない案と、直さない案である。 */
  readonly quiet: boolean;
};

// 行の右に添える文字。結んだタスクがあれば、そのタスクと、直した後にまた挙がった回数を言う。
// なければ、重さを言う。多くの案は「軽微」なので、軽微は言わない。
function noteOf({
  workItem,
  recurrences,
  severity,
}: AuditProposal): string | undefined {
  if (workItem !== null) {
    const item = `${workItemRef(workItem.number)} ${STATUS_LABELS[workItem.status]}`;
    return recurrences > 0 ? `${recurrencesText(recurrences)} · ${item}` : item;
  }
  return severity === "minor" ? undefined : severityText(severity);
}

// 直し終えて、また挙がっていない案か。結んだタスクが読めないのは、完了した後に削除したときだけである。
function isSettled({ state, workItem, recurrences }: AuditProposal): boolean {
  return (
    state === "linked" &&
    recurrences === 0 &&
    (workItem === null || workItem.status === "done")
  );
}

function toRow(proposal: AuditProposal): ProposalRowView {
  const { number, title, count, state } = proposal;
  return {
    number,
    path: proposalPath(number),
    title,
    count,
    note: noteOf(proposal),
    quiet: state === "dismissed" || isSettled(proposal),
  };
}

/** 一覧の区切り1つ。 */
export type ProposalSectionView = {
  readonly id: AuditProposalState;
  readonly label: string;
  /** 初めから行を出すか。 */
  readonly startsOpen: boolean;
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
 * 案は、挙がった回数の多い順に並べる。同じ回数なら、サーバーが返した順(最後に挙がった日の新しい順)を保つ。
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
    sections: SECTIONS.map(({ id, startsOpen }) => ({
      id,
      label: AUDIT_PROPOSAL_STATE_LABELS[id],
      startsOpen,
      rows: proposals
        .filter(({ state }) => state === id)
        .toSorted((a, b) => b.count - a.count)
        .map(toRow),
    })).filter(({ rows }) => rows.length > 0),
  };
}
