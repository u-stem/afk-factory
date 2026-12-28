import type { AuditProposal, AuditProposalTreatment } from "@/shared/api-types";
import {
  AUDIT_OFF_TEXT,
  AUDIT_SEVERITY_LABELS,
  AUDIT_TREATMENTS,
  NO_AUDIT_PROPOSALS_TEXT,
  recurrencesText,
} from "@/shared/audit-proposal-text";
import { formatDate, formatDateTime } from "@/shared/date-format";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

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
 * 案を置く区画の並び。画面の上から下の順である。
 *
 * - `live`: 一覧。まだ決めることが残る案
 * - `linked`: タスクにした案。畳んだ区画
 * - `dismissed`: 見送った案。畳んだ区画
 */
const PROPOSAL_SECTIONS = ["live", "linked", "dismissed"] as const;

/** 案を置く区画。 */
export type ProposalSection = (typeof PROPOSAL_SECTIONS)[number];

/** 畳んだ区画。見出しのボタンで開く。 */
export type CollapsedSection = Exclude<ProposalSection, "live">;

/**
 * 案を置く区画を決める。置き場所は、サーバーが返した値だけで決まる。
 *
 * - 見送った案は、ほかによらず、見送った案の区画に置く
 * - 生きているタスクが結んであり、完了の後に再発していない案は、タスクにした案の区画に置く
 * - それ以外は、一覧に置く(結んだタスクがない案、結んだタスクが完了した後に再発した案)
 *
 * 選択欄の見た目の扱いは使わない。選んだ直後に、行が保存と読み直しの途中で、別の区画へ出入りしないため。
 *
 * @param proposal サーバーが返した案。
 */
export function proposalSection(proposal: AuditProposal): ProposalSection {
  if (proposal.treatment === "dismissed") return "dismissed";
  if (proposal.workItem !== null && proposal.recurrences === 0) return "linked";
  return "live";
}

/**
 * 案を、区画に分ける。サーバーが返した順は、それぞれの中で保つ。
 *
 * 見送った案と、タスクにした案は、既定では畳んで、一覧の下に置くため。
 *
 * @param proposals サーバーが返した、回数の多い順の案。
 */
export function proposalGroups(
  proposals: readonly AuditProposal[],
): Record<ProposalSection, readonly AuditProposal[]> {
  return {
    live: proposals.filter((proposal) => proposalSection(proposal) === "live"),
    linked: proposals.filter(
      (proposal) => proposalSection(proposal) === "linked",
    ),
    dismissed: proposals.filter(
      (proposal) => proposalSection(proposal) === "dismissed",
    ),
  };
}

/**
 * 案の行の、題の下に並べる事実を作る。
 *
 * 一覧に置く案が、結んだタスクの完了の後に再発していれば、最後に、その回数を足す。
 * 見送った案には足さない。リンクを出さない区画で、再発だけを言うと、何の再発か読めないため。
 *
 * @param proposal 案。
 * @param now 今の時刻。年を書くかを決めるのに使う。
 * @param timeZone 日付を書く時間帯(IANA の名前)。
 * @returns `number` は案の番号(`#3`)。`details` は、重さ、防げた段、最後に挙がった日と、再発の印。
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
      ...(proposal.recurrences > 0 && proposalSection(proposal) === "live"
        ? [recurrencesText(proposal.recurrences)]
        : []),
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
  /** 監査のタスク。`id` は詳細へ移るのに使い、`text` は押せる文字である。 */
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
    audit: {
      id: line.workItemId,
      text: `監査 ${workItemRef(line.workItemNumber)}`,
    },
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
 * 案を「対応する」にして、タスクを作ったときに、トーストで知らせる文。
 *
 * 作ったことは、扱いを選ぶ操作の見た目だけでは伝わらない。作ったタスクを開く操作を、トーストに置く。
 *
 * @param proposalNumber 案の番号。
 * @param itemNumber 作ったタスクの番号。
 */
export function createdItemText(
  proposalNumber: number,
  itemNumber: number,
): string {
  return `案 #${proposalNumber} のタスク ${workItemRef(itemNumber)} を作りました。`;
}

/** タスクの下書きを作れなかったときに、エラーのトーストで知らせる文。 */
export const DRAFT_FAILURE_TEXT =
  "タスクの下書きを作れませんでした。もう一度お試しください。";

/** 案の行からタスクを足すボタンの名前と、下書きを作っている間に読み上げに足す文。 */
export const ADD_FROM_PROPOSAL_TEXTS = {
  button: "タスクを足す",
  pending: "下書きを作成中",
} as const;

/**
 * 案の行の、タスクの操作。
 *
 * - `link`: 結んだタスクへのリンク。なければ null。`number` は番号(`#93`)、`status` は状態の表示名(`着手待ち`)
 * - `add`: 「タスクを足す」のボタンを出すか
 *
 * リンクとボタンは、同時に出ることがある。結んだタスクが完了した後に再発した、対応する案である。
 */
