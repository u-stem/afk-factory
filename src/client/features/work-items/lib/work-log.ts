import type {
  Run,
  WorkItemKind,
  WorkLogEntry,
} from "@/client/features/work-items/api/work-items-api";
import {
  attemptText,
  PHASE_LABELS,
  phaseText,
  REPLY_KIND_LABELS,
  runResultLabelOf,
} from "@/shared/run-labels";

/** 作業ログのタブに出す、ファクトリーが書いた文。エージェントの文とは混ぜない。 */
export const WORK_LOG_TEXTS = {
  empty: "作業ログはまだありません。",
  headCut: "長いため前の部分を省いています。",
  cut: "長いため後ろを省いています。",
  omitted: "（途中を省いています）",
  nonText: "文でない中身は省いています。",
  tooLong: "長いため表示できる部分がありません。",
  unnamedTool: "名前を読めない道具",
  noOutput: "出力はありません。",
  noResult: "結果はありません。",
  pending: "結果待ち",
  error: "エラー",
  launch: "起動",
  preReviewing: "PR 前のレビュー",
  claimChecking: "本文の確かめ",
  refutingDesign: "設計の反証",
  fixingFindings: "指摘の直し",
  sectionRunning: "実行中",
  sectionHasError: "エラーあり",
  endError: "エラーで終了",
  cost: "費用",
  submitted: "回答を提出",
  descriptionBy: "エージェント:",
  thinking: "考え",
  input: "入力",
  result: "結果",
  list: "作業ログ",
  lastMessageLink: "最後の文を状況のタブで読む",
} as const;

/** 道具の行の、先頭の印を選ぶ種類。 */
export type ToolKind =
  | "terminal"
  | "read"
  | "edit"
  | "write"
  | "search"
  | "glob"
  | "agent"
  | "web"
  | "submit"
  | "other";

// 答えを出す道具の名前。層の規則で `server` を読めないので、`STRUCTURED_OUTPUT_TOOL`(`src/server/domain/agent-tools.ts`)と同じ文字を持つ。
// 食い違わないことは、`src/work-log-tools.small.test.ts` が確かめる。
const STRUCTURED_OUTPUT_TOOL = "StructuredOutput";

// 道具の名前ごとの種類。ここにない道具は `other` で、行に道具の名前を添える。
// 行の要約に使う入力の項目は、`src/server/domain/work-log-summary.ts` の表にある。
// 答えを出す道具(`STRUCTURED_OUTPUT_TOOL`)は、構造化した答えを返させる呼び出し(PR の題と本文など)が呼ぶ。結果が続かないことがある。
const TOOL_KINDS: ReadonlyMap<string, ToolKind> = new Map([
  ["Bash", "terminal"],
  ["Read", "read"],
  ["Edit", "edit"],
  ["NotebookEdit", "edit"],
  ["Write", "write"],
  ["Grep", "search"],
  ["Glob", "glob"],
  ["Task", "agent"],
  ["Agent", "agent"],
  ["WebFetch", "web"],
  ["WebSearch", "web"],
  // 要約の表に項目を持つが、専用の印はない。名前を添える。
  ["Skill", "other"],
  [STRUCTURED_OUTPUT_TOOL, "submit"],
]);

/** 種類の表に載せた道具の名前。要約の表(`SUMMARIZED_TOOLS`)と食い違わないことを、テストが確かめる。 */
export const KNOWN_TOOLS: readonly string[] = Array.from(TOOL_KINDS.keys());

/**
 * 道具の名前から、行の先頭の印と、名前を添えるかを決める種類を選ぶ。
 *
 * @param name 道具の名前。決まった形でないときは null。
 * @returns 表にない道具と、名前が null の道具は `other`。
 */
export function toolKindOf(name: string | null): ToolKind {
  return (name === null ? undefined : TOOL_KINDS.get(name)) ?? "other";
}

/** 起動の件。作業ログの区切りで、見出しになる。 */
type LaunchEntry = Extract<WorkLogEntry, { kind: "launch" }>;

/** 起動の件を除いた件。起動の区切りの中に並ぶ。 */
export type SectionEntry = Exclude<WorkLogEntry, { kind: "launch" }>;

