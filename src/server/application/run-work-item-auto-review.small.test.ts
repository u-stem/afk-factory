import { describe, expect, test } from "bun:test";

import { requestAutoReview } from "@/server/application/run-work-item-auto-review";
import { fakeContext } from "@/server/application/run-work-item-context.test-support";
import type { ChangeSummary } from "@/server/domain/change-summary";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { LabeledProduct } from "@/server/domain/issue-label";
import type { RiskAssessment } from "@/server/domain/risk-tier";

const NOW = new Date("2026-12-01T00:00:00Z");

const HIGH: RiskAssessment = { tier: "high", reasons: ["dependencies"] };
const MEDIUM: RiskAssessment = { tier: "medium", reasons: ["test_changed"] };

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
  test("labels the pull request when the risk is high", async () => {
    const { context, labels, logs } = setUp();

    const result = await requestAutoReview(context, {
      number: 42,
      risk: HIGH,
      summary: summary(10),
    });

    expect(result).toEqual({ kind: "requested", reasons: ["high_risk"] });
    expect(labels).toEqual([
      { fullName: "acme/blog", number: 42, label: "afk-agent" },
    ]);
    expect(logs).toEqual([
      "Requested the post-PR review of acme/blog#42 for run run-1: high_risk",
    ]);
  });

  test("labels the pull request when 300 lines of product code changed", async () => {
    const { context, labels } = setUp();

    const result = await requestAutoReview(context, {
      number: 42,
      risk: MEDIUM,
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
      risk: HIGH,
      summary: summary(10),
    });

    expect(labels.map((entry) => entry.label)).toEqual(["blog-agent"]);
  });

  test.each([
    ["a medium risk with fewer than 200 lines", MEDIUM, summary(199), true],
    [
      "a high risk while the pull request review is off",
      HIGH,
      summary(10),
      false,
    ],
    ["a run without a risk", undefined, summary(500), true],
    ["a run without a change summary", HIGH, undefined, true],
  ])("does not label %s", async (_name, risk, changed, reviewOn) => {
    const { context, labels } = setUp({ reviewOn });

    const result = await requestAutoReview(context, {
      number: 42,
      risk,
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
        risk: HIGH,
        summary: summary(10),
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
        risk: HIGH,
        summary: summary(10),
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
        { number: 42, risk: HIGH, summary: summary(10) },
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
        risk: HIGH,
        summary: summary(10),
      }),
    ).toEqual({
      kind: "failed",
      note: "could not request the post-PR review: gh api failed: forbidden",
    });
    expect(logs).toEqual([]);
  });
});
