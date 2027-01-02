import { describe, expect, test } from "bun:test";

import { createGetAuditProposals } from "@/server/application/get-audit-proposals";
import type {
  AuditProposalSource,
  AuditSightingRow,
} from "@/server/domain/audit-proposal";
import type { MetricsPeriod } from "@/server/domain/metrics";

const AT = new Date("2026-12-02T00:00:00.000Z");
const PERIOD: MetricsPeriod = { since: AT, until: null };
const AUDITS = { total: 3, clean: 1, found: 2, unreadable: 0 };

const ROW: AuditSightingRow = {
  proposalNumber: 1,
  workItemId: "audit-1",
  workItemNumber: 10,
  pullRequest: "acme/blog#7",
  severity: "moderate",
  fixTarget: "ファクトリーの仕組み",
  at: AT,
};

const source = (number: number): AuditProposalSource => ({
  number,
  title: "Show the diff to the review",
  stage: "レビュー",
  treatment: "open",
  workItem: null,
  sightings: [],
});

function setUp() {
  const periods: MetricsPeriod[] = [];
  const scopes: unknown[] = [];
  const get = createGetAuditProposals({
    proposals: {
      read: (period, scope) => {
        periods.push(period);
        scopes.push(scope);
        return { audits: AUDITS, rows: [ROW] };
      },
      sources: () => [source(1), source(2)],
    },
  });
  return { get, periods, scopes };
}

describe("createGetAuditProposals", () => {
  test("reads the ledger for the period it was given", () => {
    const { get, periods } = setUp();

    get(PERIOD);

    expect(periods).toEqual([PERIOD]);
  });

  test("reads the ledger in the scope it was given", () => {
    const { get, scopes } = setUp();
    const scope = { productId: null, repository: "acme/blog" };

    get(PERIOD, scope);

    expect(scopes).toEqual([scope]);
  });

  test("returns the counts of the audits as they were read", () => {
    expect(setUp().get(PERIOD).audits).toEqual(AUDITS);
  });

  test("returns only the proposals that the rows raised", () => {
    expect(
      setUp()
        .get(PERIOD)
        .proposals.map(({ number }) => number),
    ).toEqual([1]);
  });
});