/** 区切りの中の1件。`index` は、作業ログの件の中の位置。 */
export type SectionMember = {
  readonly entry: SectionEntry;
  readonly index: number;
};

/** 起動の件から次の起動の件の前までの区切り。 */
export type LogSection = {
  readonly launch: LaunchEntry;
  /** 起動の件の、作業ログの件の中の位置。 */
  readonly index: number;
  readonly members: readonly SectionMember[];
};

/** 作業ログを、起動で区切ったもの。`head` は、最初の起動より前の件で、区切りに入れずに並べる。 */
export type LogBlocks = {
  readonly head: readonly SectionMember[];
  readonly sections: readonly LogSection[];
};

/**
 * 作業ログの件を、起動で区切る。
 *
 * 起動の件から、次の起動の件の前までが、1つの区切りになる。最初の起動より前の件(古い出力や切れた出力にだけ現れる)は、`head` に残す。
 * 後ろに件が足されても、前の区切りの鍵(起動の件の `id`)は変わらない。
 *
 * @param entries 作業ログの件。ファイルの順。
 * @returns 区切りの前の件と、区切りの並び。
 */
export function logBlocksOf(entries: readonly WorkLogEntry[]): LogBlocks {
  const head: SectionMember[] = [];
  const sections: {
    launch: LaunchEntry;
    index: number;
    members: SectionMember[];
  }[] = [];
  entries.forEach((entry, index) => {
    if (entry.kind === "launch") {
      sections.push({ launch: entry, index, members: [] });
      return;
    }
    (sections.at(-1)?.members ?? head).push({ entry, index });
  });
  return { head, sections };
}

/**
 * 区切りの見出しに書く名前。起動した時点の実行の段階を、状況のタブと同じ言葉で書く。
 *
 * 調査とレビューの項目は、状況のタブと同じく、実装の段階を「調査」「レビュー」と書く(`phaseText`)。
 * 直しは、何回目かを書かない(直しの回数は、起動の印に持たない)。
 * 依頼の中身への答えを書く起動は、段階ではなく「回答」と書く。答えの種類の「回答」(`REPLY_KIND_LABELS`)と同じ言葉である。
 * PR を作る前に、新しいセッションでレビューさせる起動は、「PR 前のレビュー」と書く。主のセッションの起動と見分けるため。
 * PR の本文の主張を、新しいセッションで記録と照らさせる起動は、「本文の確かめ」と書く。同じ理由である。
 * 設計を、新しいセッションで反証させる起動は、「設計の反証」と書く。段階は設計のままで、設計を書かせる起動と見分けるためである。
 * PR 前のレビューの指摘を、主のセッションの続きで直させる起動は、「指摘の直し」と書く。段階は PR のままで、PR の文を書かせる起動と見分けるためである。
 * 段階の名前では、何のための起動かが伝わらず、同じ名前の区切りが並んでしまうため。
 *
 * @param label 起動の名前。印を書く前の出力は null。
 * @param kind 作業項目の種別。
 * @returns 名前がなければ「起動」。
 */
export function launchLabelOf(
  label: LaunchEntry["label"],
  kind: WorkItemKind,
): string {
  if (label === null) return WORK_LOG_TEXTS.launch;
  if (label === "replying") return REPLY_KIND_LABELS.answer;
  if (label === "pre_reviewing") return WORK_LOG_TEXTS.preReviewing;
  if (label === "claim_checking") return WORK_LOG_TEXTS.claimChecking;
  if (label === "refuting_design") return WORK_LOG_TEXTS.refutingDesign;
  if (label === "fixing_findings") return WORK_LOG_TEXTS.fixingFindings;
  return label === "fixing"
    ? PHASE_LABELS.fixing
    : phaseText(label, 0, undefined, kind);
}

/** 区切りが、いま動いている起動か。進行中の実行の、最後の起動で、終了の件がまだない区切り。 */
export function isRunningSection(input: {
  readonly members: readonly SectionMember[];
  readonly running: boolean;
  readonly last: boolean;
}): boolean {
  return (
    input.running &&
    input.last &&
    !input.members.some((member) => member.entry.kind === "end")
  );
}

