import type {
  FailureKind,
  PauseReason,
  RunPhase,
  RunResult,
  StartBlocker,
  WorkItemRunSummary,
  WorkItemStatus,
  WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import {
  type CiPauseReason,
  isCiPauseReason,
} from "@/client/features/work-items/lib/ci-pause";
import type { SectionId } from "@/client/features/work-items/lib/work-item-sections";
import { formatMinutes } from "@/client/lib/duration";
import { formatResetTime } from "@/client/lib/reset-time";

/** 実行の段階の表示名。 */
export const PHASE_LABELS = {
  preparing: "準備",
  implementing: "実装",
  verifying: "検証",
  fixing: "直し",
  publishing: "PR",
} as const satisfies Record<RunPhase, string>;

/** 実行が失敗した理由の文。一覧の行と詳細に出す。 */
export const FAILURE_LABELS = {
  setup_failed: "準備のコマンドが通りませんでした",
  checks_failed: "検証が通りませんでした",
  missing_trailer: "Co-Authored-By の行がないコミットが残りました",
  no_commits: "エージェントが何もコミットしませんでした",
  time_exceeded: "時間の上限に達しました",
  budget_exceeded: "金額の上限に達しました",
  extension_mismatch: "エージェントが読んだ拡張が、渡したものと違いました",
  agent_error: "エージェントが途中で止まりました",
  leak_found: "push する変更に、秘密の値が見つかりました",
  leak_scan_failed: "秘密の値の走査ができませんでした",
  publish_failed: "push か PR の作成が通りませんでした",
  worktree_missing: "再開する作業のフォルダが見つかりませんでした",
} as const satisfies Record<FailureKind, string>;

// 一時停止の理由の文。出す場所と添えるものは pauseText が決める。
// 利用者が止めた一時停止には、文を持たない。止めた本人には、言わなくても分かるため。
const PAUSE_LABELS = {
  factory_stopped: "ファクトリーが止まりました",
  usage_limit: "利用の上限に達しました",
  ci_exposure: "CI の設定を確かめてください",
  ci_files_changed: "ワークフローの変更を確かめてください",
} as const satisfies Record<Exclude<PauseReason, "user">, string>;

/** 待機中の項目に着手できない理由と、一時停止の項目を再開できない理由の文。 */
const START_BLOCKER_LABELS = {
  no_product: "プロダクトを選んでください",
  no_repository: "プロダクトにリポジトリがありません",
  repository_not_chosen: "リポジトリを選んでください",
  missing_config: ".afk-factory/config.json がありません",
  invalid_config: ".afk-factory/config.json の形が正しくありません",
  not_found: "リポジトリが見つかりません",
  owner_outside: "リポジトリが、あなたか所属する組織の下にありません",
  no_push: "リポジトリに push できません",
  archived: "リポジトリがアーカイブされています",
  ci_exposure: "CI の設定を確かめてください",
  config_awaiting_approval: "設定の案を確かめてください",
} as const satisfies Record<StartBlocker, string>;

/** 実行の結果の表示名。詳細の実行のタブの、回の見出しに出す。 */
export const RUN_RESULT_LABELS = {
  running: "進行中",
  paused: "一時停止",
  succeeded: "成功",
  failed: "失敗",
  canceled: "中止",
} as const satisfies Record<RunResult, string>;

/** 未完了の一覧の区切りの見出し。 */
export const SECTION_LABELS = {
  failed: "失敗",
  in_review: "確認待ち",
  paused: "一時停止",
  running: "進行中",
  todo: "待機中",
  on_hold: "保留",
} as const satisfies Record<SectionId, string>;

/**
 * 実行の段階を書く。直しの段階では、何回目かを添える(`直し 1/2`)。
 *
 * @param phase 今の段階。
 * @param fixCount 直しに入った回数。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、分母を出さない(`直し 1`)。
 * @returns 書いた文字列。
 */
export function phaseText(
  phase: RunPhase,
  fixCount: number,
  fixLimit: number | undefined,
): string {
  if (phase !== "fixing") return PHASE_LABELS[phase];
  return fixLimit === undefined
    ? `${PHASE_LABELS.fixing} ${fixCount}`
    : `${PHASE_LABELS.fixing} ${fixCount}/${fixLimit}`;
}

/**
 * 実行が何回目かを書く(`1 回目`)。
 *
 * @param attempt 同じ作業項目の何回目の実行か。1 から数える。
 * @returns 書いた文字列。
 */
export function attemptText(attempt: number): string {
  return `${attempt} 回目`;
}

/**
 * ファクトリーが着手できない理由の文を決める。進まない理由の文(`stallReasonText`)に使う。
 *
 * 待機中の項目と、リポジトリを使えずに再開できない一時停止の項目に出す。
 *
 * @param item 作業項目の状態と、着手できない理由。
 * @returns 理由の文。待機中でも一時停止でもないか、理由がなければ undefined。
 */
function startBlockerText(item: {
  readonly status: WorkItemStatus;
  readonly startBlocker: StartBlocker | null;
}): string | undefined {
  return (item.status === "todo" || item.status === "paused") &&
    item.startBlocker !== null
    ? START_BLOCKER_LABELS[item.startBlocker]
    : undefined;
}

// 一時停止の理由の文を決めるのに使う、実行の項目。
type PauseFields = Pick<
  WorkItemRunSummary,
  "pauseReason" | "resumesAt" | "resumeRequested"
>;

/**
 * 一時停止の理由の文を決める。進まない理由の文(`stallReasonText`)に使う。
 *
 * 「再開」を押した後は、理由の代わりに、再開を待っていることを出す。
 * 利用者が止めた一時停止は、「再開」を押すまで文を出さない。止めた本人には、言わなくても分かるため。
 * 利用の上限のときは、解除の時刻を添える(`利用の上限に達しました · 9:05 に解除`)。
 * 「…に再開します」とは書かない。再開は自動進行の設定にもよるので、解除の時刻という事実だけを書く。
 *
 * @param run 実行の一時停止の理由、解除の時刻(ISO 8601)、「再開」を押したか。
 * @param now 今の時刻(エポックからのミリ秒)。解除の時刻が今日かどうかの判断に使う。
 * @returns 理由の文。一時停止の理由がないか、利用者が止めて「再開」をまだ押していなければ undefined。
 */
function pauseText(run: PauseFields, now: number): string | undefined {
  if (run.pauseReason === null) return undefined;
  if (run.resumeRequested) return "再開を待っています";
  if (run.pauseReason === "user") return undefined;
  const reason = PAUSE_LABELS[run.pauseReason];
  return run.resumesAt === null
    ? reason
    : `${reason} · ${formatResetTime(new Date(run.resumesAt), new Date(now))} に解除`;
}

// 一時停止した回の中に置く、続きから進むきっかけの文。「再開」を出さない理由だけ、そのきっかけを書く。
const PAUSED_RUN_HINTS = {
  ci_files_changed: "承認すると、この回の続きから進めます。",
  ci_exposure: "CI の設定を確かめ終えると、この回の続きから進めます。",
} as const satisfies Record<CiPauseReason, string>;

/**
 * 一時停止した回の中に置く、この回がどうすれば続きから進むかの文。
 *
 * CI の確かめで止めた回(`ci_files_changed`、`ci_exposure`)は「再開」を出さないので、代わりに進むきっかけを書く。
 * 「承認して進める」を押した後のように、再開を求めた後は、ほかの理由と同じく再開したときのことを書く。
 *
 * @param run 実行の一時停止の理由と、再開を求めたか。
 */
export function pausedRunHint(
  run: Pick<WorkItemRunSummary, "pauseReason" | "resumeRequested">,
): string {
  const reason = run.pauseReason;
  if (!run.resumeRequested && isCiPauseReason(reason)) {
    return PAUSED_RUN_HINTS[reason];
  }
  return "再開すると、この回の続きから進めます。";
}

/**
 * 実行の表示に、時刻とともに変わる文があるか。あれば、分の境目ごとに描き直す。
 *
 * 進行中は経った時間、解除の時刻のある一時停止は「…に解除」の日付(今日なら省く)が変わる。
 * 「再開」を押した一時停止は、時刻を出さない(`pauseText`)ので、変わる文がない。
 *
 * @param run 実行の結果、利用の上限の解除の時刻(ISO 8601)、「再開」を押したか。
 */
export function hasClockText(
  run: Pick<WorkItemRunSummary, "result" | "resumesAt" | "resumeRequested">,
): boolean {
  return (
    run.result === "running" ||
    (run.result === "paused" && run.resumesAt !== null && !run.resumeRequested)
  );
}

/** 進行中の項目の、段階の文と、経った時間を数え始める時刻。経った時間は、描くときに今の時刻から出す。 */
export type RunProgressNote = {
  readonly phase: string;
  /** 経った時間を数え始める時刻(エポックからのミリ秒)。始めた時刻に、一時停止していた時間を足したもの。 */
  readonly activeSinceMs: number;
};

/**
 * 進行中の項目の、段階と経った時間を決める。一覧の行の2行目と、詳細の「状態」の値の下に出す(`実装 · 12 分`)。
 *
 * @param item 作業項目の状態と、今の実行の要約。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、直しの分母を出さない。
 * @returns 段階の文と、経った時間を数え始める時刻。進行中でないか、実行がなければ undefined。
 */
export function progressNoteOf(
  item: Pick<WorkItemSummary, "status" | "run">,
  fixLimit: number | undefined,
): RunProgressNote | undefined {
  const { run } = item;
  if (item.status !== "running" || run === null) return undefined;
  return {
    phase: phaseText(run.phase, run.fixCount, fixLimit),
    activeSinceMs: Date.parse(run.startedAt) + run.pausedMs,
  };
}

/**
 * 項目が進まない理由の文を決める。一覧の行の2行目と、詳細の知らせの枠に出す。
 *
 * 失敗は失敗の理由、待機中は着手できない理由、一時停止は一時停止の理由である。
 * 一時停止でも、リポジトリを使えずに再開できなければ、その理由を先に出す。一時停止の理由より、進まない理由として強いため。
 * 利用者が止めた一時停止は、「再開」を押すまで理由を出さない(`pauseText`)。
 *
 * @param item 作業項目の状態、今の実行の要約、着手できない理由。
 * @param now 今の時刻(エポックからのミリ秒)。一時停止の解除の時刻を書くのに使う。
 * @returns 理由の文。失敗、一時停止、待機中のほかの状態と、理由が揃わないときは undefined。
 */
export function stallReasonText(
  item: Pick<WorkItemSummary, "status" | "run" | "startBlocker">,
  now: number,
): string | undefined {
  const { run } = item;
  switch (item.status) {
    case "failed":
      return run === null || run.failureKind === null
        ? undefined
        : FAILURE_LABELS[run.failureKind];
    case "paused": {
      const blocked = startBlockerText(item);
      if (blocked !== undefined) return blocked;
      return run === null ? undefined : pauseText(run, now);
    }
    case "todo":
      return startBlockerText(item);
    case "running":
    case "in_review":
    case "done":
    case "canceled":
    case "on_hold":
      return undefined;
  }
}

/**
 * 一覧の行の、タイトルの下に付け足すもの。
 *
 * - `progress`: 進行中の段階と、経った時間を数え始める時刻(`progressNoteOf`)
 * - `pull_request`: 確認待ちの項目の PR の名前と URL
 * - `text`: 進まない理由の文(`stallReasonText`)。利用者が止めた一時停止では、止まった段階と、それまでに動いていた時間
 */
export type RowNote =
  | ({ readonly kind: "progress" } & RunProgressNote)
  | {
      readonly kind: "pull_request";
      readonly text: string;
      readonly url: string;
    }
  | { readonly kind: "text"; readonly text: string };

/**
 * 一覧の行の、タイトルの下に付け足すものを決める。
 *
 * @param item 行の作業項目。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined。
 * @param now 今の時刻(エポックからのミリ秒)。一時停止の解除の時刻を書くのに使う。
 * @returns 付け足すもの。付け足さない状態と、付け足す材料が揃わないときは undefined。
 */
export function rowNoteOf(
  item: Pick<WorkItemSummary, "status" | "run" | "startBlocker">,
  fixLimit: number | undefined,
  now: number,
): RowNote | undefined {
  if (item.status === "running") {
    const progress = progressNoteOf(item, fixLimit);
    return progress === undefined
      ? undefined
      : { kind: "progress", ...progress };
  }
  const { run } = item;
  // 確認待ちの行にだけ、PR を付ける。戻ったときの出番が PR の確認なので、詳細を開かずに GitHub へ行ける近道にするため。
  // 完了と中止の行には付けない。完了の一覧の行は1行になる。
  if (item.status === "in_review") {
    return run === null || run.prNumber === null || run.prUrl === null
      ? undefined
      : { kind: "pull_request", text: `PR #${run.prNumber}`, url: run.prUrl };
  }
  const text = stallReasonText(item, now) ?? userPauseText(item, fixLimit);
  return text === undefined ? undefined : { kind: "text", text };
}

// 利用者が止めた一時停止の行に付け足す、止まった段階と、それまでに動いていた時間(`実装 · 8 分`)。
// 進行中の行と同じ形にし、時間は止まったときのまま動かさない。どこまで進んだかを、開かずに見られるようにするため。
// 一時停止の区切りの見出しが状態を伝えるので、止めたことは書かない。
function userPauseText(
  item: Pick<WorkItemSummary, "status" | "run">,
  fixLimit: number | undefined,
): string | undefined {
  const { run } = item;
  if (
    item.status !== "paused" ||
    run === null ||
    run.pauseReason !== "user" ||
    run.resumeRequested
  ) {
    return undefined;
  }
  return `${phaseText(run.phase, run.fixCount, fixLimit)} · ${formatMinutes(run.activeMs)}`;
}
