import type { AuditProposal, AuditProposalTreatment } from "@/shared/api-types";
import {
  AUDIT_OFF_TEXT,
  AUDIT_SEVERITY_LABELS,
  AUDIT_TREATMENTS,
  NO_AUDIT_PROPOSALS_TEXT,
} from "@/shared/audit-proposal-text";
import { formatDate, formatDateTime } from "@/shared/date-format";
import { STATUS_LABELS } from "@/shared/work-item-labels";

/**
 * 案が1件もないときに、一覧の代わりに出す文を決める。
 *
 * 設定の「マージした PR の監査」が切なら、切であることを伝える。入のときは、案がないことだけを伝える。
 * 一覧は期間で絞らないので、切る前の監査の案が残っていれば、案があって、この文は出ない。
 *
 * @param enabled 設定の「マージした PR の監査」が入か。
 */
export function proposalsEmptyText(enabled: boolean): string {
  return enabled ? NO_AUDIT_PROPOSALS_TEXT : AUDIT_OFF_TEXT;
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
 * 案を「対応する」にして、作業項目を作ったときに、トーストで知らせる文。
 *
 * 作ったことは、扱いを選ぶ操作の見た目だけでは伝わらない。作った項目を開く操作を、トーストに置く。
 *
 * @param proposalNumber 案の番号。
 * @param itemNumber 作った作業項目の番号。
 */
export function createdItemText(
  proposalNumber: number,
  itemNumber: number,
): string {
  return `案 #${proposalNumber} の作業項目 #${itemNumber} を作りました。`;
}

/** 作業項目の下書きを作れなかったときに、エラーのトーストで知らせる文。 */
export const DRAFT_FAILURE_TEXT =
  "作業項目の下書きを作れませんでした。もう一度お試しください。";

/** 案の行から作業項目を足すボタンの名前と、下書きを作っている間に読み上げに足す文。 */
export const ADD_FROM_PROPOSAL_TEXTS = {
  button: "作業項目を足す",
  pending: "下書きを作成中",
} as const;

/**
 * 案の行の、作業項目の操作。
 *
 * - `none`: 何も出さない
 * - `add`: 「作業項目を足す」のボタンを出す
 * - `link`: 結んだ作業項目へのリンクを出す。`number` は番号(`#93`)、`status` は状態の表示名(`待機中`)
 */
export type ProposalAction =
  | { readonly kind: "none" }
  | { readonly kind: "add" }
  | {
      readonly kind: "link";
      readonly id: string;
      readonly number: string;
      readonly status: string;
    };

/**
 * 案の行に出す、作業項目の操作を決める。
 *
 * 見送った案の区画の行は、何も出さない。畳んだ区画は、案を読み返す場所で、足す場所ではないため。
 * 一覧の行は、結んだ、生きている作業項目があれば、扱いによらず、そのリンクを出す。
 * なければ、扱いが「対応する」の行だけが、ボタンを出す。扱いは、選択欄と同じ、結果を待たずに替わる見た目の値で決める。
 * ボタンが、保存の失敗で戻る前の扱いに応じて、出入りするのを、選択欄と同じ動きにするため。
 * ただし、扱いを保存している間(`saving`)は、ボタンを出さない。「対応する」にすると、サーバーが項目を作ることがあり、その項目は、読み直しの後にリンクで出る。その前に、ボタンが一瞬出て、ちらつくのを防ぐため。サーバーが作るかは、画面では予想しない。
 *
 * @param input `section` は行を置く区画。`treatment` は選択欄の見た目の扱い。`workItem` は結んだ作業項目で、なければ null。`saving` は、扱いの保存と、その後の読み直しの途中か。
 */
export function proposalAction(input: {
  readonly section: "live" | "dismissed";
  readonly treatment: AuditProposalTreatment;
  readonly workItem: AuditProposal["workItem"];
  readonly saving: boolean;
}): ProposalAction {
  if (input.section === "dismissed") return { kind: "none" };
  if (input.workItem !== null) {
    return {
      kind: "link",
      id: input.workItem.id,
      number: `#${input.workItem.number}`,
      status: STATUS_LABELS[input.workItem.status],
    };
  }
  if (input.treatment !== "accepted" || input.saving) return { kind: "none" };
  return { kind: "add" };
}

/**
 * 見送った案の区画の見出し。
 *
 * @param count 見送った案の数。
 */
export function dismissedHeading(count: number): string {
  return `見送った案${count}件`;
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

/** 改善の案の画面の本文の組み立て。部品は、これを並べるだけにする。 */
export type ProposalsModel = {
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
 * 改善の案の画面の本文を組み立てる。
 *
 * @param input `proposals` はすべての期間の案。`enabled` は設定の「マージした PR の監査」が入か。
 */
export function proposalsModel(input: {
  readonly proposals: readonly AuditProposal[];
  readonly enabled: boolean;
}): ProposalsModel {
  const groups = proposalGroups(input.proposals);
  return {
    emptyText:
      input.proposals.length === 0
        ? proposalsEmptyText(input.enabled)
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