/** 閉じた区切りの見出しに添える印。 */
export type SectionMark = "running" | "ended_error" | "has_error";

/**
 * 閉じた区切りの見出しに添える印を決める。閉じていても、失敗と進行中を見落とさないため。
 *
 * - `ended_error`: エラーで終わった起動(終了の件が、失敗)。ほかの印は、重ねない
 * - `has_error`: 立て直せずに終わった道具のエラー(`recovered` が偽)があるか、起動のモデルの呼び出しが失敗している。数は添えない。2つが重なっても、印は1つ
 *   - 動いている起動では、道具のエラーを数えない。後の呼び出しで立て直すと印が消え、ちらつくため
 * - `running`: 進行中の実行の、最後の起動で、終了の件がまだない
 *
 * @param input `members` は区切りの件。`running` は見せている実行が進行中か。`last` は、いちばん後ろの区切りか。`failedCalls` は、この起動のモデルの呼び出しに、失敗があるか。
 * @returns 印。何もなければ空。
 */
export function sectionMarksOf(input: {
  readonly members: readonly SectionMember[];
  readonly running: boolean;
  readonly last: boolean;
  readonly failedCalls: boolean;
}): readonly SectionMark[] {
  const ends = input.members.filter((member) => member.entry.kind === "end");
  if (ends.some((member) => member.entry.kind === "end" && !member.entry.ok)) {
    return ["ended_error"];
  }
  const marks: SectionMark[] = [];
  const live = isRunningSection(input);
  if (live) marks.push("running");
  if (
    input.failedCalls ||
    (!live &&
      input.members.some(
        ({ entry }) =>
          entry.kind === "tool" &&
          entry.result?.error === true &&
          !entry.result.recovered,
      ))
  ) {
    marks.push("has_error");
  }
  return marks;
}

/** 行の上の余白の大きさ。 */
export type RowGap = "none" | "normal";

/** 件の行の、置き方。 */
export type RowLayout = {
  /** 行を描くか。正常に終わった終了は、何も描かない。 */
  readonly visible: boolean;
  /** 前に描く行との間。続く道具の行の間は詰め、文と道具の行の並びの間は広げる。 */
  readonly gap: RowGap;
  /** 前に描く行と、同じサブエージェントの中の行か。そうなら、左の線を間にも通す。 */
  readonly joined: boolean;
};

type RowRole = "note" | "prose" | "activity";

function roleOf(entry: SectionEntry): RowRole {
  switch (entry.kind) {
    case "end":
      return "note";
    case "text":
      return "prose";
    case "thinking":
    case "tool":
      return "activity";
  }
}

function isNestedEntry(entry: SectionEntry): boolean {
  return entry.kind === "text" ||
    entry.kind === "thinking" ||
    entry.kind === "tool"
    ? entry.nested
    : false;
}

function gapAfter(previous: RowRole | null, role: RowRole): RowGap {
  if (previous === null) return "none";
  if (previous === "activity" && role === "activity") return "none";
  return "normal";
}

const HIDDEN: RowLayout = { visible: false, gap: "none", joined: false };

/**
 * 区切りの中の件ごとに、行を描くかと、前の行との間を決める。
 *
 * 間は、前に描く行(描かない件を除く)との組で決まる。道具と考えの行が続くあいだは、詰めて1つの並びに見せる。
 * 文との間は、広げる。後ろに件が足されても、前の件の間は変わらない。
 *
 * @param members 区切りの中の件(`logBlocksOf`)。ファイルの順。
 * @returns 件と同じ順の、行の置き方。
 */
export function rowLayoutsOf(
  members: readonly SectionMember[],
): readonly RowLayout[] {
  let previous: SectionEntry | null = null;
  return members.map(({ entry }) => {
    if (entry.kind === "end" && entry.ok) return HIDDEN;
    const layout: RowLayout = {
      visible: true,
      gap: gapAfter(previous === null ? null : roleOf(previous), roleOf(entry)),
      joined:
        isNestedEntry(entry) && previous !== null && isNestedEntry(previous),
    };
    previous = entry;
    return layout;
  });
}

