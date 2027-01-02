import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq, sql } from "drizzle-orm";

import type { AuditSighting } from "@/server/domain/audit-attribution";
import type { InvestigationReport } from "@/server/domain/investigation";
import type { MetricsPeriod } from "@/server/domain/metrics";
import type { MetricsScope } from "@/server/domain/metrics-scope";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditProposals,
  auditProposalSightings,
  audits,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import { createSqliteAuditProposalLinkStore } from "@/server/infrastructure/db/sqlite-audit-proposal-link-store";
import { createSqliteAuditProposalStore } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const T1 = new Date("2026-12-01T00:00:00.000Z");
const T2 = new Date("2026-12-02T00:00:00.000Z");
const T3 = new Date("2026-12-03T00:00:00.000Z");
const ALL: MetricsPeriod = { since: null, until: null };

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function items() {
  return createSqliteWorkItemRepository(db);
}

function store() {
  return createSqliteAuditProposalStore(db);
}

function auditItem(id: string, createdAt: Date = T1): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "investigation",
    description: "",
    productId: null,
    repository: null,
    source: "audit",
    status: "todo",
    causedBy: null,
    pattern: null,
    createdAt,
    updatedAt: createdAt,
  };
}

// 監査のタスクを足す。見直す PR を作った実行も、足してよい。
function addAudit(
  id: string,
  options: { createdAt?: Date; pullRequest?: boolean } = {},
) {
  items().add(auditItem(id, options.createdAt));
  if (options.pullRequest === false) {
    db.insert(audits)
      .values({
        workItemId: id,
        runId: `gone-${id}`,
        mergeCommitSha: "a".repeat(40),
        createdAt: options.createdAt ?? T1,
      })
      .run();
    return;
  }
  items().add({ ...auditItem(`origin-${id}`), source: "ui", kind: "feature" });
  const runRepository = createSqliteRunRepository(db);
  runRepository.add({
    extensionRepository: null,
    extensionSha: null,
    id: `run-${id}`,
    workItemId: `origin-${id}`,
    attempt: 1,
    repository: "acme/blog",
    branch: `feature/${id}`,
    startedAt: T1,
  });
  runRepository.update(`run-${id}`, { prNumber: 7 });
  db.insert(audits)
    .values({
      workItemId: id,
      runId: `run-${id}`,
      mergeCommitSha: "a".repeat(40),
      createdAt: options.createdAt ?? T1,
    })
    .run();
}

function sighting(overrides: Partial<AuditSighting> = {}): AuditSighting {
  return {
    index: 0,
    severity: "moderate",
    stage: "レビュー",
    target: "ファクトリーの仕組み",
    proposal: { kind: "new", title: "Show the diff to the review" },
    aspect: null,
    ...overrides,
  };
}

// 監査の報告が確定する状態の変更で、記録を書く。
function report(
  id: string,
  sightings: readonly AuditSighting[],
  at: Date = T2,
  to: "reported" | "done" | "recorded" = "reported",
  unreadable = 0,
) {
  const change = {
    at,
    actor: "factory" as const,
    reason: {
      reported: "reported" as const,
      done: "audit_clean" as const,
      recorded: "audit_recorded" as const,
    }[to],
    runId: null,
    auditSightings: sightings,
    auditUnreadable: unreadable,
  };
  // 実行の途中の状態を経て、結果を残す。進行中でなければ、確認待ちにも完了にも移せない。
  items().setStatus(id, "todo", "running", {
    at,
    actor: "factory",
    reason: "start",
    runId: null,
  });
  if (to === "reported") items().setStatus(id, "running", "reported", change);
  else items().finish(id, "running", "done", change);
}

function sightingRows() {
  return db.values(
    sql`SELECT work_item_id, finding_index, proposal_number, severity, fix_target, created_at FROM audit_proposal_sightings ORDER BY work_item_id, finding_index`,
  );
}

function proposalRows() {
  return db.values(
    sql`SELECT number, title, stage, treatment, created_at FROM audit_proposals ORDER BY number`,
  );
}

