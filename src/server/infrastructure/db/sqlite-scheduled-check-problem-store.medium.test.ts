import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { WorkItemStatus } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  repositories,
  scheduledCheckProblems,
  scheduledChecks,
} from "@/server/infrastructure/db/schema";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteScheduledCheckProblemStore } from "@/server/infrastructure/db/sqlite-scheduled-check-problem-store";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 足すかの決まりは、流すユースケースのテスト(run-scheduled-checks.medium.test.ts)が、本物の保存先で確かめる。
// ここでは、行の中身と、タスクとリポジトリを消すときの行の扱いを確かめる。

const AT = new Date("2026-12-01T09:00:00.000Z");
const LATER = new Date("2026-12-02T09:00:00.000Z");
const OPTIONS = { clock: { now: () => AT }, entry: "api" } as const;

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// 2つのリポジトリに、同じ名前の登録を1つずつ置く。どちらも流している最中である。
function setUp() {
  const products = createSqliteProductRepository(db, OPTIONS);
  const checks = createSqliteScheduledCheckStore(db, OPTIONS);
  const store = createSqliteScheduledCheckProblemStore(db);
  const items = createSqliteWorkItemRepository(db);
  products.add({ id: "p1", name: "store", createdAt: AT, updatedAt: AT });
  // リポジトリを登録し、点検を1つ入にする。`id` は行の ID で、登録し直すと変わる。
  const register = (
    id: string,
    { githubId = `R_${id}`, fullName = `acme/${id}`, productId = "p1" } = {},
  ) => {
    expect(
      products.addRepository({
        id,
        productId,
        fullName,
        githubId,
        createdAt: AT,
      }),
    ).toBe("added");
    checks.save({
      id: `check-${id}`,
      productId,
      repositoryId: id,
      name: "audit",
      enabled: true,
      approvedCommand: "bun audit",
      schedule: { cadence: "daily", minuteOfDay: 0 },
      passGhLogin: false,
      nextDueAt: AT,
    });
  };
  for (const name of ["web", "api"]) register(name);
  const find = (repository: string, id: string, comparable = "bad") => {
    db.update(scheduledChecks).set({ runningAttemptId: null }).run();
    db.update(scheduledChecks)
      .set({ runningAttemptId: "a1" })
      .where(eq(scheduledChecks.repositoryId, repository))
      .run();
    return store.add({
      id: `problem-${id}`,
      attemptId: "a1",
      command: "bun audit",
      comparable,
      item: {
        id,
        title: "Fix it",
        kind: "chore",
        description: "",
        productId: "p1",
        repository: `acme/${repository}`,
        source: "scheduled_check",
        status: "todo",
        causedBy: null,
        pattern: null,
        patternChosenBy: null,
        patternReason: null,
        patternJudgedAt: null,
        startAfter: null,
        recording: false,
        createdAt: AT,
        updatedAt: AT,
      },
    });
  };
  const finish = (
    id: string,
    to: Extract<WorkItemStatus, "done" | "canceled">,
    reason: StatusChangeReason,
  ) =>
    items.finish(id, "todo", to, {
      at: AT,
      actor: "human",
      reason,
      runId: null,
    });
  const purge = (id: string) => {
    items.markDeleted(id, AT);
    items.purgeDeletedBefore(AT.getTime(), AT.getTime());
    expect(items.findById(id)).toBeUndefined();
  };
  return { products, store, items, register, find, finish, purge };
}

function rows() {
  return db.select().from(scheduledCheckProblems).all();
}