export type ProposalAction = {
  readonly link: {
    readonly id: string;
    readonly number: string;
    readonly status: string;
  } | null;
  readonly add: boolean;
};

/**
 * 案の行に出す、タスクの操作を決める。
 *
 * 見送った案の区画の行は、何も出さない。畳んだ区画は、案を読み返す場所で、足す場所ではないため。
 * 一覧と、タスクにした案の区画の行は、結んだ、生きているタスクがあれば、扱いによらず、そのリンクを出す。
 * ボタンは、扱いが「対応する」の行だけが出す。結んだタスクがない行と、結んだタスクが完了した後に再発した行である。
 * 再発した行は、結んだタスクが完了しているので、サーバーはタスクを作らない。新しいタスクを足せるのは、人だけである。
 * 扱いは、選択欄と同じ、結果を待たずに替わる見た目の値で決める。
 * ボタンが、保存の失敗で戻る前の扱いに応じて、出入りするのを、選択欄と同じ動きにするため。
 * ただし、扱いを保存している間(`saving`)は、ボタンを出さない。「対応する」にすると、サーバーがタスクを作ることがあり、そのタスクは、読み直しの後にリンクで出る。その前に、ボタンが一瞬出て、ちらつくのを防ぐため。サーバーが作るかは、画面では予想しない。
 *
 * @param input `section` は行を置く区画。`treatment` は選択欄の見た目の扱い。`workItem` は結んだタスクで、なければ null。`recurred` は、結んだタスクの完了の後に、案が再発したか。`saving` は、扱いの保存と、その後の読み直しの途中か。
 */
export function proposalAction(input: {
  readonly section: ProposalSection;
  readonly treatment: AuditProposalTreatment;
  readonly workItem: AuditProposal["workItem"];
  readonly recurred: boolean;
  readonly saving: boolean;
}): ProposalAction {
  if (input.section === "dismissed") return { link: null, add: false };
  const link =
    input.workItem === null
      ? null
      : {
          id: input.workItem.id,
          number: workItemRef(input.workItem.number),
          status: STATUS_LABELS[input.workItem.status],
        };
  const addable = input.workItem === null || input.recurred;
  return {
    link,
    add: addable && input.treatment === "accepted" && !input.saving,
  };
}

/**
 * タスクにした案の区画の見出し。
 *
 * @param count タスクにした案の数。
 */
