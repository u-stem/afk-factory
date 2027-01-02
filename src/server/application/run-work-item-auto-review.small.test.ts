import { describe, expect, test } from "bun:test";

import { requestAutoReview } from "@/server/application/run-work-item-auto-review";
import { fakeContext } from "@/server/application/run-work-item-context.test-support";
import type { ChangeSummary } from "@/server/domain/change-summary";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { LabeledProduct } from "@/server/domain/issue-label";

const NOW = new Date("2026-12-01T00:00:00Z");

function summary(lines: number): ChangeSummary {
  return {
    fileCount: 1,
    addedLines: lines,
    deletedLines: 0,
    binaryFileCount: 0,
    productionLines: lines,
    flags: [],
  };
}

const CAUTION: ChangeSummary = {
  ...summary(10),
  flags: [{ kind: "dependencies", count: 1 }],
};

const PRODUCT: LabeledProduct = {
  id: "product-1",
  name: "Blog",
  issueLabelPrefix: null,
  repositories: [{ fullName: "acme/blog", githubId: "R_blog" }],
};

// 付けたラベルと、書いたログを記録する文脈を作る。
function setUp(
  options: {
    readonly reviewOn?: boolean;
    readonly products?: readonly LabeledProduct[];
    readonly unreadable?: readonly {
      id: string;
      name: string;
      reason: string;
    }[];
    readonly added?: { readonly ok: boolean; readonly detail: string };
  } = {},
) {
  const labels: { fullName: string; number: number; label: string }[] = [];
  const logs: string[] = [];
  const context = fakeContext(NOW, {
    deps: {
      settings: {
        get: () => ({
          ...DEFAULT_FACTORY_SETTINGS,
          pullRequestReview: options.reviewOn ?? true,
        }),
      },
      products: {
        findRunLimits: () => undefined,
        findRepository: () => undefined,
        listIntakeProducts: () => ({
          products: options.products ?? [PRODUCT],
          unreadable: options.unreadable ?? [],
        }),
      },
      pullRequests: {
        commentWithFiles: async () => ({ ok: true, detail: "" }),
        addLabel: async (input) => {
          labels.push({ ...input });
          return options.added ?? { ok: true, detail: "" };
        },
        push: async () => ({ ok: true, detail: "" }),
        create: async () => ({ ok: false, detail: "unused" }),
        findOpen: async () => undefined,
        rewriteBody: async () => ({ ok: true, detail: "" }),
        state: async () => undefined,
      },
      log: (message) => {
        logs.push(message);
      },
    },
  });
  return { context, labels, logs };
}

describe("requestAutoReview", () => {
  test("labels the pull request when the change needs caution", async () => {
    const { context, labels, logs } = setUp();

    const result = await requestAutoReview(context, {
      number: 42,
      summary: CAUTION,
    });

    expect(result).toEqual({ kind: "requested", reasons: ["caution"] });
    expect(labels).toEqual([
      { fullName: "acme/blog", number: 42, label: "afk-agent" },
    ]);
    expect(logs).toEqual([
      "Requested the post-PR review of acme/blog#42 for run run-1: caution",
    ]);
  });

  test("labels the pull request when 300 lines of product code changed", async () => {
    const { context, labels } = setUp();

    const result = await requestAutoReview(context, {
      number: 42,
      summary: summary(300),
    });

    expect(result).toEqual({ kind: "requested", reasons: ["many_lines"] });
    expect(labels).toHaveLength(1);
  });

  test("uses the label prefix of the product of the item", async () => {
    const { context, labels } = setUp({
      products: [{ ...PRODUCT, issueLabelPrefix: "blog" }],
    });

    await requestAutoReview(context, {
      number: 42,
      summary: CAUTION,
    });

    expect(labels.map((entry) => entry.label)).toEqual(["blog-agent"]);
  });

  test.each([
    ["a small change without a caution", summary(299), true],
    [
      "a change that needs caution while the pull request review is off",
      CAUTION,
      false,
    ],
    ["a run without a change summary", undefined, true],
  ])("does not label %s", async (_name, changed, reviewOn) => {
    const { context, labels } = setUp({ reviewOn });

    const result = await requestAutoReview(context, {
      number: 42,
      summary: changed,
    });

    expect(result).toEqual({ kind: "none" });
    expect(labels).toEqual([]);
  });

  test("answers a note without labeling when the product was deleted", async () => {
    const { context, labels } = setUp({ products: [] });

    expect(
      await requestAutoReview(context, {
        number: 42,
        summary: CAUTION,
      }),
    ).toEqual({
      kind: "failed",
      note: "could not request the post-PR review: the product of the item was deleted",
    });
    expect(labels).toEqual([]);
  });

  test("answers a note without labeling when the label prefix of the product is not readable", async () => {
    const { context, labels } = setUp({
      products: [],
      unreadable: [
        { id: PRODUCT.id, name: PRODUCT.name, reason: "invalid prefix" },
      ],
    });

    expect(
      await requestAutoReview(context, {
        number: 42,
        summary: CAUTION,
      }),
    ).toEqual({
      kind: "failed",
      note: "could not request the post-PR review: the label prefix of the product is not readable",
    });
    expect(labels).toEqual([]);
  });

  test("answers a note without labeling when the item has no product", async () => {
    const { context, labels } = setUp();

    expect(
      await requestAutoReview(
        { ...context, item: { ...context.item, effectiveProductId: null } },
        { number: 42, summary: CAUTION },
      ),
    ).toEqual({
      kind: "failed",
      note: "could not request the post-PR review: the item has no product",
    });
    expect(labels).toEqual([]);
  });

  test("answers a note when the label could not be added", async () => {
    const { context, logs } = setUp({
      added: { ok: false, detail: "gh api failed: forbidden" },
    });

    expect(
      await requestAutoReview(context, {
        number: 42,
        summary: CAUTION,
      }),
    ).toEqual({
      kind: "failed",
      note: "could not request the post-PR review: gh api failed: forbidden",
    });
    expect(logs).toEqual([]);
  });
});
