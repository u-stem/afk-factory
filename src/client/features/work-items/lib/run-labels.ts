import type {
  FailureKind,
  RunPhase,
  StartBlocker,
  WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import type { SectionId } from "@/client/features/work-items/lib/work-item-sections";

/** 実行の段階の表示名。 */
const PHASE_LABELS = {
  preparing: "準備",
  implementing: "実装",
  verifying: "検証",
  fixing: "直し",
  publishing: "PR",
} as const satisfies Record<RunPhase, string>;

/** 実行が失敗した理由の文。一覧の行と詳細に出す。 */
const FAILURE_LABELS = {
  setup_failed: "準備のコマンドが通りませんでした",
  checks_failed: "検証が通りませんでした",
  missing_trailer: "Co-Authored-By の行がないコミットが残りました",
  no_commits: "エージェントが何もコミットしませんでした",
  time_exceeded: "時間の上限に達しました",
  budget_exceeded: "金額の上限に達しました",
  extension_mismatch: "エージェントが読んだ拡張が、渡したものと違いました",
  agent_error: "エージェントが途中で止まりました",
  publish_failed: "push か PR の作成が通りませんでした",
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

/** 一覧の区切りの見出し。 */
export const SECTION_LABELS = {
  failed: "失敗",
  in_review: "確認待ち",
  running: "進行中",
  todo: "待機中",
  finished: "終わった項目",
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
 * 一覧の行の、タイトルの下に付け足すもの。
 *
 * - `progress`: 進行中の段階と、実行を始めた時刻(ISO 8601)。経った時間は、描くときに今の時刻から出す
 * - `pull_request`: 確認待ちの PR の名前と URL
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
    case "in_review":
      return run === null || run.prNumber === null || run.prUrl === null
        ? undefined
        : {
            kind: "pull_request",
            text: `PR #${run.prNumber}`,
            url: run.prUrl,
          };
    case "failed":
      return run === null || run.failureKind === null
        ? undefined
        : { kind: "text", text: FAILURE_LABELS[run.failureKind] };
    case "todo":
      return item.startBlocker === null
        ? undefined
        : { kind: "text", text: START_BLOCKER_LABELS[item.startBlocker] };
    case "done":
    case "canceled":
      return undefined;
  }
}
