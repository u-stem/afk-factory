/**
 * 設計で子に分けた項目の見本。
 *
 * 分ける案のある設計を人が承認して、子の完了待ち(`awaiting_children`)になった親と、その子を足す。
 * 子に分けるのは、サーバーが承認で通るのと同じ保存先の書き込み(`approveSplit`)で行う。
 * 子は、1つ目が完了し、2つ目が確認待ちで、残りは待機中にする。
 */

import type { DesignChild } from "@/server/domain/work-item-split";
import { childDescription } from "@/server/domain/work-item-split";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRequirementsRepository } from "@/server/infrastructure/db/sqlite-run-requirements-repository";

import type { ShowcaseContext } from "./context";
import { prRunChanges } from "./implementation";

const STORE_WEB = "acme/store-web";
const SHA = (seed: string) => seed.repeat(40).slice(0, 40);
const PARENT = "awaiting-children";
const PARENT_RUN = "awaiting-children-1";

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
};

const CHILDREN: readonly DesignChild[] = [
  {
    title: "レビューの表と、読む API を足す",
    description: "レビューを保存する表と、商品ごとに読む API を足す。",
    criteria: [1],
    order: 1,
    dependsOn: [],
  },
  {
    title: "商品の詳細に、レビューの一覧を出す",
    description: "詳細の画面に、星の平均と、新しい順の一覧を出す。",
    criteria: [2],
    order: 2,
    dependsOn: [1],
  },
  {
    title: "買った商品に、レビューを書けるようにする",
    description: "ログインしたお客さんが、買った商品にレビューを書く欄を足す。",
    criteria: [3],
    order: 3,
    dependsOn: [1],
  },
  {
    title: "管理画面で、レビューを非表示にできるようにする",
    description: "管理画面のレビューの一覧に、非表示の操作を足す。",
    criteria: [4],
    order: 4,
    dependsOn: [2, 3],
  },
];

const childKey = (order: number) => `awaiting-children-child-${order}`;

/**
 * 子に分けた親と、その子を足す。
 *
 * @param context 見本を書く道具。
 */
export function seedSplits(context: ShowcaseContext): void {
  const { move, addRun, ago, db } = context;
  const requirements = createSqliteRunRequirementsRepository(db);
  const designs = createSqliteRunDesignRepository(db);

  context.addItem(PARENT, {
    title: "商品のページに、お客さんのレビューを出す",
    kind: "feature",
    description:
      "商品のレビューを、読めて、書けて、管理画面で隠せるようにする。",
    product: "store",
    repository: STORE_WEB,
    pattern: "requirements_design_first",
    createdAgoMinutes: 60 * 30,
  });
  addRun(PARENT, PARENT_RUN, {
    repository: STORE_WEB,
    startedAgoMinutes: 60 * 29,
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
    outOfScope: ["レビューへの返信"],
    openQuestions: [],
    costUsd: 0.4,
    activeMs: 4 * 60 * 1000,
    createdAt: ago(60 * 29 - 5),
  });
  move(PARENT, "todo", "running", {
    reason: "start",
    agoMinutes: 60 * 29,
    runKey: PARENT_RUN,
  });
  move(PARENT, "running", "paused", {
    reason: "requirements_written",
    agoMinutes: 60 * 29 - 5,
    runKey: PARENT_RUN,
    run: {
      result: "paused",
      pauseReason: "requirements_review",
      pausedAt: ago(60 * 29 - 5),
    },
  });
  const approvedRequirements = requirements.findByRun(runId);
  if (approvedRequirements === undefined) {
    throw new Error("The requirements were not saved");
  }
  move(PARENT, "paused", "paused", {
    reason: "requirements_approved",
    actor: "human",
    agoMinutes: 60 * 29 - 15,
    runKey: PARENT_RUN,
    approval: {
      document: "requirements",
      digest: approvedRequirements.digest,
    },
  });
  designs.record({
    runId,
    ...DESIGN,
    files: [...DESIGN.files],
    split: { children: CHILDREN, noSplitReason: "" },
    costUsd: 0.5,
    activeMs: 4 * 60 * 1000,
    createdAt: ago(60 * 29 - 25),
  });
  move(PARENT, "paused", "paused", {
    reason: "design_written",
    agoMinutes: 60 * 29 - 25,
    runKey: PARENT_RUN,
    run: { pauseReason: "design_review", pausedAt: ago(60 * 29 - 25) },
  });
  const design = designs.findByRun(runId);
  const parent = context.items.findById(context.itemId(PARENT));
  if (design === undefined || parent === undefined) {
    throw new Error("The design or the parent was not saved");
  }

  const approvedAt = ago(60 * 28);
  const written = context.items.approveSplit({
    parentId: parent.id,
    children: CHILDREN.map((child) => {
      const item = context.newItem(childKey(child.order), {
        title: child.title,
        kind: parent.kind,
        description: childDescription({
          child,
          children: CHILDREN,
          acceptanceCriteria: ACCEPTANCE_CRITERIA,
          design,
          parent,
        }),
        product: "store",
        repository: STORE_WEB,
        pattern: "implementation",
        patternChosenBy: "factory",
        patternJudged: true,
        createdAgoMinutes: 60 * 28,
      });
      context.register(childKey(child.order), item.id);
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
      approval: { document: "design", digest: design.digest },
      run: {
        result: "succeeded",
        finishedAt: approvedAt,
        pauseReason: null,
        resumeRequestedAt: null,
      },
    },
  });
  if (!written) throw new Error("Could not split the showcase work item");

  // 1つ目の子は、PR がマージされて完了した。2つ目の子は、PR を作って確認を待つ。
  addChildPr(context, 1, { number: 171, seed: "c", agoMinutes: 60 * 26 });
  move(childKey(1), "in_review", "done", {
    reason: "pr_merged",
    agoMinutes: 60 * 24,
  });
  addChildPr(context, 2, { number: 172, seed: "d", agoMinutes: 60 * 6 });
}

// 子の実行を足し、PR を作った確認待ちまで移す。
function addChildPr(
  context: ShowcaseContext,
  order: number,
  input: {
    readonly number: number;
    readonly seed: string;
    readonly agoMinutes: number;
  },
): void {
  const key = childKey(order);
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
