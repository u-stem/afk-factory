import { describe, expect, test } from "bun:test";

import type {
  AuditLookup,
  MergedAuditStore,
} from "@/server/application/ports/merged-audit-store";
import { createRequestMergedAudit } from "@/server/application/request-merged-audit";
import type { KnownAuditProposal } from "@/server/domain/audit-proposal";
import type {
  AuditCandidate,
  AuditEvidence,
} from "@/server/domain/merged-audit";
import type { Product } from "@/server/domain/product";
import type { NewWorkItem, WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-15T00:00:00.000Z");

const PRODUCT: Product = {
  id: "product-web",
  name: "Web",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [{ id: "repo-web", fullName: "acme/web", githubId: null }],
  extension: null,
  workItemCount: 0,
};

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 3,
  title: "Add a search box",
  kind: "feature",
  description: "",
  productId: "product-web",
  effectiveProductId: "product-web",
  repository: "acme/web",
  position: 0,
  status: "done",
  createdAt: NOW,
  updatedAt: NOW,
};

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

const EVIDENCE: AuditEvidence = {
  originalTitle: "Add a search box",
  originalDescription: "Add a search box to the header.",
  reviewFindingCount: 0,
  reviewHandoffCount: 0,
  prePrReviews: [],
  reviewFindings: [],
  unreadableReviewReportCount: 0,
  withheldReviewReportCount: 0,
  humanCommitCount: null,
  changeRequestCount: 0,
  postMergeCi: null,
};

type Options = {
  item?: WorkItem | undefined;
  record?: { runId: string } | null;
  lookup?: AuditLookup;
  evidence?: AuditEvidence | undefined;
  registered?: readonly string[];
  /** 書く直前に、別の監査が先に足されていた。 */
  refused?: boolean;
  /** 足したタスクを読み戻せない。 */
  lost?: boolean;
  proposals?: readonly KnownAuditProposal[];
  /** 置き先のプロダクトを読めない。 */
  product?: Product | undefined;
};

function setUp(options: Options = {}) {
  const added: { item: NewWorkItem; audit: unknown }[] = [];
  const counters = { reads: 0 };
  let generated = 0;
  const audits: Pick<
    MergedAuditStore,
    "findCandidate" | "readEvidence" | "add"
  > = {
    findCandidate: () =>
      options.lookup ?? { kind: "candidate", candidate: CANDIDATE },
    readEvidence: () => {
      counters.reads += 1;
      return "evidence" in options ? options.evidence : EVIDENCE;
    },
    add: (input) => {
      if (options.refused === true) return false;
      added.push(input);
      return true;
    },
  };
  const request = createRequestMergedAudit({
    workItems: {
      findById: (id) => {
        if (id === ITEM.id) return "item" in options ? options.item : ITEM;
        const last = added.at(-1)?.item;
        if (options.lost === true || last === undefined || last.id !== id) {
          return undefined;
        }
        return { ...last, number: 12, position: 0, effectiveProductId: null };
      },
    },
    postMerge: {
      findRecord: () => {
        const record =
          options.record === undefined ? { runId: "run-1" } : options.record;
        return record === null
          ? null
          : { runId: record.runId, mergedAt: NOW, ci: null };
      },
    },
    products: {
      findById: () => ("product" in options ? options.product : PRODUCT),
      listRegisteredRepositories: () =>
        (options.registered ?? ["acme/web"]).map((fullName, index) => ({
          id: `repo-${index}`,
          productId: "product-web",
          fullName,
          githubId: null,
        })),
    },
    audits,
    proposals: { known: () => options.proposals ?? [] },
    clock: { now: () => NOW },
    idGenerator: {
      generate: () => {
        generated += 1;
        return `id-${generated}`;
      },
    },
  });
  return { request, added, counters };
}

describe("createRequestMergedAudit", () => {
  test("adds one waiting investigation of the audit source", () => {
    const { request, added } = setUp();

    request("item-1");

    expect(
      added.map(({ item }) => [item.kind, item.source, item.status]),
    ).toEqual([["investigation", "audit", "todo"]]);
  });

  test("places the item in the registered repository of the product", () => {
    const { request, added } = setUp();

    request("item-1");

    expect(added.map(({ item }) => [item.productId, item.repository])).toEqual([
      ["product-web", "acme/web"],
    ]);
  });

  test("writes the same text as the automatic audit", () => {
    const { request, added } = setUp();

    request("item-1");

    expect(added[0]?.item.title).toBe("マージ済みの PR の監査: acme/web#7");
  });

  test("records the pull request with the manual basis", () => {
    const { request, added } = setUp();

    request("item-1");

    expect(added[0]?.audit).toEqual({
      runId: "run-1",
      mergeCommitSha: "a".repeat(40),
      reason: { basis: "manual" },
    });
  });

  test("returns the id and the number of the new item", () => {
    const { request } = setUp();

    expect(request("item-1")).toEqual({
      ok: true,
      item: { id: "id-3", number: 12 },
    });
  });

  test("refuses an item that does not exist", () => {
    const { request } = setUp({ item: undefined });

    expect(request("item-1")).toEqual({ ok: false, reason: "not_found" });
  });

  test("answers not_found for an item that was deleted, which the repository does not return", () => {
    const { request } = setUp({ item: undefined });

    expect(request("item-1")).toEqual({ ok: false, reason: "not_found" });
  });

  test("does not read the pull request of an item that was deleted", () => {
    const { request, counters } = setUp({ item: undefined });

    request("item-1");

    expect(counters.reads).toBe(0);
  });

  test("refuses an item that is not done", () => {
    const { request } = setUp({ item: { ...ITEM, status: "in_review" } });

    expect(request("item-1")).toEqual({ ok: false, reason: "not_auditable" });
  });

  test("refuses an item without a merged pull request", () => {
    const { request } = setUp({ record: null });

    expect(request("item-1")).toEqual({ ok: false, reason: "not_auditable" });
  });

  test("refuses a pull request that is already audited", () => {
    const { request } = setUp({
      lookup: { kind: "audited", workItemId: "audit-1" },
    });

    expect(request("item-1")).toEqual({ ok: false, reason: "already_audited" });
  });

  test("refuses a repository that no product registers", () => {
    const { request } = setUp({ registered: ["acme/api"] });

    expect(request("item-1")).toEqual({
      ok: false,
      reason: "repository_not_registered",
    });
  });

  test("refuses when the records cannot be read", () => {
    const { request } = setUp({ evidence: undefined });

    expect(request("item-1")).toEqual({
      ok: false,
      reason: "records_unreadable",
    });
  });

  test("writes nothing when the records cannot be read", () => {
    const { request, added } = setUp({ evidence: undefined });

    request("item-1");

    expect(added).toEqual([]);
  });

  test("refuses when the item does not fit the rules of a work item", () => {
    const { request } = setUp({ product: undefined });

    expect(request("item-1")).toEqual({
      ok: false,
      reason: "records_unreadable",
    });
  });

  test("returns already audited when another audit is written first", () => {
    const { request } = setUp({ refused: true });

    expect(request("item-1")).toEqual({ ok: false, reason: "already_audited" });
  });

  test("throws when the added item cannot be read back", () => {
    const { request } = setUp({ lost: true });

    expect(() => request("item-1")).toThrow(
      "Added audit item id-3 could not be read back",
    );
  });
});
