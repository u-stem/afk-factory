/**
 * ほかの入口から足した項目の見本。GitHub の Issue、MCP の入口、改善の提案。
 *
 * Issue から足した項目は、サーバーが足すのと同じ保存先の書き込み(`addItem`)で、作業項目と Issue の記録を一緒に足す。
 * 足したことの知らせ(Issue へのコメント)は、書き終えた形にする。サーバーが、見本の項目のために、GitHub へ書かないため。
 */

import { fakeNodeId } from "@tools/ui-check/fake-gh";
import {
  ISSUE_CHANGES,
  ISSUE_FLOW_ITEMS,
  ISSUE_WORK_ITEMS,
  MCP_WORK_ITEM,
} from "@tools/ui-check/seed";

import { createSqliteImprovementProposalStore } from "@/server/infrastructure/db/sqlite-improvement-proposal-store";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";

import type { ItemSpec, ShowcaseContext } from "./context";

/** 足す Issue。 */
type IssueSeed = {
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly labeledAt: string;
};

/**
 * GitHub の Issue から、項目を足す。
 *
 * @param context 見本を書く道具。
 * @param key 項目の鍵。
 * @param repository Issue があるリポジトリの `owner/name`。
 * @param issue Issue の ID、番号、題、本文、ラベルを付けた時刻。
 * @param spec 項目の値のうち、題と説明以外。説明は Issue の本文にする。
 */
export function addIssueItem(
  context: ShowcaseContext,
  key: string,
  repository: string,
  issue: IssueSeed,
  spec: Pick<
    ItemSpec,
    | "kind"
    | "product"
    | "createdAgoMinutes"
    | "pattern"
    | "patternChosenBy"
    | "patternReason"
    | "patternJudged"
  >,
): void {
  const store = createSqliteIssueIntakeStore(context.db, (message) => {
    throw new Error(`Unreadable issue row: ${message}`);
  });
  const item = context.newItem(key, {
    ...spec,
    title: issue.title,
    description: issue.body,
    repository,
    source: "github_issue",
  });
  const outcome = store.addItem({
    item,
    issue: {
      id: issue.id,
      repository,
      repositoryId: fakeNodeId(repository),
      number: issue.number,
      url: `https://github.com/${repository}/issues/${issue.number}`,
    },
    labeledAt: new Date(issue.labeledAt),
    at: item.createdAt,
  });
  if (outcome !== "added") throw new Error(`Could not add issue ${issue.id}`);
  context.register(key, item.id);
  // 足したことの知らせは、書き終えた形にする。
  for (const notice of store.listPendingNotices()) {
    store.markNoticed(notice, item.createdAt);
  }
}

/**
 * GitHub の Issue と、MCP の入口と、改善の提案から足した項目を足す。
 *
 * @param context 見本を書く道具。
 */
export function seedIntake(context: ShowcaseContext): void {
  const { move, addItem, ago } = context;
  const issues = createSqliteIssueIntakeStore(context.db, (message) => {
    throw new Error(`Unreadable issue row: ${message}`);
  });

  // プロダクトとリポジトリが決まった Issue。足した後に、本文の編集とコメントが付いた。
  addIssueItem(
    context,
    "issue",
    ISSUE_WORK_ITEMS.decided.repository,
    ISSUE_WORK_ITEMS.decided.issue,
    { kind: "feature", product: "blog", createdAgoMinutes: 60 * 30 },
  );
  issues.recordChanges(context.itemId("issue"), {
    bodyEditedAt: ago(60),
    newComments: ISSUE_CHANGES.comments.filter(
      (comment) => !comment.body.includes("afk-factory がこの Issue"),
    ).length,
    latestCommentAt: ago(30),
  });

  // 同じラベルを分け合うリポジトリの Issue。プロダクトを未定にする。
  addIssueItem(
    context,
    "issue-undecided",
    ISSUE_WORK_ITEMS.undecided.repository,
    ISSUE_WORK_ITEMS.undecided.issue,
    { kind: "bug", createdAgoMinutes: 60 * 29 },
  );

  // 足した後に Issue が閉じられて、着手する前に中止にした項目。
  addIssueItem(
    context,
    "issue-closed",
    ISSUE_WORK_ITEMS.closed.repository,
    ISSUE_WORK_ITEMS.closed.issue,
    { kind: "feature", product: "blog", createdAgoMinutes: 60 * 28 },
  );
  move("issue-closed", "todo", "canceled", {
    reason: "issue_closed",
    agoMinutes: 60 * 20,
  });

  // 実装の前に書かせる流れを、誰が選んだかを示す Issue の項目。保留にして、着手させない。
  const flows = ISSUE_FLOW_ITEMS;
  const flowItems = [
    {
      key: "flow-chosen",
      seed: flows.chosen,
      choice: {
        pattern: flows.chosen.choice.pattern,
        patternChosenBy: "factory" as const,
        patternReason: flows.chosen.choice.reason,
        patternJudged: true,
      },
    },
    {
      key: "flow-no-reason",
      seed: flows.noReason,
      choice: {
        pattern: flows.noReason.choice.pattern,
        patternChosenBy: "factory" as const,
        patternReason: flows.noReason.choice.reason,
        patternJudged: true,
      },
    },
    { key: "flow-unjudged", seed: flows.unjudged, choice: {} },
    {
      key: "flow-human",
      seed: flows.human,
      choice: {
        pattern: flows.human.pattern,
        patternChosenBy: "human" as const,
      },
    },
    {
      key: "flow-judged-nothing",
      seed: flows.judgedNothing,
      choice: { patternJudged: true },
    },
  ] as const;
  flowItems.forEach(({ key, seed, choice }, index) => {
    addIssueItem(context, key, seed.repository, seed.issue, {
      kind: "feature",
      product: "store",
      createdAgoMinutes: 60 * 12 - index * 10,
      ...choice,
    });
    move(key, "todo", "on_hold", {
      reason: "hold",
      actor: "human",
      agoMinutes: 60 * 11 - index * 10,
    });
  });

  // MCP の入口から、保留で足した項目。
  addItem("mcp", {
    title: MCP_WORK_ITEM.title,
    kind: MCP_WORK_ITEM.kind,
    description: MCP_WORK_ITEM.description,
    source: "mcp",
    createdAgoMinutes: 60 * 9,
  });
  move("mcp", "todo", "on_hold", {
    reason: "hold",
    actor: "factory",
    agoMinutes: 60 * 9,
  });

  // 同じ失敗が繰り返されて、ファクトリーが保留で足した、改善の提案。
  const improvement = context.newItem("improvement", {
    title: "検証 test の失敗が、acme/store-api で繰り返されている",
    kind: "chore",
    description:
      "同じ検証の失敗が、3つの項目で続いている。原因を調べて、検証を直す。",
    product: "store",
    repository: "acme/store-api",
    source: "improvement",
    createdAgoMinutes: 60 * 8,
  });
  createSqliteImprovementProposalStore(context.db).add({
    item: { ...improvement, status: "on_hold" },
    proposal: {
      repository: "acme/store-api",
      failureKind: "checks_failed",
      failedCheck: "test",
    },
  });
  if (context.items.findById(improvement.id) === undefined) {
    throw new Error("The improvement proposal was not added");
  }
  context.register("improvement", improvement.id);
}
