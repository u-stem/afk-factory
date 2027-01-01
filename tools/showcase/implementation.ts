/**
 * 実装の流れのタスクの見本。着手待ちから完了までの、画面が区別する状態を1つずつ足す。
 *
 * 流れは、パイプラインを動かさず、保存先を通して行を書く。実行は、終わった形で足す。
 * 進行中(`running`)の実行は足さない。サーバーが起動のときに、一時停止にするため。
 */

import { CAUTION_TITLES } from "@tools/showcase/caution-fixtures";
import { SEED_WORK_ITEMS, STORE_WORK_ITEMS } from "@tools/showcase/seed";
import { seedStoppedItem } from "@tools/showcase/stopped-fixtures";

import type { ChangeSummary } from "@/server/domain/change-summary";
import { createSqliteRunCleanupRepository } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";

import { type ShowcaseContext, stableId } from "./context";
import { runLogLines } from "./logs";

const SHA = (seed: string) => seed.repeat(40).slice(0, 40);

const STORE_WEB = "acme/store-web";

// 実行が push した変更の要約。離席から戻ったときの要約の、変更の大きさに写る。
const SMALL_CHANGE: ChangeSummary = {
  fileCount: 3,
  addedLines: 48,
  deletedLines: 6,
  binaryFileCount: 0,
  productionLines: 30,
  flags: [],
};
const LARGE_CHANGE: ChangeSummary = {
  fileCount: 14,
  addedLines: 520,
  deletedLines: 134,
  binaryFileCount: 1,
  productionLines: 360,
  flags: [
    { kind: "migrations", count: 1 },
    { kind: "dependencies", count: 1 },
  ],
};

/** PR を作って確認待ちになるまでの、成功した1回の実行の値。離席の見本(`away.ts`)も使う。 */
export function prRunChanges(input: {
  readonly repository: string;
  readonly number: number;
  readonly seed: string;
  readonly summary?: ChangeSummary;
}) {
  return {
    sessionId: `showcase-session-${input.number}`,
    prNumber: input.number,
    prUrl: `https://github.com/${input.repository}/pull/${input.number}`,
    startSha: SHA("a"),
    defaultBranch: "main",
    pushedSha: SHA(input.seed),
    changeSummary: input.summary ?? SMALL_CHANGE,
    humanCommitCount: 0,
  };
}

// 中止して、作業のフォルダを残している実行の予定。設定の「中止した作業を残す期間」を短くしたときの確認に、消える数が出る。
function seedKeptWork({ db, ago }: ShowcaseContext): void {
  const cleanups = createSqliteRunCleanupRepository(db);
  for (const days of [4, 10]) {
    cleanups.schedule({
      runId: stableId("run", `kept-${days}`),
      repository: "acme/store-admin",
      branch: `showcase/kept-${days}`,
      removeRunFolder: false,
      dueAtMs: ago(days * 24 * 60).getTime(),
      afterCancel: true,
    });
  }
}

/**
 * 実装の流れのタスクを足す。
 *
 * @param context 見本を書く道具。
 */
