import { describe, expect, test } from "bun:test";

import { createGetAuditProposals } from "@/server/application/get-audit-proposals";
import type { AuditSightingRow } from "@/server/domain/audit-proposal";
import type { MetricsPeriod } from "@/server/domain/metrics";

const AT = new Date("2026-12-02T00:00:00.000Z");
const PERIOD: MetricsPeriod = { since: AT, until: null };

function row(): AuditSightingRow {
  return {
    proposalNumber: 1,
    title: "Show the diff to the review",
    stage: "レビュー",
    treatment: "open",
    workItemId: "audit-1",
    workItemNumber: 10,
    pullRequest: "acme/blog#7",
    severity: "moderate",
    fixTarget: "ファクトリーの仕組み",
    at: AT,
  };
}

describe("createGetAuditProposals", () => {
  test("reads the ledger for the period it was given", () => {
    const periods: MetricsPeriod[] = [];
    const get = createGetAuditProposals({
      proposals: {
        read: (period) => {
          periods.push(period);
          return {
            audits: { total: 0, clean: 0, found: 0, unreadable: 0 },
            rows: [],
            links: [],
          };
        },
      },
    });

    get(PERIOD);

    expect(periods).toEqual([PERIOD]);
  });

  test("returns the counts of the audits as they were read", () => {
    const audits = { total: 3, clean: 1, found: 2, unreadable: 0 };
    const get = createGetAuditProposals({
      proposals: { read: () => ({ audits, rows: [], links: [] }) },
    });

    expect(get(PERIOD).audits).toEqual(audits);
  });

  test("returns the proposals that the rows raised", () => {
    const get = createGetAuditProposals({
      proposals: {
        read: () => ({
          audits: { total: 1, clean: 0, found: 1, unreadable: 0 },
          rows: [row()],
          links: [],
        }),
      },
    });

    expect(get(PERIOD).proposals.map((proposal) => proposal.number)).toEqual([
      1,
    ]);
  });
});
