import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { GithubOwner } from "@/server/domain/github-owner";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteGithubOwnerRepository } from "@/server/infrastructure/db/sqlite-github-owner-repository";

const EARLIER = new Date("2026-12-03T09:00:00.123Z");
const LATER = new Date("2026-12-03T10:00:00.456Z");
const LIMIT = 10;

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

function owner(id: string, name: string, createdAt = EARLIER): GithubOwner {
  return { id, name, createdAt };
}

function listNames(): string[] {
  return createSqliteGithubOwnerRepository(db)
    .list()
    .map((stored) => stored.name);
}

describe("createSqliteGithubOwnerRepository", () => {
  test("returns added for a new owner", () => {
    const repository = createSqliteGithubOwnerRepository(db);

    expect(repository.add(owner("o1", "acme"), LIMIT)).toBe("added");
  });

  test("lists an added owner with its values", () => {
    const repository = createSqliteGithubOwnerRepository(db);
    repository.add(owner("o1", "Acme"), LIMIT);

    expect(repository.list()).toEqual([owner("o1", "Acme")]);
  });

  test("lists owners in the order they were registered", () => {
    const repository = createSqliteGithubOwnerRepository(db);
    repository.add(owner("o1", "second", LATER), LIMIT);
    repository.add(owner("o2", "first", EARLIER), LIMIT);

    expect(listNames()).toEqual(["first", "second"]);
  });

  test("orders owners registered at the same time by id", () => {
    const repository = createSqliteGithubOwnerRepository(db);
    repository.add(owner("o2", "second"), LIMIT);
    repository.add(owner("o1", "first"), LIMIT);

    expect(listNames()).toEqual(["first", "second"]);
  });

  test.each([
    ["same case", "acme"],
    ["other case", "ACME"],
  ])(
    "rejects an owner that is already registered ignoring case (%s)",
    (_case, name) => {
      const repository = createSqliteGithubOwnerRepository(db);
      repository.add(owner("o1", "acme"), LIMIT);

      expect(repository.add(owner("o2", name), LIMIT)).toBe(
        "already_registered",
      );
    },
  );

  test("returns limit_reached when the limit is full", () => {
    const repository = createSqliteGithubOwnerRepository(db);
    repository.add(owner("o1", "a"), 2);
    repository.add(owner("o2", "b"), 2);

    expect(repository.add(owner("o3", "c"), 2)).toBe("limit_reached");
  });

  test("does not store an owner over the limit", () => {
    const repository = createSqliteGithubOwnerRepository(db);
    repository.add(owner("o1", "a"), 2);
    repository.add(owner("o2", "b"), 2);

    repository.add(owner("o3", "c"), 2);

    expect(listNames()).toEqual(["a", "b"]);
  });

  test("rethrows a write error other than a name conflict", () => {
    const repository = createSqliteGithubOwnerRepository(db);
    repository.add(owner("o1", "acme"), LIMIT);

    expect(() => repository.add(owner("o1", "other"), LIMIT)).toThrow(
      "UNIQUE constraint failed: github_owners.id",
    );
  });

  test("returns true after removing an owner", () => {
    const repository = createSqliteGithubOwnerRepository(db);
    repository.add(owner("o1", "acme"), LIMIT);

    expect(repository.remove("o1")).toBe(true);
  });

  test("returns false for an owner that is not there", () => {
    const repository = createSqliteGithubOwnerRepository(db);

    expect(repository.remove("missing")).toBe(false);
  });

  test("leaves a removed owner out of the list", () => {
    const repository = createSqliteGithubOwnerRepository(db);
    repository.add(owner("o1", "acme"), LIMIT);
    repository.add(owner("o2", "me"), LIMIT);

    repository.remove("o1");

    expect(listNames()).toEqual(["me"]);
  });

  test("accepts the name of a removed owner again", () => {
    const repository = createSqliteGithubOwnerRepository(db);
    repository.add(owner("o1", "acme"), LIMIT);
    repository.remove("o1");

    expect(repository.add(owner("o2", "acme"), LIMIT)).toBe("added");
  });
});
