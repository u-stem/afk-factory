import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { ScheduledCheckWrite } from "@/server/application/ports/scheduled-check-store";
import { isReadableSettingChange } from "@/server/domain/setting-change";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { scheduledChecks } from "@/server/infrastructure/db/schema";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteScheduledCheckStore } from "@/server/infrastructure/db/sqlite-scheduled-check-store";
import { createSqliteSettingChangeRepository } from "@/server/infrastructure/db/sqlite-setting-change-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-01T09:00:00.000Z");
const DUE = new Date("2026-12-02T00:00:00.000Z");
const OPTIONS = { clock: { now: () => AT }, entry: "api" } as const;

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// 2つのプロダクトを作る。p1 は web と api、p2 は web を持つ。
function setUp() {
  const products = createSqliteProductRepository(db, OPTIONS);
  const store = createSqliteScheduledCheckStore(db, OPTIONS);
  for (const id of ["p1", "p2"]) {
    products.add({ id, name: id, createdAt: AT, updatedAt: AT });
  }
  const register = (
    id: string,
    productId: string,
    fullName: string,
    githubId: string | null,
  ) =>
    products.addRepository({
      id,
      productId,
      fullName,
      githubId,
      createdAt: AT,
    });
  register("p1-web", "p1", "acme/web", "R_1");
  register("p1-api", "p1", "acme/api", "R_2");
  register("p2-web", "p2", "acme/web", "R_1");
  return { products, store, register };
}

function write(
  changes: Partial<ScheduledCheckWrite> = {},
): ScheduledCheckWrite {
  return {
    id: "c1",
    productId: "p1",
    repositoryId: "p1-web",
    name: "audit",
    enabled: true,
    approvedCommand: "bun audit",
    schedule: { cadence: "weekly", weekday: 1, minuteOfDay: 540 },
    passGhLogin: false,
    nextDueAt: DUE,
    ...changes,
  };
}

function stored(changes: Partial<ScheduledCheckWrite> = {}) {
  const { productId: _product, nextDueAt: _due, ...setting } = write(changes);
  return setting;
}

function rows() {
  return db
    .select({
      id: scheduledChecks.id,
      enabled: scheduledChecks.enabled,
      nextDueAt: scheduledChecks.nextDueAt,
    })
    .from(scheduledChecks)
    .all();
}

// 古い順の、定期の確認の履歴。
function history() {
  return createSqliteSettingChangeRepository(db)
    .list({ since: null, until: null, limit: 100 })
    .filter(isReadableSettingChange)
    .filter(({ key }) => key === "scheduledCheck")
    .toReversed();
}

describe("save", () => {
  test("adds a setting and records it", () => {
    const { store } = setUp();

    expect(store.save(write())).toBe("saved");

    expect(store.list("p1")).toEqual([stored()]);
    expect(rows()).toEqual([{ id: "c1", enabled: true, nextDueAt: DUE }]);
    expect(history()).toMatchObject([
      {
        scope: "repository",
        targetId: "p1-web",
        targetLabel: "acme/web",
        before: null,
        after: { name: "audit", command: "bun audit", enabled: "true" },
        entry: "api",
      },
    ]);
    expect(history()[0]?.changedAt).toEqual(AT);
  });

  test("replaces the setting of the same name and keeps its ID", () => {
    const { store } = setUp();
    store.save(write());
    const changes = {
      approvedCommand: "true",
      schedule: { cadence: "monthly", monthDay: 31, minuteOfDay: 0 },
      passGhLogin: true,
    } as const;

    expect(store.save(write({ id: "c2", ...changes }))).toBe("saved");

    expect(store.list("p1")).toEqual([stored(changes)]);
    expect(history().at(-1)).toMatchObject({
      before: { command: "bun audit", cadence: "weekly" },
      after: { command: "true", cadence: "monthly", passGhLogin: "true" },
    });
  });

  test("records nothing when nothing changed", () => {
    const { store } = setUp();
    store.save(write());

    store.save(write({ id: "c2" }));

    expect(history()).toHaveLength(1);
  });

  test("keeps other names and other repositories apart", () => {
    const { store } = setUp();
    store.save(write());
    store.save(write({ id: "c2", name: "contract" }));
    store.save(write({ id: "c3", repositoryId: "p1-api" }));

    expect(store.list("p1").map(({ id }) => id)).toEqual(["c1", "c2", "c3"]);
  });

  test("does not run the same check of one repository in two products", () => {
    const { store } = setUp();
    store.save(write());
    const other = { id: "c2", productId: "p2", repositoryId: "p2-web" };

    expect(store.save(write(other))).toBe("scheduled_elsewhere");
    expect(store.list("p2")).toEqual([]);
    // 切のままか、名前が違えば、ぶつからない。
    expect(store.save(write({ ...other, enabled: false }))).toBe("saved");
    expect(store.save(write({ ...other, id: "c3", name: "x" }))).toBe("saved");
  });

  test("does not mix up another repository that has a check of the same name", () => {
    const { store, register } = setUp();
    register("p2-api", "p2", "acme/other", "R_3");
    store.save(write());

    expect(
      store.save(write({ id: "c2", productId: "p2", repositoryId: "p2-api" })),
    ).toBe("saved");
  });

  test("runs in another product once the first one is deleted", () => {
    const { products, store } = setUp();
    store.save(write());
    products.markDeleted("p1", AT);

    expect(
      store.save(write({ id: "c2", productId: "p2", repositoryId: "p2-web" })),
    ).toBe("saved");
  });

  test.each([
    ["of another product", { repositoryId: "p2-web" }],
    ["that is not there", { repositoryId: "none" }],
  ])("does not write for a repository %s", (_case, changes) => {
    const { store } = setUp();

    expect(store.save(write(changes))).toBe("repository_not_found");
    expect(rows()).toEqual([]);
  });

  test("does not write for a deleted product", () => {
    const { products, store } = setUp();
    products.markDeleted("p1", AT);

    expect(store.save(write())).toBe("repository_not_found");
  });
});

