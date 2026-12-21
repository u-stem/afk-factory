import type { Run, WorkItemDetail } from "@/cli/client";
import {
  type CommandSpec,
  type OptionSpec,
  type ParsedArgs,
  stringOption,
  takeOne,
} from "@/cli/command";
import { itemNotFound } from "@/cli/commands/shared";
import { type Context, println } from "@/cli/context";
import { CliError, usageError, WAIT_EXIT_CODES } from "@/cli/errors";
import { excerpt, stripControl, toOneLine } from "@/cli/lib/text";
import { createItemResolver } from "@/cli/resolve";
import type { Factory } from "@/shared/api-types";
import { attentionText } from "@/shared/attention-text";
import {
  attemptText,
  isRevisionRun,
  runResultLabelOf,
} from "@/shared/run-labels";
import { STATUS_LABELS } from "@/shared/work-item-labels";

/** 読み直す間隔(ミリ秒)。画面が状態を読み直す間隔と、同じ桁にする。 */
export const POLL_MS = 5_000;

/**
 * 読み直しが続けて失敗しても、待ち続ける長さ(ミリ秒)。最初に失敗した読み直しを始めたときから測る。
 * ファクトリーの更新で、サーバーが起こし直される間も、待ちを終えないため。
 * 回数でなく長さで決めるのは、読む要求が時間切れになるとき、1回ごとに長くかかるため。
 */
export const MAX_FAILING_MS = 60_000;

/** `--timeout` に書ける上限(分)。1日である。 */
const MAX_TIMEOUT_MINUTES = 24 * 60;

const TIMEOUT_OPTION = {
  type: "string",
  value: "分",
  numeric: true,
  description: `待つ上限（分）。省くと、起きるまで待つ。${MAX_TIMEOUT_MINUTES} まで`,
} as const satisfies OptionSpec;

/** 比べる材料。読んだときの、項目の状態と、最新の実行と、項目の人の出番の鍵である。 */
type Snapshot = {
  readonly status: WorkItemDetail["status"];
  /** 最新の実行。実行がなければ undefined。 */
  readonly latestRun: Run | undefined;
  readonly attention: readonly Factory["attention"][number][];
};

// `--timeout` の値を、ミリ秒にする。省けば undefined(上限なし)。
function readTimeout(args: ParsedArgs): number | undefined {
  const text = stringOption(args, "timeout");
  if (text === undefined) return undefined;
  const minutes = Number(text);
  if (
    !/^\d+(?:\.\d+)?$/.test(text) ||
    minutes <= 0 ||
    minutes > MAX_TIMEOUT_MINUTES
  ) {
    throw usageError(
      `--timeout は 0 より大きく ${MAX_TIMEOUT_MINUTES} 以下の分にしてください: ${excerpt(text)}`,
    );
  }
  return minutes * 60_000;
}

// 項目の今を読む。消されていれば undefined。
async function read(
  context: Context,
  id: string,
): Promise<Snapshot | undefined> {
  const [detail, runs, factory] = await Promise.all([
    context.api.getWorkItem(id),
    context.api.listRuns(id),
    context.api.getFactory(),
  ]);
  if (detail === undefined || runs === undefined) return undefined;
  return {
    status: detail.status,
    // 実行は、新しい順に並ぶ。
    latestRun: runs[0],
    attention: factory.attention.filter(
      (entry) => "workItemId" in entry && entry.workItemId === id,
    ),
  };
}

// 実行の呼び名。修正の実行は、そう呼ぶ。
function runName(run: Run): string {
  const kind = isRevisionRun(run) ? "修正の実行" : "実行";
  return `${attemptText(run.attempt)}の${kind}`;
}

// 最新の実行の変化。始まったか、終わり方が変わったか。
function runChange(before: Run | undefined, after: Run | undefined) {
  if (after === undefined) return undefined;
  const label = runResultLabelOf(after);
  if (before === undefined || before.id !== after.id) {
    return after.result === "running"
      ? `${runName(after)}が始まりました`
      : `${runName(after)}が始まり、${label}になりました`;
  }
  if (before.result === after.result) return undefined;
  return after.result === "running"
    ? `${runName(after)}が動き出しました`
    : `${runName(after)}が${label}になりました`;
}

