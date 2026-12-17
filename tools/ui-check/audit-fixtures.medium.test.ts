import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteAuditProposalStore } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

import { seedAuditHistory } from "./audit-fixtures";

const NOW = new Date("2026-12-15T09:00:00.000Z");
const ALL = { since: null, until: null } as const;

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

// PR を作った実行を、`count` 件足す。実行は、PR を作った項目に属する。
function addPullRequests(count: number): void {
  const items = createSqliteWorkItemRepository(db);
  const runRepository = createSqliteRunRepository(db);
  for (let index = 1; index <= count; index += 1) {
    const id = `origin-${index}`;
    items.add({
      id,
      title: `Item ${index}`,
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      source: "ui",
      status: "todo",
      causedBy: null,
      pattern: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    runRepository.add({
      extensionRepository: null,
      extensionSha: null,
      id: `run-${index}`,
      workItemId: id,
      attempt: 1,
      repository: "acme/store-web",
      branch: `feature/${index}`,
      startedAt: NOW,
    });
    runRepository.update(`run-${index}`, { prNumber: 10 + index });
  }
}

function report() {
  return createSqliteAuditProposalStore(db).read(ALL);
}

function proposalOf(title: string) {
  return report().rows.find((row) => row.title === title);
}

describe("seedAuditHistory", () => {
  test("adds three audits that were reported and finished", () => {
    addPullRequests(3);

    seedAuditHistory(db, NOW);

    expect(report().audits).toEqual({
      total: 3,
      clean: 0,
      found: 3,
      unreadable: 1,
    });
  });

  test("refuses to run with too few pull requests to audit", () => {
    addPullRequests(2);

    expect(() => seedAuditHistory(db, NOW)).toThrow(
      "The audit fixtures need 3 pull requests, found 2",
    );
  });

  test("makes the audits review the pull requests that no audit reviews yet", () => {
    addPullRequests(3);

    seedAuditHistory(db, NOW);

    expect(new Set(report().rows.map((row) => row.pullRequest))).toEqual(
      new Set(["acme/store-web#11", "acme/store-web#12", "acme/store-web#13"]),
    );
  });

  test("makes the proposal of the test expectations the one that was raised by every audit", () => {
    addPullRequests(3);

    seedAuditHistory(db, NOW);

    expect(
      new Set(
        report()
          .rows.filter(
            (row) =>
              row.title ===
              "期待値を変えたテストを、レビューの必須の指摘にする",
          )
          .map((row) => row.workItemId),
      ).size,
    ).toBe(3);
  });

  test("accepts the proposal about the body of the pull request", () => {
    addPullRequests(3);

    seedAuditHistory(db, NOW);

    expect(proposalOf("PR の本文に、変更の理由を書かせる")?.treatment).toBe(
      "accepted",
    );
  });

  test.each([
    "登録の前の確かめで、受け入れ条件を聞き返させる",
    "設計の確認で、変更するファイルの一覧を先に読ませる",
  ])("dismisses the proposal %s", (title) => {
    addPullRequests(3);

    seedAuditHistory(db, NOW);

    expect(proposalOf(title)?.treatment).toBe("dismissed");
  });

  test("leaves the other proposals undecided", () => {
    addPullRequests(3);

    seedAuditHistory(db, NOW);

    expect(proposalOf("検証の失敗を、入力待ちの前に直させる")?.treatment).toBe(
      "open",
    );
  });

  test("leaves proposals undecided, so that the sidebar shows a count in every shot", () => {
    addPullRequests(3);

    seedAuditHistory(db, NOW);

    expect(
      new Set(
        report()
          .rows.filter((row) => row.treatment === "open")
          .map((row) => row.title),
      ),
    ).toEqual(
      new Set([
        "期待値を変えたテストを、レビューの必須の指摘にする",
        "検証の失敗を、入力待ちの前に直させる",
      ]),
    );
  });
});
