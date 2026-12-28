import type {
  AuditProposals,
  AuditProposalTreatment,
  AuditSeverity,
} from "@/shared/api-types";

/** 指摘の重さの呼び名。指摘の見出しの印(`【重大】` など)と同じ語である。 */
export const AUDIT_SEVERITY_LABELS = {
  critical: "重大",
  moderate: "中",
  minor: "軽微",
} as const satisfies Record<AuditSeverity, string>;

/**
 * 案の扱いの並び。画面の選択肢の順である。
 *
 * サーバーの `AUDIT_PROPOSAL_TREATMENTS`(`src/server/domain/audit-proposal.ts`)を写したものである。
 * 値と順の SSOT はサーバー側にあり、ここは同じ値を同じ順で持つ。
 */
export const AUDIT_TREATMENTS: readonly AuditProposalTreatment[] = [
  "open",
  "accepted",
  "dismissed",
];

/** 案の扱いの呼び名。画面の選択肢と、`afkctl audits` が、同じ語で呼ぶ。 */
export const AUDIT_TREATMENT_LABELS = {
  open: "未決",
  accepted: "対応する",
  dismissed: "見送る",
} as const satisfies Record<AuditProposalTreatment, string>;

/**
 * 結んだタスクが完了した後にも、案が挙がったことを伝える文字。画面と `afkctl audits` が、同じ語で伝える。
 *
 * @param recurrences 完了の後に、案が挙がった回数。1以上。
 */
export function recurrencesText(recurrences: number): string {
  return `修正後に${recurrences}回`;
}

/** 期間の監査の数の呼び名。画面と `afkctl audits` が、同じ語で呼ぶ。 */
export const AUDIT_COUNT_LABELS = {
  total: "監査",
  clean: "問題なし",
  found: "指摘あり",
  unreadable: "読めなかった指摘",
} as const satisfies Record<keyof AuditProposals["audits"], string>;

/** 設定の「マージした PR の監査」が切のときに、監査の結果が空であることの理由として出す文。 */
export const AUDIT_OFF_TEXT = "マージした PR の監査が切になっています。";

/** 期間に、監査が1件もなかったときの文。統計の「監査」のタブと `afkctl audits` が、同じ文で伝える。 */
export const NO_AUDITS_IN_PERIOD_TEXT = "この期間に、監査はありません。";

/** 改善案の画面に、案が1件もないときの文。期間で絞らない一覧の文なので、期間には触れない。 */
export const NO_AUDIT_PROPOSALS_TEXT = "監査が挙げた改善案はありません。";

/**
 * 期間の中に、監査が挙げた改善案がないときの文。`afkctl audits` が出す。
 *
 * @param auditTotal 期間に足した監査の数。0 なら、監査そのものがなかったことを伝える。
 */
export function noAuditProposalsText(auditTotal: number): string {
  return auditTotal === 0
    ? NO_AUDITS_IN_PERIOD_TEXT
    : "この期間に、監査が挙げた改善案はありません。";
}
