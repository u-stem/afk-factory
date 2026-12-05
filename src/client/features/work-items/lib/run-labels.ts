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
const PAUSE_LABELS = {
  user: "利用者が止めました",
  factory_stopped: "ファクトリーが止まりました",
  usage_limit: "利用の上限に達しました",
} as const satisfies Record<PauseReason, string>;

/** 待機中の項目に着手できない理由と、一時停止の項目を再開できない理由の文。 */
const START_BLOCKER_LABELS = {
  no_product: "プロダクトを選んでください",
  no_repository: "プロダクトにリポジトリがありません",
  repository_not_chosen: "リポジトリを選んでください",
  missing_config: ".afk-factory/config.json がありません",
  not_found: "リポジトリが見つかりません",
  owner_outside: "リポジトリが、あなたか所属する組織の下にありません",
  no_push: "リポジトリに push できません",
  archived: "リポジトリがアーカイブされています",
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
 * ファクトリーが着手できない理由の文を決める。一覧の行と詳細の「状態」に出す。
 *
 * 待機中の項目と、リポジトリを使えずに再開できない一時停止の項目に出す。
 *
 * @param item 作業項目の状態と、着手できない理由。
 * @returns 理由の文。待機中でも一時停止でもないか、理由がなければ undefined。
 */
export function startBlockerText(item: {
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
 * 一時停止の理由の文を決める。一覧の行、詳細の「状態」、実行のタブの回に出す。
 *
 * 「再開」を押した後は、理由の代わりに、再開を待っていることを出す。
 * 利用の上限のときは、解除の時刻を添える(`利用の上限に達しました · 9:05 に解除`)。
 * 「…に再開します」とは書かない。再開は自動進行の設定にもよるので、解除の時刻という事実だけを書く。
 *
 * @param run 実行の一時停止の理由、解除の時刻(ISO 8601)、「再開」を押したか。
 * @param now 今の時刻(エポックからのミリ秒)。解除の時刻が今日かどうかの判断に使う。
 * @returns 理由の文。一時停止の理由がなければ undefined。
 */
export function pauseText(run: PauseFields, now: number): string | undefined {
  if (run.pauseReason === null) return undefined;
  if (run.resumeRequested) return "再開を待っています";
  const reason = PAUSE_LABELS[run.pauseReason];
  return run.resumesAt === null
    ? reason
    : `${reason} · ${formatResetTime(new Date(run.resumesAt), new Date(now))} に解除`;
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

/**
 * 詳細の「状態」の値の下に添える文を決める。
 *
 * 待機中で着手できないときと、一時停止でリポジトリを使えないときはその理由、ほかの一時停止のときは一時停止の理由。
 * 項目が進まない理由を、状態のすぐ下で伝えるため。
 *
 * @param item 作業項目の状態と、着手できない理由。
 * @param run 今の実行。なければ undefined。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns 添える文。なければ undefined。
 */
export function statusNoteText(
  item: {
    readonly status: WorkItemStatus;
    readonly startBlocker: StartBlocker | null;
  },
  run: PauseFields | undefined,
  now: number,
): string | undefined {
  // 一時停止でも、リポジトリを使えずに再開できなければ、その理由を先に出す。一時停止の理由より、進まない理由として強いため。
  const blocked = startBlockerText(item);
  if (blocked !== undefined || item.status !== "paused") return blocked;
  return run === undefined ? undefined : pauseText(run, now);
}

/**
 * 一覧の行の、タイトルの下に付け足すもの。
 *
 * - `progress`: 進行中の段階と、経った時間を数え始める時刻。経った時間は、描くときに今の時刻から出す
 * - `pull_request`: 確認待ちか、終わった項目の PR の名前と URL
 * - `text`: 失敗の理由、一時停止の理由(利用者が止めたときは段階と動いていた時間を添える)、着手できない理由の文
 */
export type RowNote =
  | {
      readonly kind: "progress";
      readonly phase: string;
      /** 経った時間を数え始める時刻(エポックからのミリ秒)。始めた時刻に、一時停止していた時間を足したもの。 */
      readonly activeSinceMs: number;
    }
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
  const { run } = item;
  switch (item.status) {
    case "running":
      return run === null
        ? undefined
        : {
            kind: "progress",
            phase: phaseText(run.phase, run.fixCount, fixLimit),
            activeSinceMs: Date.parse(run.startedAt) + run.pausedMs,
          };
    // 終わった項目にも、PR を付ける。マージしたか閉じた PR を、一覧から開けるようにするため。
    case "in_review":
    case "done":
    case "canceled":
      return run === null || run.prNumber === null || run.prUrl === null
        ? undefined
        : {
            kind: "pull_request",
            text: `PR #${run.prNumber}`,
            url: run.prUrl,
          };
    case "paused": {
      const blocked = startBlockerText(item);
      if (blocked !== undefined) return { kind: "text", text: blocked };
      const text = run === null ? undefined : pauseText(run, now);
      if (run === null || text === undefined) return undefined;
      // 利用者が止めた行には、止まった段階と、それまでに動いていた時間を添える。どこまで進んだかを、開かずに見られるようにするため。
      // ほかの理由の行は、理由と解除の時刻だけにする。
      return run.pauseReason === "user" && !run.resumeRequested
        ? {
            kind: "text",
            text: `${text} · ${phaseText(run.phase, run.fixCount, fixLimit)} · ${formatMinutes(run.activeMs)}`,
          }
        : { kind: "text", text };
    }
    case "failed":
      return run === null || run.failureKind === null
        ? undefined
        : { kind: "text", text: FAILURE_LABELS[run.failureKind] };
    case "todo": {
      const text = startBlockerText(item);
      return text === undefined ? undefined : { kind: "text", text };
    }
    case "on_hold":
      return undefined;
  }
}
