import type {
  FailureKind,
  RunPhase,
  RunResult,
  StartBlocker,
  WorkItemStatus,
  WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import type { SectionId } from "@/client/features/work-items/lib/work-item-sections";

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
  publish_failed: "push か PR の作成が通りませんでした",
  worktree_missing: "再開する作業のフォルダが見つかりませんでした",
  usage_limited: "利用の上限に達しました",
  interrupted: "ファクトリーが止まりました",
} as const satisfies Record<FailureKind, string>;

/** 待機中の項目に、ファクトリーが着手できない理由の文。 */
const START_BLOCKER_LABELS = {
  no_product: "プロダクトを選んでください",
  no_repository: "プロダクトにリポジトリがありません",
  repository_not_chosen: "リポジトリを選んでください",
  missing_config: ".afk-factory/config.json がありません",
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
 * 待機中の項目に、ファクトリーが着手できない理由の文を決める。一覧の行と詳細の「状態」に出す。
 *
 * @param item 作業項目の状態と、着手できない理由。
 * @returns 理由の文。待機中でないか、着手できるなら undefined。
 */
export function startBlockerText(item: {
  readonly status: WorkItemStatus;
  readonly startBlocker: StartBlocker | null;
}): string | undefined {
  return item.status === "todo" && item.startBlocker !== null
    ? START_BLOCKER_LABELS[item.startBlocker]
    : undefined;
}

/**
 * 一覧の行の、タイトルの下に付け足すもの。
 *
 * - `progress`: 進行中の段階と、実行を始めた時刻(ISO 8601)。経った時間は、描くときに今の時刻から出す
 * - `pull_request`: 確認待ちか、終わった項目の PR の名前と URL
 * - `text`: 失敗の理由か、着手できない理由の文
 */
export type RowNote =
  | {
      readonly kind: "progress";
      readonly phase: string;
      readonly startedAt: string;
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
 * @returns 付け足すもの。付け足さない状態と、付け足す材料が揃わないときは undefined。
 */
export function rowNoteOf(
  item: Pick<WorkItemSummary, "status" | "run" | "startBlocker">,
  fixLimit: number | undefined,
): RowNote | undefined {
  const { run } = item;
  switch (item.status) {
    case "running":
      return run === null
        ? undefined
        : {
            kind: "progress",
            phase: phaseText(run.phase, run.fixCount, fixLimit),
            startedAt: run.startedAt,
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
    case "paused":
      return undefined;
    case "failed":
      return run === null || run.failureKind === null
        ? undefined
        : { kind: "text", text: FAILURE_LABELS[run.failureKind] };
    case "todo": {
      const text = startBlockerText(item);
      return text === undefined ? undefined : { kind: "text", text };
    }
  }
}
