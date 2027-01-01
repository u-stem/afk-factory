import type { Run, WorkItemDetail } from "@/cli/client";
import {
  type Choice,
  type CommandSpec,
  type OptionSpec,
  type ParsedArgs,
  stringOption,
  takeOptional,
} from "@/cli/command";
import { itemNotFound } from "@/cli/commands/shared";
import {
  NO_FIELDS,
  type WaitItem,
  type WaitOccurrence,
  type WaitPullRequest,
  type WaitResult,
  type WaitRun,
} from "@/cli/commands/wait-result";
import { type Context, printJson, println } from "@/cli/context";
import { CliError, usageError, WAIT_EXIT_CODES } from "@/cli/errors";
import { excerpt, stripControl, toOneLine } from "@/cli/lib/text";
import { createItemResolver } from "@/cli/resolve";
import type {
  Factory,
  PullRequestWait,
  StartBlocker,
} from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";
import {
  type AttentionEntry,
  attentionItem,
  attentionText,
} from "@/shared/attention-text";
import { isAutomaticResolutionNotStarting } from "@/shared/pull-request-conflict-text";
import { pullRequestWaitText } from "@/shared/pull-request-wait-text";
import {
  attemptText,
  isRevisionRun,
  runResultLabelOf,
  START_BLOCKER_LABELS,
} from "@/shared/run-labels";
import { shownStatusOf } from "@/shared/shown-status";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";

/** 読み直す間隔(ミリ秒)。画面が状態を読み直す間隔と、同じ桁にする。 */
export const POLL_MS = 5_000;

/**
 * 読み直しが続けて失敗しても、待ち続ける長さ(ミリ秒)。最初に失敗した読み直しを始めたときから測る。
 * ファクトリーの更新で、サーバーが起こし直される間も、待ちを終えないため。
 * 回数でなく長さで決めるのは、読む要求が時間切れになるとき、1回ごとに長くかかるため。
 */
export const MAX_FAILING_MS = 60_000;

/**
 * サーバーが起こし直されたかもしれないときに、前に読んだ鍵を覚えておく長さ(ミリ秒)。
 * サーバーがメモリにだけ持つ記録(PR の CI の結果、衝突の印、着手しなかった理由)は、起こし直すと空になる。
 * 取り込みなどの後に、同じ鍵で戻るので、戻ったものを新しいと数えないためである。
 */
export const RESTART_GRACE_MS = 5 * 60_000;

/** `--timeout` に書ける上限(分)。1日である。 */
const MAX_TIMEOUT_MINUTES = 24 * 60;

// `--timeout` の単位ごとの長さ(ミリ秒)。単位のない数は分である。
const TIMEOUT_UNIT_MS: Readonly<Record<string, number>> = {
  "": 60_000,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
};

const TIMEOUT_OPTION = {
  type: "string",
  value: "長さ",
  numeric: true,
  description: "待つ上限（90s、9m、1.5h。数だけは分）。1日まで",
} as const satisfies OptionSpec;

/** `--for` に書ける条件。 */
const FOR_CHOICES = [
  { value: "checkable", note: "PR を確認できる" },
  { value: "pull-request", note: "PR ができた" },
] as const satisfies readonly Choice[];

type WaitCondition = (typeof FOR_CHOICES)[number]["value"];

/** 条件ごとの文。 */
const CONDITION_TEXTS = {
  checkable: {
    waiting: "を確認できるまで待っています",
    timedOut: "は、まだ確認できません",
    stalled: "待っても PR を確認できるようになりません",
  },
  "pull-request": {
    waiting: "ができるまで待っています",
    timedOut: "は、まだできていません",
    stalled: "待っても PR はできません",
  },
} as const satisfies Record<
  WaitCondition,
  {
    /** 待っている間の1行のうち、`AFK-16 の PR` の後に続ける文。 */
    readonly waiting: string;
    /** 待つ上限に達したときの文のうち、`AFK-16 の PR` の後に続ける文。 */
    readonly timedOut: string;
    /** 待っても進まないときの、理由の前置き。 */
    readonly stalled: string;
  }
>;

const FOR_OPTION = {
  type: "string",
  value: "条件",
  // 条件の意味は、例と補完に出す。ここに並べると、ヘルプの1行の幅に収まらないため。
  description: `満たすまで待つ条件（${FOR_CHOICES.map(({ value }) => value).join(" か ")}）`,
  candidates: FOR_CHOICES,
} as const satisfies OptionSpec;

