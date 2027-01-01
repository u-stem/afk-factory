import {
  attentionWords,
  CONTINUATION_DENIED_WORDS,
  CONTINUATION_UNPREPARED_WORDS,
  CONTINUATION_WAIT_WORDS,
  FAILURE_WORDS,
  IDLE_WORDS,
  KIND_WORDS,
  PAUSE_WORDS,
  PHASE_WORDS,
  START_BLOCKER_WORDS,
  STATUS_WORDS,
  STOP_GAVE_UP_WORDS,
  usageWindowWords,
} from "@/server/application/assistant-words";
import type { Attention } from "@/server/application/attention";
import type { GetFactory } from "@/server/application/get-factory";
import type { WorkItemDetail } from "@/server/application/get-work-item";
import type { ListedWorkItem } from "@/server/application/list-work-items";
import type { Run } from "@/server/application/ports/run-repository";
import { ASSISTANT_LIMITS } from "@/server/domain/assistant";
import { isOneOf } from "@/server/domain/is-one-of";
import { REPOSITORY_DENIALS } from "@/server/domain/repository-access";
import { isDecisionPauseReason } from "@/server/domain/run";
import { isDockerProblem } from "@/server/domain/start-blocker";
import {
  cleanUntrustedText,
  stripInvisibleCharacters,
  toSingleLine,
  truncateText,
  type UntrustedPart,
} from "@/server/domain/untrusted-text";
import type { UsageWindow } from "@/server/domain/usage-window";
import type { WorkItemStatus } from "@/server/domain/work-item";
import { workItemRef } from "@/server/domain/work-item-ref";

// アシスタントに渡す、今の状況の文を作る。どれも、渡された値だけから決まる。
// 返すのは、区切りに入れる前の部品である。題も出力も、利用者とエージェントと外の人が書いた文なので、呼ぶ側が、必ず `fenceUntrusted` で囲む。

/** 状況を作るのに読む、ファクトリーの状態。 */
export type AssistantFactory = Pick<
  Awaited<ReturnType<GetFactory>>,
  | "idleReason"
  | "holdUntilMs"
  | "inReviewCount"
  | "awaitingInputCount"
  | "gateReviewCount"
  | "attention"
> & {
  readonly settings: Pick<
    Awaited<ReturnType<GetFactory>>["settings"],
    | "autoRun"
    | "parallelRuns"
    | "reviewBacklogLimit"
    | "timeLimitMinutes"
    | "budgetUsd"
    | "usageThresholdPercent"
    | "weeklyUsageThresholdPercent"
  >;
  readonly usage: { readonly windows: readonly UsageWindow[] } | null;
};

/** 状況を作るのに読む、一覧の1件。 */
export type AssistantListedItem = Pick<
  ListedWorkItem,
  | "number"
  | "title"
  | "kind"
  | "status"
  | "startBlocker"
  | "changeRequestQueued"
  | "pullRequestConflicting"
  | "inputState"
  | "continuationWait"
  | "findingFixWait"
  | "factoryWait"
  | "stopResume"
> & {
  readonly run: Pick<
    Run,
    "phase" | "pauseReason" | "resumeRequestedAt" | "failureKind"
  > | null;
};

/** 状況を作るのに読む、タスクの詳細。 */
export type AssistantWorkItem = Pick<
  WorkItemDetail,
  | "number"
  | "title"
  | "kind"
  | "status"
  | "description"
  | "startAfter"
  | "startBlocker"
  | "effectiveRepository"
  | "pullRequestConflicting"
  | "factoryWait"
  | "findingFixWait"
  | "continuationWait"
> & {
  readonly inputRequest: Pick<
    NonNullable<WorkItemDetail["inputRequest"]>,
    "state" | "agentMessage"
  > | null;
};

/** 状況を作るのに読む、実行。新しい順に渡す。 */
export type AssistantRun = Pick<
  Run,
  | "phase"
  | "result"
  | "pauseReason"
  | "resumeRequestedAt"
  | "failureKind"
  | "failureDetail"
  | "failedCheck"
  | "prNumber"
>;

// 1つの文を渡す長さの上限(コードポイントの数)。
const TEXT_LIMITS = {
  title: 200,
  description: 2000,
  output: 4000,
  agentMessage: 2000,
} as const;

const FACTORY_WAITS = "ファクトリーが進めるのを待っています（人の番ではない）";

