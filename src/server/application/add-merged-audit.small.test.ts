import { describe, expect, test } from "bun:test";

import { createAddMergedAudit } from "@/server/application/add-merged-audit";
import type { MergedAuditStore } from "@/server/application/ports/merged-audit-store";
import type { KnownAuditProposal } from "@/server/domain/audit-proposal";
import type { ChangeSummary } from "@/server/domain/change-summary";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import {
  AUDIT_SAMPLE_WINDOW_MS,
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
  changeSummary: null,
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
  enabled?: boolean;
  open?: number;
  /** 前の抜き取りを足した時刻。 */
  latest?: Date | null;
  candidates?: readonly AuditCandidate[];
  evidence?: AuditEvidence | undefined;
  /** 実行の ID ごとの記録。`throw` は、読むと例外になる。ないものは `evidence` に従う。 */
  evidenceOf?: Readonly<Record<string, AuditEvidence | undefined | "throw">>;
  /** 最近の抜き取りの数。省くと、`latest` から数える。 */
  sampled?: number;
  /** 変えた上限。省くと、既定。 */
  limits?: Partial<FactorySettings>;
  /** 保存先が、書く前の読み直しで、足してはいけないと答える。 */
  refused?: boolean;
  /** 登録しているリポジトリ。省くと、プロダクトの `acme/web`。 */
  registered?: readonly string[];
  product?: Product | undefined;
  stopped?: boolean | "before_add";
  readError?: Error;
  /** いまある提案。省くと、なし。 */
  proposals?: readonly KnownAuditProposal[];
};