describe("recording the sightings of an audit", () => {
  test("makes a proposal for a new title", () => {
    addAudit("a1");

    report("a1", [sighting()]);

    expect(proposalRows()).toEqual([
      [1, "Show the diff to the review", "レビュー", "open", T2.getTime()],
    ]);
  });

  test("records the sighting with its weight, its target and the time", () => {
    addAudit("a1");

    report("a1", [sighting()]);

    expect(sightingRows()).toEqual([
      ["a1", 0, 1, "moderate", "ファクトリーの仕組み", T2.getTime()],
    ]);
  });

  test("records the sighting of an audit that is finished as clean", () => {
    addAudit("a1");

    report("a1", [sighting()], T2, "done");

    expect(sightingRows()).toHaveLength(1);
  });

  test("records a sighting of an existing proposal without making a new one", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    addAudit("a2");

    report("a2", [sighting({ proposal: { kind: "existing", number: 1 } })]);

    expect(proposalRows()).toHaveLength(1);
  });

  test("gathers an open proposal of the same title", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    addAudit("a2");

    report("a2", [sighting()]);

    expect(sightingRows().map((row) => row[2])).toEqual([1, 1]);
  });

  test("gathers a dismissed proposal of the same title and makes no new one", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposals).set({ treatment: "dismissed" }).run();
    addAudit("a2");

    report("a2", [sighting()]);

    expect(proposalRows().map((row) => row[0])).toEqual([1]);
  });

  test("points the sighting at the dismissed proposal", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposals).set({ treatment: "dismissed" }).run();
    addAudit("a2");

    report("a2", [sighting()]);

    expect(sightingRows().map((row) => row[2])).toEqual([1, 1]);
  });

  test("keeps the treatment of the dismissed proposal", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposals).set({ treatment: "dismissed" }).run();
    addAudit("a2");

    report("a2", [sighting()]);

    expect(proposalRows().map((row) => row[3])).toEqual(["dismissed"]);
  });

  test.each([
    ["the case", "SHOW THE DIFF TO THE REVIEW"],
    ["full-width letters", "Ｓｈｏｗ the diff to the review"],
    ["half-width kana against full-width kana", "ｼｮｰ the diff"],
  ])("gathers a title that differs only by %s", (_case, title) => {
    addAudit("a1");
    report("a1", [
      sighting({
        proposal: {
          kind: "new",
          title:
            title === "ｼｮｰ the diff"
              ? "ショー the diff"
              : "Show the diff to the review",
        },
      }),
    ]);
    addAudit("a2");

    report("a2", [sighting({ proposal: { kind: "new", title } })]);

    expect(proposalRows()).toHaveLength(1);
  });

  test("keeps the title as it was written when it gathers a title that differs by the case", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    addAudit("a2");

    report("a2", [
      sighting({
        proposal: { kind: "new", title: "SHOW THE DIFF TO THE REVIEW" },
      }),
    ]);

    expect(proposalRows().map((row) => row[1])).toEqual([
      "Show the diff to the review",
    ]);
  });

  test("gathers into the smaller number when two proposals have the same key", () => {
    addAudit("a1");
    report("a1", [
      sighting({ index: 0 }),
      sighting({ index: 1, proposal: { kind: "new", title: "Other" } }),
    ]);
    db.update(auditProposals)
      .set({ title: "Show the diff to the REVIEW" })
      .where(eq(auditProposals.number, 2))
      .run();
    addAudit("a2");

    report("a2", [sighting({ index: 0 })]);

    expect(
      sightingRows()
        .filter((row) => row[0] === "a2")
        .map((row) => row[2]),
    ).toEqual([1]);
  });

  test("does not gather a title that differs even by a letter", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    addAudit("a2");

    report("a2", [
      sighting({
        proposal: { kind: "new", title: "Show the diff to the review." },
      }),
    ]);

    expect(proposalRows()).toHaveLength(2);
  });

  test("makes one proposal when an audit raises one title twice", () => {
    addAudit("a1");

    report("a1", [sighting({ index: 0 }), sighting({ index: 1 })]);

    expect(proposalRows()).toHaveLength(1);
  });

  test("keeps both sightings when an audit raises one title twice", () => {
    addAudit("a1");

    report("a1", [sighting({ index: 0 }), sighting({ index: 1 })]);

    expect(sightingRows()).toHaveLength(2);
  });

  test("gives the number of the next proposal after the last one", () => {
    addAudit("a1");

    report("a1", [
      sighting({ index: 0 }),
      sighting({ index: 1, proposal: { kind: "new", title: "Another" } }),
    ]);

    expect(proposalRows().map((row) => row[0])).toEqual([1, 2]);
  });

  test("replaces the sightings of the audit when its report is written again", () => {
    addAudit("a1");
    report("a1", [sighting()], T2);
    items().setStatus("a1", "reported", "todo", {
      at: T2,
      actor: "human",
      reason: "retry",
      runId: null,
    });

    report("a1", [sighting({ severity: "minor" })], T3);

    expect(sightingRows()).toEqual([
      ["a1", 0, 1, "minor", "ファクトリーの仕組み", T3.getTime()],
    ]);
  });

  test("clears the sightings when the report is written again without a finding", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    items().setStatus("a1", "reported", "todo", {
      at: T2,
      actor: "human",
      reason: "retry",
      runId: null,
    });

    report("a1", [], T3, "done");

    expect(sightingRows()).toEqual([]);
  });

  test("keeps a proposal that has no sighting left", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    items().setStatus("a1", "reported", "todo", {
      at: T2,
      actor: "human",
      reason: "retry",
      runId: null,
    });

    report("a1", [], T3);

    expect(proposalRows()).toHaveLength(1);
  });

  test("does not touch the sightings of another audit", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    addAudit("a2");

    report("a2", []);

    expect(sightingRows()).toHaveLength(1);
  });

  test("does not write the sightings when the status did not move", () => {
    addAudit("a1");

    items().setStatus("a1", "running", "reported", {
      at: T2,
      actor: "factory",
      reason: "reported",
      runId: null,
      auditSightings: [sighting()],
    });

    expect(sightingRows()).toEqual([]);
  });

  test("does not touch the sightings when the change has none to write", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    items().setStatus("a1", "reported", "todo", {
      at: T3,
      actor: "human",
      reason: "retry",
      runId: null,
    });

    expect(sightingRows()).toHaveLength(1);
  });

  test("refuses a sighting of a proposal that does not exist", () => {
    addAudit("a1");

    expect(() =>
      report("a1", [sighting({ proposal: { kind: "existing", number: 9 } })]),
    ).toThrow();
  });

  test("writes nothing when one sighting cannot be written", () => {
    addAudit("a1");

    try {
      report("a1", [
        sighting({ index: 0 }),
        sighting({ index: 1, proposal: { kind: "existing", number: 9 } }),
      ]);
    } catch {
      // 外部キーの誤りで、全体が戻る。
    }

    expect(proposalRows()).toEqual([]);
  });
});