// サーバーは利用者の Mac で動くので、サーバーの時間帯が、画面の時間帯と同じになる。
function timeWords(date: Date): string {
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日 ${date.getHours()}:${minutes}`;
}

function titleWords(item: {
  readonly number: number;
  readonly title: string;
}): string {
  return `${workItemRef(item.number)}「${toSingleLine(item.title, TEXT_LIMITS.title)}」`;
}

function usageWords(
  usage: AssistantFactory["usage"],
  now: Date,
): readonly string[] {
  if (usage === null) return ["- 利用の枠の使用率: まだ分かりません"];
  return usage.windows.map((window) => {
    // 解けた枠は、使っていないとみなす(`blockingUsageWindow` と同じ)。
    const live = window.resetsAt.getTime() > now.getTime();
    const percent = live ? Math.round(window.utilization * 100) : 0;
    const reset = live ? `（${timeWords(window.resetsAt)} に解除）` : "";
    return `- ${usageWindowWords(window.key)}の使用率: ${percent}%${reset}`;
  });
}

function attentionLine(entry: Attention): string {
  const words = attentionWords(entry);
  // 失敗の繰り返しは、比べた2回が別のタスクのことがあるので、タスクを指さない。
  return "workItemNumber" in entry && entry.kind !== "repeated_failure"
    ? `  - ${titleWords({ number: entry.workItemNumber, title: entry.title })}: ${words}`
    : `  - ${words}`;
}

// `attention` は、知らせるものだけを持つ。読んでマージするだけの PR は入らないので、書かないと、「今すること」の答えから抜ける。
const ATTENTION_TITLE =
  "- 人の出番として知らせていること（PR の確認待ちは、ここになくても人の出番である）";

/**
 * ファクトリーの全体の状況を作る。
 *
 * @param factory ファクトリーの状態。
 * @param now 今の時刻。
 */
export function factoryStatusPart(
  factory: AssistantFactory,
  now: Date,
): UntrustedPart {
  const { settings } = factory;
  const idle = factory.idleReason;
  const lines = [
    `- 今の時刻: ${timeWords(now)}`,
    `- 自動進行: ${settings.autoRun ? "有効です" : "無効です"}`,
    ...(idle === null
      ? []
      : [`- 新しい作業を始めていない理由: ${IDLE_WORDS[idle]}`]),
    ...(factory.holdUntilMs === null || idle === "held"
      ? []
      : [`- ${IDLE_WORDS.held}`]),
    `- 同時に動かす数の上限: ${settings.parallelRuns}`,
    `- 確認待ちの上限: ${settings.reviewBacklogLimit}件（今は、PR の確認待ち${factory.inReviewCount}件、入力待ち${factory.awaitingInputCount}件、要件と設計の確認待ち${factory.gateReviewCount}件）`,
    `- 1回の実行の上限: ${settings.timeLimitMinutes}分、${settings.budgetUsd}ドル`,
    `- 新しく着手しない使用率: 5時間の枠は${settings.usageThresholdPercent}%、週の枠は${settings.weeklyUsageThresholdPercent}%`,
    ...usageWords(factory.usage, now),
    ...(factory.attention.length === 0
      ? [`${ATTENTION_TITLE}: ありません`]
      : [`${ATTENTION_TITLE}:`, ...factory.attention.map(attentionLine)]),
  ];
  return { label: "factory-status", text: lines.join("\n") };
}

// 状態の呼び名。画面と同じく、人の判断を待つ一時停止は、確認待ちと呼ぶ(`src/shared/shown-status.ts` の `shownStatusOf`)。
function statusWords(
  status: WorkItemStatus,
  run: Pick<Run, "pauseReason"> | null | undefined,
): string {
  const confirming =
    status === "paused" && isDecisionPauseReason(run?.pauseReason ?? null);
  return STATUS_WORDS[confirming ? "in_review" : status];
}

// 人が確かめ終えて、続きが始まるのを待つだけの一時停止か。理由の文は、確かめるよう言うので、この間は使わない。
function isConfirmed(
  run: Pick<Run, "pauseReason" | "resumeRequestedAt">,
): boolean {
  return (
    isDecisionPauseReason(run.pauseReason) && run.resumeRequestedAt !== null
  );
}

// 一時停止の理由。ファクトリーが自分で再開するか、しないかが決まっていれば、添える。
function pauseNotes(item: AssistantListedItem): readonly string[] {
  if (item.status !== "paused" || item.run?.pauseReason == null) return [];
  if (isConfirmed(item.run)) return [FACTORY_WAITS];
  const reason = PAUSE_WORDS[item.run.pauseReason];
  switch (item.stopResume) {
    case "will_resume":
      return [reason, "自動で再開します"];
    case "gave_up":
      return [reason, STOP_GAVE_UP_WORDS];
    case "none":
      return [reason];
  }
}

function runNotes(item: AssistantListedItem): readonly string[] {
  if (item.run === null) return [];
  if (item.status === "running") {
    return [`段階は${PHASE_WORDS[item.run.phase]}`];
  }
  return item.status === "failed" && item.run.failureKind !== null
    ? [FAILURE_WORDS[item.run.failureKind]]
    : [];
}

// 誰の番かを分ける、待ちの文。
function waitNotes(
  item: Pick<AssistantListedItem, "factoryWait" | "findingFixWait">,
): readonly string[] {
  return item.factoryWait === null && item.findingFixWait === null
    ? []
    : [FACTORY_WAITS];
}

// 入力待ちの文。リポジトリを使えないか、VM を使う準備が足りないか、ファクトリー全体の理由で続きが始まらない間は、枠のことを言わず、その理由を言う。
function inputNote(
  state: "unanswered" | "queued",
  {
    startBlocker,
    continuationWait,
  }: Pick<AssistantListedItem, "startBlocker" | "continuationWait">,
): string {
  if (state === "unanswered") return "人の答えを待っています";
  if (startBlocker !== null && isOneOf(REPOSITORY_DENIALS, startBlocker)) {
    return `答えを受け取りました。${CONTINUATION_DENIED_WORDS}`;
  }
  if (isDockerProblem(startBlocker)) {
    return `答えを受け取りました。${CONTINUATION_UNPREPARED_WORDS}`;
  }
  return continuationWait === null
    ? "答えを受け取り、実行の枠が空くのを待っています"
    : `答えを受け取りました。${CONTINUATION_WAIT_WORDS[continuationWait]}`;
}

function listedLine(item: AssistantListedItem): string {
  const notes = [
    ...(item.startBlocker === null
      ? []
      : [START_BLOCKER_WORDS[item.startBlocker]]),
    ...pauseNotes(item),
    ...runNotes(item),
    ...(item.inputState === null ? [] : [inputNote(item.inputState, item)]),
    ...(item.changeRequestQueued ? ["修正依頼が並んでいます"] : []),
    ...(item.pullRequestConflicting
      ? ["PR が既定のブランチと衝突しています"]
      : []),
    ...waitNotes(item),
  ];
  const head = `- ${titleWords(item)} ${KIND_WORDS[item.kind]}、${statusWords(item.status, item.run)}`;
  return notes.length === 0 ? head : `${head}: ${notes.join("。")}`;
}

/**
 * 終わっていないタスクの一覧を作る。
 *
 * @param items 一覧のタスク。並び順の順。
 * @returns `ASSISTANT_LIMITS.listedItems` 件までの行。超えた分は、数だけを書く。
 */
export function openWorkItemsPart(
  items: readonly AssistantListedItem[],
): UntrustedPart {
  const shown = items.slice(0, ASSISTANT_LIMITS.listedItems);
  const rest = items.length - shown.length;
  const lines = [
    ...(items.length === 0 ? ["終わっていないタスクはありません"] : []),
    ...shown.map(listedLine),
    ...(rest === 0 ? [] : [`ほか${rest}件`]),
  ];
  return { label: "open-work-items", text: lines.join("\n") };
}

const LIST_SCREEN = "タスクの一覧";

// パスの最初の部分ごとの、画面の呼び名。サイドバーと画面の見出しの言葉である。
const SCREEN_WORDS: ReadonlyMap<string, string> = new Map([
  ["", LIST_SCREEN],
  ["attention", LIST_SCREEN],
  ["auto", LIST_SCREEN],
  ["held", LIST_SCREEN],
  ["done", LIST_SCREEN],
  ["items", "タスクの詳細"],
  ["products", "プロダクト"],
  ["stats", "統計"],
  ["proposals", "提案"],
  ["scheduled-checks", "点検"],
  ["welcome-back", "おかえり"],
  ["docs", "ドキュメント"],
  ["settings", "設定"],
]);

/**
 * 見ている画面を伝える。
 *
 * @param path 画面のパス。知らないパスは、そのまま渡さず「ほかの画面」にする。
 * @param number 見ているタスクの番号。タスクの詳細でないか、タスクがなければ undefined。
 */
export function viewPart(
  path: string,
  number: number | undefined,
): UntrustedPart {
  const screen = SCREEN_WORDS.get(path.split("/")[1] ?? "") ?? "ほかの画面";
  const item = number === undefined ? "" : `（${workItemRef(number)}）`;
  return { label: "current-screen", text: `見ている画面: ${screen}${item}` };
}

// 一時停止は、理由で呼び名が変わるので、ここに置かない(`statusWords`)。
const RESULT_WORDS: Readonly<Record<Exclude<Run["result"], "paused">, string>> =
  {
    running: "進行中",
    succeeded: "成功",
    failed: "失敗",
    canceled: "中止",
  };

// 実行が止まっている理由。見出しは、画面の呼び名にする。
function pauseLines(run: AssistantRun): readonly string[] {
  if (run.pauseReason === null) return [];
  if (isConfirmed(run)) return [`- ${FACTORY_WAITS}`];
  return [
    `- ${statusWords("paused", run)}の理由: ${PAUSE_WORDS[run.pauseReason]}`,
  ];
}

function lastRunLines(run: AssistantRun | undefined): readonly string[] {
  if (run === undefined) return ["- 実行: まだありません"];
  const result =
    run.result === "paused"
      ? statusWords("paused", run)
      : RESULT_WORDS[run.result];
  return [
    `- 最後の実行: ${result}（段階は${PHASE_WORDS[run.phase]}）`,
    ...pauseLines(run),
    ...(run.failureKind === null
      ? []
      : [`- 失敗の理由: ${FAILURE_WORDS[run.failureKind]}`]),
    ...(run.failedCheck === null
      ? []
      : [`- 通らなかった検証: ${toSingleLine(run.failedCheck, 100)}`]),
  ];
}

function pullRequestLines(
  item: AssistantWorkItem,
  runs: readonly AssistantRun[],
): readonly string[] {
  const number = runs.find((run) => run.prNumber !== null)?.prNumber;
  if (number == null) return [];
  const conflict = item.pullRequestConflicting
    ? "（既定のブランチと衝突しています）"
    : "";
  return [`- PR: #${number}${conflict}`];
}

