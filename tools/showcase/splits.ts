/**
 * 設計でサブタスクに分けたタスクの見本。
 *
 * 次のタスクを足す。
 * - 分ける案のある設計の承認を待つタスク(`split-gate`)
 * - 分ける案のある設計を人が承認して、サブタスクの完了待ち(`awaiting_children`)になった親と、そのサブタスク(`awaiting-children`)
 *   - サブタスクは、1つ目が完了し、2つ目が確認待ちで、残りは着手待ちにする
 * - サブタスクに分けた後に、人が中止にした親(`split-canceled`)
 * - ごみ箱のサブタスクがある親(`split-trashed`)。一覧の要対応に並び、補足が出る
 * サブタスクに分けるのは、サーバーが承認で通るのと同じ保存先の書き込み(`approveSplit`)で行う。
 */

import type { DesignChild } from "@/server/domain/work-item-split";
import { childDescription } from "@/server/domain/work-item-split";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRequirementsRepository } from "@/server/infrastructure/db/sqlite-run-requirements-repository";

import type { ShowcaseContext } from "./context";
import { prRunChanges } from "./implementation";
import { recordDrawnMockup } from "./mockups";

const STORE_WEB = "acme/store-web";
const SHA = (seed: string) => seed.repeat(40).slice(0, 40);

const ACCEPTANCE_CRITERIA = [
  "商品の詳細の画面に、レビューの星の平均と件数が出る",
  "レビューの一覧は、新しい順に10件ずつ読み込まれる",
  "ログインしたお客さんは、買った商品にだけレビューを書ける",
  "書いたレビューは、管理画面で非表示にできる",
] as const;

const DESIGN = {
  summary:
    "商品のレビューを、読む画面、書く画面、管理の画面の順に足す。保存先と API を先に作り、画面はその後に分けて足す。",
  approach: [
    "レビューの表と API を先に足し、画面はその API を読む。",
    "",
    "- 保存先: レビューの表と、商品ごとの平均を返す問い合わせ",
    "- 画面: 詳細の画面の星と一覧、書く欄、管理の画面の非表示の操作",
  ].join("\n"),
  files: [
    "src/server/reviews/review-repository.ts",
    "src/client/product/review-list.tsx",
  ],
  openQuestions: [],
  details: {
    impact:
      "商品の詳細の画面は、読み込む問い合わせが1つ増える。商品を消すと、レビューも消す。",
    sections: [
      {
        kind: "screen",
        text: "商品の説明の下に、星の平均と件数を置き、その下にレビューを新しい順に並べる。",
      },
      {
        kind: "data",
        text: "レビューの表を足す。1人が1つの商品に書けるのは、1件だけにする。",
      },
      {
        kind: "security",
        text: "書けるのは、その商品を買ったお客さんだけにする。文は、文字のまま出す。",
      },
    ],
  },
} as const;

const CHILDREN: readonly DesignChild[] = [
  {
    title: "レビューの表と、読む API を足す",
    description: "レビューを保存する表と、商品ごとに読む API を足す。",
    criteria: [1],
    order: 1,
    dependsOn: [],
    sections: ["data"],
  },
  {
    title: "商品の詳細に、レビューの一覧を出す",
    description: "詳細の画面に、星の平均と、新しい順の一覧を出す。",
    criteria: [2],
    order: 2,
    dependsOn: [1],
    sections: ["screen"],
  },
  {
    title: "買った商品に、レビューを書けるようにする",
    description: "ログインしたお客さんが、買った商品にレビューを書く欄を足す。",
    criteria: [3],
    order: 3,
    dependsOn: [1],
    sections: ["data", "security"],
  },
  {
    title: "管理画面で、レビューを非表示にできるようにする",
    description: "管理画面のレビューの一覧に、非表示の操作を足す。",
    criteria: [4],
    order: 4,
    dependsOn: [2, 3],
    sections: [],
  },
];

const childKey = (parentKey: string, order: number) =>
  `${parentKey}-child-${order}`;

/** 分ける案の門のタスク。鍵と、題と、何分前に始めたか。 */
type SplitSpec = {
  readonly key: string;
  readonly title: string;
  readonly agoMinutes: number;
};