describe("numbers", () => {
  test("returns no number for an empty ledger", () => {
    expect(store().numbers()).toEqual(new Set());
  });

  test("returns the number of every proposal whatever its treatment", () => {
    addAudit("a1");
    report("a1", [
      sighting({ index: 0 }),
      sighting({ index: 1, proposal: { kind: "new", title: "Another" } }),
    ]);
    db.update(auditProposals)
      .set({ treatment: "dismissed" })
      .where(eq(auditProposals.number, 2))
      .run();

    expect(store().numbers()).toEqual(new Set([1, 2]));
  });
});

describe("known", () => {
  test("returns no proposal for an empty ledger", () => {
    expect(store().known()).toEqual([]);
  });

  test("returns a proposal with its count and the last time it was seen", () => {
    addAudit("a1");
    report("a1", [sighting()], T2);
    addAudit("a2");
    report("a2", [sighting()], T3);

    expect(store().known()).toEqual([
      {
        number: 1,
        title: "Show the diff to the review",
        stage: "レビュー",
        aspect: null,
        count: 2,
        lastSeenAt: T3,
        createdAt: T2,
      },
    ]);
  });

  test("has the aspect that the most audits gave, whatever the order", () => {
    addAudit("a1");
    report("a1", [sighting({ aspect: "impact" })], T1);
    addAudit("a2");
    report("a2", [sighting({ aspect: "impact" })], T2);
    addAudit("a3");
    report("a3", [sighting({ aspect: "ui" })], T3);

    expect(store().known()[0]?.aspect).toBe("impact");
  });

  test("counts two findings of one audit once when choosing the aspect", () => {
    addAudit("a1");
    report(
      "a1",
      [
        sighting({ index: 0, aspect: "impact" }),
        sighting({ index: 1, aspect: "impact" }),
      ],
      T1,
    );
    addAudit("a2");
    report("a2", [sighting({ aspect: "ui" })], T2);

    expect(store().known()[0]?.aspect).toBe("ui");
  });

  test("leaves out the findings without an aspect when choosing one", () => {
    addAudit("a1");
    report("a1", [sighting({ aspect: "security" })], T1);
    addAudit("a2");
    report("a2", [sighting()], T2);
    addAudit("a3");
    report("a3", [sighting()], T3);

    expect(store().known()[0]?.aspect).toBe("security");
  });

  test("fails on an aspect that is not one of the ids", () => {
    addAudit("a1");
    report("a1", [sighting({ aspect: "ui" })], T1);
    db.run(sql`UPDATE audit_proposal_sightings SET aspect = 'speed'`);

    expect(() => store().known()).toThrow("aspect invalid_value");
  });

  test("counts an audit that raised the proposal twice once", () => {
    addAudit("a1");
    report("a1", [sighting({ index: 0 }), sighting({ index: 1 })]);

    expect(store().known()[0]?.count).toBe(1);
  });

  test("returns a proposal that has no sighting left with a count of zero", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    items().setStatus("a1", "reported", "todo", {
      at: T2,
      actor: "human",
      reason: "retry",
      runId: null,
    });
    report("a1", [], T3);

    expect(
      store()
        .known()
        .map((proposal) => [proposal.count, proposal.lastSeenAt]),
    ).toEqual([[0, null]]);
  });

  test("returns the dismissed proposals too", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposals).set({ treatment: "dismissed" }).run();

    expect(store().known()).toHaveLength(1);
  });

  test("refuses a stored stage that is not a word of the list", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposals).set({ stage: "どこか" }).run();

    expect(() => store().known()).toThrow(
      "Invalid audit proposal row 1: stage invalid_value",
    );
  });

  test("refuses a stored treatment that is not a word of the list", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposals).set({ treatment: "later" }).run();

    expect(() => store().known()).toThrow(
      "Invalid audit proposal row 1: treatment invalid_value",
    );
  });
});

