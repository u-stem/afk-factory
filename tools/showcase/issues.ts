/**
 * ほかの入口から足したタスクの見本。GitHub の Issue、MCP の入口、再発防止。
 *
 * Issue から足したタスクは、サーバーが足すのと同じ保存先の書き込み(`addItem`)で、タスクと Issue の記録を一緒に足す。
 * 足したことの知らせ(Issue へのコメント)は、書き終えた形にする。サーバーが、見本のタスクのために、GitHub へ書かないため。
 */

import { fakeNodeId } from "@tools/fakes/fake-gh";
import {
  ISSUE_CHANGES,
  ISSUE_FLOW_ITEMS,
  ISSUE_WORK_ITEMS,
  LEFTOVER_ISSUE_ITEMS,
  MCP_WORK_ITEM,
} from "@tools/showcase/seed";

import {
  omissionsSection,
  type PrOmission,
} from "@/server/domain/pr-omissions";
import { createSqliteImprovementProposalStore } from "@/server/infrastructure/db/sqlite-improvement-proposal-store";
import { createSqliteIssueClosureStore } from "@/server/infrastructure/db/sqlite-issue-closure-store";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteIssueLeftoverStore } from "@/server/infrastructure/db/sqlite-issue-leftover-store";

import type { ItemSpec, ShowcaseContext } from "./context";
import { prRunChanges } from "./implementation";

/** 足す Issue。 */
type IssueSeed = {
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly labeledAt: string;
};

/**
 * GitHub の Issue から、タスクを足す。
 *
 * @param context 見本を書く道具。
 * @param key タスクの鍵。
 * @param repository Issue があるリポジトリの `owner/name`。
 * @param issue Issue の ID、番号、題、本文、ラベルを付けた時刻。
 * @param spec タスクの値のうち、題と説明以外。説明は Issue の本文にする。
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

const AGENT_OMISSION: PrOmission = {
  part: "選んだ条件を保存して、次に開いたときに戻す",
  reason:
    "保存する場所が決まっておらず、サーバーに持つなら API の変更が要るため。",
  decidedBy: "agent",
};
const HUMAN_OMISSION: PrOmission = {
  part: "絞り込んだ結果を、CSV で書き出す",
  reason: "要件の「今回はしないこと」にあるため。",
  decidedBy: "human",
};

// マージした後に残った元の Issue の見本。`omitted` を省くと、入れなかった部分の一覧を読めなかった形にする。
const LEFTOVERS: readonly {
  readonly key: string;
  readonly seed: (typeof LEFTOVER_ISSUE_ITEMS)[keyof typeof LEFTOVER_ISSUE_ITEMS];
  readonly omitted?: readonly PrOmission[];
  readonly closure?: "pending" | "gave_up";
}[] = [
  {
    key: "leftover-open",
    seed: LEFTOVER_ISSUE_ITEMS.open,
    omitted: [AGENT_OMISSION, HUMAN_OMISSION],
  },
  {
    key: "leftover-closing",
    seed: LEFTOVER_ISSUE_ITEMS.closing,
    omitted: [
      {
        part: "指で広げて拡大する操作",
        reason: "使っている部品が、指の操作に対応していないため。",
        decidedBy: "agent",
      },
    ],
    closure: "pending",
  },
  {
    key: "leftover-close-failed",
    seed: LEFTOVER_ISSUE_ITEMS.closeFailed,
    omitted: [
      {
        part: "離島への送料を、合計に含める",
        reason: "離島の送料の表が、リポジトリにないため。",
        decidedBy: "agent",
      },
    ],
    closure: "gave_up",
  },
  {
    key: "leftover-other-repository",
    seed: LEFTOVER_ISSUE_ITEMS.otherRepository,
    omitted: [],
  },
  { key: "leftover-unknown", seed: LEFTOVER_ISSUE_ITEMS.unknownOmissions },
];

// PR を store-web でマージして完了にし、元の Issue が開いていたと読んだ記録を足す。
function seedLeftoverIssues(context: ShowcaseContext): void {
  const { addRun, move, ago } = context;
  const closures = createSqliteIssueClosureStore(context.db);
  const repository = "acme/store-web";
  LEFTOVERS.forEach(({ key, seed, omitted, closure }, index) => {
    // 新しい完了の行に混ざらないよう、3日前から1時間ずつ遡らせる。
    const startAt = 60 * (72 + index);
    const runKey = `${key}-1`;
    addIssueItem(context, key, seed.repository, seed.issue, {
      kind: "feature",
      product: "store",
      createdAgoMinutes: startAt + 30,
    });
    addRun(key, runKey, {
      repository,
      startedAgoMinutes: startAt,
      durationMinutes: 15,
      result: "succeeded",
      costUsd: 1.4,
      changes: {
        ...prRunChanges({ repository, number: seed.pullRequest, seed: "8" }),
        ...(omitted === undefined ? {} : { prBody: omissionsSection(omitted) }),
      },
    });
    move(key, "todo", "running", {
      reason: "start",
      agoMinutes: startAt,
      runKey,
    });
    move(key, "running", "in_review", {
      reason: "pr_created",
      agoMinutes: startAt - 15,
      runKey,
    });
    move(key, "in_review", "done", {
      reason: "pr_merged",
      agoMinutes: startAt - 30,
      runKey,
    });
    createSqliteIssueLeftoverStore(context.db).record(
      new Map([[seed.issue.id, "open"]]),
      ago(startAt - 45),
    );
    if (closure === undefined) return;
    // 閉じる予定は、24時間であきらめる。途中のものは、今しがた選んだ形にする。
    const requestedAgo = closure === "pending" ? 5 : 60 * 48;
    closures.request(
      seed.issue.id,
      "left_open_after_merge",
      ago(requestedAgo),
      "screen",
    );
    if (closure === "gave_up") {
      closures.markGaveUp(seed.issue.id, ago(60 * 24));
    }
  });
}

/**
 * GitHub の Issue と、MCP の入口と、再発防止から足したタスクを足す。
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
      (comment) => !comment.body.includes("afktory がこの Issue"),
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

  // 足した後に Issue が閉じられて、着手する前に中止にしたタスク。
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

  // 実装の前に書かせる流れを、誰が選んだかを示す Issue のタスク。保留にして、着手させない。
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

  seedLeftoverIssues(context);

  // MCP の入口から、保留で足したタスク。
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

  // 同じ失敗が繰り返されて、ファクトリーが保留で足した、再発防止。
  const improvement = context.newItem("improvement", {
    title: "検証 test の失敗が、acme/store-api で繰り返されている",
    kind: "chore",
    description:
      "同じ検証の失敗が、3つのタスクで続いている。原因を調べて、検証を直す。",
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
