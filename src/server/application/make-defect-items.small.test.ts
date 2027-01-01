import { describe, expect, test } from "bun:test";

import { createMakeDefectItems } from "@/server/application/make-defect-items";
import type { Audited } from "@/server/application/ports/merged-audit-store";
import type { AuditDefectFinding } from "@/server/domain/audit-attribution";
import type { Product } from "@/server/domain/product";
import type { WorkItemKind } from "@/server/domain/work-item";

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

const AUDIT: Parameters<ReturnType<typeof createMakeDefectItems>>[0] = {
  id: "audit-1",
  number: 41,
  productId: "product-a",
  repository: "acme/blog",
};

const AUDITED: Audited = {
  workItemId: "origin-1",
  pullRequest: {
    repository: "acme/blog",
    number: 7,
    url: "https://github.com/acme/blog/pull/7",
  },
};

const LOST: AuditDefectFinding = {
  severity: "moderate",
  title: "Saving twice loses the text",
  body: "Press save twice.",
  references: [],
};

const LEAK: AuditDefectFinding = {
  severity: "critical",
  title: "The key is shown",
  body: "Open the log.",
  references: [],
};

function setUp(
  options: {
    audited?: Audited | undefined;
    originKind?: WorkItemKind | null;
  } = {},
) {
  const { originKind = "feature" } = options;
  let ids = 0;
  return createMakeDefectItems({
    audits: {
      findAudited: () => ("audited" in options ? options.audited : AUDITED),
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
    idGenerator: {
      generate: () => {
        ids += 1;
        return `item-${ids}`;
      },
    },
  });
}

describe("createMakeDefectItems", () => {
  test("makes a task that waits to start from each defect", () => {
    expect(setUp()(AUDIT, [LOST, LEAK])).toMatchObject({
      left: 0,
      items: [
        {
          id: "item-1",
          title: "Saving twice loses the text",
          kind: "bug",
          status: "todo",
          source: "audit_defect",
          productId: "product-a",
          repository: "acme/blog",
          causedBy: "origin-1",
        },
        { id: "item-2", title: "The key is shown" },
      ],
    });
  });

  test("names the pull request that the audit looked at", () => {
    expect(setUp()(AUDIT, [LOST]).items[0]?.description).toContain(
      "監査 AFK-41が、acme/blog#7 で見つけた不具合です。",
    );
  });

  test.each<[string, Audited | undefined]>([
    ["the record of the audit is gone", undefined],
    ["the address was never read", { ...AUDITED, pullRequest: null }],
  ])("names no pull request when %s", (_case, audited) => {
    expect(setUp({ audited })(AUDIT, [LOST]).items[0]?.description).toContain(
      "監査 AFK-41が見つけた不具合です。",
    );
  });

  test.each<[string, Parameters<typeof setUp>[0]]>([
    ["is gone from the records", { audited: undefined }],
    ["was deleted", { originKind: null }],
    ["makes no pull request", { originKind: "investigation" }],
  ])("leaves the cause empty when the audited task %s", (_case, options) => {
    expect(setUp(options)(AUDIT, [LOST]).items[0]?.causedBy).toBeNull();
  });

  test("leaves the place empty when the audit has no product", () => {
    expect(setUp()({ ...AUDIT, productId: null }, [LOST]).items).toMatchObject([
      { productId: null, repository: null },
    ]);
  });

  test("leaves the repository empty when it left the product", () => {
    expect(
      setUp()({ ...AUDIT, repository: "acme/moved" }, [LOST]).items,
    ).toMatchObject([{ productId: "product-a", repository: null }]);
  });

  test("counts the defects of a product that was deleted instead of making tasks", () => {
    expect(
      setUp()({ ...AUDIT, productId: "product-gone" }, [LOST, LEAK]),
    ).toEqual({ items: [], left: 2 });
  });
});