export async function seedImplementation(
  context: ShowcaseContext,
): Promise<void> {
  const { addItem, addRun, move } = context;
  const [detailSeed, bugSeed, choreSeed] = SEED_WORK_ITEMS;
  if (detailSeed === undefined || bugSeed === undefined) {
    throw new Error("The seed work items are missing");
  }

  // 着手待ちのタスク。説明の見出し、チェックリスト、表、コードの囲みが写る。
  addItem("detail", {
    title: detailSeed.title,
    kind: "feature",
    description: detailSeed.description ?? "",
    product: "blog",
    repository: "acme/blog-web",
    createdAgoMinutes: 60 * 20,
  });
  addItem("bug-todo", {
    title: bugSeed.title,
    kind: "bug",
    description: bugSeed.description ?? "",
    createdAgoMinutes: 60 * 19,
  });
  if (choreSeed !== undefined) {
    addItem("chore-todo", {
      title: choreSeed.title,
      kind: "chore",
      description: "",
      product: "blog",
      createdAgoMinutes: 60 * 18,
    });
  }

  // 開始日時を待つタスク。足した順と逆の日時にして、着手待ちの末尾に、日時の早い順に並ぶことを見せる。
  addItem("scheduled-later", {
    title: "年明けのセールの案内を、トップページから外す",
    kind: "chore",
    product: "store",
    repository: STORE_WEB,
    createdAgoMinutes: 60 * 18 - 20,
    startsInMinutes: 60 * 24 * 14,
  });
  addItem("scheduled", {
    title: "セールの案内を、トップページに出す",
    kind: "feature",
    description: "開始の日の朝に出す。",
    product: "store",
    repository: STORE_WEB,
    createdAgoMinutes: 60 * 18 - 30,
    startsInMinutes: 60 * 24 * 2,
  });

  // 保留のタスク。人が戻すまで、着手の順に流れない。開始日時を付けても、止めているものに並ぶことを見せる。
  addItem("held", {
    title: "管理画面の表示を、英語にも切り替えられるようにする",
    kind: "feature",
    description: "言語は、画面の右上の選択で切り替える。",
    product: "store",
    repository: "acme/store-admin",
    createdAgoMinutes: 60 * 17,
    startsInMinutes: 60 * 24 * 5,
  });
  move("held", "todo", "on_hold", {
    reason: "hold",
    actor: "human",
    agoMinutes: 60 * 16,
  });

  // 確認待ち。PR を作った成功の実行を1つ持つ。
  addItem("review", {
    title: CAUTION_TITLES.waiting,
    kind: "feature",
    description: STORE_WORK_ITEMS.review.description,
    product: "store",
    repository: STORE_WEB,
    createdAgoMinutes: 60 * 15,
  });
  addRun("review", "review-1", {
    repository: STORE_WEB,
    startedAgoMinutes: 60 * 14,
    durationMinutes: 22,
    result: "succeeded",
    costUsd: 3.42,
    changes: {
      ...prRunChanges({
        repository: STORE_WEB,
        number: 101,
        seed: "b",
        summary: LARGE_CHANGE,
      }),
      // 注意が必要な変更で、大きい変更でもあるので、PR 後のレビューを自動で頼んだ実行にする。画面には写らず、`afktory show` が出す。
      autoReviewReasons: ["caution", "many_lines"],
      // 右の欄の「PR」の下に、マージの前に決めることの数が写る。
      prBody: [
        "## あなたがすること",
        "",
        "> [!IMPORTANT]",
        "> 答えが出るまで、マージしないでください。",
        ">",
        "> 1. **古い注文も、新しい画面に出すか**",
        ">    - 勧め: 出す。このままマージしてよい",
        "> 2. **並べ替えの既定を、新しい順にするか**",
        ">    - 勧め: 古い順のままにする。このままマージしてよい",
      ].join("\n"),
    },
  });
  move("review", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 14,
    runKey: "review-1",
  });
  move("review", "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 60 * 14 - 22,
    runKey: "review-1",
  });

  // 失敗。検証が2回続けて通らなかった実行を持つ。
  addItem("failed", {
    title: "注文の API で、配送の希望日を受け取れるようにする",
    kind: "feature",
    description: "希望日は、注文の日の3日後から14日後までにする。",
    product: "store",
    repository: "acme/store-api",
    createdAgoMinutes: 60 * 13,
  });
  addRun("failed", "failed-1", {
    repository: "acme/store-api",
    startedAgoMinutes: 60 * 12,
    durationMinutes: 14,
    result: "failed",
    phase: "verifying",
    costUsd: 2.1,
    changes: {
      placeKind: "mac",
      failureKind: "checks_failed",
      failureDetail: "test: 3 tests failed",
      failedCheck: "test",
      fixCount: 2,
    },
  });
  move("failed", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 12,
    runKey: "failed-1",
  });
  move("failed", "running", "failed", {
    reason: "checks_failed",
    agoMinutes: 60 * 12 - 14,
    runKey: "failed-1",
  });
  addRun("failed", "failed-2", {
    repository: "acme/store-api",
    attempt: 2,
    startedAgoMinutes: 60 * 10,
    durationMinutes: 6,
    result: "failed",
    phase: "implementing",
    costUsd: 0.7,
    changes: {
      placeKind: "confined",
      failureKind: "agent_error",
      failureDetail: "The agent ended without a result",
    },
  });
  move("failed", "failed", "todo", {
    reason: "retry",
    actor: "human",
    agoMinutes: 60 * 10 + 1,
  });
  move("failed", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 10,
    runKey: "failed-2",
  });
  move("failed", "running", "failed", {
    reason: "agent_error",
    agoMinutes: 60 * 10 - 6,
    runKey: "failed-2",
  });

  // 一時停止(利用者が止めた)。
  addItem("paused", {
    title: STORE_WORK_ITEMS.paused.title,
    kind: "feature",
    description: STORE_WORK_ITEMS.paused.description,
    product: "store",
    repository: "acme/store-admin",
    createdAgoMinutes: 60 * 9,
  });
  addRun("paused", "paused-1", {
    repository: "acme/store-admin",
    startedAgoMinutes: 60 * 8,
    result: "running",
    phase: "implementing",
    costUsd: 1.2,
    changes: { activeMs: 9 * 60 * 1000 },
  });
  move("paused", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 8,
    runKey: "paused-1",
  });
  move("paused", "running", "paused", {
    reason: "pause",
    actor: "human",
    agoMinutes: 60 * 8 - 9,
    runKey: "paused-1",
    run: {
      result: "paused",
      pauseReason: "user",
      pausedAt: context.ago(60 * 8 - 9),
    },
  });

  // 中止(利用者が着手の前に止めた)。
  addItem("canceled", {
    title: STORE_WORK_ITEMS.canceled.title,
    kind: "chore",
    description: "",
    product: "store",
    repository: "acme/store-admin",
    createdAgoMinutes: 60 * 7,
  });
  move("canceled", "todo", "canceled", {
    reason: "cancel",
    actor: "human",
    agoMinutes: 60 * 6,
  });

  seedKeptWork(context);

  // PR を閉じて中止。閉じた理由を選んだ実行を持つ。
  addItem("closed", {
    title: CAUTION_TITLES.closed,
    kind: "chore",
    description: "",
    product: "store",
    repository: STORE_WEB,
    createdAgoMinutes: 60 * 30,
  });
  addRun("closed", "closed-1", {
    repository: STORE_WEB,
    startedAgoMinutes: 60 * 29,
    durationMinutes: 18,
    result: "succeeded",
    costUsd: 2.4,
    changes: {
      ...prRunChanges({
        repository: STORE_WEB,
        number: 102,
        seed: "c",
        summary: LARGE_CHANGE,
      }),
      closeReason: "approach",
    },
  });
  move("closed", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 29,
    runKey: "closed-1",
  });
  move("closed", "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 60 * 29 - 18,
    runKey: "closed-1",
  });
  move("closed", "in_review", "canceled", {
    reason: "pr_closed",
    agoMinutes: 60 * 20,
    runKey: "closed-1",
  });

  // マージして完了。マージのコミットの CI が通った記録で完了にする。
  addItem("merged", {
    title: CAUTION_TITLES.merged,
    kind: "bug",
    description: STORE_WORK_ITEMS.merged.description,
    product: "store",
    repository: STORE_WEB,
    createdAgoMinutes: 60 * 40,
  });
  addRun("merged", "merged-1", {
    repository: STORE_WEB,
    startedAgoMinutes: 60 * 39,
    durationMinutes: 16,
    result: "succeeded",
    costUsd: 1.9,
    changes: {
      ...prRunChanges({
        repository: STORE_WEB,
        number: 31,
        seed: "d",
        summary: {
          ...SMALL_CHANGE,
          flags: [{ kind: "tooling_config", count: 1 }],
        },
      }),
      mergeCommitSha: SHA("e"),
    },
  });
  move("merged", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 39,
    runKey: "merged-1",
  });
  move("merged", "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 60 * 39 - 16,
    runKey: "merged-1",
  });
  move("merged", "in_review", "merge_checking", {
    reason: "pr_merged",
    agoMinutes: 60 * 30,
    runKey: "merged-1",
  });
  context.recordPostMergeCi("merged-1", "passed", 60 * 30 - 10);

  // マージ後の CI を待つタスクと、CI が失敗したタスク。
  for (const [key, title, number, description] of [
    [
      "post-merge-waiting",
      STORE_WORK_ITEMS.postMergeWaiting.title,
      104,
      STORE_WORK_ITEMS.postMergeWaiting.description,
    ],
    [
      "post-merge-failed",
      STORE_WORK_ITEMS.postMergeFailed.title,
      105,
      STORE_WORK_ITEMS.postMergeFailed.description,
    ],
  ] as const) {
    addItem(key, {
      title,
      kind: key === "post-merge-failed" ? "bug" : "feature",
      description,
      product: "store",
      repository: STORE_WEB,
      createdAgoMinutes: 60 * 6,
    });
    addRun(key, `${key}-1`, {
      repository: STORE_WEB,
      startedAgoMinutes: 60 * 5,
      durationMinutes: 15,
      result: "succeeded",
      costUsd: 1.5,
      changes: {
        ...prRunChanges({ repository: STORE_WEB, number, seed: "f" }),
        mergeCommitSha: SHA("1"),
      },
    });
    move(key, "todo", "running", {
      reason: "start",
      agoMinutes: 60 * 5,
      runKey: `${key}-1`,
    });
    move(key, "running", "in_review", {
      reason: "pr_created",
      agoMinutes: 60 * 5 - 15,
      runKey: `${key}-1`,
    });
    move(key, "in_review", "merge_checking", {
      reason: "pr_merged",
      agoMinutes: 60 * 2,
      runKey: `${key}-1`,
    });
  }
  // 失敗の記録は、タスクを完了にしない。後で CI が通るか、人が「完了にする」を押すまで、マージ後の CI の失敗として残る。
  context.recordPostMergeCi("post-merge-failed-1", "failed", 90);

  // 初期設定のタスク。普通のタスクと同じ段階の並びで出る。
  addItem("setup", {
    title: STORE_WORK_ITEMS.setup.title,
    kind: "setup",
    description: STORE_WORK_ITEMS.setup.description,
    product: "store",
    repository: "acme/store-site",
    createdAgoMinutes: 60 * 4,
  });
  addRun("setup", "setup-1", {
    repository: "acme/store-site",
    startedAgoMinutes: 60 * 3,
    durationMinutes: 9,
    result: "succeeded",
    costUsd: 0.8,
    changes: {
      ...prRunChanges({
        repository: "acme/store-site",
        number: 7,
        seed: "2",
      }),
      // 初期設定は、Docker を選ばなければ、囲いの中で動く。
      placeKind: "confined",
    },
  });
  move("setup", "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 3,
    runKey: "setup-1",
  });
  move("setup", "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 60 * 3 - 9,
    runKey: "setup-1",
  });

  // ファクトリーが止まって一時停止になったタスク。足した後に、サーバーが起動のときに回復しても変わらない形にする。
  const stoppedId = stableId("item", "stopped");
  seedStoppedItem(context.db, context.ago(30), {
    id: stoppedId,
    productId: context.productId("store"),
    repository: "acme/store-admin",
  });
  context.ids.items["stopped"] = stoppedId;

  // 作業ログのタブ。確認待ちのタスクは、実装と直しの2つの起動を持つ。
  await context.writeRunLog("review-1", (folder) =>
    runLogLines({
      folder,
      title: CAUTION_TITLES.waiting,
      startedAt: context.ago(60 * 14),
      launches: [
        { flavor: "implement", question: null },
        { flavor: "fix", question: null },
      ],
    }),
  );
  await context.writeRunLog("failed-1", (folder) =>
    runLogLines({
      folder,
      title: "注文の API で、配送の希望日を受け取れるようにする",
      startedAt: context.ago(60 * 12),
      launches: [
        { flavor: "implement", question: null },
        { flavor: "fix", question: null },
      ],
    }),
  );
  await context.writeRunLog("merged-1", (folder) =>
    runLogLines({
      folder,
      title: CAUTION_TITLES.merged,
      startedAt: context.ago(60 * 39),
      launches: [{ flavor: "implement", question: null }],
    }),
  );
}