/**
 * 着手できない理由と、再開できない理由が、人が解くまで解けないものか。値が増えると、型の検査が落ちる。
 *
 * 偽にするのは、タスクに人が手を付けなくても解けうるものである。待ちの間に返ると、呼ぶ側が待てないため。
 * - `extension_unavailable`: 取り込みの一時的な失敗で付く。コミットが1つもないときも付き、そのときは、人が最初のコミットを足すまで解けない。使ってはいけないときは、別の理由(`extension_denied`)になる
 * - `repository_unsynced`: 取り込みの一時的な失敗で付く。次の回に取り込み直す
 * - `setup_in_progress`、`predecessor_unmerged`: 先に進んでいる別のタスクが終われば解ける
 *
 * 使うのは、確認待ちでないタスクである。確認待ちの PR では、サーバーが、レビューを止めている同じ理由の動く側を答える(`server/domain/pull-request-wait.ts`)。
 * `cli` はサーバーの層の値を import できないので、別に持つ。食い違わないことは、テストが理由ごとに確かめる。
 */
const NEEDS_PERSON = {
  no_product: true,
  no_repository: true,
  repository_not_chosen: true,
  scheduled: false,
  missing_config: true,
  invalid_config: true,
  config_present: true,
  setup_in_progress: false,
  extension_denied: true,
  extension_unavailable: false,
  extension_invalid: true,
  investigation_backlog: true,
  predecessor_unmerged: false,
  ci_running: false,
  repository_unsynced: false,
  repository_busy: false,
  pull_request_busy: false,
  docker_busy: false,
  docker_not_ready: true,
  docker_login_missing: true,
  docker_github_login: true,
  not_found: true,
  owner_outside: true,
  no_push: true,
  archived: true,
} as const satisfies Record<StartBlocker, boolean>;

/** 比べる材料。読んだときの、タスクの状態と、最新の実行と、タスクの人の出番と、確かめられる PR である。 */
type Snapshot = {
  readonly title: string;
  readonly kind: WorkItemDetail["kind"];
  readonly status: WorkItemDetail["status"];
  readonly startBlocker: StartBlocker | null;
  /** 最新の実行。実行がなければ undefined。 */
  readonly latestRun: Run | undefined;
  /** 最新の実行の PR が、マージされずに閉じられたか。閉じたタスクをやり直して、新しい実行が始まる前も、真である。 */
  readonly pullRequestClosed: boolean;
  readonly attention: readonly AttentionEntry[];
  /** 確認待ちの PR が待っているもの。判断は、サーバーがする。待つものがないか、欄を返さない古いサーバーでは null。 */
  readonly pullRequestWait: PullRequestWait | null;
  /** PR 後のレビューのタスクの出番のうち、人が動かすまで進まないもの。 */
  readonly reviewStops: readonly AttentionEntry[];
  /** タスクの PR を確かめられるなら、その1件。判断は、サーバーがする。`--for checkable` を付けたときだけ読む。 */
  readonly checkable: CheckablePullRequest | undefined;
  /** 動いているサーバーのコミット。分からなければ null。 */
  readonly commit: string | null;
};

type CheckablePullRequest = Factory["checkablePullRequests"][number];

/** 人の出番と、確かめられる PR の鍵を覚えて、新しいものを見分ける。 */
type KnownKeys = {
  /** サーバーが起こし直されたかもしれないときに呼ぶ。今の鍵を、もう一度現れるまで、最長 `RESTART_GRACE_MS` 覚えておく。 */
  readonly hold: () => void;
  /** 読んだ鍵とサーバーのコミットを受けて、新しい鍵を返し、覚えている鍵を置き換える。コミットが変わっていれば、先に `hold` する。 */
  readonly take: (
    keys: readonly string[],
    commit: string | null,
  ) => ReadonlySet<string>;
};

// 前の回に読んだ鍵だけを覚える。消えて同じ鍵で戻ったものも、新しいものとして数えるためである。
// 起こし直しの前後だけは、`held` に残した鍵を、新しいと数えない。
function createKnownKeys(
  now: () => number,
  start: readonly string[],
  startCommit: string | null,
): KnownKeys {
  let last = new Set(start);
  let lastCommit = startCommit;
  let held = new Set<string>();
  let heldUntil = 0;
  const hold = () => {
    if (now() >= heldUntil) held.clear();
    held = new Set([...held, ...last]);
    heldUntil = now() + RESTART_GRACE_MS;
  };
  return {
    hold,
    take(keys, commit) {
      if (commit !== lastCommit) hold();
      lastCommit = commit;
      if (now() >= heldUntil) held.clear();
      const added = new Set(
        keys.filter((key) => !last.has(key) && !held.has(key)),
      );
      last = new Set(keys);
      // もう一度現れた鍵は、ふだんの扱いに戻す。
      for (const key of keys) held.delete(key);
      return added;
    },
  };
}