/**
 * 作業ログの文のうち、状況のタブの入力待ちのカードが、同じ文を全文で見せているものを決める。
 *
 * 作業ログは、その文を全文で繰り返さず、状況のタブへのリンクの1行に替える。
 * 次の4つが、すべて成り立つときだけ決まる。決める前に、文を整え直さず、比べ方を緩めない。
 * 作業ログが隠してよいのは、状況のタブに、一字も違わず出ている文だけだからである。
 * - カードが出ている(`stop` がある。`shownInputRequest`)
 * - 見せている実行が、その止まりで止まった実行である
 * - カードの文が残っていて、前を省いていない
 * - いちばん後ろの、入れ子でない文が、切られておらず、カードの文と同じ文字の並びである
 *
 * サーバーは、エージェントの最後の文から制御文字を除いて、止まりに残す(`toAgentMessage`)。
 * 作業ログの文は、それに加えて、見えない文字も除いている(`buildWorkLog`)。
 * 見えない文字を含む文は、食い違うので、替えずに全文を出す。
 *
 * @param input `stop` はカードが見せる止まり(出ていなければ null)。`run` は作業ログが見せている実行(なければ null)。`entries` はその作業ログの件。
 * @returns 替える文の件の鍵(`WorkLogEntry` の `id`)。替える文がなければ null。
 */
export function linkedStatementId(input: {
  readonly stop: {
    readonly id: string;
    readonly agentMessage: string | null;
    readonly agentMessageTruncated: boolean;
  } | null;
  readonly run: {
    readonly inputRequest: { readonly id: string } | null;
  } | null;
  readonly entries: readonly WorkLogEntry[];
}): string | null {
  const { stop, run, entries } = input;
  if (stop === null || stop.agentMessageTruncated) return null;
  if (stop.agentMessage === null || run?.inputRequest?.id !== stop.id) {
    return null;
  }
  const last = lastStatementOf(entries);
  if (last?.kind !== "text" || last.cut) return null;
  return last.text === stop.agentMessage ? last.id : null;
}

// いちばん後ろの、入れ子でない文の件。エージェントが最後に書いた文として、リンクの置き換え(`linkedStatementId`)と、リンクで着く先(`revealTargetOf`)が使う。
function lastStatementOf(
  entries: readonly WorkLogEntry[],
): WorkLogEntry | undefined {
  return entries.findLast((entry) => entry.kind === "text" && !entry.nested);
}

/** 実行の回のうち、作業ログの選択に使う分。 */
type LogRun = Pick<
  Run,
  | "id"
  | "attempt"
  | "result"
  | "inputRequest"
  | "requirementsRedone"
  | "designRedone"
>;

/** 作業ログのタブが見せる実行の選び方。 */
export type LogRunSelection<T extends LogRun> =
  | { readonly kind: "none" }
  | { readonly kind: "found"; readonly run: T }
  | { readonly kind: "unknown" };

/**
 * URL の問い合わせ `run` の値を読む。
 *
 * 文字列でないものと空の文字列は、指定なしとして扱う。
 *
 * @param value 問い合わせの値。
 * @returns 実行の ID。指定なしなら undefined。
 */
