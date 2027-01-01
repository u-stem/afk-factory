/**
 * 実行が止まって、人の答えを待つ(入力待ち)タスクの見本。
 *
 * 検証が通らずに止まったタスクと、変更は要らないと結論して手つかずで止まったタスクを足す。
 * 止まりは、サーバーが書くのと同じ保存先の書き込み(`parkForInput`)で足す。
 */

import { ISSUE_STOP_ITEMS } from "@tools/showcase/seed";
import {
  AWAITING_INPUT_BRIEF,
  AWAITING_INPUT_CHECK_OUTPUT_PATH,
  AWAITING_INPUT_COSTS,
  AWAITING_INPUT_QUESTION,
  awaitingInputTestPaths,
  CLOSING_STOP_COMMIT_CLOSING,
  CLOSING_STOP_QUESTION,
  NO_CHANGE_CONCLUSIONS,
  STOP_ITEMS,
  UNCHANGED_BRIEF,
} from "@tools/showcase/stop-fixtures";

import type { InputBrief } from "@/server/domain/input-brief";
import type { InputRequestFacts } from "@/server/domain/input-request";
import { toAgentMessage } from "@/server/domain/input-request";
import type { FailureKind } from "@/server/domain/run";
import { createSqliteInputRequestRepository } from "@/server/infrastructure/db/sqlite-input-request-repository";

import { type ShowcaseContext, stableId } from "./context";
import { addIssueItem } from "./issues";
import { runLogLines } from "./logs";

const STORE_API = "acme/store-api";
const SHA = (seed: string) => seed.repeat(40).slice(0, 40);

// 変えたファイルの並び。既存のテストの書き換えと、足したファイル。パスの数が上限を超えるので、「ほかN件」が出る。
const CHANGED_PATHS = [
  ...awaitingInputTestPaths(),
  AWAITING_INPUT_CHECK_OUTPUT_PATH,
];

const BASE_FACTS: InputRequestFacts = {
  failedCheck: null,
  fixCount: 0,
  fixLimit: 2,
  activeMs: 0,
  costUsd: 0,
  budgetUsd: 10,
  budgetLow: false,
  fixNotStarted: false,
  headSha: SHA("9"),
  changes: null,
  uncommitted: { paths: [], omitted: 0 },
  reviewFlags: [],
};

/** 止まるタスク1つ分の値。 */
type Stop = {
  readonly key: string;
  readonly title: string;
  readonly kind: "feature" | "bug";
  readonly description: string;
  readonly failureKind: FailureKind;
  readonly costUsd: number;
  readonly durationMinutes: number;
  readonly message: string | null;
  /** 最後の文の要点。省くと、まだ作っていない形にし、カードは全文を見せる。 */
  readonly brief?: InputBrief;
  readonly facts: Partial<InputRequestFacts>;
  readonly launches: readonly ("implement" | "fix")[];
  /** 止まった実行の、着手のコミット。手つかずで止まったときは、ブランチの先頭と同じにする。 */
  readonly startSha: string;
  /** このタスクを足す、今から遡る分。 */
  readonly agoMinutes: number;
  /** GitHub の Issue から足すタスクの、Issue。省くと、画面から足したタスクにする。 */
  readonly issue?: (typeof ISSUE_STOP_ITEMS)[keyof typeof ISSUE_STOP_ITEMS];
};