// `--timeout` の値を、ミリ秒にする。省けば undefined(上限なし)。
function readTimeout(args: ParsedArgs): number | undefined {
  const text = stringOption(args, "timeout");
  if (text === undefined) return undefined;
  const [, amount, unit = ""] =
    /^(\d+(?:\.\d+)?|\.\d+)([smh]?)$/.exec(text) ?? [];
  // 形が合わなければ NaN になり、下の範囲の確かめで断る。
  const ms = Number(amount) * Number(TIMEOUT_UNIT_MS[unit]);
  if (!(ms > 0 && ms <= MAX_TIMEOUT_MINUTES * 60_000)) {
    throw usageError(
      `--timeout は 0 より大きく1日（${MAX_TIMEOUT_MINUTES}分）以下の長さにしてください: ${excerpt(text)}`,
      "分の数か、単位を付けた値（90s、9m、1.5h）で書きます。",
    );
  }
  return ms;
}

// `--for` の条件を読む。付いていなければ undefined。知らない条件と、タスクを省いた指定は断る。
function readFor(
  args: ParsedArgs,
  ref: string | undefined,
): WaitCondition | undefined {
  const text = stringOption(args, "for");
  if (text === undefined) return undefined;
  const choice = FOR_CHOICES.find(({ value }) => value === text);
  if (choice === undefined) {
    throw usageError(
      `--for の条件を読めません: ${excerpt(text)}`,
      `書ける条件は ${FOR_CHOICES.map(({ value, note }) => `${value}（${note}）`).join("、")}です。`,
    );
  }
  if (ref === undefined) {
    throw usageError(
      "--for は、タスクを指して使います。",
      `例: ${COMMAND_NAME} wait 16 --for ${choice.value}`,
    );
  }
  return choice.value;
}

// 出番が、タスク `id` のものか。
function isAttentionOf(entry: AttentionEntry, id: string): boolean {
  return "workItemId" in entry && entry.workItemId === id;
}

// タスクの今を読む。消されていれば undefined。確かめられる PR は、`checkable` を待つときだけ読む。
async function read(
  context: Context,
  id: string,
  condition: WaitCondition | undefined,
): Promise<Snapshot | undefined> {
  const [detail, runs, factory] = await Promise.all([
    context.api.getWorkItem(id),
    context.api.listRuns(id),
    context.api.getFactory(),
  ]);
  if (detail === undefined || runs === undefined) return undefined;
  // 実行は、新しい順に並ぶ。
  const latestRun = runs[0];
  // 閉じた印は、PR を作った実行に付く。番号で照らさないのは、リポジトリを替えてやり直すと、別の PR が同じ番号になりうるため。
  const originRunId = latestRun?.originRunId ?? latestRun?.id;
  const reviewId = detail.review?.id;
  const { changeRequest } = detail;
  // ファクトリーが並べた衝突の解消は、頼む操作で、人が頼んだ依頼に替えられるので、止まっているとは数えない。
  const requestStopped =
    changeRequest?.wait?.actor === "person" &&
    !isAutomaticResolutionNotStarting(changeRequest);
  return {
    title: detail.title,
    kind: detail.kind,
    status: detail.status,
    startBlocker: detail.startBlocker,
    latestRun,
    pullRequestClosed: runs.some(
      (run) => run.prClosed && run.id === originRunId,
    ),
    attention: factory.attention.filter((entry) => isAttentionOf(entry, id)),
    pullRequestWait: detail.pullRequestWait ?? null,
    // 結果の確認(`review_reported`)は、修正依頼が止まっているときだけ含める。依頼が並ぶのは確認待ちのタスクだけなので、返るかは変えず、確認待ちの PR が返るときに添える出番だけを決める。指摘を渡すかをファクトリーが決めるまでの間も出るので、いつも含めると、途中で返ってしまうため。
    reviewStops: factory.attention.filter(
      (entry) =>
        reviewId !== undefined &&
        isAttentionOf(entry, reviewId) &&
        (entry.kind === "input_needed" ||
          entry.kind === "decision_needed" ||
          (entry.kind === "review_reported" && requestStopped)),
    ),
    checkable:
      condition === "checkable"
        ? // もっと古いサーバーは、この欄も返さない。確かめられる PR がないものとして待つ。
          factory.checkablePullRequests?.find(
            (entry) => entry.workItemId === id,
          )
        : undefined,
    commit: factory.version.commit,
  };
}

// 状態の名前。画面に出すものと同じである。
function statusText({
  status,
  latestRun,
}: Pick<Snapshot, "status" | "latestRun">): string {
  return STATUS_LABELS[shownStatusOf(status, latestRun)];
}

// 実行の呼び名。修正の実行は、そう呼ぶ。
function runName(run: Run): string {
  const kind = isRevisionRun(run) ? "修正の実行" : "実行";
  return `${attemptText(run.attempt)}の${kind}`;
}

// 最新の実行の変化の文。始まったか、終わり方が変わったか。
function runChangeText(before: Run | undefined, after: Run): string {
  const label = runResultLabelOf(after);
  if (before === undefined) {
    return after.result === "running"
      ? `${runName(after)}が始まりました`
      : `${runName(after)}が始まり、${label}になりました`;
  }
  return after.result === "running"
    ? `${runName(after)}が動き出しました`
    : `${runName(after)}が${label}になりました`;
}