// 分ける案のある設計の承認を待つタスクを足す。要件は、人が承認してある。
function seedSplitGate(context: ShowcaseContext, spec: SplitSpec) {
  const { move, addRun, ago, db } = context;
  const PARENT = spec.key;
  const PARENT_RUN = `${spec.key}-1`;
  const at = (minutes: number) => spec.agoMinutes - minutes;
  const requirements = createSqliteRunRequirementsRepository(db);
  const designs = createSqliteRunDesignRepository(db);

  context.addItem(PARENT, {
    title: spec.title,
    kind: "feature",
    description:
      "商品のレビューを、読めて、書けて、管理画面で隠せるようにする。",
    product: "store",
    repository: STORE_WEB,
    pattern: "requirements_design_first",
    createdAgoMinutes: spec.agoMinutes + 60,
  });
  addRun(PARENT, PARENT_RUN, {
    repository: STORE_WEB,
    startedAgoMinutes: spec.agoMinutes,
    result: "paused",
    phase: "designing",
    costUsd: 0.9,
    pattern: "requirements_design_first",
    changes: {
      startSha: SHA("a"),
      defaultBranch: "main",
      activeMs: 8 * 60 * 1000,
    },
  });
  const runId = context.runId(PARENT_RUN);
  requirements.record({
    runId,
    summary: "商品のページで、お客さんのレビューを読み書きできるようにする。",
    acceptanceCriteria: [...ACCEPTANCE_CRITERIA],
    constraints: [],
    outOfScope: ["レビューへの返信"],
    openQuestions: [],
    costUsd: 0.4,
    activeMs: 4 * 60 * 1000,
    createdAt: ago(at(5)),
  });
  move(PARENT, "todo", "running", {
    reason: "start",
    agoMinutes: spec.agoMinutes,
    runKey: PARENT_RUN,
  });
  move(PARENT, "running", "paused", {
    reason: "requirements_written",
    agoMinutes: at(5),
    runKey: PARENT_RUN,
    run: {
      result: "paused",
      pauseReason: "requirements_review",
      pausedAt: ago(at(5)),
    },
  });
  const approvedRequirements = requirements.findByRun(runId);
  if (approvedRequirements === undefined) {
    throw new Error("The requirements were not saved");
  }
  move(PARENT, "paused", "paused", {
    reason: "requirements_approved",
    actor: "human",
    agoMinutes: at(15),
    runKey: PARENT_RUN,
    approval: {
      document: "requirements",
      entry: "screen",
      digest: approvedRequirements.digest,
    },
  });
  designs.record({
    runId,
    ...DESIGN,
    split: { children: CHILDREN, noSplitReason: "" },
    costUsd: 0.5,
    activeMs: 4 * 60 * 1000,
    createdAt: ago(at(25)),
  });
  move(PARENT, "paused", "paused", {
    reason: "design_written",
    agoMinutes: at(25),
    runKey: PARENT_RUN,
    run: { pauseReason: "design_review", pausedAt: ago(at(25)) },
  });
  const parent = context.items.findById(context.itemId(PARENT));
  if (parent === undefined) {
    throw new Error("The parent was not saved");
  }
  return { runId, parent };
}

// 分ける案のある設計を、人が承認して、サブタスクを足す。
function approveSplitGate(
  context: ShowcaseContext,
  spec: SplitSpec,
  gate: ReturnType<typeof seedSplitGate>,
): void {
  const { runId, parent } = gate;
  // 承認は、指紋を照らす。門に置いた後にモックアップを足すと指紋が変わるので、承認の直前に読み直す。
  const design = createSqliteRunDesignRepository(context.db).findByRun(runId);
  if (design === undefined) throw new Error("The design was not saved");
  const approvedAt = context.ago(spec.agoMinutes - 60);
  const written = context.items.approveSplit({
    parentId: parent.id,
    children: CHILDREN.map((child) => {
      const item = context.newItem(childKey(spec.key, child.order), {
        title: child.title,
        kind: parent.kind,
        description: childDescription({
          child,
          acceptanceCriteria: ACCEPTANCE_CRITERIA,
        }),
        product: "store",
        repository: STORE_WEB,
        pattern: "implementation",
        patternChosenBy: "factory",
        patternJudged: true,
        createdAgoMinutes: spec.agoMinutes - 60,
      });
      context.register(childKey(spec.key, child.order), item.id);
      return {
        item,
        order: child.order,
        dependsOn: child.dependsOn,
        criteria: child.criteria,
      };
    }),
    change: {
      at: approvedAt,
      actor: "human",
      reason: "design_split",
      runId,
      approval: { document: "design", digest: design.digest, entry: "screen" },
      run: {
        result: "succeeded",
        finishedAt: approvedAt,
        pauseReason: null,
        resumeRequestedAt: null,
      },
    },
  });
  if (!written) throw new Error("Could not split the showcase work item");
}