const STOPS: readonly Stop[] = [
  {
    key: "awaiting-input",
    title: STOP_ITEMS.awaitingInput.title,
    kind: "feature",
    description: STOP_ITEMS.awaitingInput.description,
    failureKind: "checks_failed",
    costUsd: AWAITING_INPUT_COSTS.implement + AWAITING_INPUT_COSTS.fix * 2,
    durationMinutes: 31,
    message: AWAITING_INPUT_QUESTION,
    brief: AWAITING_INPUT_BRIEF,
    facts: {
      failedCheck: "test",
      fixCount: 2,
      activeMs: 31 * 60 * 1000,
      costUsd: AWAITING_INPUT_COSTS.implement + AWAITING_INPUT_COSTS.fix * 2,
      changes: {
        files: 42,
        additions: 640,
        deletions: 118,
        paths: CHANGED_PATHS.slice(0, 20),
        omitted: CHANGED_PATHS.length - 20,
      },
      reviewFlags: [
        {
          reason: "テストのファイルを読めず、飛ばす書き方を確認していない",
          paths: awaitingInputTestPaths().slice(0, 20),
          omitted: 3,
        },
      ],
    },
    launches: ["implement", "fix", "fix"],
    startSha: SHA("a"),
    agoMinutes: 60 * 9,
  },
  {
    key: "checks-repeat",
    title: STOP_ITEMS.checksRepeat.title,
    kind: "feature",
    description: STOP_ITEMS.checksRepeat.description,
    failureKind: "checks_failed",
    costUsd: STOP_ITEMS.checksRepeat.costs.implement,
    durationMinutes: 24,
    message: null,
    facts: {
      failedCheck: "test",
      fixCount: 0,
      activeMs: 24 * 60 * 1000,
      costUsd: STOP_ITEMS.checksRepeat.costs.implement,
      budgetLow: true,
      fixNotStarted: true,
      changes: {
        files: 3,
        additions: 41,
        deletions: 4,
        paths: [
          "src/orders/list-orders.ts",
          "src/orders/list-orders.small.test.ts",
          "src/orders/sort.ts",
        ],
        omitted: 0,
      },
    },
    launches: ["implement"],
    startSha: SHA("a"),
    agoMinutes: 60 * 8,
  },
  {
    key: "closing-stop",
    title: STOP_ITEMS.closingStop.title,
    kind: "feature",
    description: STOP_ITEMS.closingStop.description,
    failureKind: "checks_failed",
    costUsd: AWAITING_INPUT_COSTS.implement,
    durationMinutes: 19,
    message: CLOSING_STOP_QUESTION,
    facts: {
      failedCheck: "test",
      fixCount: 1,
      activeMs: 19 * 60 * 1000,
      costUsd: AWAITING_INPUT_COSTS.implement,
      changes: {
        files: 2,
        additions: 12,
        deletions: 1,
        paths: [
          "src/orders/create-order.ts",
          "src/orders/create-order.small.test.ts",
        ],
        omitted: 0,
      },
      reviewFlags: [
        {
          reason:
            "コミットのメッセージに閉じる語があり、マージすると Issue か PR が閉じる",
          paths: CLOSING_STOP_COMMIT_CLOSING.split("\n").map(
            (line) => line.split(" ").at(-1) ?? line,
          ),
          omitted: 0,
        },
      ],
    },
    launches: ["implement", "fix"],
    startSha: SHA("a"),
    agoMinutes: 60 * 7,
  },
  {
    key: "unchanged-stop",
    title: STOP_ITEMS.unchangedStop.title,
    kind: "bug",
    description: STOP_ITEMS.unchangedStop.description,
    failureKind: "no_commits",
    costUsd: 0.6,
    durationMinutes: 5,
    message: NO_CHANGE_CONCLUSIONS[STOP_ITEMS.unchangedStop.title] ?? null,
    brief: UNCHANGED_BRIEF,
    facts: { activeMs: 5 * 60 * 1000, costUsd: 0.6, headSha: SHA("a") },
    launches: ["implement"],
    startSha: SHA("a"),
    agoMinutes: 60 * 6,
  },
  {
    key: "no-change-done",
    title: STOP_ITEMS.noChangeDone.title,
    kind: "bug",
    description: STOP_ITEMS.noChangeDone.description,
    failureKind: "no_commits",
    costUsd: 0.4,
    durationMinutes: 4,
    message: NO_CHANGE_CONCLUSIONS[STOP_ITEMS.noChangeDone.title] ?? null,
    facts: { activeMs: 4 * 60 * 1000, costUsd: 0.4, headSha: SHA("a") },
    launches: ["implement"],
    startSha: SHA("a"),
    agoMinutes: 60 * 50,
  },
  {
    key: "issue-unchanged-stop",
    title: STOP_ITEMS.issueUnchangedStop.title,
    kind: "bug",
    description: STOP_ITEMS.issueUnchangedStop.description,
    failureKind: "no_commits",
    costUsd: 0.5,
    durationMinutes: 4,
    message: NO_CHANGE_CONCLUSIONS[STOP_ITEMS.issueUnchangedStop.title] ?? null,
    facts: { activeMs: 4 * 60 * 1000, costUsd: 0.5, headSha: SHA("a") },
    launches: ["implement"],
    startSha: SHA("a"),
    agoMinutes: 60 * 5,
    issue: ISSUE_STOP_ITEMS.unchanged,
  },
  {
    key: "issue-no-change-done",
    title: STOP_ITEMS.issueNoChangeDone.title,
    kind: "bug",
    description: STOP_ITEMS.issueNoChangeDone.description,
    failureKind: "no_commits",
    costUsd: 0.4,
    durationMinutes: 4,
    message: NO_CHANGE_CONCLUSIONS[STOP_ITEMS.issueNoChangeDone.title] ?? null,
    facts: { activeMs: 4 * 60 * 1000, costUsd: 0.4, headSha: SHA("a") },
    launches: ["implement"],
    startSha: SHA("a"),
    agoMinutes: 60 * 48,
    issue: ISSUE_STOP_ITEMS.done,
  },
];

