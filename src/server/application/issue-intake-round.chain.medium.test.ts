import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { createAddGithubIssues } from "@/server/application/add-github-issues";
import { createCheckIssueChanges } from "@/server/application/check-issue-changes";
import type {
  GithubIssues,
  LabeledIssues,
} from "@/server/application/ports/github-issues";
import { createPostIssueNotices } from "@/server/application/post-issue-notices";
import type { GithubActor } from "@/server/domain/github-comment";
import { isFactoryComment } from "@/server/domain/issue-change";
import type { GithubIssue } from "@/server/domain/issue-intake";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { markdownOfRenderedHtml } from "@/server/infrastructure/markdown/rendered-html";
import { systemClock } from "@/server/infrastructure/system-clock";

// 連鎖: Issue を足す -> 足したことの知らせを Issue に書く -> Issue の変化を確かめる。
// 知らせの本文は、本物のユースケースが書いたものである。偽の GitHub は、それを Issue のコメントとして持ち、
// 変化の読み出しで、ファクトリーのコメント(`isFactoryComment`)だけを外す。
// 知らせの文の頭の印と、ファクトリーのコメントの判定が、食い違えば、自分の知らせが「新しいコメント」に数えられる。
//
// ここで確かめるのは、次のとおりである。
// - ファクトリーが書いたコメントを数えず、新しいコメントが2件になる
// 各段の単独の振る舞いは、add-github-issues、post-issue-notices、check-issue-changes の small / medium が持つ。

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const ADDED_AT = new Date("2026-12-09T13:00:00.000Z");
const NOTICED_AT = new Date("2026-12-09T13:05:00.000Z");
const FIRST_HUMAN_AT = new Date("2026-12-09T14:00:00.000Z");
const SECOND_HUMAN_AT = new Date("2026-12-09T15:00:00.000Z");
const ME: GithubActor = { kind: "user", id: "U_me" };
const OTHER: GithubActor = { kind: "user", id: "U_other" };
const LABELED_AT = new Date("2026-12-09T10:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
    { issueIntake: true },
    "api",
  );
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({
    id: "p1",
    name: "Blog",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/blog",
    githubId: "R_1",
    createdAt: CREATED_AT,
  });
});

afterEach(() => {
  db.$client.close();
});

const ISSUE: GithubIssue = {
  readable: true,
  id: "I_1",
  number: 7,
  url: "https://github.com/acme/blog/issues/7",
  title: "Add search",
  body: "Search the posts.",
  bodyHtml: "<p>Search the posts.</p>",
  author: ME,
  labels: ["afk-agent"],
  events: [
    {
      kind: "labeled",
      label: "afk-agent",
      at: LABELED_AT,
      actor: ME,
      labelUpdatedAt: LABELED_AT,
    },
  ],
  eventsTruncated: false,
  edits: [],
  editsTotal: 0,
  lastEdit: null,
};

type Comment = {
  readonly author: GithubActor;
  readonly body: string;
  readonly createdAt: Date;
};

// 1つの Issue を持つ、メモリの GitHub。ファクトリーが書いたコメントも、人が書いたコメントも、同じ並びに入る。
// 変化の読み出しは、ファクトリーのコメントを外した時刻だけを答える(`GithubIssues.readIssueChanges` の約束)。
function createFakeGithub(clock: { now: () => Date }) {
  const comments: Comment[] = [];
  const labeled: LabeledIssues = {
    viewerId: "U_me",
    repository: { id: "R_1", fullName: "acme/blog" },
    labelExists: true,
    issues: [ISSUE],
    truncated: false,
  };
  const github: Pick<
    GithubIssues,
    "readLabeledIssues" | "createLabel" | "commentOnIssue" | "readIssueChanges"
  > = {
    readLabeledIssues: async () => ({ ok: true, value: labeled }),
    createLabel: async () => ({ ok: true, outcome: "exists" }),
    commentOnIssue: async ({ body }) => {
      comments.push({ author: ME, body, createdAt: clock.now() });
      return {
        ok: true,
        comment: { nodeId: `IC_${comments.length}`, url: ISSUE.url },
      };
    },
    readIssueChanges: async (requests) => ({
      ok: true,
      value: new Map(
        requests.map((request) => [
          request.id,
          {
            bodyEditedAt: null,
            commentTimes: comments
              .filter(
                (comment) =>
                  !isFactoryComment(comment, "U_me") &&
                  comment.createdAt.getTime() > request.since.getTime(),
              )
              .map((comment) => comment.createdAt),
          },
        ]),
      ),
    }),
  };
  return { github, comments };
}

// 3つの段を、同じ偽の GitHub と同じ DB で組む。時刻は、テストが進める。
function setUp() {
  const clock = { current: ADDED_AT };
  const now = { now: () => clock.current };
  const fake = createFakeGithub(now);
  const store = createSqliteIssueIntakeStore(db, () => {});
  const settings = createSqliteFactorySettingsRepository(db, {
    clock: systemClock,
  });
  let ids = 0;
  const add = createAddGithubIssues({
    settings,
    products: createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }),
    workItems: createSqliteWorkItemRepository(db),
    github: fake.github,
    markdownOfRendered: markdownOfRenderedHtml,
    startImageRound: () => async () => ({ images: [], failures: [] }),
    store,
    clock: now,
    idGenerator: { generate: () => `item-${(ids += 1)}` },
    onMayStart: () => undefined,
    log: () => undefined,
    onError: (error) => {
      throw error;
    },
  });
  const notice = createPostIssueNotices({
    settings,
    store,
    github: fake.github,
    clock: now,
    pause: async () => undefined,
    log: () => undefined,
    onError: (error) => {
      throw error;
    },
  });
  const check = createCheckIssueChanges({
    settings,
    store,
    github: fake.github,
    log: () => undefined,
    onError: (error) => {
      throw error;
    },
  });
  // 同じ回で、足す、知らせる、確かめるの順に流す。
  async function round() {
    await add();
    clock.current = NOTICED_AT;
    await notice();
    await check();
  }
  return { fake, store, clock, round, check };
}

describe("an Issue from its intake to the check of its changes", () => {
  test("writes the notice of the item that it added on the Issue", async () => {
    const { fake, round } = setUp();

    await round();

    expect(fake.comments.map((comment) => comment.createdAt)).toEqual([
      NOTICED_AT,
    ]);
  });

  test("does not count its own notice as a change of the Issue", async () => {
    const { store, round } = setUp();

    await round();

    expect(store.findChanges("item-1")).toBeNull();
  });

  test("counts the comments of other people, and only those, after the notice", async () => {
    const { fake, store, round, check } = setUp();
    await round();
    fake.comments.push(
      { author: OTHER, body: "Looks good.", createdAt: FIRST_HUMAN_AT },
      { author: OTHER, body: "One more.", createdAt: SECOND_HUMAN_AT },
    );

    await check();

    expect(store.findChanges("item-1")?.newComments).toBe(2);
  });

  test("counts a comment of another person that copies the mark of the factory", async () => {
    const { fake, store, round, check } = setUp();
    await round();
    const [notice] = fake.comments;
    fake.comments.push({
      author: OTHER,
      body: notice?.body ?? "",
      createdAt: FIRST_HUMAN_AT,
    });

    await check();

    expect(store.findChanges("item-1")?.newComments).toBe(1);
  });
});