/**
 * 分ける案の門と、サブタスクに分けた親と、そのサブタスクを足す。
 *
 * @param context 見本を書く道具。
 */
export function seedSplits(context: ShowcaseContext): void {
  seedSplitGate(context, {
    key: "split-gate",
    title: "お気に入りの商品を、一覧で見られるようにする",
    agoMinutes: 60 * 2,
  });

  const waiting = {
    key: "awaiting-children",
    title: "商品のページに、お客さんのレビューを出す",
    agoMinutes: 60 * 29,
  };
  const waitingGate = seedSplitGate(context, waiting);
  // 2つ目のサブタスクの画像(`screenshots.ts`)と並べる見本。
  recordDrawnMockup(context, {
    runKey: `${waiting.key}-1`,
    agoMinutes: waiting.agoMinutes - 25,
  });
  approveSplitGate(context, waiting, waitingGate);
  // 1つ目のサブタスクは、PR がマージされて完了した。2つ目のサブタスクは、PR を作って確認を待つ。
  addChildPr(context, waiting.key, 1, {
    number: 171,
    seed: "c",
    agoMinutes: 60 * 26,
  });
  context.move(childKey(waiting.key, 1), "in_review", "done", {
    reason: "pr_merged",
    agoMinutes: 60 * 24,
  });
  addChildPr(context, waiting.key, 2, {
    number: 172,
    seed: "d",
    agoMinutes: 60 * 6,
  });

  // サブタスクに分けた後に、人が中止にした親。サブタスクも、人が中止にした。
  const canceled = {
    key: "split-canceled",
    title: "注文の履歴を、CSV で書き出せるようにする",
    agoMinutes: 60 * 50,
  };
  approveSplitGate(context, canceled, seedSplitGate(context, canceled));
  for (const child of CHILDREN) {
    context.move(childKey(canceled.key, child.order), "todo", "canceled", {
      reason: "cancel",
      actor: "human",
      agoMinutes: 60 * 40,
    });
  }
  context.move(canceled.key, "awaiting_children", "canceled", {
    reason: "cancel",
    actor: "human",
    agoMinutes: 60 * 40,
  });

  // ごみ箱のサブタスクがある親。1つ目のサブタスクは完了し、2つ目のサブタスクは人がごみ箱へ移した。
  const trashed = {
    key: "split-trashed",
    title: "商品の写真を、複数枚まで載せられるようにする",
    agoMinutes: 60 * 40,
  };
  approveSplitGate(context, trashed, seedSplitGate(context, trashed));
  addChildPr(context, trashed.key, 1, {
    number: 181,
    seed: "e",
    agoMinutes: 60 * 30,
  });
  context.move(childKey(trashed.key, 1), "in_review", "done", {
    reason: "pr_merged",
    agoMinutes: 60 * 28,
  });
  const trashedChild = childKey(trashed.key, 2);
  context.items.markDeleted(context.itemId(trashedChild), context.ago(60 * 3));
  // ごみ箱のタスクは、詳細を開けないので、見本の画面の一覧(`showcasePaths`)から外す。
  delete context.ids.items[trashedChild];
}

// サブタスクの実行を足し、PR を作った確認待ちまで移す。
function addChildPr(
  context: ShowcaseContext,
  parentKey: string,
  order: number,
  input: {
    readonly number: number;
    readonly seed: string;
    readonly agoMinutes: number;
  },
): void {
  const key = childKey(parentKey, order);
  const runKey = `${key}-1`;
  context.addRun(key, runKey, {
    repository: STORE_WEB,
    startedAgoMinutes: input.agoMinutes,
    durationMinutes: 18,
    result: "succeeded",
    costUsd: 2.4,
    pattern: "implementation",
    changes: prRunChanges({
      repository: STORE_WEB,
      number: input.number,
      seed: input.seed,
    }),
  });
  context.move(key, "todo", "running", {
    reason: "start",
    agoMinutes: input.agoMinutes,
    runKey,
  });
  context.move(key, "running", "in_review", {
    reason: "pr_created",
    agoMinutes: input.agoMinutes - 18,
    runKey,
  });
}
