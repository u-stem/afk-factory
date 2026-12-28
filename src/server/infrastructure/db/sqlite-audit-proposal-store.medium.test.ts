import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq, sql } from "drizzle-orm";

import type { AuditSighting } from "@/server/domain/audit-attribution";
import { summarizeAuditProposals } from "@/server/domain/audit-proposal";
import type { InvestigationReport } from "@/server/domain/investigation";
import type { MetricsPeriod } from "@/server/domain/metrics";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { NewWorkItemImage } from "@/server/domain/work-item-image";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  auditProposals,
  auditProposalSightings,
  audits,
  runs,
} from "@/server/infrastructure/db/schema";
import { createSqliteAuditProposalLinkStore } from "@/server/infrastructure/db/sqlite-audit-proposal-link-store";
import { createSqliteAuditProposalStore } from "@/server/infrastructure/db/sqlite-audit-proposal-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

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
        aspect: null,
        treatment: "open",
        count: 2,
        lastSeenAt: T3,
        createdAt: T2,
        fixed: false,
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

describe("setTreatment", () => {
  function treatmentOf(number: number) {
    return proposalRows().find((row) => row[0] === number)?.[3];
  }

  test("answers false for a number that no proposal has", () => {
    expect(store().setTreatment({ number: 5, treatment: "accepted" })).toBe(
      false,
    );
  });

  test("answers true for a proposal that exists", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(store().setTreatment({ number: 1, treatment: "accepted" })).toBe(
      true,
    );
  });

  test("writes the treatment", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    store().setTreatment({ number: 1, treatment: "dismissed" });

    expect(treatmentOf(1)).toBe("dismissed");
  });

  test("answers true when the same treatment is chosen again", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    store().setTreatment({ number: 1, treatment: "accepted" });

    expect(store().setTreatment({ number: 1, treatment: "accepted" })).toBe(
      true,
    );
  });

  test("keeps the treatment when the same treatment is chosen again", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    store().setTreatment({ number: 1, treatment: "accepted" });
    store().setTreatment({ number: 1, treatment: "accepted" });

    expect(treatmentOf(1)).toBe("accepted");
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

    store().setTreatment({ number: 1, treatment: "dismissed" });

    expect(proposalRows().map((row) => row[3])).toEqual(["dismissed", "open"]);
  });

  test("does not change the title or the sightings", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    const before = [proposalRows()[0]?.[1], sightingRows()];

    store().setTreatment({ number: 1, treatment: "dismissed" });

    expect([proposalRows()[0]?.[1], sightingRows()]).toEqual(before);
  });

  test("reads the id of the audit item", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(store().read(ALL).rows[0]?.workItemId).toBe("a1");
  });
});

// 案から足したタスク。結びと一緒に書く。
function linkedItem(id: string, createdAt: Date): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "chore",
    description: "",
    productId: null,
    repository: null,
    source: "ui",
    status: "todo",
    causedBy: null,
    pattern: null,
    createdAt,
    updatedAt: createdAt,
  };
}

function link(
  id: string,
  proposalNumber: number,
  createdAt: Date,
  images: readonly NewWorkItemImage[] = [],
) {
  return createSqliteAuditProposalLinkStore(db).addLinkedWorkItem({
    item: linkedItem(id, createdAt),
    images,
    proposalNumber,
  });
}