// 最新の実行の変化。変わっていなければ undefined。
function runChange(
  before: Run | undefined,
  after: Run | undefined,
): { readonly text: string; readonly run: WaitRun } | undefined {
  if (after === undefined) return undefined;
  const same = before?.id === after.id ? before : undefined;
  if (same?.result === after.result) return undefined;
  return {
    text: runChangeText(same, after),
    run: {
      id: after.id,
      attempt: after.attempt,
      revision: isRevisionRun(after),
      from: same?.result ?? null,
      to: after.result,
    },
  };
}

/**
 * 待ち始めたときと、今とを比べて、起きたことにする。何も起きていなければ undefined。
 *
 * 起きたとみなすのは、次の3つである。
 * - タスクの状態が変わった
 * - 最新の実行が始まったか、終わり方が変わった(修正の依頼の実行と、再レビューの実行を含む)
 * - タスクに、新しい人の出番が来た(`added`。何を新しいとするかは、`createKnownKeys` が決める)
 *
 * 複数が同時に起きたときの `event` は、状態、実行、人の出番の順に選ぶ。
 * 文は、タスクの番号と、今の状態で始める。状態が変わったときは、前の状態も添える。
 * 文は、端末の制御に使える文字を除いて返す。
 */
function describeChange(
  item: WaitItem,
  before: Snapshot,
  after: Snapshot,
  added: Snapshot["attention"],
): WaitResult | undefined {
  const changed = runChange(before.latestRun, after.latestRun);
  const statusChanged = before.status !== after.status;
  const status = statusChanged
    ? `${statusText(before)} → ${statusText(after)}`
    : statusText(after);
  const message = stripControl(
    [
      `${workItemRef(item.number)} ${status}`,
      changed?.text,
      ...added.map(
        (entry) => `対応が必要: ${toOneLine(attentionText(entry).title)}`,
      ),
    ]
      .filter((part) => part !== undefined)
      .join(" · "),
  );
  const [first, ...rest] = added;
  const common = {
    ...NO_FIELDS,
    item,
    from: before.status,
    to: after.status,
  };
  const others = rest.map((attention): WaitOccurrence => ({
    event: "attention_added",
    ...common,
    attention,
  }));
  const both = { attention: first ?? null, message, others };
  if (statusChanged) {
    return {
      event: "status_changed",
      ...common,
      run: changed?.run ?? null,
      ...both,
    };
  }
  if (changed !== undefined) {
    return { event: "run_changed", ...common, run: changed.run, ...both };
  }
  if (first === undefined) return undefined;
  return {
    event: "attention_added",
    ...common,
    attention: first,
    message,
    others,
  };
}

// 着手できない理由か、再開できない理由が、人が解くまで解けないものなら、その文。
function blockerReason({ startBlocker }: Snapshot): string | undefined {
  return startBlocker !== null && NEEDS_PERSON[startBlocker]
    ? START_BLOCKER_LABELS[startBlocker]
    : undefined;
}

// サーバーが、確かめられる PR に挙げうる確認待ちか。初期設定の PR は、挙げない。
function isCheckableReview(now: Snapshot): boolean {
  return now.status === "in_review" && now.kind !== "setup";
}

// 人が動かすまで、PR を確かめられるようにならない状態なら、その理由。進みうるなら undefined。
// 利用者が止めた一時停止は、人の出番に入らないので、ここで見分ける。ほかの一時停止は、自分で再開するか、人の出番になる。
function stopReason(now: Snapshot): string | undefined {
  switch (now.status) {
    case "failed":
      return "タスクが失敗しました";
    case "canceled":
      return now.pullRequestClosed
        ? "PR が閉じられました"
        : "タスクが中止されました";
    case "done":
      return "タスクが完了しました";
    case "merge_checking":
      return "PR がマージされました";
    case "on_hold":
      return "タスクが保留になっています";
    case "paused":
      return now.latestRun?.pauseReason === "user" &&
        !now.latestRun.resumeRequested
        ? "人が一時停止にしました"
        : blockerReason(now);
    case "in_review":
      if (!isCheckableReview(now)) {
        return "初期設定の PR は、確認できるかを判定しません";
      }
      return now.pullRequestWait?.actor === "person"
        ? pullRequestWaitText(now.pullRequestWait)
        : undefined;
    case "awaiting_children":
      return "サブタスクに分けたので、このタスクは PR を作りません";
    case "reported":
      // 調査とレビューのタスクだけがなる。レビューのタスクは、指摘の修正などを待つ間、人の出番から外れるので、出番だけでは決められない。
      return "この種別のタスクは PR を作りません";
    case "todo":
    case "awaiting_input":
      return blockerReason(now);
    // 状態が増えたときに、型の検査で気づけるよう、残りを並べる。
    case "running":
      return undefined;
  }
}