describe("read", () => {
  test("reads the pull request of the audit as owner/name#N", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(store().read(ALL).rows[0]?.pullRequest).toBe("acme/blog#7");
  });

  test("reads the number of the audit item", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(store().read(ALL).rows[0]?.workItemNumber).toBe(1);
  });

  test("reads a missing pull request as null when the run is gone", () => {
    addAudit("a1", { pullRequest: false });
    report("a1", [sighting()]);

    expect(store().read(ALL).rows[0]?.pullRequest).toBeNull();
  });

  test("reads a missing pull request as null when the run has no number", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(runs).set({ prNumber: null }).run();

    expect(store().read(ALL).rows[0]?.pullRequest).toBeNull();
  });

  test("reads the sightings from the oldest", () => {
    addAudit("a1");
    addAudit("a2");
    report("a2", [sighting()], T2);
    report("a1", [sighting()], T3);

    expect(
      store()
        .read(ALL)
        .rows.map((row) => row.workItemId),
    ).toEqual(["a2", "a1"]);
  });

  test("keeps only the sightings from the start of the period", () => {
    addAudit("a1");
    addAudit("a2");
    report("a1", [sighting()], T1);
    report("a2", [sighting()], T3);

    expect(
      store()
        .read({ since: T2, until: null })
        .rows.map((row) => row.workItemId),
    ).toEqual(["a2"]);
  });

  test("keeps only the sightings before the end of the period", () => {
    addAudit("a1");
    addAudit("a2");
    report("a1", [sighting()], T1);
    report("a2", [sighting()], T3);

    expect(
      store()
        .read({ since: null, until: T2 })
        .rows.map((row) => row.workItemId),
    ).toEqual(["a1"]);
  });

  test("includes the audit that was marked as deleted", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    items().markDeleted("a1", T3);

    expect(store().read(ALL).rows).toHaveLength(1);
  });

  test("refuses a stored weight that is not a word of the list", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposalSightings).set({ severity: "heavy" }).run();

    expect(() => store().read(ALL)).toThrow(
      "Invalid audit sighting row a1: severity invalid_value",
    );
  });

  test("refuses a stored target that is not a word of the list", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposalSightings).set({ fixTarget: "どこか" }).run();

    expect(() => store().read(ALL)).toThrow(
      "Invalid audit sighting row a1: fixTarget invalid_value",
    );
  });

  test("reads the id of the audit item", () => {
    raiseOne();

    expect(store().read(ALL).rows[0]?.workItemId).toBe("a1");
  });
});

describe("the findings that could not be read", () => {
  function unreadableOf(id: string) {
    return db.values(
      sql`SELECT unreadable_proposal_count FROM audits WHERE work_item_id = ${id}`,
    );
  }

  test("starts with none for an audit that has no report", () => {
    addAudit("a1");

    expect(unreadableOf("a1")).toEqual([[0]]);
  });

  test("records the number with the report", () => {
    addAudit("a1");

    report("a1", [], T2, "reported", 3);

    expect(unreadableOf("a1")).toEqual([[3]]);
  });

  test("replaces the number when the report is written again", () => {
    addAudit("a1");
    report("a1", [], T2, "reported", 3);
    items().setStatus("a1", "reported", "todo", {
      at: T2,
      actor: "human",
      reason: "retry",
      runId: null,
    });

    report("a1", [], T3, "done", 1);

    expect(unreadableOf("a1")).toEqual([[1]]);
  });

  test("does not touch the number of another audit", () => {
    addAudit("a1");
    addAudit("a2");
    report("a1", [], T2, "reported", 3);

    report("a2", [], T2, "reported", 1);

    expect(unreadableOf("a1")).toEqual([[3]]);
  });

  test("sums the numbers of the audits of the period", () => {
    addAudit("a1", { createdAt: T1 });
    addAudit("a2", { createdAt: T3 });
    report("a1", [], T2, "reported", 3);
    report("a2", [], T3, "reported", 4);

    expect(store().read({ since: T2, until: null }).audits.unreadable).toBe(4);
  });

  test("sums the numbers of every audit when the period has no end", () => {
    addAudit("a1");
    addAudit("a2");
    report("a1", [], T2, "reported", 3);
    report("a2", [], T2, "reported", 4);

    expect(store().read(ALL).audits.unreadable).toBe(7);
  });
});

