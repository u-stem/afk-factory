import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { ConfigDraft } from "@/server/domain/config-draft";
import {
  isSameRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { repositoryPreparations } from "@/server/infrastructure/db/schema";
import { createSqlitePreparationRecords } from "@/server/infrastructure/db/sqlite-preparation-records";

const NOW = new Date("2026-12-07T09:00:00.123Z");
const LATER = new Date("2026-12-07T09:05:00.456Z");
const WEB = { githubId: "R_1", fullName: "acme/web" };
const DRAFT: ConfigDraft = {
  setup: [
    {
      run: "bun install",
      source: { path: "package.json", key: null },
      reason: "deps",
    },
  ],
  checks: [{ name: "test", run: "bun test", source: null, reason: "tests" }],
  prTemplate: ".github/pull_request_template.md",
  protectedPaths: [".github/**"],
  excluded: [
    { by: "agent", run: "bun run deploy", reason: "secrets" },
    { by: "factory", rule: "shell_symbols", run: "a && b", reason: "both" },
    { by: "factory", rule: "no_op", run: "git status", reason: "clean" },
  ],
  removedChecks: ["lint"],
  reviewPoints: ["e2e needs a browser"],
  claudeMd: null,
};

// 判断が要る点と、ファクトリーが外した決まりを持たない、古い案の JSON。
const OLD_DRAFT_JSON = JSON.stringify({
  setup: [],
  checks: [{ name: "test", run: "bun test", source: null, reason: "tests" }],
  prTemplate: null,
  protectedPaths: [],
  excluded: [{ by: "factory", run: "a && b", reason: "both" }],
  removedChecks: [],
});

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

function records() {
  return createSqlitePreparationRecords(db);
}

function attempt(
  id: string,
  overrides: Partial<Preparation> = {},
): Preparation {
  return {
    ...newAttempt({
      id,
      repository: WEB,
      trigger: "auto",
      baseSha: null,
      now: NOW,
    }),
    ...overrides,
  };
}

// 行の列を、保存先を通さずに書き換える。壊れた値を作るために使う。
function corrupt(
  id: string,
  values: Partial<typeof repositoryPreparations.$inferInsert>,
) {
  db.update(repositoryPreparations)
    .set(values)
    .where(eq(repositoryPreparations.id, id))
    .run();
}

describe("createSqlitePreparationRecords", () => {
  test("reads back an added attempt with every value", () => {
    const full = attempt("p1", {
      state: "awaiting_approval",
      version: 1,
      draft: DRAFT,
      baseSha: "a".repeat(40),
      sessionId: "s1",
      costUsd: 0.42,
      activeMs: 1234,
      failureDetail: "detail",
      finishedAt: LATER,
    });
    records().add(full);

    expect(records().list()).toEqual([full]);
  });

  test("reads back an attempt with the approval and PR columns", () => {
    const approved = attempt("p1", {
      state: "in_review",
      version: 2,
      approval: {
        setup: ["bun install"],
        checks: [{ name: "test", run: "bun test" }],
        prTemplate: null,
        protectedPaths: [".github/**"],
      },
      verifiedSha: "b".repeat(40),
      commitSha: "c".repeat(40),
      verification: {
        commands: [
          { phase: "setup", name: null, run: "bun install", ok: true },
          { phase: "checks", name: "test", run: "bun test", ok: true },
        ],
        claudeMd: { kind: "added" },
      },
      approvalClaudeMd: true,
      branch: "chore/afk-config",
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
    records().add(approved);

    expect(records().list()).toEqual([approved]);
  });

  test.each([
    ["added", { kind: "added" }],
    ["exists", { kind: "exists", path: "AGENTS.md" }],
    ["ignored", { kind: "ignored" }],
    ["dropped", { kind: "dropped" }],
    ["none", { kind: "none" }],
  ] as const)("reads back a %s CLAUDE.md outcome", (_kind, claudeMd) => {
    const verified = attempt("p1", {
      verification: { commands: [], claudeMd },
    });
    records().add(verified);

    expect(records().list()[0]?.verification?.claudeMd).toEqual(claudeMd);
  });

  test("reads an old verification without a CLAUDE.md outcome as none", () => {
    records().add(attempt("p1"));
    corrupt("p1", { verification: '{"commands":[]}' });

    expect(records().list()[0]?.verification?.claudeMd).toEqual({
      kind: "none",
    });
  });

  test("writes the approval flag of an update", () => {
    records().add(attempt("p1"));

    records().update("p1", "drafting", {
      approvalClaudeMd: true,
      updatedAt: LATER,
    });

    expect(records().list()[0]?.approvalClaudeMd).toBe(true);
  });

  test("reads a row from before the approval flag as not approved", () => {
    records().add(attempt("p1", { approvalClaudeMd: true }));
    corrupt("p1", { approvalClaudeMd: false });

    expect(records().list()[0]?.approvalClaudeMd).toBe(false);
  });

  test.each([
    [
      "check_failed",
      {
        kind: "check_failed",
        phase: "checks",
        name: "test",
        run: "bun test",
        outputTail: "boom",
      },
    ],
    [
      "leftover",
      { kind: "leftover", phase: "setup", paths: ["a"], truncated: false },
    ],
    ["changed", { kind: "changed", paths: ["package.json"], truncated: true }],
    ["interrupted", { kind: "interrupted" }],
    ["unsynced", { kind: "unsynced" }],
    [
      "publish_failed",
      { kind: "publish_failed", reason: "push_failed", detail: null },
    ],
    ["unexpected", { kind: "unexpected" }],
  ] as const)("reads back a %s notice", (_kind, notice) => {
    const noticed = attempt("p1", { notice });
    records().add(noticed);

    expect(records().list()).toEqual([noticed]);
  });

  test("writes the new JSON columns of an update", () => {
    records().add(attempt("p1"));

    records().update("p1", "drafting", {
      approval: {
        setup: [],
        checks: [{ name: "t", run: "bun test" }],
        prTemplate: null,
        protectedPaths: [],
      },
      verification: { commands: [], claudeMd: { kind: "none" } },
      notice: { kind: "unsynced" },
      prNumber: 3,
      updatedAt: LATER,
    });

    expect(records().list()[0]).toMatchObject({
      approval: { checks: [{ name: "t", run: "bun test" }] },
      verification: { commands: [], claudeMd: { kind: "none" } },
      notice: { kind: "unsynced" },
      prNumber: 3,
    });
  });

  test.each(["approval", "verification", "notice"] as const)(
    "clears the %s column when the update sets it to null",
    (column) => {
      records().add(
        attempt("p1", {
          approval: {
            setup: [],
            checks: [{ name: "t", run: "bun test" }],
            prTemplate: null,
            protectedPaths: [],
          },
          verification: { commands: [], claudeMd: { kind: "none" } },
          notice: { kind: "unsynced" },
        }),
      );

      records().update("p1", "drafting", { [column]: null, updatedAt: LATER });

      expect(
        db
          .select({ value: repositoryPreparations[column] })
          .from(repositoryPreparations)
          .get()?.value,
      ).toBeNull();
    },
  );

  test("keeps the notice when the update does not mention it", () => {
    records().add(attempt("p1", { notice: { kind: "unsynced" } }));

    records().update("p1", "drafting", { sessionId: "s", updatedAt: LATER });

    expect(records().list()[0]?.notice).toEqual({ kind: "unsynced" });
  });

  test("reads back an attempt with the failure kind", () => {
    const failed = attempt("p1", { state: "failed", failureKind: "timed_out" });
    records().add(failed);

    expect(records().list()).toEqual([failed]);
  });

  test("lists attempts by creation time, then ID", () => {
    records().add(attempt("p2", { createdAt: LATER }));
    records().add(attempt("p3"));
    records().add(attempt("p1"));

    expect(
      records()
        .list()
        .map((row) => row.id),
    ).toEqual(["p1", "p3", "p2"]);
  });

  test("updates an attempt in the expected state", () => {
    records().add(attempt("p1"));

    records().update("p1", "drafting", {
      state: "failed",
      failureKind: "timed_out",
      updatedAt: LATER,
    });

    expect(records().list()[0]?.state).toBe("failed");
  });

  test("returns true when it updated an attempt", () => {
    records().add(attempt("p1"));

    expect(
      records().update("p1", "drafting", { state: "done", updatedAt: LATER }),
    ).toBe(true);
  });

  test("writes the draft of an update as JSON", () => {
    records().add(attempt("p1"));

    records().update("p1", "drafting", { draft: DRAFT, updatedAt: LATER });

    expect(records().list()[0]?.draft).toEqual(DRAFT);
  });

  test("reads an old draft without review points as having none", () => {
    records().add(attempt("p1"));
    corrupt("p1", { draft: OLD_DRAFT_JSON });

    expect(records().list()[0]?.draft?.reviewPoints).toEqual([]);
  });

  test("reads an old draft without CLAUDE.md as having none", () => {
    records().add(attempt("p1"));
    corrupt("p1", { draft: OLD_DRAFT_JSON });

    expect(records().list()[0]?.draft?.claudeMd).toBeNull();
  });

  test("writes and reads the CLAUDE.md of a draft", () => {
    records().add(attempt("p1"));

    records().update("p1", "drafting", {
      draft: { ...DRAFT, claudeMd: "# web\n" },
      updatedAt: LATER,
    });

    expect(records().list()[0]?.draft?.claudeMd).toBe("# web\n");
  });

  test("reads a command the factory excluded in an old draft as one with shell symbols", () => {
    records().add(attempt("p1"));
    corrupt("p1", { draft: OLD_DRAFT_JSON });

    expect(records().list()[0]?.draft?.excluded).toEqual([
      { by: "factory", rule: "shell_symbols", run: "a && b", reason: "both" },
    ]);
  });

  test("clears the draft when the update sets it to null", () => {
    records().add(attempt("p1", { draft: DRAFT }));

    records().update("p1", "drafting", { draft: null, updatedAt: LATER });

    expect(records().list()[0]?.draft).toBeNull();
  });

  test("keeps the draft when the update does not mention it", () => {
    records().add(attempt("p1", { draft: DRAFT }));

    records().update("p1", "drafting", { sessionId: "s", updatedAt: LATER });

    expect(records().list()[0]?.draft).toEqual(DRAFT);
  });

  test("leaves an attempt in another state unchanged", () => {
    records().add(attempt("p1", { state: "dismissed" }));

    expect(
      records().update("p1", "drafting", { state: "failed", updatedAt: LATER }),
    ).toBe(false);
  });

  test("returns false for an unknown ID", () => {
    expect(
      records().update("none", "drafting", { state: "done", updatedAt: LATER }),
    ).toBe(false);
  });

  test.each([
    ["state", { state: "bogus" }],
    ["trigger", { trigger: "robot" }],
    ["failure_kind", { failureKind: "exploded" }],
    ["draft", { draft: '{"setup":1}' }],
    ["draft", { draft: "not json" }],
    [
      "draft",
      {
        draft: JSON.stringify({
          ...JSON.parse(OLD_DRAFT_JSON),
          excluded: [{ by: "factory", rule: "bogus", run: "a", reason: "r" }],
        }),
      },
    ],
    ["approval", { approval: '{"setup":1}' }],
    ["approval", { approval: "not json" }],
    ["verification", { verification: '{"commands":[{"ok":1}]}' }],
    ["notice", { notice: '{"kind":"exploded"}' }],
    ["notice", { notice: "not json" }],
  ])("throws on an invalid %s", (column, values) => {
    records().add(attempt("p1"));
    corrupt("p1", values);

    expect(() => records().list()).toThrow(
      `Invalid preparation row p1: ${column}`,
    );
  });
});

describe("latest", () => {
  const API = { githubId: "R_2", fullName: "acme/api" };
  const EARLIER = new Date("2026-12-07T08:00:00.000Z");

  function attemptFor(
    id: string,
    repository: RepositoryOwner,
    overrides: Partial<Preparation> = {},
  ): Preparation {
    return attempt(id, {
      githubId: repository.githubId,
      fullName: repository.fullName,
      ...overrides,
    });
  }

  test("returns undefined when the repository has no attempt", () => {
    records().add(attemptFor("p1", API));

    expect(records().latest(WEB)).toBeUndefined();
  });

  test("returns the newest attempt of the repository", () => {
    records().add(attemptFor("p1", WEB, { createdAt: EARLIER }));
    records().add(attemptFor("p2", WEB, { createdAt: LATER }));
    records().add(attemptFor("p3", WEB));

    expect(records().latest(WEB)?.id).toBe("p2");
  });

  test("breaks a tie of creation time by the larger ID", () => {
    records().add(attemptFor("p2", WEB));
    records().add(attemptFor("p1", WEB));

    expect(records().latest(WEB)?.id).toBe("p2");
  });

  test("ignores the attempts of other repositories", () => {
    records().add(attemptFor("p1", WEB));
    records().add(attemptFor("p2", API, { createdAt: LATER }));

    expect(records().latest(WEB)?.id).toBe("p1");
  });

  test("reads back every value of the attempt it returns", () => {
    const full = attemptFor("p1", WEB, {
      state: "awaiting_approval",
      version: 1,
      draft: DRAFT,
    });
    records().add(full);

    expect(records().latest(WEB)).toEqual(full);
  });

  test("does not parse the columns of the older attempts", () => {
    records().add(attemptFor("p1", WEB, { createdAt: EARLIER }));
    records().add(attemptFor("p2", WEB, { createdAt: LATER }));
    corrupt("p1", { draft: "not json" });

    expect(records().latest(WEB)?.id).toBe("p2");
  });

  test("does not parse the older of an ID attempt and an ID-less attempt", () => {
    records().add(
      attemptFor(
        "p1",
        { githubId: null, fullName: "acme/web" },
        { createdAt: EARLIER },
      ),
    );
    records().add(attemptFor("p2", WEB, { createdAt: LATER }));
    corrupt("p1", { draft: "not json" });

    expect(records().latest(WEB)?.id).toBe("p2");
  });

  test("prefers an ID-less attempt that is newer than the attempts with the ID", () => {
    records().add(attemptFor("p1", WEB, { createdAt: EARLIER }));
    records().add(
      attemptFor(
        "p2",
        { githubId: null, fullName: "acme/web" },
        { createdAt: LATER },
      ),
    );

    expect(records().latest(WEB)?.id).toBe("p2");
  });

  test("throws on an invalid column of the newest attempt", () => {
    records().add(attemptFor("p1", WEB));
    corrupt("p1", { state: "bogus" });

    expect(() => records().latest(WEB)).toThrow(
      "Invalid preparation row p1: state",
    );
  });

  // 見分け方の SSOT は domain の `isSameRepository`。SQL の選び方が、それと同じ答えになることを確かめる。
  const identities: readonly RepositoryOwner[] = [
    { githubId: "R_1", fullName: "acme/web" },
    { githubId: "R_1", fullName: "acme/renamed" },
    { githubId: "R_9", fullName: "acme/web" },
    { githubId: null, fullName: "acme/web" },
    { githubId: null, fullName: "ACME/Web" },
    { githubId: null, fullName: "acme/other" },
  ];

  const label = (owner: RepositoryOwner) =>
    `${owner.githubId ?? "no ID"} ${owner.fullName}`;

  test.each(
    identities.flatMap((stored, index) =>
      identities.map(
        (asked) =>
          [
            `${label(stored)} stored, ${label(asked)} asked`,
            stored,
            asked,
            index,
          ] as const,
      ),
    ),
  )("agrees with isSameRepository (%s)", (_case, stored, asked, index) => {
    records().add(attemptFor(`p${index}`, stored));

    expect(records().latest(asked)?.id === `p${index}`).toBe(
      isSameRepository(asked, stored),
    );
  });

  test("returns the newest of attempts that mix an ID and a name match", () => {
    records().add(
      attemptFor(
        "p1",
        { githubId: null, fullName: "acme/web" },
        { createdAt: EARLIER },
      ),
    );
    records().add(attemptFor("p2", WEB, { createdAt: LATER }));
    records().add(
      attemptFor(
        "p3",
        { githubId: null, fullName: "ACME/WEB" },
        { createdAt: NOW },
      ),
    );

    expect(records().latest(WEB)?.id).toBe("p2");
  });
});
