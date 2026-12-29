import { describe, expect, test } from "bun:test";

import type { AcceptDefectResult } from "@/server/application/ports/audit-defect-store";
import { createSetAuditDefectTreatment } from "@/server/application/set-audit-defect-treatment";
import type { AuditDefect } from "@/server/domain/audit-defect";
import type { AuditProposalTreatment } from "@/server/domain/audit-proposal";
import type { Product } from "@/server/domain/product";
import type { NewWorkItem, WorkItemKind } from "@/server/domain/work-item";

const NOW = new Date("2026-12-01T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [
    { id: "repository-blog", fullName: "acme/blog", githubId: null },
  ],
  extension: { fullName: "acme/ext", githubId: "node-ext" },
  workItemCount: 0,
};

// 不具合を読んだ後に削除されたプロダクト。
const DELETED = { id: "product-gone", name: "消えた" };

const DEFECT: AuditDefect = {
  number: 3,
  severity: "moderate",
  treatment: "open",
  title: "Saving twice loses the text",
  body: "Press save twice.",
  references: [],
  at: NOW,
  audit: { id: "audit-1", number: 41 },
  pullRequest: "acme/blog#7",
  originId: "origin-1",
  product: { id: "product-a", name: "ブログ" },
  repository: "acme/blog",
  workItem: null,
};

function setUp(
  options: {
    defect?: Partial<AuditDefect> | null;
    originKind?: WorkItemKind | null;
    transaction?: AcceptDefectResult;
    exists?: boolean;
  } = {},
) {
  const writes: { number: number; treatment: AuditProposalTreatment }[] = [];
  const accepted: { item: NewWorkItem; number: number }[] = [];
  let hurried = 0;
  const { originKind = "feature" } = options;
  const set = createSetAuditDefectTreatment({
    defects: {
      find: () =>
        options.defect === null ? undefined : { ...DEFECT, ...options.defect },
      setTreatment: (input) => {
        writes.push(input);
        return options.exists !== false;
      },
      acceptWithWorkItem: (input) => {
        accepted.push(input);
        return options.transaction ?? { kind: "created", number: 94 };
      },
    },
    repository: {
      findById: (id) =>
        originKind === null
          ? undefined
          : {
              id,
              number: 40,
              title: "Add a form",
              kind: originKind,
              description: "",
              productId: null,
              repository: null,
              source: "ui",
              status: "done",
              causedBy: null,
              pattern: null,
              createdAt: NOW,
              updatedAt: NOW,
              position: 1,
              effectiveProductId: null,
            },
    },
    products: { findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined) },
    clock: { now: () => NOW },
    idGenerator: { generate: () => "item-94" },
    onJudgementWaiting: () => {
      hurried += 1;
    },
  });
  return { set, writes, accepted, hurried: () => hurried };
}

describe("createSetAuditDefectTreatment", () => {
  test("adds a task that waits to start when the defect is accepted", () => {
    const { set, accepted } = setUp();

    set(3, "accepted");

    expect(accepted).toMatchObject([
      {
        number: 3,
        item: {
          id: "item-94",
          title: "Saving twice loses the text",
          kind: "bug",
          status: "todo",
          source: "ui",
          productId: "product-a",
          repository: "acme/blog",
          causedBy: "origin-1",
        },
      },
    ]);
  });

  test("returns the added task", () => {
    expect(setUp().set(3, "accepted")).toEqual({
      ok: true,
      workItem: { id: "item-94", number: 94 },
    });
  });

  test("hurries the choice of the pattern after adding a task", () => {
    const { set, hurried } = setUp();

    set(3, "accepted");

    expect(hurried()).toBe(1);
  });

  test.each<[string, Parameters<typeof setUp>[0]]>([
    ["is gone from the records", { defect: { originId: null } }],
    ["was deleted", { originKind: null }],
    ["makes no pull request", { originKind: "investigation" }],
  ])("leaves the cause empty when the audited task %s", (_case, options) => {
    const { set, accepted } = setUp(options);

    set(3, "accepted");

    expect(accepted[0]?.item.causedBy).toBeNull();
  });

  test("leaves the repository empty when the product is gone", () => {
    const { set, accepted } = setUp({ defect: { product: null } });

    set(3, "accepted");

    expect(accepted[0]?.item).toMatchObject({
      productId: null,
      repository: null,
    });
  });

  test("leaves the repository empty when it left the product", () => {
    const { set, accepted } = setUp({ defect: { repository: "acme/moved" } });

    set(3, "accepted");

    expect(accepted[0]?.item).toMatchObject({
      productId: "product-a",
      repository: null,
    });
  });

  test("tells why when the task breaks a rule", () => {
    expect(setUp({ defect: { product: DELETED } }).set(3, "accepted")).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "productId", code: "invalid_value" }],
    });
  });

  test("changes nothing when the task breaks a rule", () => {
    const { set, writes, accepted } = setUp({
      defect: { product: DELETED },
    });

    set(3, "accepted");

    expect([...writes, ...accepted]).toEqual([]);
  });

  test("adds no second task while the first one is alive", () => {
    const { set, accepted } = setUp({
      defect: { workItem: { id: "item-90", number: 90, status: "todo" } },
    });

    set(3, "accepted");

    expect(accepted).toEqual([]);
  });

  test("returns no task when another request added it first", () => {
    expect(
      setUp({ transaction: { kind: "already_linked" } }).set(3, "accepted"),
    ).toEqual({ ok: true, workItem: undefined });
  });

  test("answers not_found when the defect goes away before the write", () => {
    expect(
      setUp({ transaction: { kind: "not_found" } }).set(3, "accepted"),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  test.each(["dismissed", "open"] as const)(
    "only writes the treatment for %s",
    (treatment) => {
      const { set, writes } = setUp();

      set(3, treatment);

      expect(writes).toEqual([{ number: 3, treatment }]);
    },
  );

  test("answers not_found for a number that does not exist", () => {
    expect(setUp({ defect: null }).set(9, "dismissed")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("answers not_found when the write finds no row", () => {
    expect(setUp({ exists: false }).set(3, "dismissed")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
