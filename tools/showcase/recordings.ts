/**
 * 操作の録画の見本。状況のタブの回に、録画のある実行と、録れなかった実行を1つずつ見せる。
 *
 * 1回目は、録画のコマンドが失敗し、その後の push も失敗した実行である。2回目は、録画を残して PR を作った実行である。
 * 録画のファイル(`recording.webm`)は、作り物の一覧を並べ替える、2秒ほどの小さい WebM である。
 */

import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

import { recordingVideoPath } from "@/server/application/run-paths";
import { createSqliteRunRecordingRepository } from "@/server/infrastructure/db/sqlite-run-recording-repository";

import type { ShowcaseContext } from "./context";
import { prRunChanges } from "./implementation";

const STORE_WEB = "acme/store-web";

/** 録画の見本のタスクの題。 */
export const RECORDED_TITLE = "商品の一覧に、並べ替えのボタンを置く";

const VIDEO = join(import.meta.dir, "recording.webm");

/**
 * 操作の録画の見本のタスクを足す。
 *
 * @param context 見本を書く道具。
 */
export async function seedRecordings(context: ShowcaseContext): Promise<void> {
  const { addItem, addRun, move } = context;
  const recordings = createSqliteRunRecordingRepository(context.db);

  addItem("recorded", {
    title: RECORDED_TITLE,
    kind: "feature",
    description: "名前の順と価格の順を、ボタンで切り替える。",
    product: "store",
    repository: STORE_WEB,
    recording: true,
    createdAgoMinutes: 60 * 12,
  });

  addRun("recorded", "recorded-1", {
    repository: STORE_WEB,
    startedAgoMinutes: 60 * 11,
    durationMinutes: 17,
    result: "failed",
    costUsd: 1.6,
    changes: {
      failureKind: "publish_failed",
      failureDetail: "git push exited with 1",
    },
  });
  move("recorded", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 11,
    runKey: "recorded-1",
  });
  move("recorded", "running", "failed", {
    reason: "publish_failed",
    agoMinutes: 60 * 11 - 17,
    runKey: "recorded-1",
  });
  recordings.save({
    runId: context.runId("recorded-1"),
    headSha: "3".repeat(40),
    createdAt: context.ago(60 * 11 - 16),
    state: "finished",
    outcome: "not_recorded",
    reason: "command_failed",
  });

  move("recorded", "failed", "todo", {
    reason: "retry",
    actor: "human",
    agoMinutes: 60 * 10 + 5,
  });
  const changes = prRunChanges({
    repository: STORE_WEB,
    number: 108,
    seed: "4",
  });
  addRun("recorded", "recorded-2", {
    repository: STORE_WEB,
    attempt: 2,
    startedAgoMinutes: 60 * 10,
    durationMinutes: 19,
    result: "succeeded",
    costUsd: 1.8,
    changes,
  });
  move("recorded", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 10,
    runKey: "recorded-2",
  });
  move("recorded", "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 60 * 10 - 19,
    runKey: "recorded-2",
  });
  recordings.save({
    runId: context.runId("recorded-2"),
    headSha: changes.pushedSha,
    createdAt: context.ago(60 * 10 - 18),
    state: "finished",
    outcome: "recorded",
    reason: null,
  });
  const path = recordingVideoPath(
    { runs: context.runsDir },
    context.runId("recorded-2"),
  );
  await mkdir(dirname(path), { recursive: true });
  await Bun.write(path, Bun.file(VIDEO));
}
