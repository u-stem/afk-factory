import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { summarizeAuditProposals } from "@/server/domain/audit-proposal";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteAuditProposalStore } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

import { seedAuditHistory } from "./audit-fixtures";

const NOW = new Date("2026-12-15T09:00:00.000Z");
const ALL = { since: null, until: null } as const;

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// PR を作った実行を、`count` 件足す。実行は、PR を作ったタスクに属する。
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

function proposals() {
  return summarizeAuditProposals({
    ...report(),
    sources: createSqliteAuditProposalStore(db).sources(),
  }).proposals;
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

  test("shows every state of a proposal, and one that came again after its fix", () => {
    addPullRequests(3);

    seedAuditHistory(db, NOW);

    expect(
      proposals().map(({ title, state, count, recurrences }) => [
        title,
        state,
        count,
        recurrences,
      ]),
    ).toEqual([
      ["期待値を変えたテストを、レビューの必須の指摘にする", "candidate", 3, 0],
      ["PR の本文に、変更の理由を書かせる", "candidate", 3, 0],
      ["検証の失敗を、入力待ちの前に直させる", "linked", 2, 2],
      ["設計の確認で、変更するファイルの一覧を先に読ませる", "dismissed", 1, 0],
      ["実装の前に、近くのコードの書き方を読ませる", "linked", 1, 0],
      ["レビューの担当に、同じ種類の入力をまとめて試させる", "once", 1, 0],
      ["登録の前の確かめで、受け入れ条件を聞き返させる", "dismissed", 1, 0],
    ]);
  });

  test("finishes the tasks of the proposals, so that they change no other list", () => {
    addPullRequests(3);

    seedAuditHistory(db, NOW);

    expect(
      proposals().flatMap(({ workItem }) => workItem?.status ?? []),
    ).toEqual(["done", "done"]);
  });

  test("writes the report of each audit, so that the page of a proposal reads the findings from it", () => {
    addPullRequests(3);

    seedAuditHistory(db, NOW);
    const store = createSqliteAuditProposalStore(db);
    const source = store
      .sources()
      .find(({ title }) => title === "PR の本文に、変更の理由を書かせる");
    const texts = store.findingTexts(source?.sightings ?? []);

    // 空の並びの `every` は true を返す。案や報告がなくなっても通らないように、件数も確かめる。
    expect(
      texts.length > 0 &&
        texts.every((text) => text?.title.includes("PR の本文")),
    ).toBe(true);
  });
});