export function parseLogRun(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * URL の問い合わせ `at` の値を読む。
 *
 * 状況のタブの止まりの回のリンクが、最後の文に着くために付ける(`last`)。
 * ほかの値と、文字列でないものは、指定なしとして扱う。
 *
 * @param value 問い合わせの値。
 * @returns 最後の文を求めていれば `last`。指定なしなら undefined。
 */
export function parseLogAt(value: unknown): "last" | undefined {
  return value === "last" ? "last" : undefined;
}

/** リンクで着いたときに、移る先。`entryId` は見せる文の件の鍵で、移る先の文がなければ null(先頭へ移る)。`sectionId` は、その文を含む区切りの起動の件の鍵で、最初の起動より前の件と、文がないときは null。 */
export type RevealTarget = {
  readonly entryId: string | null;
  readonly sectionId: string | null;
};

/**
 * リンクで着いたときに、見えるようにする最後の文を決める。
 *
 * 最後の文は、リンクの文言(「エージェントが最後に書いた文」)に合わせて、いちばん後ろの、入れ子でない文である。
 * 実行ごとに1回だけ移る。人が後から区切りを閉じたり、スクロールしたりしても、読み直しで引き戻さないため。
 * 件が読めていないときは何もしない。読めた後の描画で、あらためて決まる。
 * 件が読めていて、文がないとき(件がない、長すぎて読めていない、道具の件だけ)は、先頭へ移る。
 * 前に見ていた位置(状況のタブの位置)のまま、ログの途中に着かないため。
 *
 * @param input `focusLast` は問い合わせ `at` が最後の文を求めているか。`loaded` は作業ログを読めているか。`revealedRunId` は、もう移った実行の ID(まだなら null)。`runId` は見せている実行の ID。`entries` は作業ログの件。
 * @returns 移る先。何もしないときは null。
 */
export function revealTargetOf(input: {
  readonly focusLast: boolean;
  readonly loaded: boolean;
  readonly revealedRunId: string | null;
  readonly runId: string;
  readonly entries: readonly WorkLogEntry[];
}): RevealTarget | null {
  const { focusLast, loaded, revealedRunId, runId, entries } = input;
  if (!focusLast || !loaded || revealedRunId === runId) return null;
  const last = lastStatementOf(entries);
  if (last === undefined) return { entryId: null, sectionId: null };
  const section = logBlocksOf(entries).sections.find((candidate) =>
    candidate.members.some((member) => member.entry.id === last.id),
  );
  return { entryId: last.id, sectionId: section?.launch.id ?? null };
}

/**
 * 作業ログを見せる実行を決める。
 *
 * 指定がなければ、いちばん新しい実行にする。指定が、この項目の実行にないときは `unknown` で、画面は「見つかりません」にする。
 *
 * @param runs 作業項目の実行。新しい順。
 * @param requested 問い合わせで指定された実行の ID。指定なしなら undefined。
 * @returns 選んだ実行。実行がなければ `none`。
 */
export function selectLogRun<T extends LogRun>(
  runs: readonly T[],
  requested: string | undefined,
): LogRunSelection<T> {
  if (requested === undefined) {
    const newest = runs[0];
    return newest === undefined
      ? { kind: "none" }
      : { kind: "found", run: newest };
  }
  const run = runs.find((candidate) => candidate.id === requested);
  return run === undefined ? { kind: "unknown" } : { kind: "found", run };
}

/** 回の選択肢。 */
export type LogRunOption = {
  readonly id: string;
  readonly label: string;
};

/**
 * 回を選ぶ欄の選択肢を、回の見出しと同じ言葉で作る(「3回目 · 失敗」)。
 *
 * @param runs 作業項目の実行。新しい順。
 * @returns 新しい順の選択肢。
 */
export function logRunOptions(runs: readonly LogRun[]): LogRunOption[] {
  return runs.map((run) => ({
    id: run.id,
    label: `${attemptText(run.attempt)} · ${runResultLabelOf(run)}`,
  }));
}

/**
 * 回を選ぶ欄を出すか。選べる回が2つ以上あるときだけ。
 *
 * @param runs 作業項目の実行。
 */
export function showsRunPicker(runs: readonly unknown[]): boolean {
  return runs.length >= 2;
}

/**
 * 閉じた行に出す、1行の見出し。最初の空でない行を、前後の空白を除いて返す。
 *
 * @param text 件の文。
 * @returns 1行の文。空の文なら空の文字列。
 */
export function previewLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "") ?? ""
  );
}

/**
 * 結果をまだ待っている道具の呼び出しの位置を決める。
 *
 * 進行中の実行の、最後の起動で、終了の件がまだ後にないときだけ、結果のない呼び出しが待っている。
 * 前の起動の呼び出しは、結果を待たずに終わっている。
 * 答えを出す道具の呼び出しは、結果が続かないことがあるので、待っているとは数えない。
 *
 * @param entries 作業ログの件。ファイルの順。
 * @param running 見せている実行が進行中か。
 * @returns 待っている呼び出しの、件の中の位置。
 */
