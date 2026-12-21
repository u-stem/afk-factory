import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { repositoryCandidateCache } from "@/server/infrastructure/db/schema";
import { createSqliteRepositoryCandidateCache } from "@/server/infrastructure/db/sqlite-repository-candidate-cache";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const FETCHED_AT = new Date("2026-12-05T09:00:00.000Z");
const LATER = new Date("2026-12-05T09:30:00.000Z");
const WEB = { githubId: "R_1", fullName: "acme/web", isPrivate: false };
const API = { githubId: "R_2", fullName: "acme/api", isPrivate: true };

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

describe("createSqliteRepositoryCandidateCache", () => {
  test("reads nothing before the first write", () => {
    expect(createSqliteRepositoryCandidateCache(db).read()).toBeUndefined();
  });

  test("reads back the list and its time", () => {
    const cache = createSqliteRepositoryCandidateCache(db);

    cache.write({ fetchedAt: FETCHED_AT, candidates: [WEB, API] });

    expect(cache.read()).toEqual({
      fetchedAt: FETCHED_AT,
      candidates: [WEB, API],
    });
  });

  test("keeps the time of an empty list", () => {
    const cache = createSqliteRepositoryCandidateCache(db);

    cache.write({ fetchedAt: FETCHED_AT, candidates: [] });

    expect(cache.read()).toEqual({ fetchedAt: FETCHED_AT, candidates: [] });
  });

  test("replaces the whole list", () => {
    const cache = createSqliteRepositoryCandidateCache(db);
    cache.write({ fetchedAt: FETCHED_AT, candidates: [WEB, API] });

    cache.write({ fetchedAt: LATER, candidates: [API] });

    expect(cache.read()).toEqual({ fetchedAt: LATER, candidates: [API] });
  });

  test("stops at a list of the wrong shape", () => {
    db.insert(repositoryCandidateCache)
      .values({ id: 1, fetchedAt: FETCHED_AT, items: '[{"githubId":1}]' })
      .run();

    expect(() => createSqliteRepositoryCandidateCache(db).read()).toThrow(
      "Invalid repository candidate cache: items invalid_value",
    );
  });

  test("stops at a list that is not JSON", () => {
    db.insert(repositoryCandidateCache)
      .values({ id: 1, fetchedAt: FETCHED_AT, items: "not json" })
      .run();

    expect(() => createSqliteRepositoryCandidateCache(db).read()).toThrow(
      "Invalid repository candidate cache: items invalid_value",
    );
  });
});
