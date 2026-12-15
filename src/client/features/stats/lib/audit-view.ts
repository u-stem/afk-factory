import type { DetailGroup } from "@/client/features/stats/lib/stats-view";
import type {
  AuditProposal,
  AuditProposals,
  AuditProposalTreatment,
} from "@/shared/api-types";
import {
  AUDIT_COUNT_LABELS,
  AUDIT_SEVERITY_LABELS,
  AUDIT_TREATMENTS,
  noAuditProposalsText,
} from "@/shared/audit-proposal-text";
import { formatDate, formatDateTime } from "@/shared/date-format";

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
 * 案が1件もないときに、一覧の代わりに出す文を決める。
 *
 * 監査が切で、期間に監査もなければ、切であることを伝える。
 * 切でも、期間に監査があった(切る前の監査の)ときは、案がないことだけを伝える。
 *
 * @param input `enabled` は、設定の「マージした PR の監査」が入か。`auditTotal` は、期間に足した監査の数。
 */
export function auditEmptyText(input: {
  readonly enabled: boolean;
  readonly auditTotal: number;
}): string {
  if (!input.enabled && input.auditTotal === 0) {
    return "マージした PR の監査が切になっています。";
  }
  return noAuditProposalsText(input.auditTotal);
}

/**
 * 案を、決めた案と見送った案に分ける。サーバーが返した順は、それぞれの中で保つ。
 *
 * 見送った案は、既定では畳んで、一覧の下に置くため。
 *
 * @param proposals サーバーが返した、回数の多い順の案。
 * @returns `live` は未決と対応する案、`dismissed` は見送った案。
 */
export function proposalGroups(proposals: readonly AuditProposal[]): {
  readonly live: readonly AuditProposal[];
  readonly dismissed: readonly AuditProposal[];
} {
  return {
    live: proposals.filter((proposal) => proposal.treatment !== "dismissed"),
    dismissed: proposals.filter(
      (proposal) => proposal.treatment === "dismissed",
    ),
  };
}

/**
 * 案の行の、題の下に並べる事実を作る。
 *
 * @param proposal 案。
 * @param now 今の時刻。年を書くかを決めるのに使う。
 * @param timeZone 日付を書く時間帯(IANA の名前)。
 * @returns `number` は案の番号(`#3`)。`details` は、重さ、防げた段、最後に挙がった日。
 */
export function proposalFacts(
  proposal: AuditProposal,
  now: Date,
  timeZone: string | undefined,
): { readonly number: string; readonly details: readonly string[] } {
  return {
    number: `#${proposal.number}`,
    details: [
      `重さ ${AUDIT_SEVERITY_LABELS[proposal.severity]}`,
      `防げた段 ${proposal.stage}`,
      `最後 ${formatDate(new Date(proposal.lastAt), now, timeZone)}`,
    ],
  };
}

// `owner/name#N` の形。リポジトリの名前に `/` と空白は入らない。
const PULL_REQUEST_REF = /^([^/\s#]+\/[^/\s#]+)#(\d+)$/;

/**
 * 見直した PR(`owner/name#N`)の、GitHub のページの URL を返す。
 *
 * @param ref PR の表記。
 * @returns URL。形が合わなければ undefined。
 */
export function pullRequestUrl(ref: string): string | undefined {
  const match = PULL_REQUEST_REF.exec(ref);
  if (match === null) return undefined;
  return `https://github.com/${match[1]}/pull/${match[2]}`;
}

/** 案の根拠の1行。案を挙げた監査1つにつき1行。 */
export type EvidenceLine = {
  /** 監査の項目。`id` は詳細へ移るのに使い、`text` は押せる文字である。 */
  readonly audit: { readonly id: string; readonly text: string };
  /** 見直した PR。PR を作った実行が消えていれば null。`url` は形が読めないときだけ undefined。 */
  readonly pullRequest: {
    readonly text: string;
    readonly url: string | undefined;
  } | null;
  /** その監査が、この案に当てた指摘のうち、いちばん重いもの。名前を添えた文字(`重さ 中`)。 */
  readonly severity: string;
  /** 同じ指摘の、直す所。名前を添えた文字(`直す所 両方`)。 */
  readonly fixTarget: string;
  /** 報告が確定した日時。 */
  readonly at: string;
};

/**
 * 案の根拠を、画面の1行ずつにする。サーバーが返した新しい順を、そのまま保つ。
 *
 * 時刻は、何かが起きた日時なので、日付を含める(docs/ui/principles.md の「日付と時刻」)。
 *
 * @param proposal 案。
 * @param now 今の時刻。年を書くかを決めるのに使う。
 * @param timeZone 日時を書く時間帯(IANA の名前)。
 */
export function evidenceLines(
  proposal: AuditProposal,
  now: Date,
  timeZone: string | undefined,
): readonly EvidenceLine[] {
  return proposal.evidence.map((line) => ({
    audit: { id: line.workItemId, text: `監査 #${line.workItemNumber}` },
    pullRequest:
      line.pullRequest === null
        ? null
        : { text: line.pullRequest, url: pullRequestUrl(line.pullRequest) },
    severity: `重さ ${AUDIT_SEVERITY_LABELS[line.severity]}`,
    fixTarget: `直す所 ${line.fixTarget}`,
    at: formatDateTime(new Date(line.at), now, timeZone),
  }));
}

/**
 * 選択欄の値の変わりを、扱いの変わりとして渡す関数を作る。
 *
 * @param onChange 扱いが替わったときに呼ぶ関数。
 * @returns 選択欄の値(文字)を受け取る関数。知らない値は、何もしない。
 */
export function treatmentChangeHandler(
  onChange: (treatment: AuditProposalTreatment) => void,
): (value: string) => void {
  return (value) => {
    const treatment = AUDIT_TREATMENTS.find((item) => item === value);
    if (treatment !== undefined) onChange(treatment);
  };
}

/** 扱いを変えられなかったときに、エラーのトーストで知らせる文。 */
export const TREATMENT_FAILURE_TEXT =
  "案の扱いを変えられませんでした。もう一度お試しください。";

/**
 * 案を見送ったときに、トーストで知らせる文。
 *
 * 見送った案は、一覧から畳んだ区画へ移る。移ったことを、動きではなく文で伝える。
 *
 * @param number 案の番号。
 */
export function dismissedText(number: number): string {
  return `案 #${number} を見送りました。`;
}

/**
 * 見送った案の区画の見出し。
 *
 * @param count 見送った案の数。
 */
export function dismissedHeading(count: number): string {
  return `見送った案 ${count} 件`;
}
