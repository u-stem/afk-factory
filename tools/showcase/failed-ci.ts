/**
 * CI が落ちたままの PR の見本。原因を分けた後に、自動では直さないと決めた形で足す。
 *
 * 記録は、サーバーと同じ保存先を通して書く。
 * 偽の gh がこの PR の様子を持たないので、サーバーの取り込みは、記録を書き換えない。
 */

import { createSqliteCiRepairStore } from "@/server/infrastructure/db/sqlite-ci-repair-store";

import { type ShowcaseContext, stableId } from "./context";

const KEY = "ci-failed";
const RUN_KEY = "ci-failed-1";
const REPOSITORY = "acme/store-web";
const PR_NUMBER = 118;
const OLD_HEAD = "e".repeat(40);
const HEAD = "f".repeat(40);

/**
 * CI が落ちた、確認待ちの項目を足す。
 *
 * @param context 見本を書く道具。
 */
export function seedFailedCi(context: ShowcaseContext): void {
  const { addItem, addRun, ago, db, itemId, move, runId } = context;
  addItem(KEY, {
    title: "カートの数量の変更を、すぐに合計へ映す",
    kind: "feature",
    description: "数量を変えてから合計が変わるまでに、1秒ほどかかっている。",
    product: "store",
    repository: REPOSITORY,
    createdAgoMinutes: 200,
  });
  addRun(KEY, RUN_KEY, {
    repository: REPOSITORY,
    startedAgoMinutes: 190,
    durationMinutes: 16,
    result: "succeeded",
    costUsd: 1.3,
    changes: {
      sessionId: `showcase-session-${PR_NUMBER}`,
      prNumber: PR_NUMBER,
      prUrl: `https://github.com/${REPOSITORY}/pull/${PR_NUMBER}`,
      startSha: "a".repeat(40),
      defaultBranch: "main",
      pushedSha: HEAD,
      humanCommitCount: 0,
    },
  });
  move(KEY, "todo", "running", {
    reason: "start",
    agoMinutes: 190,
    runKey: RUN_KEY,
  });
  move(KEY, "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 174,
    runKey: RUN_KEY,
  });

  const repairs = createSqliteCiRepairStore(db);
  const originRunId = runId(RUN_KEY);
  const fail = (headSha: string, agoMinutes: number): string => {
    const id = stableId("ci-repair", headSha);
    const at = ago(agoMinutes);
    repairs.recordFailed({
      id,
      workItemId: itemId(KEY),
      originRunId,
      headSha,
      at,
    });
    repairs.supersedeOthers({ originRunId, headSha, at });
    return id;
  };
  fail(OLD_HEAD, 170);
  repairs.giveUp(fail(HEAD, 150), {
    cause: "undecided",
    reason: "cause_undecided",
    at: ago(148),
  });
}
