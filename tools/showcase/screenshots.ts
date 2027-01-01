/**
 * 実装した画面の画像の見本。状況のタブの回に、設計のモックアップと並べて見せる。
 *
 * 次のものを足す。
 * - 3回実行したタスク(`screened`)
 *   - 1回目は、1枚も撮れず、その後の push も失敗した
 *   - 2回目は、人が承認していないモックアップで、4枚のうち1枚を撮れず、その後の push も失敗した
 *   - 3回目は、承認したモックアップで、4枚とも撮り、PR を作った
 * - 親のモックアップと比べるサブタスク(`awaiting-children-child-2`)。タスクは `splits.ts` が足す
 * - 親を完全に削除して、モックアップがもう残っていないサブタスク(`screened-orphan`)
 *
 * 画像のファイル(`screenshot-1-wide.png` など)は、作り物の注文の画面を、1280px と 375px の幅で写した、小さい PNG である。
 * 撮影のコマンドは流さない。
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { screenshotsPath } from "@/server/application/run-paths";
import {
  screenshotFilesOf,
  type ScreenshotResult,
} from "@/server/domain/screenshots";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunScreenshotsRepository } from "@/server/infrastructure/db/sqlite-run-screenshots-repository";

import { type ShowcaseContext, stableId } from "./context";
import { prRunChanges } from "./implementation";
import { recordDrawnMockup } from "./mockups";

const STORE_WEB = "acme/store-web";

/** 3回実行した見本のタスクの題。 */
export const SCREENED_TITLE = "注文の画面に、名前での絞り込みを足す";

/** モックアップがもう残っていない見本のタスクの題。 */
export const SCREENED_ORPHAN_TITLE = "注文の詳細に、品物の一覧を出す";

const LIST_SCREEN = "注文の履歴";
const DETAIL_SCREEN = "注文の詳細";

const CAPTURED: ScreenshotResult = {
  outcome: "captured",
  reason: null,
  screens: [
    { name: LIST_SCREEN, wide: true, narrow: true },
    { name: DETAIL_SCREEN, wide: true, narrow: true },
  ],
};
const PARTIAL: ScreenshotResult = {
  outcome: "partial",
  reason: "command_failed",
  screens: [
    { name: LIST_SCREEN, wide: true, narrow: true },
    { name: DETAIL_SCREEN, wide: true, narrow: false },
  ],
};
const NOT_CAPTURED: ScreenshotResult = {
  outcome: "not_captured",
  reason: "command_failed",
  screens: null,
};
const ONE_SCREEN: ScreenshotResult = {
  outcome: "captured",
  reason: null,
  screens: [{ name: LIST_SCREEN, wide: true, narrow: true }],
};

// 撮影の記録と、記録にある画像のファイルを書く。
async function saveScreenshots(
  context: ShowcaseContext,
  input: {
    readonly runKey: string;
    readonly headSha: string;
    readonly mockupRunId: string;
    readonly mockupApproved: boolean;
    readonly agoMinutes: number;
    readonly result: ScreenshotResult;
  },
): Promise<void> {
  const runId = context.runId(input.runKey);
  createSqliteRunScreenshotsRepository(context.db).save({
    runId,
    headSha: input.headSha,
    mockupRunId: input.mockupRunId,
    mockupApproved: input.mockupApproved,
    createdAt: context.ago(input.agoMinutes),
    state: "finished",
    ...input.result,
  });
  if (input.result.screens === null) return;
  const folder = screenshotsPath({ runs: context.runsDir }, runId);
  await mkdir(folder, { recursive: true });
  for (const name of screenshotFilesOf(input.result.screens)) {
    const image = Bun.file(join(import.meta.dir, `screenshot-${name}`));
    await Bun.write(join(folder, name), image);
  }
}

// 設計を書いて止まるまでの、1回の実行を足す。実行の ID を返す。
function startDesignedRun(
  context: ShowcaseContext,
  runKey: string,
  attempt: number,
  agoMinutes: number,
): string {
  const { addRun, ago, move, runId } = context;
  addRun("screened", runKey, {
    repository: STORE_WEB,
    attempt,
    startedAgoMinutes: agoMinutes,
    result: "running",
    phase: "designing",
    costUsd: 0.6,
    pattern: "design_first",
    changes: { startSha: "a".repeat(40), defaultBranch: "main" },
  });
  move("screened", "todo", "running", {
    reason: "start",
    agoMinutes,
    runKey,
  });
  createSqliteRunDesignRepository(context.db).record({
    runId: runId(runKey),
    summary: "注文の画面の上に、名前で絞り込む欄を足す。",
    approach: "読み込んだ注文を、画面の中で絞り込む。",
    files: ["src/client/orders/order-list.tsx"],
    openQuestions: [],
    details: {
      impact: "注文の一覧の画面だけが変わる。",
      sections: [
        {
          kind: "screen",
          text: "見出しのすぐ下に欄を置く。一致する注文がなければ、「見つかりません」と出す。",
        },
      ],
    },
    costUsd: 0.5,
    activeMs: 4 * 60 * 1000,
    createdAt: ago(agoMinutes - 5),
  });
  recordDrawnMockup(context, { runKey, agoMinutes: agoMinutes - 6 });
  return runId(runKey);
}