describe("the problems of scheduled checks", () => {
  test("keep a hash of the problem, not its text", () => {
    const { find } = setUp();

    expect(find("web", "w1", "SECRET")).toBe("item_added");

    expect(rows()).toEqual([
      {
        id: "problem-w1",
        repositoryId: "web",
        formerProductId: null,
        formerGithubId: null,
        formerFullName: null,
        name: "audit",
        workItemId: "w1",
        fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
        addedAt: AT,
        resolvedAt: null,
      },
    ]);
  });

  test("belong to one repository", () => {
    const { store, find } = setUp();
    find("web", "w1");

    expect(store.hasOpenItem({ repositoryId: "web", name: "audit" })).toBe(
      true,
    );
    expect(store.hasOpenItem({ repositoryId: "web", name: "x" })).toBe(false);
    expect(find("api", "w2")).toBe("item_added");
  });

  // 流す前の確かめの後に、タスクが増えるか、元に戻されることがあるため、足すときにも確かめる。
  test("are not added while an earlier item is open, even for another problem", () => {
    const { items, find } = setUp();
    find("web", "w1");

    expect(find("web", "w2", "other")).toBe("previous_open");

    expect(items.findById("w2")).toBeUndefined();
    expect(rows()).toHaveLength(1);
  });

  test("are written together with the item, or not at all", () => {
    const { items, find, finish } = setUp();
    find("web", "w1");
    finish("w1", "done", "pr_merged");
    db.update(scheduledCheckProblems).set({ id: "problem-w2" }).run();

    expect(() => find("web", "w2")).toThrow();

    expect(items.findById("w2")).toBeUndefined();
  });

  test("are resolved once, by a success of their own check", () => {
    const { store, find } = setUp();
    find("web", "w1");
    find("api", "w2");

    store.resolve({ repositoryId: "web", name: "audit" }, AT);
    store.resolve({ repositoryId: "web", name: "audit" }, LATER);

    expect(
      rows().map(({ workItemId, resolvedAt }) => [workItemId, resolvedAt]),
    ).toEqual([
      ["w1", AT],
      ["w2", null],
    ]);
  });

  test.each<
    [string, (context: ReturnType<typeof setUp>) => void, "kept" | "removed"]
  >([
    ["was not finished", () => {}, "kept"],
    [
      "was canceled",
      ({ finish }) => finish("w1", "canceled", "cancel"),
      "kept",
    ],
    [
      "needed no change",
      ({ finish }) => finish("w1", "done", "no_change_needed"),
      "kept",
    ],
    ["was fixed", ({ finish }) => finish("w1", "done", "pr_merged"), "removed"],
  ])("when an item that %s is purged", (_case, act, expected) => {
    const context = setUp();
    context.find("web", "w1");
    context.find("api", "w2");
    act(context);

    context.purge("w1");

    expect(rows().map(({ id, workItemId }) => [id, workItemId])).toEqual([
      ...(expected === "kept" ? [["problem-w1", null]] : []),
      ["problem-w2", "w2"],
    ]);
  });

  test("outlive their repository, and leave the item", () => {
    const { products, items, find } = setUp();
    find("web", "w1");
    find("api", "w2");

    products.removeRepository("p1", "web", true);

    expect(
      rows().map((row) => [
        row.id,
        row.repositoryId,
        row.formerProductId,
        row.formerGithubId,
        row.formerFullName,
      ]),
    ).toEqual([
      ["problem-w1", null, "p1", "R_web", "acme/web"],
      ["problem-w2", "api", null, null, null],
    ]);
    expect(items.findById("w1")).toBeDefined();
  });

  describe("when the repository is removed and registered again", () => {
    const AGAIN = { githubId: "R_web", fullName: "acme/web" };

    test("keep the check from adding a second item while the first is open", () => {
      const { products, store, find, register } = setUp();
      find("web", "w1");

      products.removeRepository("p1", "web", true);
      register("web2", AGAIN);

      expect(store.hasOpenItem({ repositoryId: "web2", name: "audit" })).toBe(
        true,
      );
      expect(find("web2", "w2")).toBe("previous_open");
      expect(rows()).toMatchObject([
        {
          repositoryId: "web2",
          formerProductId: null,
          formerGithubId: null,
          formerFullName: null,
        },
      ]);
    });

    test("keep a declined problem declined, even if its item is purged in between", () => {
      const { products, find, register, finish, purge } = setUp();
      find("web", "w1");
      finish("w1", "canceled", "cancel");

      products.removeRepository("p1", "web", true);
      purge("w1");
      register("web2", AGAIN);

      expect(find("web2", "w2")).toBe("same_as_declined");
      expect(find("web2", "w3", "other")).toBe("item_added");
    });

    test("survive doing it twice", () => {
      const { products, find, register } = setUp();
      find("web", "w1");

      products.removeRepository("p1", "web", true);
      register("web2", AGAIN);
      products.removeRepository("p1", "web2", true);
      register("web3", AGAIN);

      expect(find("web3", "w2")).toBe("previous_open");
    });

    test("follow the GitHub ID when it was renamed meanwhile", () => {
      const { products, find, register } = setUp();
      find("web", "w1");

      products.removeRepository("p1", "web", true);
      register("web2", { githubId: "R_web", fullName: "acme/site" });

      expect(find("web2", "w2")).toBe("previous_open");
    });

    test("follow the name when the old row had no GitHub ID", () => {
      const { products, find, register } = setUp();
      find("web", "w1");
      db.update(repositories)
        .set({ githubId: null })
        .where(eq(repositories.id, "web"))
        .run();

      products.removeRepository("p1", "web", true);
      register("web2", AGAIN);

      expect(find("web2", "w2")).toBe("previous_open");
    });

    test.each([
      [
        "another repository with the same name",
        { githubId: "R_new", fullName: "acme/web" },
      ],
      ["another product", { ...AGAIN, productId: "p2" }],
    ])("do not pass to %s", (_case, registration) => {
      const { products, find, register } = setUp();
      products.add({ id: "p2", name: "blog", createdAt: AT, updatedAt: AT });
      find("web", "w1");

      products.removeRepository("p1", "web", true);
      register("web2", registration);

      expect(find("web2", "w2")).toBe("item_added");
    });
  });

  // ID のない古い行と、新しい名前で登録し直した行が、同じリポジトリだと分かったとき。
  test("pass to the row that stays when two rows turn out to be one repository", () => {
    const { products, find } = setUp();
    find("web", "w1");
    db.update(repositories)
      .set({ githubId: null })
      .where(eq(repositories.id, "web"))
      .run();

    products.recordRepositoryCheck("web", {
      check: { result: "ok", checkedAt: AT },
      identity: { githubId: "R_api", fullName: "acme/api" },
    });

    expect(rows().map(({ repositoryId }) => repositoryId)).toEqual(["api"]);
    expect(find("api", "w2")).toBe("previous_open");
  });

  // 改名の前に登録した ID のない行と、改名の後に登録した行のうち、後の行を先に外したとき。
  describe("when a row of the same repository stays after the removal", () => {
    const CHECKED = {
      check: { result: "ok", checkedAt: AT },
      identity: { githubId: "R_web", fullName: "acme/web" },
    } as const;

    // `old` は、同じリポジトリだとまだ分かっていない、古い名前の行である。
    const setUpOldRow = (productId = "p1") => {
      const context = setUp();
      const { products, register } = context;
      products.add({ id: "p2", name: "blog", createdAt: AT, updatedAt: AT });
      register("old", { productId });
      db.update(repositories)
        .set({ githubId: null })
        .where(eq(repositories.id, "old"))
        .run();
      return context;
    };

    test("pass to it once GitHub tells they are one repository", () => {
      const { products, find } = setUpOldRow();
      find("web", "w1");
      products.removeRepository("p1", "web", true);

      products.recordRepositoryCheck("old", CHECKED);

      expect(rows()).toMatchObject([
        {
          repositoryId: "old",
          formerProductId: null,
          formerGithubId: null,
          formerFullName: null,
        },
      ]);
      expect(find("old", "w2")).toBe("previous_open");
    });

    test("stay declined", () => {
      const { products, find, finish } = setUpOldRow();
      find("web", "w1");
      finish("w1", "canceled", "cancel");
      products.removeRepository("p1", "web", true);

      products.recordRepositoryCheck("old", CHECKED);

      expect(find("old", "w2")).toBe("same_as_declined");
    });

    // 結び直さない版が、先に ID と名前を書いた行。
    test("pass to it even if its ID and name are already up to date", () => {
      const { products, find } = setUpOldRow();
      find("web", "w1");
      products.removeRepository("p1", "web", true);
      db.update(repositories)
        .set(CHECKED.identity)
        .where(eq(repositories.id, "old"))
        .run();

      products.recordRepositoryCheck("old", CHECKED);

      expect(find("old", "w2")).toBe("previous_open");
    });

    test("pass to it even if the checked row is in another product", () => {
      const { products, find, register } = setUpOldRow("p2");
      register("kept");
      find("web", "w1");
      products.removeRepository("p1", "web", true);
      db.update(repositories)
        .set(CHECKED.identity)
        .where(eq(repositories.id, "kept"))
        .run();

      products.recordRepositoryCheck("old", CHECKED);

      expect(find("kept", "w2")).toBe("previous_open");
    });

    test.each([
      [
        "it is another repository",
        "p1",
        { githubId: "R_old", fullName: "acme/old" },
      ],
      ["it is in another product", "p2", CHECKED.identity],
    ])("do not pass to it when %s", (_case, productId, identity) => {
      const { products, find } = setUpOldRow(productId);
      find("web", "w1");
      products.removeRepository("p1", "web", true);

      products.recordRepositoryCheck("old", { ...CHECKED, identity });

      expect(rows()).toMatchObject([
        { repositoryId: null, formerProductId: "p1", formerGithubId: "R_web" },
      ]);
    });

    // 名前は、別のリポジトリが後から使えるので、同じリポジトリだとは言えない。
    test("do not pass to it by name alone if the removed row had no ID", () => {
      const { products, find } = setUpOldRow();
      find("web", "w1");
      db.update(repositories)
        .set({ githubId: null })
        .where(eq(repositories.id, "web"))
        .run();
      products.removeRepository("p1", "web", true);

      products.recordRepositoryCheck("old", CHECKED);

      expect(rows()).toMatchObject([
        {
          repositoryId: null,
          formerProductId: "p1",
          formerGithubId: null,
          formerFullName: "acme/web",
        },
      ]);
    });
  });

  test("go with their product when it is purged", () => {
    const { products, find } = setUp();
    find("web", "w1");
    find("api", "w2");
    products.removeRepository("p1", "web", true);
    products.markDeleted("p1", AT);

    products.purgeDeletedBefore(AT.getTime(), "factory");

    expect(rows()).toEqual([]);
  });
});
