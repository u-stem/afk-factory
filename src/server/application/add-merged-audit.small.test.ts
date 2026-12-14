import { describe, expect, test } from "bun:test";

import { createAddMergedAudit } from "@/server/application/add-merged-audit";
import type { MergedAuditStore } from "@/server/application/ports/merged-audit-store";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import {
  AUDIT_MIN_INTERVAL_MS,
  AUDIT_WINDOW_MS,
  type AuditCandidate,
  type AuditEvidence,
} from "@/server/domain/merged-audit";
import type { Product } from "@/server/domain/product";
import type { NewWorkItem } from "@/server/domain/work-item";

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

const CANDIDATE: AuditCandidate = {
  runId: "run-1",
  workItemId: "item-1",
  repository: "acme/web",
  prNumber: 7,
  prUrl: "https://github.com/acme/web/pull/7",
  mergeCommitSha: "a".repeat(40),
  mergedAt: new Date("2026-12-14T00:00:00.000Z"),
  risk: null,
};

const EVIDENCE: AuditEvidence = {
  originalTitle: "Add a search box",
  originalDescription: "Add a search box to the header.",
  reviewFindingCount: 0,
  reviewHandoffCount: 0,
  humanCommitCount: null,
  changeRequestCount: 0,
  postMergeCi: null,
  reverted: false,
};

type Options = {
  enabled?: boolean;
  open?: number;
  latest?: Date | null;
  candidates?: readonly AuditCandidate[];
  evidence?: AuditEvidence | undefined;
  /** 登録しているリポジトリ。省くと、プロダクトの `acme/web`。 */
  registered?: readonly string[];
  product?: Product | undefined;
  stopped?: boolean | "before_add";
  readError?: Error;
};

// 偽の ports で1回分を組み立て、読んだ条件と、足した項目を記録する。
function setUp(options: Options = {}) {
  const added: { item: NewWorkItem; audit: unknown }[] = [];
  const sinceRead: number[] = [];
  const logs: string[] = [];
  const errors: unknown[] = [];
  let counter = 0;
  let stopped = options.stopped === true;
  let reads = 0;
  const audits: MergedAuditStore = {
    listCandidates: (sinceMs) => {
      reads += 1;
      sinceRead.push(sinceMs);
      if (options.readError !== undefined) throw options.readError;
      return options.candidates ?? [CANDIDATE];
    },
    readEvidence: () => ("evidence" in options ? options.evidence : EVIDENCE),
    latestAddedAt: () => options.latest ?? null,
    add: (input) => {
      added.push(input);
    },
  };
  const run = createAddMergedAudit({
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        mergedAudit: options.enabled ?? true,
      }),
    },
    workItems: { countUnfinishedBySource: () => options.open ?? 0 },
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
    clock: {
      now: () => {
        if (options.stopped === "before_add") stopped = true;
        return NOW;
      },
    },
    idGenerator: {
      generate: () => {
        counter += 1;
        return `id-${counter}`;
      },
    },
    isStopped: () => stopped,
    log: (message) => {
      logs.push(message);
    },
    onError: (error) => {
      errors.push(error);
    },
  });
  return { run, added, sinceRead, logs, errors, reads: () => reads };
}

describe("createAddMergedAudit", () => {
  test("adds one waiting investigation of the audit source", async () => {
    const { run, added } = setUp();

    await run();

    expect(
      added.map(({ item }) => [item.kind, item.source, item.status]),
    ).toEqual([["investigation", "audit", "todo"]]);
  });

  test("places the item in the registered repository of the product", async () => {
    const { run, added } = setUp();

    await run();

    expect(added.map(({ item }) => [item.productId, item.repository])).toEqual([
      ["product-web", "acme/web"],
    ]);
  });

  test("writes the title of the pull request into the item", async () => {
    const { run, added } = setUp();

    await run();

    expect(added[0]?.item.title).toBe("マージ済みの PR の監査: acme/web#7");
  });

  test("writes the facts of the records into the description", async () => {
    const { run, added } = setUp();

    await run();

    expect(added[0]?.item.description).toContain(
      `- マージのコミット: ${"a".repeat(40)}`,
    );
  });

  test("fences the original text with a value from the id generator", async () => {
    const { run, added } = setUp();

    await run();

    expect(added[0]?.item.description).toContain(
      "<audit-original-title-id-1>\nAdd a search box\n</audit-original-title-id-1>",
    );
  });

  test("records the pull request that the item looks at", async () => {
    const { run, added } = setUp();

    await run();

    expect(added[0]?.audit).toEqual({
      runId: "run-1",
      mergeCommitSha: "a".repeat(40),
    });
  });

  test("reads the merges of the window that ends now", async () => {
    const { run, sinceRead } = setUp();

    await run();

    expect(sinceRead).toEqual([NOW.getTime() - AUDIT_WINDOW_MS]);
  });

  test("logs the pull request without any text that a person wrote", async () => {
    const { run, logs } = setUp();

    await run();

    expect(logs).toEqual(["Added an audit of acme/web#7"]);
  });

  test("reads nothing and adds nothing while the setting is off", async () => {
    const { run, added, reads } = setUp({ enabled: false });

    await run();

    expect([added, reads()]).toEqual([[], 0]);
  });

  test("reads nothing when the server was stopped", async () => {
    const { run, added, reads } = setUp({ stopped: true });

    await run();

    expect([added, reads()]).toEqual([[], 0]);
  });

  test("adds nothing while an audit is not finished", async () => {
    const { run, added, reads } = setUp({ open: 1 });

    await run();

    expect([added, reads()]).toEqual([[], 0]);
  });

  test("adds nothing within the interval of the last audit", async () => {
    const { run, added, reads } = setUp({
      latest: new Date(NOW.getTime() - AUDIT_MIN_INTERVAL_MS + 1),
    });

    await run();

    expect([added, reads()]).toEqual([[], 0]);
  });

  test("adds an audit once the interval of the last audit has passed", async () => {
    const { run, added } = setUp({
      latest: new Date(NOW.getTime() - AUDIT_MIN_INTERVAL_MS),
    });

    await run();

    expect(added).toHaveLength(1);
  });

  test("adds nothing when no pull request is left to look at", async () => {
    const { run, added } = setUp({ candidates: [] });

    await run();

    expect(added).toEqual([]);
  });

  test("adds nothing for a repository that is no longer registered", async () => {
    const { run, added } = setUp({ registered: ["acme/other"] });

    await run();

    expect(added).toEqual([]);
  });

  test("logs and adds nothing when the records of the pull request are gone", async () => {
    const { run, added, logs } = setUp({ evidence: undefined });

    await run();

    expect([added, logs]).toEqual([
      [],
      ["Skipped the audit of acme/web#7: could not read its records"],
    ]);
  });

  test("logs and adds nothing when the item does not fit the rules of an item", async () => {
    const { run, added, logs } = setUp({ product: undefined });

    await run();

    expect([added, logs]).toEqual([
      [],
      ["Skipped the audit of acme/web#7: could not place it"],
    ]);
  });

  test("adds nothing when the server was stopped while it prepared the item", async () => {
    const { run, added } = setUp({ stopped: "before_add" });

    await run();

    expect(added).toEqual([]);
  });

  test("passes an error to the handler and ends the round", async () => {
    const failure = new Error("boom");
    const { run, errors } = setUp({ readError: failure });

    await run();

    expect(errors).toEqual([failure]);
  });
});
