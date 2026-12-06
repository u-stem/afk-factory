import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { NewCiAcceptance } from "@/server/application/ports/ci-exposure-records";
import {
  type CiFinding,
  ENVIRONMENT_CI_SOURCES,
  REPOSITORY_CI_SOURCES,
  WORKFLOW_FILES_SOURCE,
} from "@/server/domain/ci-exposure";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  repositories,
  repositoryCiAcceptances,
} from "@/server/infrastructure/db/schema";
import { createSqliteCiExposureRecords } from "@/server/infrastructure/db/sqlite-ci-exposure-records";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";

const CREATED_AT = new Date("2026-12-05T08:00:00.000Z");
const CHECKED_AT = new Date("2026-12-05T09:00:00.123Z");
const DECIDED_AT = new Date("2026-12-05T09:05:00.456Z");
const LATER = new Date("2026-12-05T09:10:00.789Z");

const NPM_TOKEN: CiFinding = { kind: "repository_secret", name: "NPM_TOKEN" };
const API_KEY: CiFinding = {
  kind: "environment_secret",
  environment: "preview",
  name: "API_KEY",
};

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
  addProduct("p1");
  addRepository("p1", "r1", "acme/web", "R_1");
});

afterEach(() => {
  db.$client.close();
});

function records() {
  return createSqliteCiExposureRecords(db);
}