describe("read: the audits of the period", () => {
  test("counts nothing without an audit", () => {
    expect(store().read(ALL).audits).toEqual({
      total: 0,
      clean: 0,
      found: 0,
      unreadable: 0,
    });
  });

  test("counts an audit that waits for the review of a human as found", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(store().read(ALL).audits).toEqual({
      total: 1,
      clean: 0,
      found: 1,
      unreadable: 0,
    });
  });

  test("counts an audit that the factory finished after recording its findings as found", () => {
    addAudit("a1");
    report("a1", [sighting()], T2, "recorded");

    expect(store().read(ALL).audits).toEqual({
      total: 1,
      clean: 0,
      found: 1,
      unreadable: 0,
    });
  });

  test("counts an audit that finished as clean as clean", () => {
    addAudit("a1");
    report("a1", [], T2, "done");

    expect(store().read(ALL).audits).toEqual({
      total: 1,
      clean: 1,
      found: 0,
      unreadable: 0,
    });
  });

  test("counts an audit that was reported and then finished as clean once, as clean", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    items().setStatus("a1", "reported", "todo", {
      at: T2,
      actor: "human",
      reason: "retry",
      runId: null,
    });
    report("a1", [], T3, "done");

    expect(store().read(ALL).audits).toEqual({
      total: 1,
      clean: 1,
      found: 0,
      unreadable: 0,
    });
  });

  test("judges each audit by its own history, not by another audit's", () => {
    addAudit("a1");
    report("a1", [], T2, "done");
    addAudit("a2");
    report("a2", [sighting()]);

    expect(store().read(ALL).audits).toEqual({
      total: 2,
      clean: 1,
      found: 1,
      unreadable: 0,
    });
  });

  test("counts an audit without a conclusion only in the total", () => {
    addAudit("a1");

    expect(store().read(ALL).audits).toEqual({
      total: 1,
      clean: 0,
      found: 0,
      unreadable: 0,
    });
  });

  test("counts the audits by the time they were added", () => {
    addAudit("a1", { createdAt: T1 });
    addAudit("a2", { createdAt: T3 });

    expect(store().read({ since: T2, until: null }).audits.total).toBe(1);
  });

  test("ends the period before the audits added at its end", () => {
    addAudit("a1", { createdAt: T1 });
    addAudit("a2", { createdAt: T3 });

    expect(store().read({ since: null, until: T3 }).audits.total).toBe(1);
  });
});

describe("read: in a scope", () => {
  // 4つの監査を足し、どれも同じ案を挙げる。`gone` は、消したプロダクトである。
  beforeEach(() => {
    const products = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    for (const id of ["shop", "gone"]) {
      products.add({ id, name: id, createdAt: T1, updatedAt: T1 });
    }
    products.markDeleted("gone", T1);
    for (const [id, productId, repository] of [
      ["a1", "shop", "acme/web"],
      ["a2", "shop", "acme/api"],
      ["a3", null, "acme/web"],
      ["a4", "gone", "acme/api"],
    ] as const) {
      // 見直した PR の実行は消えている。監査の実行もないので、監査のタスクの値で決まる。
      addAudit(id, { pullRequest: false });
      db.update(workItems)
        .set({ productId, repository })
        .where(eq(workItems.id, id))
        .run();
      report(id, [sighting()], T2, "reported", 1);
    }
  });

  test.each<[string, MetricsScope, string[]]>([
    ["nothing chosen", {}, ["a1", "a2", "a3", "a4"]],
    ["a product", { productId: "shop" }, ["a1", "a2"]],
    ["a repository", { repository: "acme/web" }, ["a1", "a3"]],
    ["both", { productId: "shop", repository: "acme/web" }, ["a1"]],
    ["no product, with the deleted one", { productId: null }, ["a3", "a4"]],
    ["a product without audits", { productId: "none" }, []],
  ])(
    "keeps the audits and the sightings that match (%s)",
    (_case, scope, ids) => {
      const { audits: counts, rows } = store().read(ALL, scope);

      expect([counts, rows.map(({ workItemId }) => workItemId)]).toEqual([
        {
          total: ids.length,
          clean: 0,
          found: ids.length,
          unreadable: ids.length,
        },
        ids,
      ]);
    },
  );
});