// 止まった設計を、人が承認し、実装へ進める。
function approveDesign(
  context: ShowcaseContext,
  runKey: string,
  agoMinutes: number,
): void {
  const { ago, move, runId } = context;
  const design = createSqliteRunDesignRepository(context.db).findByRun(
    runId(runKey),
  );
  if (design === undefined) throw new Error("The design was not saved");
  move("screened", "running", "paused", {
    reason: "design_written",
    agoMinutes: agoMinutes + 4,
    runKey,
    run: {
      result: "paused",
      pauseReason: "design_review",
      pausedAt: ago(agoMinutes + 4),
    },
  });
  move("screened", "paused", "paused", {
    reason: "design_approved",
    actor: "human",
    agoMinutes,
    runKey,
    approval: { document: "design", digest: design.digest, entry: "screen" },
  });
  move("screened", "paused", "running", {
    reason: "resume",
    actor: "human",
    agoMinutes,
    runKey,
    run: { result: "running", pauseReason: null, pausedAt: null },
  });
}

// 撮影の後の push が失敗した実行を終え、人がやり直す。
function failAndRetry(
  context: ShowcaseContext,
  runKey: string,
  agoMinutes: number,
): void {
  context.move("screened", "running", "failed", {
    reason: "publish_failed",
    agoMinutes,
    runKey,
    run: {
      result: "failed",
      phase: "publishing",
      finishedAt: context.ago(agoMinutes),
      failureKind: "publish_failed",
      failureDetail: "git push exited with 1",
    },
  });
  context.move("screened", "failed", "todo", {
    reason: "retry",
    actor: "human",
    agoMinutes: agoMinutes - 5,
  });
}

async function seedScreened(context: ShowcaseContext): Promise<void> {
  context.addItem("screened", {
    title: SCREENED_TITLE,
    kind: "feature",
    description: "注文が増えて探しにくいので、名前で絞り込めるようにする。",
    product: "store",
    repository: STORE_WEB,
    pattern: "design_first",
    createdAgoMinutes: 60 * 15,
  });

  const first = startDesignedRun(context, "screened-1", 1, 60 * 14);
  approveDesign(context, "screened-1", 60 * 14 - 12);
  await saveScreenshots(context, {
    runKey: "screened-1",
    headSha: "5".repeat(40),
    mockupRunId: first,
    mockupApproved: true,
    agoMinutes: 60 * 14 - 29,
    result: NOT_CAPTURED,
  });
  failAndRetry(context, "screened-1", 60 * 14 - 30);

  const second = startDesignedRun(context, "screened-2", 2, 60 * 13);
  await saveScreenshots(context, {
    runKey: "screened-2",
    headSha: "6".repeat(40),
    mockupRunId: second,
    mockupApproved: false,
    agoMinutes: 60 * 13 - 24,
    result: PARTIAL,
  });
  failAndRetry(context, "screened-2", 60 * 13 - 25);

  const third = startDesignedRun(context, "screened-3", 3, 60 * 12);
  approveDesign(context, "screened-3", 60 * 12 - 12);
  const changes = prRunChanges({
    repository: STORE_WEB,
    number: 109,
    seed: "7",
  });
  await saveScreenshots(context, {
    runKey: "screened-3",
    headSha: changes.pushedSha,
    mockupRunId: third,
    mockupApproved: true,
    agoMinutes: 60 * 12 - 31,
    result: CAPTURED,
  });
  context.move("screened", "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 60 * 12 - 32,
    runKey: "screened-3",
    run: {
      result: "succeeded",
      phase: "publishing",
      finishedAt: context.ago(60 * 12 - 32),
      costUsd: 2.1,
      ...changes,
    },
  });
}

// 親を完全に削除したサブタスク。親の設計の実行も、見本も、もう残っていない。
async function seedOrphan(context: ShowcaseContext): Promise<void> {
  const runKey = "screened-orphan-1";
  context.addItem("screened-orphan", {
    title: SCREENED_ORPHAN_TITLE,
    kind: "feature",
    product: "store",
    repository: STORE_WEB,
    pattern: "implementation",
    createdAgoMinutes: 60 * 17,
  });
  const changes = prRunChanges({
    repository: STORE_WEB,
    number: 112,
    seed: "8",
  });
  context.addRun("screened-orphan", runKey, {
    repository: STORE_WEB,
    startedAgoMinutes: 60 * 16,
    durationMinutes: 21,
    result: "succeeded",
    costUsd: 1.7,
    pattern: "implementation",
    changes,
  });
  context.move("screened-orphan", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 16,
    runKey,
  });
  context.move("screened-orphan", "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 60 * 16 - 21,
    runKey,
  });
  await saveScreenshots(context, {
    runKey,
    headSha: changes.pushedSha,
    mockupRunId: stableId("run", "deleted-parent"),
    mockupApproved: true,
    agoMinutes: 60 * 16 - 20,
    result: ONE_SCREEN,
  });
}

/**
 * 実装した画面の画像の見本を足す。
 *
 * サブタスクの見本を使うので、`seedSplits` の後に呼ぶ。
 *
 * @param context 見本を書く道具。
 */
export async function seedScreenshots(context: ShowcaseContext): Promise<void> {
  await seedScreened(context);
  await seedOrphan(context);

  // 「画面と出力」の節を受け持つサブタスク。見本は、親の実行が持つ。
  await saveScreenshots(context, {
    runKey: "awaiting-children-child-2-1",
    headSha: "d".repeat(40),
    mockupRunId: context.runId("awaiting-children-1"),
    mockupApproved: true,
    agoMinutes: 60 * 6 - 17,
    result: ONE_SCREEN,
  });
}