function addProduct(id: string): void {
  createSqliteProductRepository(db).add({
    id,
    name: `Name of ${id}`,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
}

function addRepository(
  productId: string,
  id: string,
  fullName: string,
  githubId: string | null,
): void {
  createSqliteProductRepository(db).addRepository({
    id,
    productId,
    fullName,
    githubId,
    createdAt: CREATED_AT,
  });
}

function acceptance(overrides: Partial<NewCiAcceptance> = {}): NewCiAcceptance {
  return {
    id: "a1",
    productId: "p1",
    githubId: "R_1",
    fullName: "acme/web",
    choice: "accept",
    accepted: [NPM_TOKEN],
    decidedAt: DECIDED_AT,
    ...overrides,
  };
}

describe("createSqliteCiExposureRecords", () => {
  test("finds a repository that was not checked yet", () => {
    expect(records().find("p1", "r1")).toEqual({
      repository: {
        id: "r1",
        productId: "p1",
        fullName: "acme/web",
        githubId: "R_1",
      },
      check: null,
      acceptance: null,
    });
  });

  test("reads back a recorded check", () => {
    records().recordCheck("r1", {
      findings: [NPM_TOKEN, API_KEY],
      checkedAt: CHECKED_AT,
      actionsEnabled: true,
    });

    expect(records().find("p1", "r1")?.check).toEqual({
      findings: [NPM_TOKEN, API_KEY],
      checkedAt: CHECKED_AT,
      actionsEnabled: true,
    });
  });

  test.each<[string, CiFinding]>([
    ...REPOSITORY_CI_SOURCES.map((source): [string, CiFinding] => [
      source,
      { kind: "unreadable", source, environment: null },
    ]),
    ...ENVIRONMENT_CI_SOURCES.map((source): [string, CiFinding] => [
      source,
      { kind: "unreadable", source, environment: "preview" },
    ]),
  ])("reads back an unreadable finding unchanged (%s)", (_source, finding) => {
    records().recordCheck("r1", {
      findings: [finding],
      checkedAt: CHECKED_AT,
      actionsEnabled: true,
    });

    expect(records().find("p1", "r1")?.check?.findings).toEqual([finding]);
  });

  test.each<[string, CiFinding]>([
    [
      "base-context workflow",
      {
        kind: "base_context_workflow",
        path: ".github/workflows/a.yml",
        trigger: "pull_request_target",
      },
    ],
    [
      "unreadable workflow file",
      {
        kind: "unreadable",
        source: WORKFLOW_FILES_SOURCE,
        environment: null,
        path: ".github/workflows/a.yml",
      },
    ],
  ])("reads back a workflow finding unchanged (%s)", (_case, finding) => {
    records().recordCheck("r1", {
      findings: [finding],
      checkedAt: CHECKED_AT,
      actionsEnabled: true,
    });

    expect(records().find("p1", "r1")?.check?.findings).toEqual([finding]);
  });

  test("finds a repository by its full name", () => {
    expect(records().findByName("p1", "acme/web")?.repository.id).toBe("r1");
  });

  test.each([
    ["another product", "p2", "r1"],
    ["an unknown repository", "p1", "r9"],
  ])("finds nothing (%s)", (_case, productId, repositoryId) => {
    expect(records().find(productId, repositoryId)).toBeUndefined();
  });

  test("finds nothing under a deleted product", () => {
    createSqliteProductRepository(db).markDeleted("p1", LATER);

    expect(records().findByName("p1", "acme/web")).toBeUndefined();
  });

  test("reads the latest acceptance of the repository", () => {
    records().addAcceptance(acceptance({ id: "a1", accepted: [] }));
    records().addAcceptance(acceptance({ id: "a2", decidedAt: LATER }));

    expect(records().find("p1", "r1")?.acceptance).toEqual({
      accepted: [NPM_TOKEN],
      decidedAt: LATER,
      choice: "accept",
    });
  });

  test("reads an acceptance without an id by the name, ignoring case", () => {
    records().addAcceptance(
      acceptance({ githubId: null, fullName: "Acme/Web" }),
    );

    expect(records().find("p1", "r1")?.acceptance).toEqual({
      accepted: [NPM_TOKEN],
      decidedAt: DECIDED_AT,
      choice: "accept",
    });
  });

  test("ignores an acceptance in another product", () => {
    addProduct("p2");
    records().addAcceptance(acceptance({ productId: "p2" }));

    expect(records().find("p1", "r1")?.acceptance).toBeNull();
  });

  test("keeps an acceptance across removing and registering the repository again", () => {
    records().addAcceptance(acceptance());
    createSqliteProductRepository(db).removeRepository("p1", "r1", true);
    addRepository("p1", "r2", "acme/web", "R_1");

    expect(records().find("p1", "r2")?.acceptance).toEqual({
      accepted: [NPM_TOKEN],
      decidedAt: DECIDED_AT,
      choice: "accept",
    });
  });

  test("adds acceptances without changing earlier ones", () => {
    records().addAcceptance(acceptance({ id: "a1" }));
    records().addAcceptance(
      acceptance({
        id: "a2",
        accepted: [],
        decidedAt: LATER,
        choice: "accept",
      }),
    );

    expect(db.select().from(repositoryCiAcceptances).all()).toEqual([
      {
        id: "a1",
        productId: "p1",
        githubId: "R_1",
        fullName: "acme/web",
        choice: "accept",
        accepted: JSON.stringify([NPM_TOKEN]),
        decidedAt: DECIDED_AT,
      },
      {
        id: "a2",
        productId: "p1",
        githubId: "R_1",
        fullName: "acme/web",
        choice: "accept",
        accepted: "[]",
        decidedAt: LATER,
      },
    ]);
  });

  test("lists the records of a product by the repository id", () => {
    addRepository("p1", "r2", "acme/api", "R_2");
    records().recordCheck("r2", {
      findings: [],
      checkedAt: CHECKED_AT,
      actionsEnabled: true,
    });

    expect(records().listByProduct("p1").get("r2")?.check).toEqual({
      findings: [],
      checkedAt: CHECKED_AT,
      actionsEnabled: true,
    });
  });

  test("lists nothing under a deleted product", () => {
    createSqliteProductRepository(db).markDeleted("p1", LATER);

    expect(records().listByProduct("p1").size).toBe(0);
  });

  test.each([
    ["not JSON", "{"],
    ["another shape", '[{"kind":"secret"}]'],
  ])("refuses a check it cannot read (%s)", (_case, text) => {
    db.update(repositories)
      .set({ ciExposure: text, ciCheckedAt: CHECKED_AT })
      .where(eq(repositories.id, "r1"))
      .run();

    expect(() => records().find("p1", "r1")).toThrow(
      "Invalid repository row r1: findings invalid_value",
    );
  });

  test.each([
    ["only the findings", { ciExposure: "[]", ciCheckedAt: null }],
    ["only the time", { ciExposure: null, ciCheckedAt: CHECKED_AT }],
  ])("reads a half-written check as unchecked (%s)", (_case, columns) => {
    db.update(repositories).set(columns).where(eq(repositories.id, "r1")).run();

    expect(records().find("p1", "r1")?.check).toBeNull();
  });

  test("refuses an acceptance it cannot read", () => {
    db.insert(repositoryCiAcceptances)
      .values({
        id: "a1",
        productId: "p1",
        githubId: "R_1",
        fullName: "acme/web",
        choice: "accept",
        accepted: "{",
        decidedAt: DECIDED_AT,
      })
      .run();

    expect(() => records().find("p1", "r1")).toThrow(
      "Invalid CI acceptance row a1: findings invalid_value",
    );
  });

  test("reads back that Actions was disabled", () => {
    records().recordCheck("r1", {
      findings: [],
      checkedAt: CHECKED_AT,
      actionsEnabled: false,
    });

    expect(records().find("p1", "r1")?.check?.actionsEnabled).toBe(false);
  });

  test("reads a check written before the Actions column as enabled", () => {
    db.update(repositories)
      .set({
        ciExposure: "[]",
        ciCheckedAt: CHECKED_AT,
        ciActionsEnabled: null,
      })
      .where(eq(repositories.id, "r1"))
      .run();

    expect(records().find("p1", "r1")?.check?.actionsEnabled).toBe(true);
  });

  test("reads back the choice of the latest acceptance", () => {
    records().addAcceptance(acceptance({ choice: "hold_ci_files" }));

    expect(records().find("p1", "r1")?.acceptance?.choice).toBe(
      "hold_ci_files",
    );
  });

  test("refuses an acceptance with an unknown choice", () => {
    db.insert(repositoryCiAcceptances)
      .values({
        id: "a1",
        productId: "p1",
        githubId: "R_1",
        fullName: "acme/web",
        choice: "maybe",
        accepted: "[]",
        decidedAt: DECIDED_AT,
      })
      .run();

    expect(() => records().find("p1", "r1")).toThrow(
      "Invalid CI acceptance row a1: choice invalid_value",
    );
  });
});
