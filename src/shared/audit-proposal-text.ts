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

/** 期間の監査の数の呼び名。画面と `afkctl audits` が、同じ語で呼ぶ。 */
export const AUDIT_COUNT_LABELS = {
  total: "監査",
  clean: "問題なし",
  found: "指摘あり",
  unreadable: "読めなかった指摘",
} as const satisfies Record<keyof AuditProposals["audits"], string>;

/**
 * 期間の中に、監査が挙げた改善の案がないときの文。画面と `afkctl audits` が、同じ文で伝える。
 *
 * @param auditTotal 期間に足した監査の数。0 なら、監査そのものがなかったことを伝える。
 */
export function noAuditProposalsText(auditTotal: number): string {
  return auditTotal === 0
    ? "この期間に、監査はありません。"
    : "この期間に、監査が挙げた改善の案はありません。";
}
