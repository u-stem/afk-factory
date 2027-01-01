import {
  type SettingsTarget,
  settingsTarget,
  type SettingsTargetItem,
} from "@/client/features/work-items/lib/settings-link";
import type { WorkItemSummary } from "@/shared/api-types";
import {
  type ChildrenProgressField,
  childrenStalled,
} from "@/shared/children-progress-text";
import { pullRequestStateOf } from "@/shared/work-state";

/** 一覧の行の、次にすること。 */
export type NextAction = {
  readonly label: string;
  /**
   * することをする場所。
   *
   * - `github`: GitHub の PR。行の行き先と違うので、ボタンにする
   * - `settings`: プロダクトの設定の画面。これも行の行き先と違う
   * - `item`: タスクの詳細。行の行き先と同じ
   */
  readonly target:
    | { readonly kind: "github"; readonly url: string }
    | { readonly kind: "settings"; readonly settings: SettingsTarget }
    | { readonly kind: "item" };
};

/** 次にすることを決める材料。一覧の1件の一部である。 */
export type NextActionItem = SettingsTargetItem &
  Pick<
    WorkItemSummary,
    "changeRequestQueued" | "pullRequestConflicting" | "pullRequestCiFailed"
  > &
  ChildrenProgressField & {
    readonly turn?: WorkItemSummary["turn"];
    readonly briefKind?: WorkItemSummary["briefKind"];
    readonly run: Pick<
      NonNullable<WorkItemSummary["run"]>,
      "result" | "originRunId" | "prUrl" | "pauseReason"
    > | null;
  };

const ITEM = { kind: "item" } as const;

/**
 * 元の Issue が変わったときの、次にすること。ほかにすることがない行に出す。
 *
 * することは、詳細の「状況」のタブの知らせ(`IssueChangeNotice`)にある。
 */
export const ISSUE_CHANGE_ACTION: NextAction = {
  label: "変更を確認",
  target: ITEM,
};

const APPROVAL_LABELS: ReadonlyMap<string | null | undefined, string> = new Map(
  [
    ["requirements_review", "要件を確認"],
    ["design_review", "設計を確認"],
  ],
);

function inGithub(label: string, item: NextActionItem): NextAction {
  const url = item.run?.prUrl;
  return { label, target: url == null ? ITEM : { kind: "github", url } };
}

// 設定の画面で直すこと。着手待ちを始めるときと、一時停止を再開するときに要る。
function settingsActionOf(item: NextActionItem): NextAction | undefined {
  const settings = settingsTarget(item);
  return settings === null
    ? undefined
    : { label: "設定を直す", target: { kind: "settings", settings } };
}

// 設定の画面のほかで、人が直すこと。VM を使う準備は、端末でするので、詳細の理由を見せる。
const START_LABELS: ReadonlyMap<string | null | undefined, string> = new Map([
  ["no_product", "編集する"],
  ["repository_not_chosen", "編集する"],
  ["docker_not_ready", "原因を確認"],
  ["docker_login_missing", "原因を確認"],
  ["docker_github_login", "原因を確認"],
]);

// 着手待ちのタスクを、始められるようにするためにすること。
function startActionOf(item: NextActionItem): NextAction | undefined {
  const settings = settingsActionOf(item);
  if (settings !== undefined) return settings;
  const label = START_LABELS.get(item.startBlocker);
  return label === undefined ? undefined : { label, target: ITEM };
}

const STOP_LABELS: ReadonlyMap<string | null | undefined, string> = new Map([
  ["decide", "回答する"],
  ["settled", "完了を確認"],
]);

// 答える問いも、済んでいたことの確かめもない止まりと、種類の分からない止まりでは、止まった原因を見せる。
function stopActionOf({ briefKind }: NextActionItem): NextAction {
  return { label: STOP_LABELS.get(briefKind) ?? "原因を確認", target: ITEM };
}

// 衝突と失敗は、詳細から直す。ほかの PR は、GitHub で確かめる。
// 人の番なのに依頼が並んでいれば、ひとりでには始まらない。始めるためにすることは、詳細の知らせが言う。
function pullRequestActionOf(item: NextActionItem): NextAction {
  if (item.changeRequestQueued) {
    return { label: "依頼を確認", target: ITEM };
  }
  switch (pullRequestStateOf(item)?.mark) {
    case "conflict":
      return { label: "衝突を解消", target: ITEM };
    case "failed":
      return { label: "修正を依頼", target: ITEM };
    default:
      return inGithub("PR を確認", item);
  }
}

/**
 * 一覧の行の、次にすることを決める。
 *
 * @param item 行の状態を決めるタスク。レビューか監査が番を引き受けていれば、そのタスクである。
 * @returns 次にすること。人がすることがなければ undefined。
 */
export function nextActionOf(item: NextActionItem): NextAction | undefined {
  if (item.status === "todo") return startActionOf(item);
  if (childrenStalled(item)) return { label: "サブタスクを確認", target: ITEM };
  switch (item.turn) {
    case "pull_request":
      return pullRequestActionOf(item);
    case "post_merge":
      return inGithub("CI を確認", item);
    case "report":
      return { label: "結果を確認", target: ITEM };
    case "question":
      return stopActionOf(item);
    case "approval":
      return {
        label: APPROVAL_LABELS.get(item.run?.pauseReason) ?? "変更を確認",
        target: ITEM,
      };
    case "failure":
      return (
        settingsActionOf(item) ?? {
          label: item.status === "paused" ? "再開する" : "原因を確認",
          target: ITEM,
        }
      );
    case null:
    case undefined:
      return undefined;
  }
}
