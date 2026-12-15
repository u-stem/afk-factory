import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq, sql } from "drizzle-orm";

import type { AuditSighting } from "@/server/domain/audit-attribution";
import type { MetricsPeriod } from "@/server/domain/metrics";
import type { NewWorkItem } from "@/server/domain/work-item";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  auditProposals,
  auditProposalSightings,
  audits,
  runs,
} from "@/server/infrastructure/db/schema";
import { createSqliteAuditProposalStore } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const T1 = new Date("2026-12-01T00:00:00.000Z");
const T2 = new Date("2026-12-02T00:00:00.000Z");
const T3 = new Date("2026-12-03T00:00:00.000Z");
const ALL: MetricsPeriod = { since: null, until: null };

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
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

// 監査の項目を足す。見直す PR を作った実行も、足してよい。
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
    ...overrides,
  };
}

// 監査の報告が確定する状態の変更で、記録を書く。
function report(
  id: string,
  sightings: readonly AuditSighting[],
  at: Date = T2,
  to: "reported" | "done" = "reported",
  unreadable = 0,
) {
  const change = {
    at,
    actor: "factory" as const,
    reason: to === "done" ? ("audit_clean" as const) : ("reported" as const),
    runId: null,
    auditSightings: sightings,
    auditUnreadable: unreadable,
  };
  if (to === "done") items().finish(id, "todo", "done", change);
  else items().setStatus(id, "todo", "reported", change);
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

  test("gathers an accepted proposal of the same title", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposals).set({ treatment: "accepted" }).run();
    addAudit("a2");

    report("a2", [sighting()]);

    expect(proposalRows()).toHaveLength(1);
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
        treatment: "open",
        count: 2,
        lastSeenAt: T3,
        createdAt: T2,
      },
    ]);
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

    expect(store().known()[0]?.treatment).toBe("dismissed");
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

  test("refuses a stored stage of a proposal that is not a word of the list", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposals).set({ stage: "どこか" }).run();

    expect(() => store().read(ALL)).toThrow(
      "Invalid audit proposal row 1: stage invalid_value",
    );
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

describe("setTreatment", () => {
  const CHANGED_AT = new Date("2026-12-10T00:00:00.000Z");

  function treatmentRow() {
    return db.values(
      sql`SELECT treatment, treatment_changed_at FROM audit_proposals WHERE number = 1`,
    )[0];
  }

  test("answers false for a number that no proposal has", () => {
    expect(
      store().setTreatment({
        number: 5,
        treatment: "accepted",
        at: CHANGED_AT,
      }),
    ).toBe(false);
  });

  test("answers true for a proposal that exists", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(
      store().setTreatment({
        number: 1,
        treatment: "accepted",
        at: CHANGED_AT,
      }),
    ).toBe(true);
  });

  test("writes the treatment and the time of the change", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    store().setTreatment({ number: 1, treatment: "dismissed", at: CHANGED_AT });

    expect(treatmentRow()).toEqual(["dismissed", CHANGED_AT.getTime()]);
  });

  test("starts with no time of change", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(treatmentRow()).toEqual(["open", null]);
  });

  test("keeps the time when the same treatment is chosen again", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    store().setTreatment({ number: 1, treatment: "accepted", at: T2 });

    store().setTreatment({ number: 1, treatment: "accepted", at: CHANGED_AT });

    expect(treatmentRow()).toEqual(["accepted", T2.getTime()]);
  });

  test("moves the time when the treatment changes again", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    store().setTreatment({ number: 1, treatment: "accepted", at: T2 });

    store().setTreatment({ number: 1, treatment: "open", at: CHANGED_AT });

    expect(treatmentRow()).toEqual(["open", CHANGED_AT.getTime()]);
  });

  test("does not touch another proposal", () => {
    addAudit("a1");
    report("a1", [
      sighting(),
      sighting({
        index: 1,
        proposal: { kind: "new", title: "Another proposal" },
      }),
    ]);

    store().setTreatment({ number: 1, treatment: "dismissed", at: CHANGED_AT });

    expect(proposalRows().map((row) => row[3])).toEqual(["dismissed", "open"]);
  });

  test("does not change the title or the sightings", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    const before = [proposalRows()[0]?.[1], sightingRows()];

    store().setTreatment({ number: 1, treatment: "dismissed", at: CHANGED_AT });

    expect([proposalRows()[0]?.[1], sightingRows()]).toEqual(before);
  });

  test("reads the time of the change in the report", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    store().setTreatment({ number: 1, treatment: "accepted", at: CHANGED_AT });

    expect(store().read(ALL).rows[0]?.treatmentChangedAt).toEqual(CHANGED_AT);
  });

  test("reads no time of change for a proposal that no human decided", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(store().read(ALL).rows[0]?.treatmentChangedAt).toBeNull();
  });

  test("reads the id of the audit item", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(store().read(ALL).rows[0]?.workItemId).toBe("a1");
  });
});