describe("the work item that is linked to a proposal", () => {
  function linkOf(number: number) {
    return store()
      .read(ALL)
      .links.find((found) => found.proposalNumber === number);
  }

  test("reads no link for a proposal that nobody linked", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(store().read(ALL).links).toEqual([]);
  });

  test("reads the id, the number and the status of the linked item", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);

    expect(linkOf(1)?.workItem).toEqual({
      id: "w1",
      number: 3,
      status: "todo",
      finishedAt: null,
    });
  });

  test("calls a proposal fixed after its item is done, until it is raised again", () => {
    const fixed = () => store().known()[0]?.fixed;
    addAudit("a1");
    report("a1", [sighting()], T1);
    link("w1", 1, T1);
    const before = fixed();
    items().setStatus("w1", "todo", "running", {
      at: T2,
      actor: "factory",
      reason: "start",
      runId: null,
    });
    items().finish("w1", "running", "done", {
      at: T2,
      actor: "factory",
      reason: "pr_merged",
      runId: null,
    });
    const after = fixed();
    addAudit("a2");
    report("a2", [sighting()], T3);

    expect([before, after, fixed()]).toEqual([false, true, false]);
  });

  test("reads the newest of the linked items", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);
    link("w2", 1, T3);

    expect(linkOf(1)?.workItem.id).toBe("w2");
  });

  test("reads the item with the larger number when the times are equal", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);
    link("w2", 1, T2);

    expect(linkOf(1)?.workItem.id).toBe("w2");
  });

  test("skips an item that was marked as deleted", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);
    link("w2", 1, T3);
    items().markDeleted("w2", T3);

    expect(linkOf(1)?.workItem.id).toBe("w1");
  });

  test("skips an item that was canceled", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);
    db.run(sql`UPDATE work_items SET status = 'canceled' WHERE id = 'w1'`);

    expect(linkOf(1)).toBeUndefined();
  });

  test("keeps an item that is done", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);
    db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'w1'`);

    expect(linkOf(1)?.workItem.status).toBe("done");
  });

  test("reads the last sighting of the proposal in every period", () => {
    addAudit("a1");
    addAudit("a2");
    report("a1", [sighting()], T1);
    report("a2", [sighting()], T3);
    link("w1", 1, T2);

    expect(
      store()
        .read({ since: null, until: T2 })
        .links.find((found) => found.proposalNumber === 1)?.lastSeenAt,
    ).toEqual(T3);
  });

  test("summarizes a proposal as recurred in a period that leaves out the later sighting", () => {
    addAudit("a1");
    addAudit("a2");
    report("a1", [sighting()], T1);
    report("a2", [sighting()], T3);
    link("w1", 1, T2);
    db.run(
      sql`UPDATE work_items SET status = 'done', finished_at = ${T2.getTime()} WHERE id = 'w1'`,
    );

    expect(
      summarizeAuditProposals(store().read({ since: null, until: T2 }))
        .proposals[0]?.recurred,
    ).toBe(true);
  });

  test("reads no last sighting for a linked proposal that no audit raised", () => {
    db.run(
      sql`INSERT INTO audit_proposals (title, stage, treatment, created_at) VALUES ('Never raised', 'レビュー', 'open', ${T1.getTime()})`,
    );
    link("w1", 1, T2);

    expect(linkOf(1)?.lastSeenAt).toBeNull();
  });

  test("reads the time a done item finished", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);
    db.run(
      sql`UPDATE work_items SET status = 'done', finished_at = ${T3.getTime()} WHERE id = 'w1'`,
    );

    expect(linkOf(1)?.workItem.finishedAt).toEqual(T3);
  });

  test("reads the link of each proposal", () => {
    addAudit("a1");
    report("a1", [
      sighting(),
      sighting({
        index: 1,
        proposal: { kind: "new", title: "Another proposal" },
      }),
    ]);
    link("w1", 2, T2);

    expect(
      store()
        .read(ALL)
        .links.map((found) => found.proposalNumber),
    ).toEqual([2]);
  });

  test("reads the link whatever the period is", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);

    expect(store().read({ since: T3, until: null }).links).toHaveLength(1);
  });

  test("refuses a stored status that is not a word of the list", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);
    db.run(sql`UPDATE work_items SET status = 'odd' WHERE id = 'w1'`);

    expect(() => store().read(ALL)).toThrow(
      "Invalid audit proposal link row w1: status invalid_value",
    );
  });
});

function accept(id: string, proposalNumber: number, createdAt: Date) {
  return createSqliteAuditProposalLinkStore(db).acceptWithWorkItem({
    item: linkedItem(id, createdAt),
    proposalNumber,
  });
}

function hasLive(proposalNumber: number) {
  return createSqliteAuditProposalLinkStore(db).hasLiveWorkItem(proposalNumber);
}

// 案が1つある状態を作る。
function raiseOne() {
  addAudit("a1");
  report("a1", [sighting()]);
}

describe("hasLiveWorkItem", () => {
  test("answers no for a proposal that nobody linked", () => {
    raiseOne();

    expect(hasLive(1)).toBe(false);
  });

  test("answers yes for a proposal that has a linked item", () => {
    raiseOne();
    link("w1", 1, T2);

    expect(hasLive(1)).toBe(true);
  });

  test("answers yes for a linked item that is done", () => {
    raiseOne();
    link("w1", 1, T2);
    db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'w1'`);

    expect(hasLive(1)).toBe(true);
  });

  test("answers no when the linked item was marked as deleted", () => {
    raiseOne();
    link("w1", 1, T2);
    items().markDeleted("w1", T3);

    expect(hasLive(1)).toBe(false);
  });

  test("answers no when the linked item was canceled", () => {
    raiseOne();
    link("w1", 1, T2);
    db.run(sql`UPDATE work_items SET status = 'canceled' WHERE id = 'w1'`);

    expect(hasLive(1)).toBe(false);
  });

  test("answers about the given proposal only", () => {
    addAudit("a1");
    report("a1", [
      sighting(),
      sighting({
        index: 1,
        proposal: { kind: "new", title: "Another proposal" },
      }),
    ]);
    link("w1", 2, T2);

    expect(hasLive(1)).toBe(false);
  });
});