// 実行の PR。まだなければ null。
function pullRequestOf(run: Run | undefined): WaitPullRequest | null {
  return run === undefined || run.prNumber === null
    ? null
    : { number: run.prNumber, repository: run.repository, url: run.prUrl };
}

// タスクの今の PR。まだないか、マージされずに閉じられていれば null。マージされた PR は返す。
// 次の状態では、PR がないとする。タスクと実行は並べて読むので、やり直しの直後に、閉じる前の実行が見えることがあるため。
function currentPullRequest(now: Snapshot): WaitPullRequest | null {
  const without =
    now.status === "todo" ||
    now.status === "on_hold" ||
    now.status === "canceled";
  return without || now.pullRequestClosed ? null : pullRequestOf(now.latestRun);
}

// 待っていた条件を満たしていれば、起きたことと、その1行。`reason` は、確かめられるようにならない理由(`stopReason`)である。
function metCondition(
  condition: WaitCondition,
  item: WaitItem,
  before: Snapshot,
  now: Snapshot,
  reason: string | undefined,
): { readonly occurrence: WaitOccurrence; readonly line: string } | undefined {
  if (condition === "pull-request") {
    // マージされた後や、修正の途中で止まっていても、PR はできているので、`reason` は見ない。
    const pullRequest = currentPullRequest(now);
    if (pullRequest === null) return undefined;
    return {
      occurrence: {
        event: "pull_request_created",
        ...NO_FIELDS,
        item,
        from: before.status,
        to: now.status,
        pullRequest,
      },
      line: createdLine(item, pullRequest),
    };
  }
  return reason === undefined &&
    now.pullRequestWait === null &&
    now.checkable !== undefined
    ? {
        occurrence: checkableOccurrence(now.checkable),
        line: checkableLine(now.checkable),
      }
    : undefined;
}

/**
 * `--for` の条件を満たすまで待つときに、返るかを、読んだ今だけから決める。待ち続けるなら undefined。
 *
 * 前との違いは見ない。呼んだときにすでに当てはまっていれば、すぐに返るためである。
 * タスクの状態を先に見るのは、マージの直後などに、続けて読んだ応答の間で、確かめられる PR が残ることがあるため。
 * 待っても進まないかと、人の出番の扱いは、どの条件でも同じである。
 *
 * `pull-request` では、PR があれば、ほかを見ずに待ち終える。
 * 確認待ちなのに PR が読めないのは、古い実行の記録が見えたときなので、次の回まで待つ。
 *
 * `checkable` の確認待ち(初期設定を除く)では、サーバーの答えだけで決める。
 * - 待っているもの(`pullRequestWait`)の動く側が人なら、理由を添えて待つのをやめる
 * - 待つものがなく、確かめられる PR に挙がっていれば、待ち終える
 * - ほかは待つ。人の出番(衝突、止めた返信など)だけでは返らず、返るときに添える
 *
 * ほかの状態では、人の出番は、作業を止めないもの(元の Issue の変化など)でも返る。出番だけが理由のときの文は、進まないとは言わない。
 */
function describeCondition(
  condition: WaitCondition,
  item: WaitItem,
  before: Snapshot,
  now: Snapshot,
): WaitResult | undefined {
  // 失敗の繰り返しは、比べた実行のタスクを指すだけで、やり直して進んでいる間も残る。タスクの失敗は、状態で分かる。
  const own = now.attention.filter(
    (entry) => entry.kind !== "repeated_failure",
  );
  const reason = stopReason(now);
  const met = metCondition(condition, item, before, now, reason);
  if (met !== undefined) {
    return {
      ...met.occurrence,
      message: [met.line, ...own.map((entry) => attentionLine(entry))].join(
        "\n",
      ),
      others: own.map((entry) => attentionOccurrence(entry)),
    };
  }
  if (condition === "pull-request" && now.status === "in_review") {
    return undefined;
  }
  const stops = [...own, ...now.reviewStops];
  if (reason === undefined && (isCheckableReview(now) || stops.length === 0)) {
    return undefined;
  }
  const [first, ...rest] = stops;
  return {
    event: "stalled",
    ...NO_FIELDS,
    item,
    from: before.status,
    to: now.status,
    attention: first ?? null,
    pullRequest: pullRequestOf(now.latestRun),
    message: stripControl(
      [
        `${workItemRef(item.number)} ${statusText(now)}`,
        reason === undefined
          ? "対応が必要なので、待つのを終了しました"
          : CONDITION_TEXTS[condition].stalled,
        reason,
        ...own.map(
          (entry) => `対応が必要: ${toOneLine(attentionText(entry).title)}`,
        ),
        ...now.reviewStops.map(
          (entry) => `対応が必要: ${attentionLine(entry)}`,
        ),
      ]
        .filter((part) => part !== undefined)
        .join(" · "),
    ),
    others: rest.map((entry) => attentionOccurrence(entry)),
  };
}

