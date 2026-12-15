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

/**
 * 見直した PR の表し方。
 *
 * - `none`: PR を作った実行が消えていて、PR を示せない
 * - `text`: 表記(`owner/name#N`)の形が読めないので、文字だけで出す
 * - `link`: GitHub のページへのリンクで出す
 */
export type PullRequestView =
  | { readonly kind: "none" }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "link"; readonly text: string; readonly url: string };

function pullRequestView(ref: string | null): PullRequestView {
  if (ref === null) return { kind: "none" };
  const url = pullRequestUrl(ref);
  return url === undefined
    ? { kind: "text", text: ref }
    : { kind: "link", text: ref, url };
}

/** 案の根拠の1行。案を挙げた監査1つにつき1行。 */
export type EvidenceLine = {
  /** 監査の項目。`id` は詳細へ移るのに使い、`text` は押せる文字である。 */
  readonly audit: { readonly id: string; readonly text: string };
  /** 見直した PR の表し方。 */
  readonly pullRequest: PullRequestView;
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
    pullRequest: pullRequestView(line.pullRequest),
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

/**
 * 案の行の、扱いに応じた見た目。色では区別しない(docs/ui/principles.md の「色」)。
 *
 * @param treatment 案の扱い。
 * @returns `titleMuted` は題を控えめな色にするか(見送った案)。`selectBold` は選択欄の文字を太くするか(対応する案)。
 */
export function treatmentTone(treatment: AuditProposalTreatment): {
  readonly titleMuted: boolean;
  readonly selectBold: boolean;
} {
  return {
    titleMuted: treatment === "dismissed",
    selectBold: treatment === "accepted",
  };
}

/** 「監査」のタブの本文の組み立て。部品は、これを並べるだけにする。 */
export type AuditTabModel = {
  /** 期間の監査の数。 */
  readonly counts: DetailGroup;
  /** 案が1件もないときの文。あれば、一覧の代わりに出す。 */
  readonly emptyText: string | undefined;
  /** 未決と対応するの案。サーバーが返した順。 */
  readonly live: readonly AuditProposal[];
  /** 見送った案。サーバーが返した順。 */
  readonly dismissed: readonly AuditProposal[];
  /** 未決と対応するの案の一覧を出すか。 */
  readonly showLive: boolean;
  /** 見送った案の区画の見出し。見送った案がなければ null(区画を出さない)。 */
  readonly dismissedHeading: string | null;
  /** 一覧と、見送った案の区画の間に、区切りの線を出すか。 */
  readonly separated: boolean;
};

/**
 * 「監査」のタブの本文を組み立てる。
 *
 * @param input `report` は期間の監査の数と案。`enabled` は設定の「マージした PR の監査」が入か。
 */
export function auditTabModel(input: {
  readonly report: AuditProposals;
  readonly enabled: boolean;
}): AuditTabModel {
  const { report, enabled } = input;
  const groups = proposalGroups(report.proposals);
  return {
    counts: auditCountGroup(report.audits),
    emptyText:
      report.proposals.length === 0
        ? auditEmptyText({ enabled, auditTotal: report.audits.total })
        : undefined,
    live: groups.live,
    dismissed: groups.dismissed,
    showLive: groups.live.length > 0,
    dismissedHeading:
      groups.dismissed.length === 0
        ? null
        : dismissedHeading(groups.dismissed.length),
    separated: groups.live.length > 0,
  };
}

/** 行が別の区画へ移った後に、フォーカスを移す先。 */
export type FocusTarget =
  | { readonly kind: "row"; readonly number: number }
  | { readonly kind: "dismissed-heading" };

/**
 * 行が別の区画へ移った後の、フォーカスの移し先を決める。
 *
 * 行が消えた区画の、次の行の選択欄へ移す。次の行がなければ前の行へ移す。
 * 区画に行が残らなければ、見送った案の見出しのボタンへ移す。
 * 見送った案の区画がなくなったとき(最後の見送った案を選び直したとき)は、移った行の選択欄へ移す。
 *
 * @param input `before` は行が出た区画の、出る前の案の番号(並びの順)。`moved` は移った案の番号。`hasDismissedGroup` は、移った後に、見送った案の区画があるか。
 */
export function focusTargetAfterMove(input: {
  readonly before: readonly number[];
  readonly moved: number;
  readonly hasDismissedGroup: boolean;
}): FocusTarget {
  const index = input.before.indexOf(input.moved);
  const remaining = input.before.filter((number) => number !== input.moved);
  const next = remaining[index];
  if (next !== undefined) return { kind: "row", number: next };
  const previous = remaining[index - 1];
  if (previous !== undefined) return { kind: "row", number: previous };
  return input.hasDismissedGroup
    ? { kind: "dismissed-heading" }
    : { kind: "row", number: input.moved };
}

/**
 * 前と今の案の並びから、別の区画へ移った案を探す。
 *
 * @param before 前の読み込みの、案(サーバーが返した順)。
 * @param after 今の読み込みの、案。
 * @returns 移った案の番号と、出た区画の、出る前の番号の並び。どの案も移っていなければ undefined。複数移ったときは、先頭の1つ。
 */
export function findMovedProposal(
  before: readonly AuditProposal[],
  after: readonly AuditProposal[],
): { readonly moved: number; readonly left: readonly number[] } | undefined {
  const sectionOf = (proposal: AuditProposal) =>
    proposal.treatment === "dismissed" ? "dismissed" : "live";
  const now = new Map(
    after.map((proposal) => [proposal.number, sectionOf(proposal)]),
  );
  const moved = before.find((proposal) => {
    const section = now.get(proposal.number);
    return section !== undefined && section !== sectionOf(proposal);
  });
  if (moved === undefined) return undefined;
  return {
    moved: moved.number,
    left: before
      .filter((proposal) => sectionOf(proposal) === sectionOf(moved))
      .map((proposal) => proposal.number),
  };
}