describe("acceptWithWorkItem", () => {
  test("makes the item and returns its number", () => {
    raiseOne();

    expect(accept("w1", 1, T2)).toEqual({ kind: "created", number: 3 });
  });

  test("sets the treatment to accepted", () => {
    raiseOne();
    accept("w1", 1, T2);

    expect(proposalRows()[0]?.[3]).toBe("accepted");
  });

  test("writes the link with the time of the item", () => {
    raiseOne();
    accept("w1", 1, T2);

    expect(
      db.values(
        sql`SELECT work_item_id, proposal_number, created_at FROM audit_proposal_work_items`,
      ),
    ).toEqual([["w1", 1, T2.getTime()]]);
  });

  test("reads the made item as the link of the proposal", () => {
    raiseOne();
    accept("w1", 1, T2);

    expect(store().read(ALL).links[0]?.workItem.id).toBe("w1");
  });

  test("answers not_found and writes nothing for a proposal that does not exist", () => {
    expect([accept("w1", 9, T2), items().findById("w1")]).toEqual([
      { kind: "not_found" },
      undefined,
    ]);
  });

  test("answers already_linked and adds no item when a live item is linked", () => {
    raiseOne();
    link("w1", 1, T2);

    expect([accept("w2", 1, T3), items().findById("w2")]).toEqual([
      { kind: "already_linked" },
      undefined,
    ]);
  });

  test("sets the treatment even when a live item is already linked", () => {
    raiseOne();
    link("w1", 1, T2);
    accept("w2", 1, T3);

    expect(proposalRows()[0]?.[3]).toBe("accepted");
  });

  test("adds an item again when the linked item was canceled", () => {
    raiseOne();
    link("w1", 1, T2);
    db.run(sql`UPDATE work_items SET status = 'canceled' WHERE id = 'w1'`);

    expect(accept("w2", 1, T3).kind).toBe("created");
  });

  test("adds the item for a proposal that was accepted before it had an item", () => {
    raiseOne();
    store().setTreatment({ number: 1, treatment: "accepted" });

    expect(accept("w1", 1, T2).kind).toBe("created");
  });

  test("adds only one item when it is accepted twice", () => {
    raiseOne();
    accept("w1", 1, T2);
    accept("w2", 1, T3);

    expect(
      db.values(sql`SELECT count(*) FROM audit_proposal_work_items`),
    ).toEqual([[1]]);
  });

  test("throws when the item cannot be written", () => {
    raiseOne();
    link("w1", 1, T2);
    db.run(sql`UPDATE work_items SET status = 'canceled' WHERE id = 'w1'`);

    expect(() => accept("w1", 1, T3)).toThrow();
  });

  test("leaves the treatment as it was when the item cannot be written", () => {
    raiseOne();
    link("w1", 1, T2);
    db.run(sql`UPDATE work_items SET status = 'canceled' WHERE id = 'w1'`);
    try {
      accept("w1", 1, T3);
    } catch {
      // 同じ ID のタスクは書けない。トランザクションが、扱いの書き込みも戻す。
    }

    expect(proposalRows()[0]?.[3]).toBe("open");
  });
});