export function pendingToolIndexes(
  entries: readonly WorkLogEntry[],
  running: boolean,
): ReadonlySet<number> {
  if (!running) return new Set();
  const lastLaunch = entries.findLastIndex((entry) => entry.kind === "launch");
  const lastEnd = entries.findLastIndex((entry) => entry.kind === "end");
  if (lastEnd > lastLaunch) return new Set();
  const pending = new Set<number>();
  entries.forEach((entry, index) => {
    if (
      index > lastLaunch &&
      entry.kind === "tool" &&
      entry.result === null &&
      entry.name !== STRUCTURED_OUTPUT_TOOL
    ) {
      pending.add(index);
    }
  });
  return pending;
}

type ToolEntry = Extract<WorkLogEntry, { kind: "tool" }>;

/** 道具の結果の見せ方。 */
export type ToolResultView =
  | { readonly kind: "pending" }
  | { readonly kind: "missing" }
  | { readonly kind: "empty"; readonly error: boolean }
  | {
      readonly kind: "text";
      /** 先頭の文。文でない中身だけの結果では、空の文字列。 */
      readonly head: string;
      /** null でなければ、真ん中を省いている。`head` の後に、省いたことを示して、続ける。 */
      readonly tail: string | null;
      /** 文でない中身を省いたか。省いたことは、箱の外に書く。 */
      readonly nonText: boolean;
      readonly error: boolean;
    };

/**
 * 道具の結果を、見せ方に決める。
 *
 * 文も、省いた文でない中身もない結果は、`empty` にする。
 *
 * @param result 件の結果。
 * @param pending 結果をまだ待っているか(`pendingToolIndexes`)。
 * @returns 結果がなければ、待っているときは `pending`、待たずに終わったときは `missing`。
 */
export function toolResultView(
  result: ToolEntry["result"],
  pending: boolean,
): ToolResultView {
  if (result === null) {
    return pending ? { kind: "pending" } : { kind: "missing" };
  }
  const hasText = result.head !== "" || (result.tail ?? "") !== "";
  if (!hasText && !result.nonText) {
    return { kind: "empty", error: result.error };
  }
  return {
    kind: "text",
    head: result.head,
    tail: result.tail,
    nonText: result.nonText,
    error: result.error,
  };
}

/**
 * 開いた道具の行に、結果の欄を出すか。
 *
 * 待っている間は出さない。答えを出す道具は、結果が続かないことがあるので、結果がないときは、欄も「結果はありません。」も出さない。
 *
 * @param kind 道具の種類。
 * @param view 結果の見せ方。
 */
export function showsResultSection(
  kind: ToolKind,
  view: ToolResultView,
): boolean {
  if (view.kind === "pending") return false;
  return !(kind === "submit" && view.kind === "missing");
}

/** 道具の行の見出しに添える印。 */
export type ToolMark = "pending" | "error" | null;

/**
 * 道具の行の見出しに添える印を決める。色だけでなく、文字でも伝える。
 *
 * @param view 結果の見せ方。
 * @returns 結果を待っていれば `pending`、エラーの結果なら `error`、ほかは null。
 */
export function toolMarkOf(view: ToolResultView): ToolMark {
  if (view.kind === "pending") return "pending";
  return (view.kind === "text" || view.kind === "empty") && view.error
    ? "error"
    : null;
}

/** ページのスクロールの位置と大きさ。 */
export type ScrollMetrics = {
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
};

/** 終わりにいるとみなす余裕(px)。1行ほど。 */
export const FOLLOW_TOLERANCE_PX = 32;

/**
 * 画面が、ページの終わりにいるか。いれば、新しい件が足されたとき、終わりに付いていく。
 *
 * ページが画面に収まるときも、終わりにいる。
 *
 * @param metrics ページのスクロールの位置と大きさ。
 */
export function shouldStickToBottom(metrics: ScrollMetrics): boolean {
  return (
    metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <=
    FOLLOW_TOLERANCE_PX
  );
}

/** 件がないときに、画面が書く1文の種類。 */
export type LogEmptyNotice = "empty" | "too_long";

/**
 * 件がないときに書く文を決める。
 *
 * 大きいために先頭を読んでおらず、1行も読めなかったときは、「まだありません」とは言わず、長くて見せられないことを書く。
 *
 * @param log 見せる作業ログの、件の数と、先頭を読んでいないか。
 * @returns 件があれば null。
 */