/**
 * 待ち始めたときと、今とを比べて、起きたことを1行にする。何も起きていなければ undefined。
 *
 * 起きたとみなすのは、次の3つである。
 * - 項目の状態が変わった
 * - 最新の実行が始まったか、終わり方が変わった(修正の依頼の実行と、再レビューの実行を含む)
 * - 項目に、新しい人の出番が来た(前の回に読んだときからあった出番は数えない)
 *
 * 行は、項目の番号と、今の状態で始める。状態が変わったときは、前の状態も添える。
 * 端末の制御に使える文字は、除いて返す。
 */
function describeChange(
  number: number,
  before: Snapshot,
  after: Snapshot,
): string | undefined {
  const known = new Set(before.attention.map((entry) => entry.key));
  const parts = [
    runChange(before.latestRun, after.latestRun),
    ...after.attention
      .filter((entry) => !known.has(entry.key))
      .map((entry) => `人の出番: ${toOneLine(attentionText(entry).title)}`),
  ].filter((part) => part !== undefined);
  const statusChanged = before.status !== after.status;
  if (!statusChanged && parts.length === 0) return undefined;
  const status = statusChanged
    ? `${STATUS_LABELS[before.status]} → ${STATUS_LABELS[after.status]}`
    : STATUS_LABELS[after.status];
  return stripControl([`#${number} ${status}`, ...parts].join(" · "));
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(waitCommand, args.positionals);
  const timeoutMs = readTimeout(args);
  // 待った長さは、項目を解く前から測る。解くのと最初の読み込みにも、読む要求が続くことがあるため。
  const startedAt = context.io.clock.now();
  // 待ち始める前の読む要求は、上限を過ぎていれば始めない。
  // 上限を超えるのを、上限の直前に始めた要求1つの時間切れまでに収めるため。
  const beforeDeadline = <T>(request: () => Promise<T>): Promise<T> => {
    if (
      timeoutMs !== undefined &&
      context.io.clock.now() - startedAt >= timeoutMs
    ) {
      throw new CliError(
        "待つ上限に達しました。待ち始める前に、項目を読み終えられませんでした。",
        WAIT_EXIT_CODES.timeout,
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
  const start = await beforeDeadline(() => read(context, item.id));
  if (start === undefined) throw itemNotFound();
  // 標準出力には、起きたことの1行だけを出す。書き換えられない端末では、待ち始めの行を残さない。
  const step = context.screen.step(
    `#${item.number} を待っています（${STATUS_LABELS[start.status]}）`,
    { liveOnly: true },
  );
  // 前の回に読んだ材料。状態と最新の実行は、変われば返るので、待ち始めと同じである。
  // 人の出番は、消えて同じ鍵で戻ったものも、新しい出番として数えるため、毎回置き換える。
  let last = start;
  // 続けて失敗している読み直しの、最初の1回を始めた時刻。失敗していなければ undefined。
  let failingSince: number | undefined;
  try {
    for (;;) {
      const left =
        timeoutMs === undefined
          ? POLL_MS
          : timeoutMs - (context.io.clock.now() - startedAt);
      if (left <= 0) {
        throw new CliError(
          `待つ上限に達しました。#${item.number} は${STATUS_LABELS[start.status]}のままです。`,
          WAIT_EXIT_CODES.timeout,
        );
      }
      await context.io.sleep(Math.min(POLL_MS, left));
      const readAt = context.io.clock.now();
      let now: Snapshot | undefined;
      try {
        now = await read(context, item.id);
        failingSince = undefined;
      } catch (error) {
        // つながらないか、答えが遅いだけなら、次の回に読み直す。
        failingSince ??= readAt;
        if (context.io.clock.now() - failingSince >= MAX_FAILING_MS) {
          throw error;
        }
        continue;
      }
      if (now === undefined) {
        throw new CliError(
          `待っている間に #${item.number} が削除されました。`,
          WAIT_EXIT_CODES.deleted,
        );
      }
      const line = describeChange(item.number, last, now);
      if (line !== undefined) {
        step.clear();
        println(context, line);
        return;
      }
      last = now;
    }
  } finally {
    step.clear();
  }
}

export const waitCommand: CommandSpec = {
  name: "wait",
  group: "見る",
  summary: "項目の状態が変わるか、人の出番が来るまで待つ",
  positionals: [{ name: "項目", candidates: "item" }],
  options: { timeout: TIMEOUT_OPTION },
  examples: [
    ["afkctl wait 16", "#16 に何か起きるまで待つ"],
    [
      "afkctl wait 16 --timeout 9",
      "9分で上限にする。上限で返ると、終了コード 3",
    ],
  ],
  run,
};