// 起きたことを、標準出力に出す。`--json` なら1つのオブジェクト、そうでなければ文を出す。
function report(context: Context, result: WaitResult): void {
  if (context.json) printJson(context, result);
  else println(context, result.message);
}

// 待ち終えずに返るときの失敗。文は、ほかの失敗と同じく標準エラーに出るので、標準出力には `--json` のときだけ書く。
function unfinished(
  context: Context,
  result: WaitResult,
  exitCode: (typeof WAIT_EXIT_CODES)[keyof typeof WAIT_EXIT_CODES],
): CliError {
  if (context.json) printJson(context, result);
  return new CliError(result.message, exitCode);
}

// 待つ上限に達したときの失敗。`waited` は、指していたタスクと状態である。なければ省く。
function timeoutFailure(
  context: Context,
  message: string,
  waited?: {
    readonly item: WaitItem;
    readonly from: WorkItemDetail["status"];
    readonly to: WorkItemDetail["status"];
  },
): CliError {
  return unfinished(
    context,
    { event: "timeout", ...NO_FIELDS, ...waited, message, others: [] },
    WAIT_EXIT_CODES.timeout,
  );
}

/**
 * 間隔を空けて読み直し、`settle` が真を返すまで待つ。待つ上限と、読み直しの失敗の扱いは、タスクを指すときと指さないときで同じである。
 *
 * 読み直しが続けて失敗しても、`MAX_FAILING_MS` の間は待ち続ける。
 */
async function poll<T>(
  context: Context,
  options: {
    readonly timeoutMs: number | undefined;
    /** 待った長さを測り始めた時刻。待ち始める前の読む要求の時間も、上限に数えるため。 */
    readonly startedAt: number;
    readonly read: () => Promise<T>;
    /** 読み直しに失敗するたびに呼ぶ。 */
    readonly failed: () => void;
    /** 読んだ今を受けて、待ち終えるなら真を返す。 */
    readonly settle: (now: T) => boolean;
    /** 待つ上限に達したときの失敗。 */
    readonly timedOut: () => CliError;
  },
): Promise<void> {
  const { timeoutMs, startedAt } = options;
  // 続けて失敗している読み直しの、最初の1回を始めた時刻。失敗していなければ undefined。
  let failingSince: number | undefined;
  for (;;) {
    const left =
      timeoutMs === undefined
        ? POLL_MS
        : timeoutMs - (context.io.clock.now() - startedAt);
    if (left <= 0) throw options.timedOut();
    await context.io.sleep(Math.min(POLL_MS, left));
    const readAt = context.io.clock.now();
    let now: T;
    try {
      now = await options.read();
      failingSince = undefined;
    } catch (error) {
      // つながらないか、答えが遅いだけなら、次の回に読み直す。
      failingSince ??= readAt;
      options.failed();
      if (context.io.clock.now() - failingSince >= MAX_FAILING_MS) {
        throw error;
      }
      continue;
    }
    if (options.settle(now)) return;
  }
}