describe("read: in the scope of a repository, for an audit whose item names another one", () => {
  const OLD = "acme/old";
  const NEW = "acme/new";
  const AT = { createdAt: T1, updatedAt: T1 };

  function products() {
    return createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
  }

  function register(id: string, fullName: string) {
    products().addRepository({
      id,
      productId: "shop",
      fullName,
      githubId: `github-${id}`,
      createdAt: T1,
    });
  }

  function choose(repository: string | null) {
    db.update(workItems)
      .set({ productId: "shop", repository })
      .where(eq(workItems.id, "a1"))
      .run();
  }

  function addAuditRun(
    repository: string,
    run: { attempt: number; startedAt: Date; reported: boolean },
  ) {
    const repositoryOfRuns = createSqliteRunRepository(db);
    const id = `audit-run-${run.attempt}`;
    repositoryOfRuns.add({
      extensionRepository: null,
      extensionSha: null,
      id,
      workItemId: "a1",
      attempt: run.attempt,
      repository,
      branch: id,
      startedAt: run.startedAt,
    });
    repositoryOfRuns.update(
      id,
      run.reported
        ? {
            result: "succeeded",
            finishedAt: run.startedAt,
            report: reportOf([]),
          }
        : { result: "failed", finishedAt: run.startedAt },
    );
  }

  // 監査の数と、提案の行の数。
  function found(scope: MetricsScope) {
    const { audits: counts, rows } = store().read(ALL, scope);
    return [counts.total, rows.length];
  }

  const inBoth = () => ({
    [OLD]: found({ repository: OLD }),
    [NEW]: found({ repository: NEW }),
  });

  beforeEach(() => {
    products().add({ id: "shop", name: "shop", ...AT });
    addAudit("a1", { pullRequest: false });
    choose(OLD);
    report("a1", [sighting()]);
  });

  test("counts it where it ran after the repository was renamed", () => {
    register("r1", OLD);
    addAuditRun(OLD, { attempt: 1, startedAt: T1, reported: true });
    products().recordRepositoryCheck("r1", {
      check: { result: "ok", checkedAt: T3 },
      identity: { githubId: "github-r1", fullName: NEW },
    });

    expect([items().findById("a1")?.repository, inBoth()]).toEqual([
      NEW,
      { [OLD]: [1, 1], [NEW]: [0, 0] },
    ]);
  });

  test("counts it where it ran after a registration wrote another name", () => {
    choose(null);
    register("r1", NEW);
    addAuditRun(OLD, { attempt: 1, startedAt: T1, reported: true });
    register("r2", "acme/third");

    expect([items().findById("a1")?.repository, inBoth()]).toEqual([
      NEW,
      { [OLD]: [1, 1], [NEW]: [0, 0] },
    ]);
  });

  test("counts it where it ran while it waits to run in another repository", () => {
    addAuditRun(OLD, { attempt: 1, startedAt: T1, reported: true });
    choose(NEW);

    expect(inBoth()).toEqual({ [OLD]: [1, 1], [NEW]: [0, 0] });
  });

  test("follows the newest run that has a report", () => {
    addAuditRun("acme/first", { attempt: 1, startedAt: T1, reported: true });
    addAuditRun(OLD, { attempt: 2, startedAt: T2, reported: true });
    addAuditRun(NEW, { attempt: 3, startedAt: T3, reported: false });

    expect([found({ repository: "acme/first" }), inBoth()]).toEqual([
      [0, 0],
      { [OLD]: [1, 1], [NEW]: [0, 0] },
    ]);
  });

  test("follows the newest run when none has a report", () => {
    addAuditRun(OLD, { attempt: 1, startedAt: T1, reported: false });
    addAuditRun(NEW, { attempt: 2, startedAt: T2, reported: false });

    expect(inBoth()).toEqual({ [OLD]: [0, 0], [NEW]: [1, 1] });
  });

  test("follows the item when it has no run", () => {
    expect(inBoth()).toEqual({ [OLD]: [1, 1], [NEW]: [0, 0] });
  });

  test("needs the product of the item too", () => {
    addAuditRun(OLD, { attempt: 1, startedAt: T1, reported: true });

    expect([
      found({ productId: "shop", repository: OLD }),
      found({ productId: null, repository: OLD }),
    ]).toEqual([
      [1, 1],
      [0, 0],
    ]);
  });
});

// 案が1つある状態を作る。
function raiseOne() {
  addAudit("a1");
  report("a1", [sighting()]);
}

// 案から、タスクを足す。
function link(id: string, proposalNumber: number, createdAt: Date) {
  createSqliteAuditProposalLinkStore(db).addWorkItem({
    item: {
      ...auditItem(id, createdAt),
      kind: "chore",
      source: "audit_proposal",
    },
    proposalNumber,
  });
}

// 案から足したタスクを、その時刻に完了にする。
function finish(id: string, at: Date) {
  items().finish(id, "todo", "done", {
    at,
    actor: "human",
    reason: "no_change_needed",
    runId: null,
  });
}

describe("addWorkItem", () => {
  test("adds the item", () => {
    raiseOne();
    link("w1", 1, T2);

    expect(items().findById("w1")?.source).toBe("audit_proposal");
  });

  test("writes the link with the number of the proposal and the time of the item", () => {
    raiseOne();
    link("w1", 1, T2);

    expect(
      db.values(
        sql`SELECT work_item_id, proposal_number, created_at FROM audit_proposal_work_items`,
      ),
    ).toEqual([["w1", 1, T2.getTime()]]);
  });

  test("throws for a proposal that does not exist", () => {
    expect(() => link("w1", 9, T2)).toThrow();
  });

  test("leaves no item behind for a proposal that does not exist", () => {
    try {
      link("w1", 9, T2);
    } catch {
      // トランザクションが、タスクの書き込みも戻す。
    }

    expect(items().findById("w1")).toBeUndefined();
  });
});

function reportOf(
  findings: readonly { title: string; body: string }[],
): InvestigationReport {
  return {
    overview: null,
    conclusion: "Found.",
    confidence: null,
    confidenceReason: null,
    findings: findings.map((finding) => ({ ...finding, references: [] })),
    scope: [],
    unverified: [],
    nextSteps: [],
    unstructured: false,
    truncated: false,
  };
}

// 監査のタスクの実行に、報告を書く。
function writeReport(
  id: string,
  written: InvestigationReport | string,
  options: { attempt?: number; startedAt?: Date } = {},
) {
  const runRepository = createSqliteRunRepository(db);
  const runId = `audit-run-${id}-${options.attempt ?? 1}`;
  runRepository.add({
    extensionRepository: null,
    extensionSha: null,
    id: runId,
    workItemId: id,
    attempt: options.attempt ?? 1,
    repository: "acme/blog",
    branch: `audit/${id}`,
    startedAt: options.startedAt ?? T2,
  });
  if (typeof written === "string") {
    db.update(runs).set({ report: written }).where(eq(runs.id, runId)).run();
  } else {
    runRepository.update(runId, { report: written });
  }
}

