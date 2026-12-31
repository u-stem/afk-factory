/**
 * CI が落ちた PR の見本。次の6つを足す。
 *
 * - 自動では直さないと決めた形
 * - 流し直している形
 * - 流し直して通った形
 * - ファクトリーが2回直しても落ちた形
 * - 既定のブランチを取り込んで直した形
 * - 既定のブランチを取り込んで直している形
 *
 * 直している形の実行は、利用者が一時停止した形にする。進行中の実行は、サーバーが起動のときに一時停止にするので、見本に書けないため。
 *
 * 記録は、サーバーと同じ保存先を通して書く。
 * 偽の gh がこれらの PR の様子を持たないので、サーバーの取り込みと見張りは、記録を書き換えない。
 */

import { AUTO_CI_ENTRY_BODY } from "@/server/domain/change-request";
import { createSqliteCiRepairStore } from "@/server/infrastructure/db/sqlite-ci-repair-store";

import { type ShowcaseContext, stableId } from "./context";

const REPOSITORY = "acme/store-web";
const OLD_HEAD = "e".repeat(40);
const HEAD = "f".repeat(40);
const RERUN_HEAD = "9".repeat(40);
const RECOVERED_HEAD = "8".repeat(40);
// 2回直した PR の、落ちた先頭。古い順。
const FIXED_HEADS = ["5".repeat(40), "6".repeat(40)] as const;
const LAST_FIXED_HEAD = "7".repeat(40);
const COMBINED_HEAD = "3".repeat(40);
const MERGED_HEAD = "4".repeat(40);
const FIXING_HEAD = "2".repeat(40);

/**
 * CI が落ちた、確認待ちのタスクを足す。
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

  const limited = seedPullRequest(context, {
    key: "ci-fix-limit",
    title: "送料が無料になるまでの金額を、カートに出す",
    description: "あといくらで送料が無料になるかが、注文の直前まで分からない。",
    prNumber: 132,
    head: FIXED_HEADS[0],
  });
  FIXED_HEADS.forEach((head, index) => {
    const agoMinutes = 160 - index * 50;
    fixOnce(context, {
      repairId: limited.fail(head, agoMinutes),
      key: "ci-fix-limit",
      attempt: index + 2,
      cause: "pull_request",
      startSha: head,
      pushedSha: FIXED_HEADS[index + 1] ?? LAST_FIXED_HEAD,
      agoMinutes: agoMinutes - 4,
    });
  });
  repairs.hold(limited.fail(LAST_FIXED_HEAD, 40), "ci_fix_limit");

  const merged = seedPullRequest(context, {
    key: "ci-merged",
    title: "商品の一覧に、セール中の印を出す",
    description: "セール中の商品が、一覧を見ただけでは分からない。",
    prNumber: 133,
    head: COMBINED_HEAD,
  });
  fixOnce(context, {
    repairId: merged.fail(COMBINED_HEAD, 70),
    key: "ci-merged",
    attempt: 2,
    cause: "base_combination",
    startSha: COMBINED_HEAD,
    pushedSha: MERGED_HEAD,
    agoMinutes: 66,
  });

  const fixing = seedPullRequest(context, {
    key: "ci-fixing",
    title: "注文の確認の画面で、届け先を変えられるようにする",
    description: "届け先を直すには、カートまで戻る必要がある。",
    prNumber: 134,
    head: FIXING_HEAD,
  });
  const runKey = startFix(context, {
    repairId: fixing.fail(FIXING_HEAD, 30),
    key: "ci-fixing",
    attempt: 2,
    cause: "base_combination",
    startSha: FIXING_HEAD,
    agoMinutes: 26,
  });
  context.runs.update(context.runId(runKey), {
    phase: "implementing",
    costUsd: 0.2,
    activeMs: 3 * 60 * 1000,
    conflictHeadSha: FIXING_HEAD,
    placeKind: "sandbox",
  });
  context.move("ci-fixing", "running", "paused", {
    reason: "pause",
    actor: "human",
    agoMinutes: 23,
    runKey,
    run: { result: "paused", pauseReason: "user", pausedAt: ago(23) },
  });
}

type FixStart = {
  readonly repairId: string;
  readonly key: string;
  readonly attempt: number;
  readonly cause: "pull_request" | "base_combination";
  readonly startSha: string;
  readonly agoMinutes: number;
};

// 既定のブランチを取り込んだ実行だけが持つ、取り込む前の先頭。
function mergedHeadOf({ cause, startSha }: FixStart): string | null {
  return cause === "base_combination" ? startSha : null;
}

// 落ちた CI を直して push し、タスクを確認待ちへ戻す。
function fixOnce(
  context: ShowcaseContext,
  fix: FixStart & { readonly pushedSha: string },
): void {
  const { ago, db, move, runId, runs } = context;
  const runKey = startFix(context, fix);
  const startedAt = ago(fix.agoMinutes);
  const finishedAt = ago(fix.agoMinutes - 12);
  runs.update(runId(runKey), {
    result: "succeeded",
    phase: "publishing",
    costUsd: 0.6,
    activeMs: finishedAt.getTime() - startedAt.getTime(),
    finishedAt,
    pushedSha: fix.pushedSha,
    conflictHeadSha: mergedHeadOf(fix),
  });
  createSqliteCiRepairStore(db).finishFix(
    fix.repairId,
    { state: "pushed" },
    finishedAt,
  );
  move(fix.key, "running", "in_review", {
    reason: "pr_updated",
    agoMinutes: fix.agoMinutes - 12,
    runKey,
  });
}

// 落ちた CI の修正の依頼を並べ、実行を始め、その実行の鍵を返す。
function startFix(
  { ago, db, ids, itemId, items, runId, runs }: ShowcaseContext,
  fix: FixStart,
): string {
  const repairs = createSqliteCiRepairStore(db);
  const origin = runs.findById(runId(`${fix.key}-1`));
  if (
    origin === undefined ||
    origin.prNumber === null ||
    origin.prUrl === null
  ) {
    throw new Error(`No pull request run for ${fix.key}`);
  }
  const at = ago(fix.agoMinutes);
  const runKey = `${fix.key}-${fix.attempt}`;
  const fixRunId = stableId("run", runKey);
  ids.runs[runKey] = fixRunId;
  const requestId = stableId("change-request", runKey);
  repairs.startFix(fix.repairId, {
    cause: fix.cause,
    at,
    request: {
      id: requestId,
      workItemId: itemId(fix.key),
      originRunId: origin.id,
      requestedAt: at,
      entries: [
        {
          id: stableId("change-request-entry", runKey),
          kind: "auto_ci",
          github: null,
          body: AUTO_CI_ENTRY_BODY,
        },
      ],
    },
  });
  const started = items.startRevision({
    requestId,
    run: {
      id: fixRunId,
      workItemId: itemId(fix.key),
      attempt: fix.attempt,
      repository: origin.repository,
      branch: origin.branch,
      startedAt: at,
      extensionRepository: null,
      extensionSha: null,
      originRunId: origin.id,
      continuesRunId: null,
      startSha: fix.startSha,
      prNumber: origin.prNumber,
      prUrl: origin.prUrl,
      defaultBranch: "main",
    },
    change: {
      at,
      actor: "factory",
      reason: "change_requested",
      runId: fixRunId,
    },
  });
  if (!started) throw new Error(`Could not start a fix: ${runKey}`);
  return runKey;
}

// 確認待ちのタスクと、その PR を作った実行を足す。`fail` は、CI の失敗を記録して、その ID を返す。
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