function startLines(item: AssistantWorkItem): readonly string[] {
  return [
    ...(item.startBlocker === null
      ? []
      : [`- 始まらない理由: ${START_BLOCKER_WORDS[item.startBlocker]}`]),
    ...(item.startAfter == null
      ? []
      : [`- 開始日時: ${timeWords(item.startAfter)}`]),
  ];
}

// 切ったことを、区切りの外に書く。書かないと、一部を全文と思って「書かれていない」と答えるため。
function longPart(
  label: string,
  { text, truncated }: { readonly text: string; readonly truncated: boolean },
  kept: string,
): UntrustedPart {
  return {
    label,
    text,
    ...(truncated ? { note: `長いので、${kept}だけです。` } : {}),
  };
}

// 終わりを残して切る。失敗の原因も、エージェントの問いも、終わりに来るため。
function endPart(label: string, text: string, max: number): UntrustedPart {
  return longPart(
    label,
    truncateText(stripInvisibleCharacters(text), max, "end"),
    `終わりの${max.toLocaleString("en-US")}字`,
  );
}

/**
 * タスク1件の詳細を作る。見ているタスクに添えるときと、道具(`read_work_item`)が返すときに、同じ形で使う。
 *
 * @param item タスクの詳細。
 * @param runs タスクの実行。新しい順。
 * @returns 事実、説明の頭、最後の実行の出力の終わり、入力待ちの最後の文。ないものは含めない。切ったものには、切ったことを添える。
 */
