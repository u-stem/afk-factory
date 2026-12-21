import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { WriteAnswer } from "@/server/application/ports/github-replies";
import { createPostIssueNotices } from "@/server/application/post-issue-notices";
import type { IssueDeclineReason } from "@/server/domain/issue-intake";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const LABELED_AT = new Date("2026-12-09T10:00:00.000Z");
const ISSUE = {
  id: "I_1",
  repository: "acme/blog",
  repositoryId: "R_1",
  number: 7,
  url: "https://github.com/acme/blog/issues/7",
};

let db: AppDatabase;
let bodies: string[];
let answer: WriteAnswer;

beforeEach(() => {
  db = openTestDatabase();
  createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
    { issueIntake: true },
    "api",
  );
  // Issue のリポジトリは、生きているプロダクトに、同じ GitHub の ID で登録してある。
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id: "p1", name: "Blog", createdAt: NOW, updatedAt: NOW });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: ISSUE.repository,
    githubId: ISSUE.repositoryId,
    createdAt: NOW,
  });
  bodies = [];
  answer = { ok: true, comment: { nodeId: "IC_1", url: ISSUE.url } };
});

afterEach(() => {
  db.$client.close();
});

function decline(reason: IssueDeclineReason, notice: boolean) {
  createSqliteIssueIntakeStore(db, () => {}).recordDeclined(ISSUE, {
    reason,
    labeledAt: LABELED_AT,
    at: NOW,
    notice,
  });
}

function round() {
  return createPostIssueNotices({
    settings: createSqliteFactorySettingsRepository(db, { clock: systemClock }),
    store: createSqliteIssueIntakeStore(db, () => {}),
    github: {
      commentOnIssue: async ({ body }) => {
        bodies.push(body);
        return answer;
      },
    },
    clock: { now: () => NOW },
    pause: async () => undefined,
    log: () => undefined,
    onError: () => undefined,
  });
}

describe("the reasons that are told to an Issue", () => {
  test("tells a reason once, also when the Issue is declined again for it", async () => {
    const run = round();
    decline("edited_by_other", true);
    await run();

    decline("edited_by_other", true);
    await run();

    expect(bodies).toHaveLength(1);
  });

  test("tells a reason once even when another reason came in between (A, B, A)", async () => {
    const run = round();
    decline("edited_by_other", true);
    await run();
    decline("title_too_long", true);
    await run();

    decline("edited_by_other", true);
    await run();

    expect(bodies).toHaveLength(2);
  });

  test("tells nothing for a repository that is no longer registered", async () => {
    decline("edited_by_other", true);
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).removeRepository("p1", "r1", true);

    await round()();

    expect(bodies).toEqual([]);
  });

  test("tells another reason when the Issue is declined for it later", async () => {
    const run = round();
    decline("edited_by_other", true);
    await run();

    decline("title_too_long", true);
    await run();

    expect(bodies).toHaveLength(2);
  });

  test("tells nothing about a label that another user put on", async () => {
    decline("labeled_by_other", false);

    await round()();

    expect(bodies).toEqual([]);
  });

  test("tries again in the next round when GitHub refused the comment", async () => {
    const run = round();
    decline("edited_by_other", true);
    answer = { ok: false, outcome: "rejected" };
    await run();
    answer = { ok: true, comment: { nodeId: "IC_1", url: ISSUE.url } };

    await run();

    expect(bodies).toHaveLength(2);
  });

  test("does not tell a reason whose result is not known again", async () => {
    const run = round();
    decline("edited_by_other", true);
    answer = { ok: false, outcome: "unknown" };
    await run();

    await run();

    expect(bodies).toHaveLength(1);
  });
});