// タスクを1つ指して、そのタスクに何か起きるまで待つ。`condition` があれば、それを満たすか、待っても進まなくなるか、人の出番があるまで待つ。確認待ちの PR では、人の出番だけでは返らない(`describeCondition`)。
async function waitItem(
  context: Context,
  ref: string,
  timeoutMs: number | undefined,
  condition: WaitCondition | undefined,
): Promise<void> {
  // 待った長さは、タスクを解く前から測る。解くのと最初の読み込みにも、読む要求が続くことがあるため。
  const startedAt = context.io.clock.now();
  // 待ち始める前の読む要求は、上限を過ぎていれば始めない。
  // 上限を超えるのを、上限の直前に始めた要求1つの時間切れまでに収めるため。
  const beforeDeadline = <T>(request: () => Promise<T>): Promise<T> => {
    if (
      timeoutMs !== undefined &&
      context.io.clock.now() - startedAt >= timeoutMs
    ) {
      throw timeoutFailure(
        context,
        "待つ上限に達しました。待ち始める前に、タスクを読み終えられませんでした。",
      );
    }
    return request();
  };
  const item = await createItemResolver({
    listWorkItems: () => beforeDeadline(() => context.api.listWorkItems()),
    listFinishedWorkItems: (query) =>
      beforeDeadline(() => context.api.listFinishedWorkItems(query)),
    getWorkItem: (id) => beforeDeadline(() => context.api.getWorkItem(id)),
  }).resolve(ref);
  const start = await beforeDeadline(() => read(context, item.id, condition));
  if (start === undefined) throw itemNotFound();
  const itemOf = (snapshot: Snapshot): WaitItem => ({
    number: item.number,
    id: item.id,
    title: snapshot.title,
  });
  // 標準出力には、起きたことだけを出す。書き換えられない端末では、待ち始めの行を残さない。
  const step = context.screen.step(
    condition === undefined
      ? `${workItemRef(item.number)} を待っています（${statusText(start)}）`
      : `${workItemRef(item.number)} の PR ${CONDITION_TEXTS[condition].waiting}（${statusText(start)}）`,
    { liveOnly: true },
  );
  // 前の回に読んだ材料。`condition` がなければ、状態と最新の実行は、変われば返るので、待ち始めと同じである。
  let last = start;
  const keys = createKnownKeys(
    () => context.io.clock.now(),
    start.attention.map((entry) => entry.key),
    start.commit,
  );
  // 新しいことが起きたか。新しいかは、覚えた鍵と比べて決める。
  const changeOf = (now: Snapshot): WaitResult | undefined => {
    const added = keys.take(
      now.attention.map((entry) => entry.key),
      now.commit,
    );
    return describeChange(
      itemOf(now),
      last,
      now,
      now.attention.filter((entry) => added.has(entry.key)),
    );
  };
  // 読んだ今を受けて、返るなら出して真を返す。
  const settleSnapshot = (now: Snapshot): boolean => {
    const result =
      condition === undefined
        ? changeOf(now)
        : describeCondition(condition, itemOf(now), last, now);
    last = now;
    if (result === undefined) return false;
    step.clear();
    if (result.event === "stalled") {
      throw unfinished(context, result, WAIT_EXIT_CODES.stalled);
    }
    report(context, result);
    return true;
  };
  try {
    if (condition !== undefined && settleSnapshot(start)) return;
    await poll(context, {
      timeoutMs,
      startedAt,
      read: () => read(context, item.id, condition),
      failed: keys.hold,
      settle: (now) => {
        if (now === undefined) {
          throw unfinished(
            context,
            {
              event: "deleted",
              ...NO_FIELDS,
              item: itemOf(last),
              from: last.status,
              message: `待っている間に ${workItemRef(item.number)} が削除されました。`,
              others: [],
            },
            WAIT_EXIT_CODES.deleted,
          );
        }
        return settleSnapshot(now);
      },
      timedOut: () =>
        timeoutFailure(
          context,
          condition === undefined
            ? `待つ上限に達しました。${workItemRef(item.number)} は${statusText(start)}のままです。`
            : `待つ上限に達しました。${workItemRef(item.number)} の PR ${CONDITION_TEXTS[condition].timedOut}（${statusText(last)}）。`,
          { item: itemOf(last), from: start.status, to: last.status },
        ),
    });
  } finally {
    step.clear();
  }
}

/**
 * 人の出番の1件を、1行にする。
 *
 * タスクの出番は、番号とタイトルと理由を出す。
 * タスクを指さない出番は、理由と本文を出す。タスクを指すかは、`afktory status` と同じく `attentionItem` で決める。
 * 端末の制御に使える文字は、除いて返す。
 */
function attentionLine(entry: AttentionEntry): string {
  const { title, body } = attentionText(entry);
  const reason = toOneLine(title);
  const item = attentionItem(entry);
  const line =
    item === undefined
      ? `${reason} · ${toOneLine(body)}`
      : `${workItemRef(item.number)} ${toOneLine(item.title)} · ${reason}`;
  return stripControl(line);
}

/**
 * 確かめられるようになった PR の1件を、1行にする。
 *
 * タスクの番号とタイトルと、PR の番号を出す。端末の制御に使える文字は、除いて返す。
 */
function checkableLine(entry: CheckablePullRequest): string {
  return stripControl(
    `${workItemRef(entry.workItemNumber)} ${toOneLine(entry.title)} · PR #${entry.prNumber} を確認できます`,
  );
}

// できた PR を、1行にする。URL がなければ省く。端末の制御に使える文字は、除いて返す。
function createdLine(item: WaitItem, pullRequest: WaitPullRequest): string {
  return stripControl(
    [
      `${workItemRef(item.number)} ${toOneLine(item.title)}`,
      `PR #${pullRequest.number} ができました`,
      pullRequest.url,
    ]
      .filter((part) => part !== null)
      .join(" · "),
  );
}

// 人の出番が指すタスク。指さない出番(`attentionItem`)なら null。
function attentionWaitItem(entry: AttentionEntry): WaitItem | null {
  const item = attentionItem(entry);
  return item !== undefined && "workItemId" in entry
    ? { number: item.number, id: entry.workItemId, title: item.title }
    : null;
}

// 人の出番の1件を、`--json` の中身にする。
function attentionOccurrence(entry: AttentionEntry): WaitOccurrence {
  return {
    event: "attention_added",
    ...NO_FIELDS,
    item: attentionWaitItem(entry),
    attention: entry,
  };
}