describe("findingTexts", () => {
  test("reads the title and the body at the position", () => {
    addAudit("a1");
    writeReport(
      "a1",
      reportOf([
        { title: "【中】A", body: "a" },
        { title: "【中】B", body: "b" },
      ]),
    );

    expect(
      store().findingTexts([
        { workItemId: "a1", findingIndex: 1, severity: "moderate" },
      ]),
    ).toEqual([{ title: "【中】B", body: "b" }]);
  });

  test("returns the texts in the order that was asked", () => {
    addAudit("a1");
    addAudit("a2");
    writeReport("a1", reportOf([{ title: "【中】A", body: "a" }]));
    writeReport("a2", reportOf([{ title: "【中】C", body: "c" }]));

    expect(
      store()
        .findingTexts([
          { workItemId: "a2", findingIndex: 0, severity: "moderate" },
          { workItemId: "a1", findingIndex: 0, severity: "moderate" },
        ])
        .map((text) => text?.title),
    ).toEqual(["【中】C", "【中】A"]);
  });

  test("returns undefined for a position that is out of range", () => {
    addAudit("a1");
    writeReport("a1", reportOf([{ title: "【中】A", body: "a" }]));

    expect(
      store().findingTexts([
        { workItemId: "a1", findingIndex: 5, severity: "moderate" },
      ]),
    ).toEqual([undefined]);
  });

  test("returns undefined for an audit that has no report", () => {
    addAudit("a1");

    expect(
      store().findingTexts([
        { workItemId: "a1", findingIndex: 0, severity: "moderate" },
      ]),
    ).toEqual([undefined]);
  });

  test("returns undefined for a report that cannot be read", () => {
    addAudit("a1");
    writeReport("a1", "not json");

    expect(
      store().findingTexts([
        { workItemId: "a1", findingIndex: 0, severity: "moderate" },
      ]),
    ).toEqual([undefined]);
  });

  test("reads the report of the newest run that has one", () => {
    addAudit("a1");
    writeReport("a1", reportOf([{ title: "【中】Old", body: "o" }]), {
      attempt: 1,
      startedAt: T1,
    });
    writeReport("a1", reportOf([{ title: "【中】New", body: "n" }]), {
      attempt: 2,
      startedAt: T3,
    });

    expect(
      store().findingTexts([
        { workItemId: "a1", findingIndex: 0, severity: "moderate" },
      ])[0]?.title,
    ).toBe("【中】New");
  });

  test("reads the same audit for two positions", () => {
    addAudit("a1");
    writeReport(
      "a1",
      reportOf([
        { title: "【中】A", body: "a" },
        { title: "【中】B", body: "b" },
      ]),
    );

    expect(
      store()
        .findingTexts([
          { workItemId: "a1", findingIndex: 0, severity: "moderate" },
          { workItemId: "a1", findingIndex: 1, severity: "moderate" },
        ])
        .map((text) => text?.title),
    ).toEqual(["【中】A", "【中】B"]);
  });

  test("returns undefined when the finding at the position has another severity than the one that was recorded", () => {
    addAudit("a1");
    writeReport("a1", reportOf([{ title: "【軽微】Another", body: "x" }]));

    expect(
      store().findingTexts([
        { workItemId: "a1", findingIndex: 0, severity: "moderate" },
      ]),
    ).toEqual([undefined]);
  });

  test("returns undefined when the finding at the position has no mark of severity", () => {
    addAudit("a1");
    writeReport("a1", reportOf([{ title: "No mark", body: "x" }]));

    expect(
      store().findingTexts([
        { workItemId: "a1", findingIndex: 0, severity: "moderate" },
      ]),
    ).toEqual([undefined]);
  });
});

