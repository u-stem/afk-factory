// 画面の当て方(終わっていないタスクと、届く前の答えの絞り込み)と、サーバーの当て方(終わったタスクの SQL)が、同じタスクに当たることを確かめる。
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { matchesSearch } from "@/client/features/work-items/lib/work-item-search";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const TITLES: readonly string[] = [
  "Add CSV export",
  "100% を超えたら知らせる",
  "a_b と a\\b",
  "ＡＰＩ の鍵",
  "acme/web#77 のレビュー",
];

const AT = new Date("2026-12-01T09:00:00.000Z");

const CHANGE: StatusChange = {
  at: AT,
  actor: "factory",
  reason: "start",
  runId: null,
};

let db: AppDatabase;

// 足した順に、番号が 1 から振られる。
beforeAll(() => {
  db = openTestDatabase();
  const repository = createSqliteWorkItemRepository(db);
  for (const title of TITLES) {
    repository.add({
      id: title,
      title,
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      source: "ui",
      status: "todo",
      causedBy: null,
      pattern: null,
      patternChosenBy: null,
      patternReason: null,
      patternJudgedAt: null,
      textUpdatedAt: null,
      createdAt: AT,
      updatedAt: AT,
    });
    repository.setStatus(title, "todo", "running", CHANGE);
    repository.setStatus(title, "running", "in_review", CHANGE);
    repository.finish(title, "in_review", "done", CHANGE);
  }
});

afterAll(() => {
  db.$client.close();
});

describe("the screen's matching and the server's", () => {
  test.each([
    "csv",
    "CSV add",
    "%",
    "_",
    "\\",
    "ａｐｉ",
    "ＡＰＩ",
    "鍵",
    "#77",
    "1",
    "#2",
    "２",
    "a b",
  ])("find the same items for %j", (query) => {
    const onServer = createSqliteWorkItemRepository(db)
      .listFinished({ limit: 50, productId: undefined, search: query })
      .map((item) => item.id)
      .toSorted();
    const onScreen = TITLES.filter((title, index) =>
      matchesSearch({ id: title, number: index + 1, title }, query),
    ).toSorted();

    expect(onScreen).toEqual(onServer);
  });
});