// 確かめられる PR の1件を、`--json` の中身にする。
function checkableOccurrence(entry: CheckablePullRequest): WaitOccurrence {
  return {
    event: "pull_request_checkable",
    ...NO_FIELDS,
    item: {
      number: entry.workItemNumber,
      id: entry.workItemId,
      title: entry.title,
    },
    pullRequest: {
      number: entry.prNumber,
      // 欄を返さない古いサーバーでは、null にする。
      repository: entry.repository ?? null,
      url: entry.prUrl ?? null,
    },
  };
}

/** タスクを指さずに待つときに、比べる1件。鍵と、返るときに出す1行と、`--json` の中身である。 */
type FactoryEvent = {
  readonly key: string;
  readonly line: () => string;
  readonly occurrence: () => WaitOccurrence;
};

// ファクトリーの状態から、比べる材料を読む。人の出番と、確かめられるようになった PR である。
// 鍵は、それぞれの中で決まり、互いに重ならない(確かめられる PR の鍵は `checkable:` で始まる)。
async function readFactoryEvents(context: Context): Promise<{
  readonly events: readonly FactoryEvent[];
  readonly commit: string | null;
}> {
  const factory = await context.api.getFactory();
  const events: readonly FactoryEvent[] = [
    ...factory.attention.map((entry) => ({
      key: entry.key,
      line: () => attentionLine(entry),
      occurrence: () => attentionOccurrence(entry),
    })),
    ...factory.checkablePullRequests.map((entry) => ({
      key: entry.key,
      line: () => checkableLine(entry),
      occurrence: () => checkableOccurrence(entry),
    })),
  ];
  return { events, commit: factory.version.commit };
}

// タスクを指さずに、ファクトリー全体に、新しい人の出番が来るか、PR を確かめられるようになるまで待つ。
async function waitFactory(
  context: Context,
  timeoutMs: number | undefined,
): Promise<void> {
  // タスクを指すときと同じく、待った長さは、最初の読み込みの前から測る。
  const startedAt = context.io.clock.now();
  const start = await readFactoryEvents(context);
  const step = context.screen.step(
    `新しく対応が必要なものと、確認できる PR を待っています（今は${start.events.length}件）`,
    { liveOnly: true },
  );
  const keys = createKnownKeys(
    () => context.io.clock.now(),
    start.events.map((entry) => entry.key),
    start.commit,
  );
  try {
    await poll(context, {
      timeoutMs,
      startedAt,
      read: () => readFactoryEvents(context),
      failed: keys.hold,
      settle: (now) => {
        const newKeys = keys.take(
          now.events.map((entry) => entry.key),
          now.commit,
        );
        const added = now.events.filter((entry) => newKeys.has(entry.key));
        const [first, ...rest] = added;
        if (first !== undefined) {
          step.clear();
          report(context, {
            ...first.occurrence(),
            message: added.map((entry) => entry.line()).join("\n"),
            others: rest.map((entry) => entry.occurrence()),
          });
          return true;
        }
        return false;
      },
      timedOut: () =>
        timeoutFailure(
          context,
          "待つ上限に達しました。新しく対応が必要になったものはありません。",
        ),
    });
  } finally {
    step.clear();
  }
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOptional(waitCommand, args.positionals);
  const timeoutMs = readTimeout(args);
  const condition = readFor(args, ref);
  if (ref === undefined) {
    await waitFactory(context, timeoutMs);
    return;
  }
  await waitItem(context, ref, timeoutMs, condition);
}

export const waitCommand: CommandSpec = {
  name: "wait",
  group: "見る",
  summary: "タスクに何か起きるか、新しく対応が必要になるまで待つ",
  positionals: [{ name: "タスク", optional: true, candidates: "item" }],
  options: {
    timeout: TIMEOUT_OPTION,
    for: FOR_OPTION,
    json: {
      type: "boolean",
      description: "起きたことを JSON の1つのオブジェクトで出力する",
    },
  },
  examples: [
    [`${COMMAND_NAME} wait 16`, "AFK-16 に何か起きるまで待つ"],
    [
      `${COMMAND_NAME} wait 16 --for checkable`,
      "PR を確認できるまで待つ。進まないか、先に対応が必要になれば終了コード 6",
    ],
    [
      `${COMMAND_NAME} wait 16 --for pull-request`,
      "PR ができるまで待つ。人が動くまでできなければ、終了コード 6",
    ],
    [
      `${COMMAND_NAME} wait`,
      "新しく対応が必要になるか、PR を確認できるまで待つ",
    ],
    [
      `${COMMAND_NAME} wait 16 --timeout 9m`,
      "9分で上限にする。上限で返ると、終了コード 3",
    ],
    [
      `${COMMAND_NAME} wait --json`,
      "起きたことを、スクリプトが読める形で受け取る",
    ],
  ],
  run,
};