export function emptyNoticeOf(log: {
  readonly entryCount: number;
  readonly headCut: boolean;
}): LogEmptyNotice | null {
  if (log.entryCount > 0) return null;
  return log.headCut ? "too_long" : "empty";
}

/**
 * 先頭を読んでいないことを、上に書くか。件があるときだけ書く。件がないときは、`emptyNoticeOf` の文が伝える。
 *
 * @param log 見せる作業ログの、件の数と、先頭を読んでいないか。
 */
export function showsHeadCutNote(log: {
  readonly entryCount: number;
  readonly headCut: boolean;
}): boolean {
  return log.headCut && log.entryCount > 0;
}

/**
 * 行を開閉する状態の鍵を作る。実行をまたいで、同じ鍵にならないよう、実行の ID を前に置く。
 *
 * @param runId 見せている実行の ID。
 * @param entryId 件の鍵(`WorkLogEntry` の `id`)。
 * @returns 開いている行の集合に入れる鍵。
 */
export function logEntryKey(runId: string, entryId: string): string {
  return `${runId}:${entryId}`;
}

/**
 * 起動の区切りを開閉した状態の鍵を作る。件の鍵と、重ならない。
 *
 * 件の開閉の鍵と同じ表に入れる。区切りの鍵は、起動の件の `id`(出力のファイルの中の、起動の行の位置)で、読む範囲が動いても変わらない。
 *
 * @param runId 見せている実行の ID。
 * @param launchId 起動の件の鍵(`WorkLogEntry` の `id`)。
 * @returns 開閉の状態の表に入れる鍵。
 */
export function logSectionKey(runId: string, launchId: string): string {
  return `${runId}:section:${launchId}`;
}

/** 起動の区切りの開閉。`open` は開いている区切りの、起動の件の鍵。`record` は、初めて見せた区切りの、状態の表へ書き残す開閉(鍵は `logSectionKey`、値は開いているか)。 */
export type SectionOpen = {
  readonly open: ReadonlySet<string>;
  readonly record: ReadonlyMap<string, boolean>;
};

/**
 * 起動の区切りが開いているかを決める。
 *
 * 区切りは、初めは閉じている。例外は2つで、区切りが初めて現れた描画で決める。
 * - いま動いている起動(`sectionMarksOf` の「実行中」)は、開いて始まる。進行中の実行を、読みながら追えるように
 * - 区切りが1つだけのときは、開いて始まる。畳むものがなく、見出し1行だけでは、タブが空に見える
 *
 * 一度見せた区切りは、人が替えるまで変わらない。`record` を、状態の表へ書き残すと、
 * 起動が終わっても、実行が終わっても、区切りが足されても落ちても、開いた区切りは閉じず、閉じた区切りは開かない。
 * 開閉の状態の表に鍵があれば、その値が、そのまま開閉になる。
 * 例外は、リンクで着いて見せる区切り(`reveal`)で、表の値によらず、開く。最後の文を、着いた所で見えるようにするため。
 * 開いたことは、呼ぶ側が表へ書く。書いた後は `reveal` を渡さなくなるので、人が閉じれば、閉じたままになる。
 *
 * @param input `runId` は見せている実行の ID。`sections` は区切りの並び(`logBlocksOf`)。`running` は見せている実行が進行中か。`states` は、人が開閉した区切りと、書き残した区切りの表(鍵は `logSectionKey`)。`reveal` は、リンクで着いて開く区切りの、起動の件の鍵。なければ null。
 * @returns 開いている区切りと、まだ表にない区切りの、初めの開閉。
 */
export function sectionOpenOf(input: {
  readonly runId: string;
  readonly sections: readonly LogSection[];
  readonly running: boolean;
  readonly states: ReadonlyMap<string, boolean>;
  readonly reveal: string | null;
}): SectionOpen {
  const { runId, sections, running, states, reveal } = input;
  const open = new Set<string>();
  const record = new Map<string, boolean>();
  sections.forEach((section, position) => {
    const key = logSectionKey(runId, section.launch.id);
    const stored = states.get(key);
    const isOpen =
      section.launch.id === reveal ||
      (stored ??
        (sections.length === 1 ||
          isRunningSection({
            members: section.members,
            running,
            last: position === sections.length - 1,
          })));
    if (stored === undefined) record.set(key, isOpen);
    if (isOpen) open.add(section.launch.id);
  });
  return { open, record };
}