describe("list", () => {
  test("stops at a row with a cadence that it does not know", () => {
    const { store } = setUp();
    store.save(write());
    db.run(sql`UPDATE scheduled_checks SET cadence = 'hourly'`);

    expect(() => store.list("p1")).toThrow(
      "Invalid scheduled check row c1: schedule",
    );
  });

  test("has nothing for a deleted product", () => {
    const { products, store } = setUp();
    store.save(write());
    products.markDeleted("p1", AT);

    expect(store.list("p1")).toEqual([]);
  });
});

describe("remove", () => {
  test("removes the setting and records it", () => {
    const { store } = setUp();
    store.save(write());

    expect(store.remove("p1", "c1")).toBe(true);

    expect(rows()).toEqual([]);
    expect(history().at(-1)).toMatchObject({
      before: { name: "audit" },
      after: null,
    });
  });

  test("does not remove a setting through another product", () => {
    const { store } = setUp();
    store.save(write());

    expect(store.remove("p2", "c1")).toBe(false);
    expect(rows()).toHaveLength(1);
  });

  test("does not remove a setting of a deleted product", () => {
    const { products, store } = setUp();
    store.save(write());
    products.markDeleted("p1", AT);

    expect(store.remove("p1", "c1")).toBe(false);
  });
});

describe("the writes of the products", () => {
  test("switch the checks off when the product is deleted, and leave them off when it is restored", () => {
    const { products, store } = setUp();
    store.save(write());
    store.save(write({ id: "c2", name: "off", enabled: false }));

    products.markDeleted("p1", AT);
    products.restore("p1");

    expect(rows()).toEqual([
      { id: "c1", enabled: false, nextDueAt: null },
      { id: "c2", enabled: false, nextDueAt: DUE },
    ]);
    expect(history()).toHaveLength(3);
    expect(history().at(-1)).toMatchObject({
      before: { name: "audit", enabled: "true" },
      after: { name: "audit", enabled: "false" },
      entry: "api",
    });
  });

  test("remove the settings of a repository with it", () => {
    const { products, store } = setUp();
    store.save(write());
    store.save(write({ id: "c2", repositoryId: "p1-api" }));

    expect(products.removeRepository("p1", "p1-web", true)).toEqual({
      kind: "removed",
    });

    expect(rows().map(({ id }) => id)).toEqual(["c2"]);
    expect(history().at(-1)).toMatchObject({
      targetId: "p1-web",
      after: null,
      entry: "api",
    });
  });

  test("remove the settings of a product that is purged", () => {
    const { products, store } = setUp();
    store.save(write());
    store.save(
      write({
        id: "c2",
        productId: "p2",
        repositoryId: "p2-web",
        enabled: false,
      }),
    );
    products.markDeleted("p1", AT);

    expect(products.purgeDeletedBefore(AT.getTime(), "factory")).toBe(1);

    expect(rows().map(({ id }) => id)).toEqual(["c2"]);
    expect(history().at(-1)).toMatchObject({ after: null, entry: "factory" });
  });

  test("remove the settings of a row that is merged into another row of the same repository", () => {
    const { products, store, register } = setUp();
    // GitHub の ID を持たない古い行が、改名の前の名前で残っている。
    register("p1-old", "p1", "acme/old", null);
    for (const [id, repositoryId] of [
      ["c1", "p1-web"],
      ["c2", "p1-old"],
    ] as const) {
      store.save(write({ id, repositoryId, enabled: false }));
    }

    products.recordRepositoryCheck("p1-old", {
      check: { result: "ok", checkedAt: AT },
      identity: { githubId: "R_1", fullName: "acme/web" },
    });

    expect(rows()).toHaveLength(1);
    expect(history().at(-1)).toMatchObject({ after: null, entry: "factory" });
  });
});