describe("addLinkedWorkItem", () => {
  test("adds the item and the link when the proposal exists", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(link("w1", 1, T2)).toBe(true);
  });

  test("writes the link with the number of the proposal and the time of the item", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);

    expect(
      db.values(
        sql`SELECT work_item_id, proposal_number, created_at FROM audit_proposal_work_items`,
      ),
    ).toEqual([["w1", 1, T2.getTime()]]);
  });

  test("adds nothing when the proposal does not exist", () => {
    expect(link("w1", 9, T2)).toBe(false);
  });

  test("does not add the item when the proposal does not exist", () => {
    link("w1", 9, T2);

    expect(items().findById("w1")).toBeUndefined();
  });

  test("does not change the treatment of the proposal", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);

    expect(proposalRows()[0]?.[3]).toBe("open");
  });

  test("writes the images of the item with the item", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2, [
      {
        id: "image-1",
        mediaType: "image/png",
        createdAt: T2,
        data: new Uint8Array([1]),
      },
    ]);

    expect(
      db.values(sql`SELECT id, work_item_id FROM work_item_images`),
    ).toEqual([["image-1", "w1"]]);
  });

  test("adds nothing when the link cannot be written", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    link("w1", 1, T2);

    expect(() => link("w1", 1, T3)).toThrow();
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

describe("draftSource", () => {
  test("returns undefined for a proposal that does not exist", () => {
    expect(store().draftSource(1)).toBeUndefined();
  });

  test("reads the title and the stage of the proposal", () => {
    addAudit("a1");
    report("a1", [sighting()]);

    expect(store().draftSource(1)).toMatchObject({
      number: 1,
      title: "Show the diff to the review",
      stage: "レビュー",
    });
  });

  test("reads where each finding was raised", () => {
    addAudit("a1");
    report("a1", [sighting({ index: 2 })]);

    expect(store().draftSource(1)?.sightings).toEqual([
      {
        workItemId: "a1",
        workItemNumber: 1,
        pullRequest: "acme/blog#7",
        findingIndex: 2,
        severity: "moderate",
        at: T2,
      },
    ]);
  });

  test("reads the findings of the audit that was marked as deleted", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    items().markDeleted("a1", T3);

    expect(store().draftSource(1)?.sightings).toHaveLength(1);
  });

  test("reads only the findings of the proposal", () => {
    addAudit("a1");
    report("a1", [
      sighting(),
      sighting({
        index: 1,
        proposal: { kind: "new", title: "Another proposal" },
      }),
    ]);

    expect(
      store()
        .draftSource(2)
        ?.sightings.map((found) => found.findingIndex),
    ).toEqual([1]);
  });

  test("reads a missing pull request as null", () => {
    addAudit("a1", { pullRequest: false });
    report("a1", [sighting()]);

    expect(store().draftSource(1)?.sightings[0]?.pullRequest).toBeNull();
  });

  test("refuses a stored weight that is not a word of the list", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposalSightings).set({ severity: "heavy" }).run();

    expect(() => store().draftSource(1)).toThrow(
      "Invalid audit sighting row a1: severity invalid_value",
    );
  });

  test("refuses a stored stage that is not a word of the list", () => {
    addAudit("a1");
    report("a1", [sighting()]);
    db.update(auditProposals).set({ stage: "どこか" }).run();

    expect(() => store().draftSource(1)).toThrow(
      "Invalid audit proposal row 1: stage invalid_value",
    );
  });
});