// 偽の ports で1回分を組み立て、読んだ条件と、足したタスクを記録する。
function setUp(options: Options = {}) {
  const added: { item: NewWorkItem; audit: unknown }[] = [];
  const sinceRead: number[] = [];
  const logs: string[] = [];
  const errors: unknown[] = [];
  const counted: unknown[] = [];
  const tried: string[] = [];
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
    findCandidate: () => ({ kind: "not_merged" }),
    findAudited: () => undefined,
    findAuditedMergeCommit: () => undefined,
    readEvidence: (candidate) => {
      tried.push(candidate.runId);
      const answer = options.evidenceOf?.[candidate.runId];
      if (answer === "throw") throw new Error("unreadable");
      if (
        options.evidenceOf !== undefined &&
        candidate.runId in options.evidenceOf
      ) {
        return answer;
      }
      return "evidence" in options ? options.evidence : EVIDENCE;
    },
    countSampledAfter: (sinceMs) =>
      options.sampled ??
      (options.latest != null && options.latest.getTime() > sinceMs ? 1 : 0),
    add: (input) => {
      if (options.refused === true) return false;
      added.push(input);
      return true;
    },
  };
  const run = createAddMergedAudit({
    countError: (error) => {
      counted.push(error);
    },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        ...options.limits,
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
    proposals: { known: () => options.proposals ?? [] },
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
  return {
    run,
    added,
    sinceRead,
    logs,
    errors,
    counted,
    tried,
    reads: () => reads,
  };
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
      "```\n<audit-original-title-id-1>\nAdd a search box\n</audit-original-title-id-1>\n```",
    );
  });

  test("lists the proposals that exist in the description", async () => {
    const { run, added } = setUp({
      proposals: [
        {
          number: 4,
          title: "Show the diff to the review",
          stage: "レビュー",
          aspect: null,
          treatment: "open",
          count: 2,
          lastSeenAt: null,
          createdAt: NOW,
          fixed: false,
        },
      ],
    });

    await run();

    expect(added[0]?.item.description).toContain(
      "<audit-proposals-id-3>\n観点: 記録なし\n#4 [レビュー] Show the diff to the review\n</audit-proposals-id-3>",
    );
  });

  test("records the pull request that the item looks at", async () => {
    const { run, added } = setUp();

    await run();

    expect(added[0]?.audit).toEqual({
      runId: "run-1",
      mergeCommitSha: "a".repeat(40),
      reason: { basis: "sample", limits: { openItems: 1, dailySamples: 1 } },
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

    expect(logs).toEqual(["Added an audit of acme/web#7 (basis: sample)"]);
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

  test("adds no sample within the interval of the last sample", async () => {
    const { run, added, tried } = setUp({
      latest: new Date(NOW.getTime() - AUDIT_SAMPLE_WINDOW_MS + 1),
    });

    await run();

    expect([added, tried]).toEqual([[], []]);
  });

  test("adds a sample once the interval of the last sample has passed", async () => {
    const { run, added } = setUp({
      latest: new Date(NOW.getTime() - AUDIT_SAMPLE_WINDOW_MS),
    });

    await run();

    expect(added).toHaveLength(1);
  });

  test.each([
    ["below the daily limit", { sampled: 1 }, 1],
    ["at the daily limit", { sampled: 2 }, 0],
    ["below the limit of open audits", { open: 1 }, 1],
    ["at the limit of open audits", { open: 2 }, 0],
    ["over a limit that was lowered", { open: 5 }, 0],
  ])(
    "follows the limits of the settings (%s)",
    async (_name, counts, expected) => {
      const { run, added } = setUp({
        ...counts,
        limits: { auditOpenItemLimit: 2, auditDailySampleLimit: 2 },
      });

      await run();

      expect(added).toHaveLength(expected);
    },
  );

  test("hands the limits of the settings to the store, which counts again", async () => {
    const { run, added } = setUp({
      limits: { auditOpenItemLimit: 2, auditDailySampleLimit: 4 },
    });

    await run();

    expect(added[0]?.audit).toMatchObject({
      reason: { basis: "sample", limits: { openItems: 2, dailySamples: 4 } },
    });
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

  function candidates(...ids: string[]): AuditCandidate[] {
    return ids.map((runId, index) => ({
      ...CANDIDATE,
      runId,
      prNumber: 10 + index,
      // 先に挙げたものほど、新しい。
      mergedAt: new Date(CANDIDATE.mergedAt.getTime() - index * 1000),
    }));
  }

  test("tries the next candidate when the records of the first are gone", async () => {
    const { run, added } = setUp({
      candidates: candidates("a", "b"),
      evidenceOf: { a: undefined },
    });

    await run();

    expect(added.map((entry) => entry.audit)).toEqual([
      {
        runId: "b",
        mergeCommitSha: CANDIDATE.mergeCommitSha,
        reason: { basis: "sample", limits: { openItems: 1, dailySamples: 1 } },
      },
    ]);
  });

  test("tries the next candidate when the records of the first cannot be read", async () => {
    const { run, added, errors } = setUp({
      candidates: candidates("a", "b"),
      evidenceOf: { a: "throw" },
    });

    await run();

    expect([added.length, errors.length]).toEqual([1, 1]);
  });

  test("tries the next candidate when the first does not fit the rules of an item", async () => {
    const { run, tried } = setUp({
      candidates: candidates("a", "b"),
      product: undefined,
    });

    await run();

    expect(tried).toEqual(["a", "b"]);
  });

  test("stops after the largest number of tries", async () => {
    const { run, tried } = setUp({
      candidates: candidates("a", "b", "c", "d", "e"),
      evidence: undefined,
    });

    await run();

    expect(tried).toEqual(["a", "b", "c"]);
  });

  test("ends the round once an audit was added", async () => {
    const { run, tried } = setUp({ candidates: candidates("a", "b") });

    await run();

    expect(tried).toEqual(["a"]);
  });

  test("ends the round without trying more when the store refuses to add", async () => {
    const { run, tried, logs } = setUp({
      candidates: candidates("a", "b"),
      refused: true,
    });

    await run();

    expect([tried, logs]).toEqual([
      ["a"],
      ["Skipped the audit of acme/web#10: another audit was added first"],
    ]);
  });

  const CAUTION: ChangeSummary = {
    fileCount: 1,
    addedLines: 1,
    deletedLines: 0,
    binaryFileCount: 0,
    productionLines: 1,
    flags: [{ kind: "migrations", count: 1 }],
  };

  function withSummary(
    list: readonly AuditCandidate[],
    summaries: Readonly<Record<string, ChangeSummary>>,
  ): AuditCandidate[] {
    return list.map((entry) => ({
      ...entry,
      changeSummary: summaries[entry.runId] ?? null,
    }));
  }

  test("adds an audit of a caution within the interval of the last sample", async () => {
    const { run, added } = setUp({
      candidates: withSummary(candidates("a"), { a: CAUTION }),
      latest: new Date(NOW.getTime() - 1),
    });

    await run();

    expect(added).toHaveLength(1);
  });

  test("records that an audit was added for a caution", async () => {
    const { run, added } = setUp({
      candidates: withSummary(candidates("a"), { a: CAUTION }),
    });

    await run();

    expect(added[0]?.audit).toMatchObject({ reason: { basis: "caution" } });
  });

  test("adds an audit of a large change within the interval of the last sample", async () => {
    const { run, added } = setUp({
      candidates: withSummary(candidates("a"), {
        a: { ...CAUTION, productionLines: 300, flags: [] },
      }),
      latest: new Date(NOW.getTime() - 1),
    });

    await run();

    expect(added[0]?.audit).toMatchObject({ reason: { basis: "many_lines" } });
  });

  test("logs the basis of an audit of a caution", async () => {
    const { run, logs } = setUp({
      candidates: withSummary(candidates("a"), { a: CAUTION }),
    });

    await run();

    expect(logs).toEqual(["Added an audit of acme/web#10 (basis: caution)"]);
  });

  test("adds the audit of a caution within the interval when a sample is also waiting", async () => {
    const { run, added } = setUp({
      candidates: withSummary(candidates("a", "b"), { b: CAUTION }),
      latest: new Date(NOW.getTime() - 1),
    });

    await run();

    expect(added.map((entry) => entry.audit)).toEqual([
      {
        runId: "b",
        mergeCommitSha: CANDIDATE.mergeCommitSha,
        reason: {
          basis: "caution",
          limits: { openItems: 1, dailySamples: 1 },
        },
      },
    ]);
  });

  test("adds nothing for an audit of a caution while an audit is not finished", async () => {
    const { run, added, reads } = setUp({
      open: 1,
      candidates: withSummary(candidates("a"), { a: CAUTION }),
    });

    await run();

    expect([added, reads()]).toEqual([[], 0]);
  });

  test("adds at most one audit in a round, even for several audits of cautions", async () => {
    const { run, tried } = setUp({
      candidates: withSummary(candidates("a", "b"), { a: CAUTION, b: CAUTION }),
    });

    await run();

    expect(tried).toEqual(["a"]);
  });

  test("tries the next candidate that needs caution when the first cannot be read", async () => {
    const { run, added } = setUp({
      candidates: withSummary(candidates("a", "b"), { a: CAUTION, b: CAUTION }),
      evidenceOf: { a: undefined },
    });

    await run();

    expect(added.map((entry) => entry.audit)).toEqual([
      {
        runId: "b",
        mergeCommitSha: CANDIDATE.mergeCommitSha,
        reason: {
          basis: "caution",
          limits: { openItems: 1, dailySamples: 1 },
        },
      },
    ]);
  });

  test("logs the missing records of the same candidate once over several rounds", async () => {
    const { run, logs } = setUp({ evidence: undefined });

    await run();
    await run();

    expect(logs).toEqual([
      "Skipped the audit of acme/web#7: could not read its records",
    ]);
  });

  test("logs that it could not place the same candidate once over several rounds", async () => {
    const { run, logs } = setUp({ product: undefined });

    await run();
    await run();

    expect(logs).toEqual([
      "Skipped the audit of acme/web#7: could not place it",
    ]);
  });

  test("passes the error of the same candidate to the handler once over several rounds", async () => {
    const { run, errors } = setUp({
      candidates: candidates("a"),
      evidenceOf: { a: "throw" },
    });

    await run();
    await run();

    expect(errors).toHaveLength(1);
  });

  test("counts the errors of the same candidate that the handler does not get", async () => {
    const { run, errors, counted } = setUp({
      candidates: candidates("a"),
      evidenceOf: { a: "throw" },
    });

    for (let round = 0; round < 3; round += 1) await run();

    expect([errors.length, counted.length]).toEqual([1, 2]);
  });

  test("still logs a different candidate that cannot be read", async () => {
    const { run, logs } = setUp({
      candidates: candidates("a", "b"),
      evidence: undefined,
    });

    await run();

    expect(logs).toEqual([
      "Skipped the audit of acme/web#10: could not read its records",
      "Skipped the audit of acme/web#11: could not read its records",
    ]);
  });

  test("keeps logging that another audit was added first in every round", async () => {
    const { run, logs } = setUp({ refused: true });

    await run();
    await run();

    expect(logs).toEqual([
      "Skipped the audit of acme/web#7: another audit was added first",
      "Skipped the audit of acme/web#7: another audit was added first",
    ]);
  });

  test("says in the log that the time of the last audit is later than now", async () => {
    const { run, logs } = setUp({ latest: new Date(NOW.getTime() + 1000) });

    await run();

    expect(logs).toEqual([
      "Skipped the audit: the time of the last audit is later than now",
    ]);
  });

  test("says in the log once even when several samples are refused", async () => {
    const { run, logs } = setUp({
      candidates: candidates("a", "b"),
      latest: new Date(NOW.getTime() + 1000),
    });

    await run();

    expect(logs).toEqual([
      "Skipped the audit: the time of the last audit is later than now",
    ]);
  });

  test("says nothing in the log when an audit is not due yet", async () => {
    const { run, logs } = setUp({
      latest: new Date(NOW.getTime() - AUDIT_SAMPLE_WINDOW_MS + 1),
    });

    await run();

    expect(logs).toEqual([]);
  });

  test("passes an error to the handler and ends the round", async () => {
    const failure = new Error("boom");
    const { run, errors } = setUp({ readError: failure });

    await run();

    expect(errors).toEqual([failure]);
  });
});
