import type { DetailGroup } from "@/client/features/stats/lib/stats-view";
import type { AuditProposals } from "@/shared/api-types";
import {
  AUDIT_COUNT_LABELS,
  AUDIT_OFF_TEXT,
  NO_AUDITS_IN_PERIOD_TEXT,
} from "@/shared/audit-proposal-text";

/**
 * 「監査」のタブの先頭に置く、期間の監査の数を、明細の1まとまり(`DetailGroup`)にする。
 *
 * 行は、全体、問題なし、指摘あり、の順である。案を読めなかった指摘は、あるときだけ末尾に足す。
 * 「全体」以外の名前は、`afkctl audits` の先頭の行と同じ語で呼ぶ(`AUDIT_COUNT_LABELS`)。
 *
 * @param audits 期間の監査の数。
 */
export function auditCountGroup(audits: AuditProposals["audits"]): DetailGroup {
  const labels = AUDIT_COUNT_LABELS;
  const rows = [
    { id: "total", label: "全体", value: String(audits.total) },
    { id: "clean", label: labels.clean, value: String(audits.clean) },
    { id: "found", label: labels.found, value: String(audits.found) },
  ];
  return {
    id: "audits",
    title: "監査の数",
    rows:
      audits.unreadable === 0
        ? rows
        : [
            ...rows,
            {
              id: "unreadable",
              label: labels.unreadable,
              value: String(audits.unreadable),
            },
          ],
  };
}

/**
 * 期間に監査がないときに、監査の数の下に出す文を決める。
 *
 * 期間に監査が1件でもあれば、数が答えなので、文は出さない。
 * 監査が切で、期間に監査もなければ、切であることを伝える。切る前の監査が期間にあれば、切とは言わない。
 * 入のときは、期間に監査がないことを伝える。
 *
 * @param input `enabled` は、設定の「マージした PR の監査」が入か。`auditTotal` は、期間に足した監査の数。
 * @returns 文。出さないときは undefined。
 */
export function auditCountsEmptyText(input: {
  readonly enabled: boolean;
  readonly auditTotal: number;
}): string | undefined {
  if (input.auditTotal > 0) return undefined;
  return input.enabled ? NO_AUDITS_IN_PERIOD_TEXT : AUDIT_OFF_TEXT;
}

/** 「監査」のタブの本文の組み立て。部品は、これを並べるだけにする。 */
export type AuditTabModel = {
  /** 期間の監査の数。 */
  readonly counts: DetailGroup;
  /** 期間に監査がないときの文。あれば、数の下に出す。 */
  readonly emptyText: string | undefined;
};

/**
 * 「監査」のタブの本文を組み立てる。
 *
 * @param input `audits` は期間の監査の数。`enabled` は設定の「マージした PR の監査」が入か。
 */
export function auditTabModel(input: {
  readonly audits: AuditProposals["audits"];
  readonly enabled: boolean;
}): AuditTabModel {
  return {
    counts: auditCountGroup(input.audits),
    emptyText: auditCountsEmptyText({
      enabled: input.enabled,
      auditTotal: input.audits.total,
    }),
  };
}
