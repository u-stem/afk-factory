/**
 * CI が落ちた PR の見本。自動では直さないと決めた形、流し直している形、流し直して通った形の3つを足す。
 *
 * 記録は、サーバーと同じ保存先を通して書く。
 * 偽の gh がこれらの PR の様子を持たないので、サーバーの取り込みと見張りは、記録を書き換えない。
 */

import { createSqliteCiRepairStore } from "@/server/infrastructure/db/sqlite-ci-repair-store";

import { type ShowcaseContext, stableId } from "./context";

const REPOSITORY = "acme/store-web";
const OLD_HEAD = "e".repeat(40);
const HEAD = "f".repeat(40);
const RERUN_HEAD = "9".repeat(40);
const RECOVERED_HEAD = "8".repeat(40);

/**
 * CI が落ちた、確認待ちの項目を足す。
 *
 * @param context 見本を書く道具。
 */
export function seedFailedCi(context: ShowcaseContext): void {
  const { ago, db } = context;
  const repairs = createSqliteCiRepairStore(db);

  const failed = seedPullRequest(context, {
    key: "ci-failed",
    title: "カートの数量の変更を、すぐに合計へ映す",
    description: "数量を変えてから合計が変わるまでに、1秒ほどかかっている。",
    prNumber: 118,
    head: HEAD,
  });
  failed.fail(OLD_HEAD, 170);
  repairs.giveUp(failed.fail(HEAD, 150), {
    cause: "undecided",
    reason: "cause_undecided",
    at: ago(148),
  });

  const rerun = seedPullRequest(context, {
    key: "ci-rerun",
    title: "注文の履歴を、月ごとに分けて出す",
    description: "履歴が長くなると、目当ての注文を探しにくい。",
    prNumber: 119,
    head: RERUN_HEAD,
  });
  repairs.startRerun(rerun.fail(RERUN_HEAD, 6), {
    cause: "unrelated",
    jobIds: [1],
    at: ago(4),
  });

  const recovered = seedPullRequest(context, {
    key: "ci-recovered",
    title: "在庫が少ない商品に、残りの数を出す",
    description: "売り切れるまで、在庫が少ないことに気づけない。",
    prNumber: 131,
    head: RECOVERED_HEAD,
  });
  repairs.startRerun(recovered.fail(RECOVERED_HEAD, 60), {
    cause: "unrelated",
    jobIds: [2],
    at: ago(58),
  });
  repairs.recordRecovered({
    originRunId: context.runId("ci-recovered-1"),
    headSha: RECOVERED_HEAD,
    at: ago(45),
  });
}

// 確認待ちの項目と、その PR を作った実行を足す。`fail` は、CI の失敗を記録して、その ID を返す。
function seedPullRequest(
  { addItem, addRun, ago, db, itemId, move, runId }: ShowcaseContext,
  {
    key,
    title,
    description,
    prNumber,
    head,
  }: {
    readonly key: string;
    readonly title: string;
    readonly description: string;
    readonly prNumber: number;
    readonly head: string;
  },
) {
  const runKey = `${key}-1`;
  addItem(key, {
    title,
    kind: "feature",
    description,
    product: "store",
    repository: REPOSITORY,
    createdAgoMinutes: 200,
  });
  addRun(key, runKey, {
    repository: REPOSITORY,
    startedAgoMinutes: 190,
    durationMinutes: 16,
    result: "succeeded",
    costUsd: 1.3,
    changes: {
      sessionId: `showcase-session-${prNumber}`,
      prNumber,
      prUrl: `https://github.com/${REPOSITORY}/pull/${prNumber}`,
      startSha: "a".repeat(40),
      defaultBranch: "main",
      pushedSha: head,
      humanCommitCount: 0,
    },
  });
  move(key, "todo", "running", { reason: "start", agoMinutes: 190, runKey });
  move(key, "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 174,
    runKey,
  });

  const repairs = createSqliteCiRepairStore(db);
  const originRunId = runId(runKey);
  return {
    fail: (headSha: string, agoMinutes: number): string => {
      const id = stableId("ci-repair", headSha);
      const at = ago(agoMinutes);
      repairs.recordFailed({
        id,
        workItemId: itemId(key),
        originRunId,
        headSha,
        at,
      });
      repairs.supersedeOthers({ originRunId, headSha, at });
      return id;
    },
  };
}