/**
 * 入力待ちのタスクを足す。
 *
 * `no-change-done` は、人が「変更不要で完了にする」を押した後の形にして、完了で終える。
 *
 * @param context 見本を書く道具。
 */
export async function seedStops(context: ShowcaseContext): Promise<void> {
  const { addItem, addRun, items, ago } = context;
  for (const stop of STOPS) {
    if (stop.issue === undefined) {
      addItem(stop.key, {
        title: stop.title,
        kind: stop.kind,
        description: stop.description,
        product: "store",
        repository: STORE_API,
        createdAgoMinutes: stop.agoMinutes + 30,
      });
    } else {
      addIssueItem(context, stop.key, stop.issue.repository, stop.issue.issue, {
        kind: stop.kind,
        product: "store",
        createdAgoMinutes: stop.agoMinutes + 30,
      });
    }
    const runKey = `${stop.key}-1`;
    addRun(stop.key, runKey, {
      repository: STORE_API,
      startedAgoMinutes: stop.agoMinutes,
      result: "running",
      phase: "verifying",
      costUsd: stop.costUsd,
      changes: { startSha: stop.startSha, defaultBranch: "main" },
    });
    context.move(stop.key, "todo", "running", {
      reason: "start",
      agoMinutes: stop.agoMinutes,
      runKey,
    });
    const message = stop.message === null ? null : toAgentMessage(stop.message);
    const stoppedAt = ago(stop.agoMinutes - stop.durationMinutes);
    const parked = items.parkForInput({
      request: {
        id: stableId("input-request", stop.key),
        workItemId: context.itemId(stop.key),
        runId: context.runId(runKey),
        failureKind: stop.failureKind,
        facts: { ...BASE_FACTS, ...stop.facts },
        agentMessage: message?.text ?? null,
        agentMessageTruncated: message?.truncated ?? false,
        askedAt: stoppedAt,
      },
      change: {
        at: stoppedAt,
        actor: "factory",
        reason: stop.failureKind,
        runId: context.runId(runKey),
        run: {
          result: "failed",
          failureKind: stop.failureKind,
          failedCheck: stop.facts.failedCheck ?? null,
          fixCount: stop.facts.fixCount ?? 0,
          finishedAt: stoppedAt,
          activeMs: stop.durationMinutes * 60 * 1000,
          costUsd: stop.costUsd,
        },
      },
    });
    if (!parked) throw new Error(`Could not park ${stop.key}`);
    if (stop.brief !== undefined) {
      createSqliteInputRequestRepository(context.db).recordBrief(
        stableId("input-request", stop.key),
        stop.brief,
      );
    }
    await context.writeRunLog(runKey, (folder) =>
      runLogLines({
        folder,
        title: stop.title,
        startedAt: ago(stop.agoMinutes),
        launches: stop.launches.map((flavor, index) => ({
          flavor,
          question:
            index === stop.launches.length - 1 ? (stop.message ?? null) : null,
        })),
      }),
    );
  }
  // 人が「変更不要で完了にする」を押した後の形。元の Issue を閉じる予定は足さない。サーバーが GitHub へ書かないため。
  for (const [key, agoMinutes] of [
    ["no-change-done", 60 * 49],
    ["issue-no-change-done", 60 * 47],
  ] as const) {
    context.move(key, "awaiting_input", "done", {
      reason: "no_change_needed",
      actor: "human",
      agoMinutes,
      runKey: `${key}-1`,
    });
  }
}