export function linkedHeading(count: number): string {
  return `タスクにした案${count}件`;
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

/** 畳んだ区画1つの、画面の組み立て。 */
type CollapsedGroup = {
  readonly section: CollapsedSection;
  /** 開閉のボタンの名前。 */
  readonly heading: string;
  /** 区画の案。サーバーが返した順。 */
  readonly proposals: readonly AuditProposal[];
  /** 上の区画との間に、区切りの線を引くか。 */
  readonly separated: boolean;
};

/** 改善案の画面の本文の組み立て。部品は、これを並べるだけにする。 */
export type ProposalsModel = {
  /** 案が1件もないときの文。あれば、一覧の代わりに出す。 */
  readonly emptyText: string | undefined;
  /** 一覧の案。サーバーが返した順。 */
  readonly live: readonly AuditProposal[];
  /** 一覧を出すか。 */
  readonly showLive: boolean;
  /** 一覧の下に、上から順に並べる、畳んだ区画。案のない区画は含めない(区画を出さない)。 */
  readonly collapsed: readonly CollapsedGroup[];
};

/**
 * 改善案の画面の本文を組み立てる。
 *
 * 畳んだ区画は、タスクにした案、見送った案の順に並べる。区切りの線は、上に何かがある区画だけが引く。
 *
 * @param input `proposals` はすべての期間の案。`enabled` は設定の「マージした PR の監査」が入か。
 */
export function proposalsModel(input: {
  readonly proposals: readonly AuditProposal[];
  readonly enabled: boolean;
}): ProposalsModel {
  const groups = proposalGroups(input.proposals);
  const candidates: readonly Omit<CollapsedGroup, "separated">[] = [
    {
      section: "linked",
      heading: linkedHeading(groups.linked.length),
      proposals: groups.linked,
    },
    {
      section: "dismissed",
      heading: dismissedHeading(groups.dismissed.length),
      proposals: groups.dismissed,
    },
  ];
  const collapsed: CollapsedGroup[] = [];
  for (const candidate of candidates) {
    if (candidate.proposals.length === 0) continue;
    collapsed.push({
      ...candidate,
      separated: groups.live.length > 0 || collapsed.length > 0,
    });
  }
  return {
    emptyText:
      input.proposals.length === 0
        ? proposalsEmptyText(input.enabled)
        : undefined,
    live: groups.live,
    showLive: groups.live.length > 0,
    collapsed,
  };
}

/**
 * 行が別の区画へ移った後に、フォーカスを移す先。
 *
 * - `row`: 案の行の選択欄
 * - `heading`: 畳んだ区画の見出しのボタン
 * - `main-heading`: 本文の見出し。ほかに移す先がないときの、最後の行き先
 */
export type FocusTarget =
  | { readonly kind: "row"; readonly number: number }
  | { readonly kind: "heading"; readonly section: CollapsedSection }
  | { readonly kind: "main-heading" };

/**
 * 行にフォーカスがあった(か、押された)ことを、覚えておく長さ(ミリ秒)。
 *
 * 30秒にした。選択欄を開いてから、選択肢を選ぶまでの間に、画面は読み直されうる。その間は覚えていてほしい。
 * 一方で、ずっと前に触った行が、別の入口で区画を移したときに、無関係にフォーカスを動かしてはいけない。
 * 画面は、一定の間隔でも読み直される。
 */
export const FOCUS_MEMORY_MS = 30_000;

/** 最後にフォーカスがあった(か、押された)行と、その時刻(エポックからのミリ秒)。 */
export type FocusedRow = {
  readonly number: number;
  readonly at: number;
};

/**
 * 読み直しの後に、フォーカスを移す先の候補を、先に試す順に決める。
 *
 * 「最後にフォーカスがあった行」(`focusedRow`)が、別の区画へ移ったときだけ、候補を返す。
 * 覚えてから `FOCUS_MEMORY_MS` を過ぎた行は、覚えていないものとして扱う。
 * 行が移っていないとき、行が消えたときは、空の並びを返す。
 * ほかの案が同じ読み直しで移っていても、フォーカスのあった行だけで決める。
 * フォーカスが行き場を失っているかは、ここでは見ない(`focusMoveNow`)。
 *
 * 候補は、次の順である。呼ぶ側は、画面にある最初の候補へ移す。
 * - 行が出た区画の、次の行。なければ前の行。ほかの案が同じ読み直しで出た行は、数えない
 * - 行が移った先。畳んだ区画なら、その見出しのボタン。一覧なら、移った行の選択欄
 * - 本文の見出し
 *
 * @param input `before` と `after` は、前と今の読み込みの案(サーバーが返した順)。`focusedRow` は、最後にフォーカスがあった行で、なければ undefined。`now` は今の時刻(エポックからのミリ秒)。
 */
export function focusCandidatesAfterReload(input: {
  readonly before: readonly AuditProposal[];
  readonly after: readonly AuditProposal[];
  readonly focusedRow: FocusedRow | undefined;
  readonly now: number;
}): readonly FocusTarget[] {
  const { focusedRow: remembered } = input;
  if (remembered === undefined) return [];
  if (input.now - remembered.at > FOCUS_MEMORY_MS) return [];
  const focusedRow = remembered.number;
  const sectionAfter = new Map(
    input.after.map((proposal) => [proposal.number, proposalSection(proposal)]),
  );
  const was = input.before.find((proposal) => proposal.number === focusedRow);
  const to = sectionAfter.get(focusedRow);
  if (was === undefined || to === undefined) return [];
  const from = proposalSection(was);
  if (to === from) return [];
  // 行が出た区画に、今も残る行。並びは、前の読み込みの順である。
  const staying = input.before
    .filter(
      (proposal) =>
        proposalSection(proposal) === from &&
        sectionAfter.get(proposal.number) === from,
    )
    .map((proposal) => proposal.number);
  const previousOrder = input.before
    .filter((proposal) => proposalSection(proposal) === from)
    .map((proposal) => proposal.number);
  const index = previousOrder.indexOf(focusedRow);
  const next = previousOrder.slice(index + 1).find((n) => staying.includes(n));
  const previous = previousOrder
    .slice(0, index)
    .reverse()
    .find((n) => staying.includes(n));
  const neighbour = next ?? previous;
  const destination: FocusTarget =
    to === "live"
      ? { kind: "row", number: focusedRow }
      : { kind: "heading", section: to };
  return [
    ...(neighbour === undefined
      ? []
      : [{ kind: "row", number: neighbour } satisfies FocusTarget]),
    destination,
    { kind: "main-heading" },
  ];
}

/**
 * 候補を、いま移すかを決める。
 *
 * フォーカスが行き場を失っているときだけ、移す。あなたがほかの所へ移したフォーカスは、動かさない。
 *
 * @param candidates `focusCandidatesAfterReload` が返した候補。
 * @param focusLost フォーカスが行き場を失っているか。
 * @returns いま移す候補。移さないときは、空の並び。
 */
export function focusMoveNow(
  candidates: readonly FocusTarget[],
  focusLost: boolean,
): readonly FocusTarget[] {
  return focusLost ? candidates : [];
}

/**
 * 行の要素に付けた印の値から、案の番号を読む。
 *
 * @param value 印(`data-audit-row`)の値。
 * @returns 案の番号。印がないか、数でなければ undefined。
 */
export function rowNumberOf(
  value: string | null | undefined,
): number | undefined {
  if (value === null || value === undefined || !/^\d+$/.test(value)) {
    return undefined;
  }
  return Number(value);
}