export function workItemParts(
  item: AssistantWorkItem,
  runs: readonly AssistantRun[],
): readonly UntrustedPart[] {
  const latest = runs[0];
  const facts = [
    `- タスク: ${titleWords(item)}`,
    `- 種別: ${KIND_WORDS[item.kind]}`,
    `- 状態: ${statusWords(item.status, latest)}`,
    `- リポジトリ: ${toSingleLine(item.effectiveRepository ?? "未定", TEXT_LIMITS.title)}`,
    ...startLines(item),
    ...waitNotes(item).map((note) => `- ${note}`),
    ...lastRunLines(latest),
    ...(item.inputRequest === null
      ? []
      : [`- 入力待ち: ${inputNote(item.inputRequest.state, item)}`]),
    ...pullRequestLines(item, runs),
  ];
  const texts = [
    longPart(
      "work-item-description",
      cleanUntrustedText(item.description, TEXT_LIMITS.description),
      `頭の${TEXT_LIMITS.description.toLocaleString("en-US")}字`,
    ),
    endPart(
      "work-item-failure-output",
      latest?.failureDetail ?? "",
      TEXT_LIMITS.output,
    ),
    endPart(
      "work-item-agent-message",
      item.inputRequest?.agentMessage ?? "",
      TEXT_LIMITS.agentMessage,
    ),
  ];
  return [
    { label: "work-item", text: facts.join("\n") },
    ...texts.filter(({ text }) => text.trim() !== ""),
  ];
}
