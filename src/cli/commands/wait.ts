import type { Run, WorkItemDetail } from "@/cli/client";
import {
  type CommandSpec,
  type OptionSpec,
  type ParsedArgs,
  stringOption,
  takeOptional,
} from "@/cli/command";
import { itemNotFound } from "@/cli/commands/shared";
import { type Context, println } from "@/cli/context";
import { CliError, usageError, WAIT_EXIT_CODES } from "@/cli/errors";
import { excerpt, stripControl, toOneLine } from "@/cli/lib/text";
import { createItemResolver } from "@/cli/resolve";
import type { Factory } from "@/shared/api-types";
import {
  type AttentionEntry,
  attentionItem,
  attentionText,
} from "@/shared/attention-text";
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
  const [, amount, unit = ""] = /^(\d+(?:\.\d+)?)([smh]?)$/.exec(text) ?? [];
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

/**
 * 間隔を空けて読み直し、`settle` が真を返すまで待つ。待つ上限と、読み直しの失敗の扱いは、項目を指すときと指さないときで同じである。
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
      if (context.io.clock.now() - failingSince >= MAX_FAILING_MS) {
        throw error;
      }
      continue;
    }
    if (options.settle(now)) return;
  }
}

// 項目を1つ指して、その項目に何か起きるまで待つ。
async function waitItem(
  context: Context,
  ref: string,
  timeoutMs: number | undefined,
): Promise<void> {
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
  try {
    await poll(context, {
      timeoutMs,
      startedAt,
      read: () => read(context, item.id),
      settle: (now) => {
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
          return true;
        }
        last = now;
        return false;
      },
      timedOut: () =>
        new CliError(
          `待つ上限に達しました。#${item.number} は${STATUS_LABELS[start.status]}のままです。`,
          WAIT_EXIT_CODES.timeout,
        ),
    });
  } finally {
    step.clear();
  }
}

/**
 * 人の出番の1件を、1行にする。
 *
 * 項目の出番は、番号とタイトルと理由を出す。
 * 項目を指さない出番は、理由と本文を出す。項目を指すかは、`afkctl status` と同じく `attentionItem` で決める。
 * 端末の制御に使える文字は、除いて返す。
 */
function attentionLine(entry: AttentionEntry): string {
  const { title, body } = attentionText(entry);
  const reason = toOneLine(title);
  const item = attentionItem(entry);
  const line =
    item === undefined
      ? `${reason} · ${toOneLine(body)}`
      : `#${item.number} ${toOneLine(item.title)} · ${reason}`;
  return stripControl(line);
}

/**
 * 確かめられるようになった PR の1件を、1行にする。
 *
 * 項目の番号とタイトルと、PR の番号を出す。端末の制御に使える文字は、除いて返す。
 */
function checkableLine(
  entry: Factory["checkablePullRequests"][number],
): string {
  return stripControl(
    `#${entry.workItemNumber} ${toOneLine(entry.title)} · PR #${entry.prNumber} を確かめられます`,
  );
}

/** 項目を指さずに待つときに、比べる1件。鍵と、返るときに出す1行である。 */
type FactoryEvent = { readonly key: string; readonly line: () => string };

// ファクトリーの状態から、比べる材料を読む。人の出番と、確かめられるようになった PR である。
// 鍵は、それぞれの中で決まり、互いに重ならない(確かめられる PR の鍵は `checkable:` で始まる)。
async function readFactoryEvents(context: Context): Promise<FactoryEvent[]> {
  const factory = await context.api.getFactory();
  return [
    ...factory.attention.map((entry) => ({
      key: entry.key,
      line: () => attentionLine(entry),
    })),
    ...factory.checkablePullRequests.map((entry) => ({
      key: entry.key,
      line: () => checkableLine(entry),
    })),
  ];
}

// 項目を指さずに、ファクトリー全体に、新しい人の出番が来るか、PR を確かめられるようになるまで待つ。
async function waitFactory(
  context: Context,
  timeoutMs: number | undefined,
): Promise<void> {
  // 項目を指すときと同じく、待った長さは、最初の読み込みの前から測る。
  const startedAt = context.io.clock.now();
  const start = await readFactoryEvents(context);
  const step = context.screen.step(
    `新しい人の出番と、確かめられる PR を待っています（今は${start.length}件）`,
    { liveOnly: true },
  );
  // 前の回に読んだ鍵。消えて同じ鍵で戻ったものも、新しいものとして数えるため、毎回置き換える。
  let known = new Set(start.map((entry) => entry.key));
  try {
    await poll(context, {
      timeoutMs,
      startedAt,
      read: () => readFactoryEvents(context),
      settle: (now) => {
        const added = now.filter((entry) => !known.has(entry.key));
        if (added.length > 0) {
          step.clear();
          for (const entry of added) println(context, entry.line());
          return true;
        }
        known = new Set(now.map((entry) => entry.key));
        return false;
      },
      timedOut: () =>
        new CliError(
          "待つ上限に達しました。新しい人の出番は来ていません。",
          WAIT_EXIT_CODES.timeout,
        ),
    });
  } finally {
    step.clear();
  }
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOptional(waitCommand, args.positionals);
  const timeoutMs = readTimeout(args);
  if (ref === undefined) {
    await waitFactory(context, timeoutMs);
    return;
  }
  await waitItem(context, ref, timeoutMs);
}

export const waitCommand: CommandSpec = {
  name: "wait",
  group: "見る",
  summary: "項目に何か起きるか、全体に新しい出番が来るまで待つ",
  positionals: [{ name: "項目", optional: true, candidates: "item" }],
  options: { timeout: TIMEOUT_OPTION },
  examples: [
    ["afkctl wait 16", "#16 に何か起きるまで待つ"],
    ["afkctl wait", "新しい人の出番が来るか、PR を確かめられるまで待つ"],
    [
      "afkctl wait 16 --timeout 9m",
      "9分で上限にする。上限で返ると、終了コード 3",
    ],
  ],
  run,
};