/**
 * 初めて見せた区切りの開閉(`SectionOpen` の `record`)を、開閉の状態の表へ足す。
 *
 * 表にある鍵は、人が替えた値かもしれないので、上書きしない。足すものがなければ、同じ表を返す。
 * 同じ表なら、状態を持つ画面は、描き直さない。
 *
 * @param current 今の開閉の状態の表。
 * @param record 足したい開閉。
 * @returns 足した新しい表。足すものがなければ `current` そのもの。
 */
export function withRecordedStates(
  current: ReadonlyMap<string, boolean>,
  record: ReadonlyMap<string, boolean>,
): ReadonlyMap<string, boolean> {
  const added = [...record].filter(([key]) => !current.has(key));
  return added.length === 0 ? current : new Map([...current, ...added]);
}

/**
 * 同じ鍵の2つの件が、描き直さなくてよいほど同じかを決める。
 *
 * 件の行に見せる中身は、足された後に変わらない。変わりうるのは、道具の結果が届くことだけなので、道具の結果だけを比べる。
 * エラーを立て直したか(`recovered`)は、後から変わるが、行には見せず、区切りの見出しの印だけが使うので、比べない。
 *
 * @param before 前に読んだ件。
 * @param after 読み直した件。
 * @returns 同じ件(鍵、種類、道具の結果が同じ)なら true。
 */
export function sameLogEntry(
  before: WorkLogEntry,
  after: WorkLogEntry,
): boolean {
  if (before === after) return true;
  if (before.id !== after.id || before.kind !== after.kind) return false;
  if (before.kind !== "tool" || after.kind !== "tool") return true;
  const a = before.result;
  const b = after.result;
  if (a === null || b === null) return a === b;
  return (
    a.head === b.head &&
    a.tail === b.tail &&
    a.error === b.error &&
    a.nonText === b.nonText
  );
}

/**
 * 作業ログを見せている実行と、いちばん後ろの件の鍵と、その実行が進行中か。
 *
 * 件が足されたかは、件の数ではなく、いちばん後ろの件の鍵で決める。
 * 読む範囲が動くと、前の件が落ちる分だけ、数が増えないことがあるため。
 */
export type LogPosition = {
  readonly runId: string | null;
  /** いちばん後ろの件の鍵(`WorkLogEntry` の `id`)。件がなければ null。 */
  readonly lastId: string | null;
  readonly running: boolean;
  /** いちばん後ろの区切りを閉じているか。閉じた区切りに足された件は見えないので、付いていかない。 */
  readonly tailCollapsed: boolean;
};

/**
 * 件が足されたとき、増えた分の終わりへ付いていくかを決める。
 *
 * 付いていくのは、同じ実行で、いちばん後ろの件が替わり、画面が終わりにいたときだけである。
 * いちばん後ろの区切りが閉じているときは、足された件が見えないので、付いていかない。
 * 実行が、前の位置で進行中だったか、今、進行中なら付いていく。
 * 実行の状態と作業ログは別々に読むので、最後の件と終了の行を足す描画では、実行がもう終わって見えることがあり、
 * 終わりまで見ていた人が、終わりを見失わないようにするため。
 * 実行を替えたときは、新しい基準を記録するだけで、動かさない。進行中だったことがない実行には付いていかない。
 * 終わりにいるかは、増えたときだけ測る。
 *
 * @param input `previous` と `next` は、描き直す前と後の位置。`metrics` は、ページのスクロールの位置と大きさを測る関数。
 * @returns 終わりへ付いていくなら true。
 */
export function shouldFollow(input: {
  readonly previous: LogPosition;
  readonly next: LogPosition;
  readonly metrics: () => ScrollMetrics;
}): boolean {
  const { previous, next } = input;
  if (previous.runId !== next.runId) return false;
  if (!previous.running && !next.running) return false;
  if (next.lastId === null || next.lastId === previous.lastId) return false;
  if (next.tailCollapsed) return false;
  return shouldStickToBottom(input.metrics());
}