describe("sources", () => {
  const sourceOf = (number: number) =>
    store()
      .sources()
      .find((source) => source.number === number);

  test("returns none for an empty ledger", () => {
    expect(store().sources()).toEqual([]);
  });

  test("reads the title, the stage and the treatment of the proposal", () => {
    raiseOne();

    expect(sourceOf(1)).toMatchObject({
      title: "Show the diff to the review",
      stage: "レビュー",
      treatment: "open",
    });
  });

  test("lists the proposals by their numbers", () => {
    addAudit("a1");
    report("a1", [
      sighting(),
      sighting({ index: 1, proposal: { kind: "new", title: "Another" } }),
    ]);

    expect(
      store()
        .sources()
        .map(({ number }) => number),
    ).toEqual([1, 2]);
  });

  test("reads where each finding was raised, and when the audited work started", () => {
    addAudit("a1");
    report("a1", [sighting({ index: 2 })]);

    expect(sourceOf(1)?.sightings).toEqual([
      {
        workItemId: "a1",
        workItemNumber: 1,
        pullRequest: "acme/blog#7",
        startedAt: T1,
        findingIndex: 2,
        severity: "moderate",
        at: T2,
      },
    ]);
  });

  test("reads every finding of a proposal from the oldest", () => {
    addAudit("a1");
    addAudit("a2");
    report("a2", [sighting()], T3);
    report("a1", [sighting()], T2);

    expect(sourceOf(1)?.sightings.map(({ workItemId }) => workItemId)).toEqual([
      "a1",
      "a2",
    ]);
  });

  test("reads the findings of the audit that was marked as deleted", () => {
    raiseOne();
    items().markDeleted("a1", T3);

    expect(sourceOf(1)?.sightings).toHaveLength(1);
  });

  test("reads only the findings of the proposal", () => {
    addAudit("a1");
    report("a1", [
      sighting(),
      sighting({ index: 1, proposal: { kind: "new", title: "Another" } }),
    ]);

    expect(
      sourceOf(2)?.sightings.map(({ findingIndex }) => findingIndex),
    ).toEqual([1]);
  });

  test("reads no finding for a proposal that no audit raises any more", () => {
    db.run(
      sql`INSERT INTO audit_proposals (title, stage, treatment, created_at) VALUES ('Never raised', 'レビュー', 'open', ${T1.getTime()})`,
    );

    expect(sourceOf(1)?.sightings).toEqual([]);
  });

  test("reads the pull request and the start of the work as null when the run is gone", () => {
    addAudit("a1", { pullRequest: false });
    report("a1", [sighting()]);

    expect(sourceOf(1)?.sightings[0]).toMatchObject({
      pullRequest: null,
      startedAt: null,
    });
  });

  test("reads no item for a proposal that has none", () => {
    raiseOne();

    expect(sourceOf(1)?.workItem).toBeNull();
  });

  test("reads the newest item of the proposal", () => {
    raiseOne();
    link("w1", 1, T2);
    link("w2", 1, T3);

    expect(sourceOf(1)?.workItem).toEqual({
      id: "w2",
      number: 4,
      status: "todo",
      finishedAt: null,
      deleted: false,
    });
  });

  test("reads the item with the larger number when the times are equal", () => {
    raiseOne();
    link("w1", 1, T2);
    link("w2", 1, T2);

    expect(sourceOf(1)?.workItem?.id).toBe("w2");
  });

  test("reads an item that was canceled", () => {
    raiseOne();
    link("w1", 1, T2);
    db.run(sql`UPDATE work_items SET status = 'canceled' WHERE id = 'w1'`);

    expect(sourceOf(1)?.workItem?.status).toBe("canceled");
  });

  test("reads an item that was marked as deleted", () => {
    raiseOne();
    link("w1", 1, T2);
    items().markDeleted("w1", T3);

    expect(sourceOf(1)?.workItem?.deleted).toBe(true);
  });

  test("reads the time a done item finished", () => {
    raiseOne();
    link("w1", 1, T2);
    finish("w1", T3);

    expect(sourceOf(1)?.workItem?.finishedAt).toEqual(T3);
  });

  test("refuses a stored status that is not a word of the list", () => {
    raiseOne();
    link("w1", 1, T2);
    db.run(sql`UPDATE work_items SET status = 'odd' WHERE id = 'w1'`);

    expect(() => store().sources()).toThrow(
      "Invalid audit proposal link row w1: status invalid_value",
    );
  });

  test("refuses a stored weight that is not a word of the list", () => {
    raiseOne();
    db.update(auditProposalSightings).set({ severity: "heavy" }).run();

    expect(() => store().sources()).toThrow(
      "Invalid audit sighting row a1: severity invalid_value",
    );
  });

  test("refuses a stored stage that is not a word of the list", () => {
    raiseOne();
    db.update(auditProposals).set({ stage: "どこか" }).run();

    expect(() => store().sources()).toThrow(
      "Invalid audit proposal row 1: stage invalid_value",
    );
  });
});

describe("fixes", () => {
  // 案から足したタスクの実行を足す。
  function addRun(workItemId: string, attempt: number, prNumber: number) {
    const runRepository = createSqliteRunRepository(db);
    const id = `run-${workItemId}-${attempt}`;
    runRepository.add({
      extensionRepository: null,
      extensionSha: null,
      id,
      workItemId,
      attempt,
      repository: "acme/factory",
      branch: `fix/${id}`,
      startedAt: T2,
    });
    runRepository.update(id, { prNumber });
  }

  test("returns none before an item is done", () => {
    raiseOne();
    link("w1", 1, T2);

    expect(store().fixes(1)).toEqual([]);
  });

  test("returns the done items from the newest, with the newest pull request of each", () => {
    raiseOne();
    link("w1", 1, T1);
    link("w2", 1, T2);
    addRun("w1", 1, 20);
    addRun("w1", 2, 21);
    finish("w1", T2);
    finish("w2", T3);

    expect(store().fixes(1)).toEqual([
      { workItemNumber: 4, pullRequest: null },
      { workItemNumber: 3, pullRequest: "acme/factory#21" },
    ]);
  });

  test("leaves out the items of another proposal", () => {
    addAudit("a1");
    report("a1", [
      sighting(),
      sighting({ index: 1, proposal: { kind: "new", title: "Another" } }),
    ]);
    link("w1", 2, T2);
    finish("w1", T3);

    expect(store().fixes(1)).toEqual([]);
  });
});
