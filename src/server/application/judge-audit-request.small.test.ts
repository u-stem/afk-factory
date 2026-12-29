import { describe, expect, test } from "bun:test";

import { judgeAuditRequest } from "@/server/application/judge-audit-request";
import type { AuditLookup } from "@/server/application/ports/merged-audit-store";
import type { AuditCandidate } from "@/server/domain/merged-audit";

const CANDIDATE: AuditCandidate = {
  runId: "run-1",
  workItemId: "item-1",
  repository: "acme/web",
  prNumber: 7,
  prUrl: "https://github.com/acme/web/pull/7",
  mergeCommitSha: "a".repeat(40),
  mergedAt: new Date("2026-12-14T00:00:00.000Z"),
  risk: null,
  productionLines: null,
};

type Options = {
  record?: { runId: string } | null;
  lookup?: AuditLookup;
  registered?: readonly string[];
};

function judge(status: "done" | "in_review" = "done", options: Options = {}) {
  const asked: string[] = [];
  const stored =
    options.record === undefined ? { runId: "run-1" } : options.record;
  const answer = judgeAuditRequest(
    { status },
    stored === null
      ? null
      : { runId: stored.runId, mergedAt: CANDIDATE.mergedAt, ci: null },
    {
      audits: {
        findCandidate: (runId) => {
          asked.push(runId);
          return options.lookup ?? { kind: "candidate", candidate: CANDIDATE };
        },
      },
      products: {
        listRegisteredRepositories: () =>
          (options.registered ?? ["acme/web"]).map((fullName, index) => ({
            id: `repo-${index}`,
            productId: `product-${index}`,
            fullName,
            githubId: null,
          })),
      },
    },
  );
  return { answer, asked };
}

describe("judgeAuditRequest", () => {
  test("accepts a done item whose merged pull request is not audited", () => {
    expect(judge().answer).toEqual({
      kind: "requestable",
      choice: {
        candidate: CANDIDATE,
        productId: "product-0",
        repository: "acme/web",
      },
    });
  });

  test("looks at the run of the latest merge", () => {
    expect(judge("done", { record: { runId: "run-9" } }).asked).toEqual([
      "run-9",
    ]);
  });

  test("refuses an item that has no merged pull request", () => {
    expect(judge("done", { record: null }).answer).toEqual({
      kind: "refused",
      reason: "not_auditable",
    });
  });

  test("refuses an item that is not done", () => {
    expect(judge("in_review").answer).toEqual({
      kind: "refused",
      reason: "not_auditable",
    });
  });

  test("refuses a pull request that is not merged and done", () => {
    expect(judge("done", { lookup: { kind: "not_merged" } }).answer).toEqual({
      kind: "refused",
      reason: "not_auditable",
    });
  });

  test("reports the audit that already exists", () => {
    expect(
      judge("done", { lookup: { kind: "audited", workItemId: "audit-1" } })
        .answer,
    ).toEqual({ kind: "audited", workItemId: "audit-1" });
  });

  test("reports the audit of an item that is not done", () => {
    expect(
      judge("in_review", {
        lookup: { kind: "audited", workItemId: "audit-1" },
      }).answer,
    ).toEqual({ kind: "audited", workItemId: "audit-1" });
  });

  test("refuses a repository that no product registers", () => {
    expect(judge("done", { registered: ["acme/api"] }).answer).toEqual({
      kind: "refused",
      reason: "repository_not_registered",
    });
  });

  test("refuses a repository that two repositories match", () => {
    expect(
      judge("done", { registered: ["acme/web", "ACME/Web"] }).answer,
    ).toEqual({ kind: "refused", reason: "repository_not_registered" });
  });
});
