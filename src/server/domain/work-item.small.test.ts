import { describe, expect, test } from "bun:test";

import type { FieldError } from "@/server/domain/validation";
import {
  applyWorkItemChanges,
  createWorkItem,
  restoreWorkItem,
  restoreWorkItemSummary,
  validateWorkItemChanges,
  validateWorkItemInput,
  type WorkItem,
} from "@/server/domain/work-item";

const ITEM_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";
const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const ALIVE_PRODUCT = "product-alive";

// 生きているプロダクトは ALIVE_PRODUCT だけ。ほかの ID は、消したか、ないプロダクトとして扱う。
const isAlive = (productId: string) => productId === ALIVE_PRODUCT;

type Input = Parameters<typeof validateWorkItemInput>[0];
type Changes = Parameters<typeof validateWorkItemChanges>[0];

function input(overrides: Partial<Input> = {}): Input {
  return {
    title: "Add a work item",
    kind: "feature",
    description: "",
    productId: null,
    ...overrides,
  };
}

function workItem(): WorkItem {
  return {
    id: ITEM_ID,
    number: 1,
    title: "Title",
    kind: "feature",
    description: "Body",
    productId: null,
    effectiveProductId: null,
    position: 0,
    status: "todo",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  };
}

describe("validateWorkItemInput", () => {
  test("returns the input as it is when it is valid", () => {
    const result = validateWorkItemInput(input(), isAlive);

    expect(result).toEqual({
      ok: true,
      value: {
        title: "Add a work item",
        kind: "feature",
        description: "",
        productId: null,
      },
    });
  });

  test("trims the title", () => {
    const result = validateWorkItemInput(
      input({ title: "  Title  " }),
      isAlive,
    );

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ title: "Title" }),
    });
  });

  test("keeps the description as written", () => {
    const result = validateWorkItemInput(
      input({ description: "  Line 1\n" }),
      isAlive,
    );

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ description: "  Line 1\n" }),
    });
  });

  test.each(["feature", "bug", "chore"])(
    "accepts a known kind (%s)",
    (kind) => {
      const result = validateWorkItemInput(input({ kind }), isAlive);

      expect(result.ok).toBe(true);
    },
  );

  test.each<[string, Partial<Input>]>([
    ["title at the limit", { title: "a".repeat(200) }],
    ["title of combined emoji at the limit", { title: "👨‍👩‍👧‍👦".repeat(200) }],
    ["description at the limit", { description: "a".repeat(10_000) }],
    ["empty description", { description: "" }],
  ])("accepts values within the limits (%s)", (_case, overrides) => {
    const result = validateWorkItemInput(input(overrides), isAlive);

    expect(result.ok).toBe(true);
  });

  test.each<[string, Partial<Input>, FieldError[]]>([
    ["empty title", { title: "" }, [{ field: "title", code: "required" }]],
    ["blank title", { title: "   " }, [{ field: "title", code: "required" }]],
    [
      "title over the limit",
      { title: "a".repeat(201) },
      [{ field: "title", code: "too_long", max: 200 }],
    ],
    [
      "unknown kind",
      { kind: "epic" },
      [{ field: "kind", code: "invalid_value" }],
    ],
    [
      "description over the limit",
      { description: "a".repeat(10_001) },
      [{ field: "description", code: "too_long", max: 10_000 }],
    ],
  ])("rejects a value against the rules (%s)", (_case, overrides, errors) => {
    const result = validateWorkItemInput(input(overrides), isAlive);

    expect(result).toEqual({ ok: false, errors });
  });

  test("reports every broken rule at once", () => {
    const result = validateWorkItemInput(
      input({ title: "", kind: "epic" }),
      isAlive,
    );

    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "title", code: "required" },
        { field: "kind", code: "invalid_value" },
      ],
    });
  });

  test.each([
    ["undecided", null],
    ["alive product", ALIVE_PRODUCT],
  ])("keeps the product (%s)", (_case, productId) => {
    const result = validateWorkItemInput(input({ productId }), isAlive);

    expect(result.ok && result.value.productId).toBe(productId);
  });

  test("rejects a product that is not alive", () => {
    const result = validateWorkItemInput(
      input({ productId: "product-gone" }),
      isAlive,
    );

    expect(result).toEqual({
      ok: false,
      errors: [{ field: "productId", code: "invalid_value" }],
    });
  });

  test("does not ask about an undecided product", () => {
    const asked: string[] = [];

    validateWorkItemInput(input({ productId: null }), (productId) => {
      asked.push(productId);
      return true;
    });

    expect(asked).toEqual([]);
  });

  test("reports the product among the other broken rules", () => {
    const result = validateWorkItemInput(
      input({ title: "", productId: "product-gone" }),
      isAlive,
    );

    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "title", code: "required" },
        { field: "productId", code: "invalid_value" },
      ],
    });
  });
});

describe("createWorkItem", () => {
  const valid = {
    title: "Add a work item",
    kind: "feature",
    description: "",
    productId: null,
  } as const;

  const source = {
    generateId: () => ITEM_ID,
    now: () => CREATED_AT,
  };

  test("creates a todo item", () => {
    const item = createWorkItem(valid, source);

    expect(item).toEqual({
      id: ITEM_ID,
      title: "Add a work item",
      kind: "feature",
      description: "",
      productId: null,
      status: "todo",
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
  });

  test("uses one reading of the clock for both times", () => {
    let readings = 0;
    const countingSource = {
      generateId: () => ITEM_ID,
      now: () => {
        readings += 1;
        return new Date(readings * 1000);
      },
    };

    const item = createWorkItem(valid, countingSource);

    expect(item.updatedAt).toEqual(item.createdAt);
  });

  test("keeps the product of the input", () => {
    const item = createWorkItem(
      {
        title: "Title",
        kind: "feature",
        description: "",
        productId: ALIVE_PRODUCT,
      },
      { generateId: () => ITEM_ID, now: () => CREATED_AT },
    );

    expect(item.productId).toBe(ALIVE_PRODUCT);
  });
});

const STORED = {
  id: ITEM_ID,
  number: 7,
  title: "a".repeat(300),
  kind: "bug",
  description: "",
  productId: null,
  effectiveProductId: null,
  position: 3,
  status: "todo",
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
};

describe("restoreWorkItem", () => {
  test("restores a stored row without checking the limits", () => {
    const result = restoreWorkItem(STORED);

    expect(result).toEqual({
      ok: true,
      value: { ...STORED, kind: "bug", status: "todo" },
    });
  });

  test.each<[string, Partial<typeof STORED>, string]>([
    ["unknown kind", { kind: "epic" }, "kind"],
    ["unknown status", { status: "doing" }, "status"],
    ["number below 1", { number: 0 }, "number"],
    ["negative number", { number: -1 }, "number"],
    ["fractional number", { number: 1.5 }, "number"],
    ["invalid date", { createdAt: new Date(Number.NaN) }, "createdAt"],
    ["invalid update time", { updatedAt: new Date(Number.NaN) }, "updatedAt"],
  ])("rejects a broken stored value (%s)", (_case, overrides, field) => {
    const result = restoreWorkItem({ ...STORED, ...overrides });

    expect(result).toEqual({
      ok: false,
      errors: [{ field, code: "invalid_value" }],
    });
  });

  test("reports kind, status, createdAt and updatedAt in this order", () => {
    const result = restoreWorkItem({
      ...STORED,
      kind: "epic",
      status: "doing",
      createdAt: new Date(Number.NaN),
      updatedAt: new Date(Number.NaN),
    });

    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "kind", code: "invalid_value" },
        { field: "status", code: "invalid_value" },
        { field: "createdAt", code: "invalid_value" },
        { field: "updatedAt", code: "invalid_value" },
      ],
    });
  });
});

describe("restoreWorkItemSummary", () => {
  test("restores a stored summary row", () => {
    const summary = {
      id: ITEM_ID,
      number: 1,
      title: "Title",
      kind: "chore",
      position: 0,
      status: "todo",
      createdAt: CREATED_AT,
      effectiveProductId: null,
    };

    const result = restoreWorkItemSummary(summary);

    expect(result).toEqual({
      ok: true,
      value: { ...summary, kind: "chore", status: "todo" },
    });
  });
});

describe("validateWorkItemChanges", () => {
  test("trims the title", () => {
    expect(
      validateWorkItemChanges({ title: "  New title  " }, isAlive),
    ).toEqual({
      ok: true,
      value: { title: "New title" },
    });
  });

  test("leaves out the fields that were not sent", () => {
    expect(validateWorkItemChanges({ kind: "bug" }, isAlive)).toEqual({
      ok: true,
      value: { kind: "bug" },
    });
  });

  test("keeps the description as written", () => {
    expect(
      validateWorkItemChanges({ description: "  Body\n" }, isAlive),
    ).toEqual({
      ok: true,
      value: { description: "  Body\n" },
    });
  });

  test.each<[string, Changes, FieldError[]]>([
    ["blank title", { title: "  " }, [{ field: "title", code: "required" }]],
    [
      "unknown kind",
      { kind: "epic" },
      [{ field: "kind", code: "invalid_value" }],
    ],
    [
      "long description",
      { description: "a".repeat(10_001) },
      [{ field: "description", code: "too_long", max: 10_000 }],
    ],
  ])("rejects a field against the rules (%s)", (_case, changes, errors) => {
    expect(validateWorkItemChanges(changes, isAlive)).toEqual({
      ok: false,
      errors,
    });
  });

  test("reports every broken rule at once", () => {
    const result = validateWorkItemChanges(
      { title: "", kind: "epic" },
      isAlive,
    );

    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "title", code: "required" },
        { field: "kind", code: "invalid_value" },
      ],
    });
  });

  test.each([
    ["undecided", null],
    ["alive product", ALIVE_PRODUCT],
  ])("keeps a sent product (%s)", (_case, productId) => {
    expect(validateWorkItemChanges({ productId }, isAlive)).toEqual({
      ok: true,
      value: { productId },
    });
  });

  test("leaves out a product that was not sent", () => {
    expect(validateWorkItemChanges({ title: "New" }, isAlive)).toEqual({
      ok: true,
      value: { title: "New" },
    });
  });

  test("rejects a sent product that is not alive", () => {
    expect(
      validateWorkItemChanges({ productId: "product-gone" }, isAlive),
    ).toEqual({
      ok: false,
      errors: [{ field: "productId", code: "invalid_value" }],
    });
  });
});

describe("applyWorkItemChanges", () => {
  test.each([
    [
      "title",
      { title: "New" },
      {
        title: "New",
        kind: "feature",
        description: "Body",
        productId: null,
      },
    ],
    [
      "kind",
      { kind: "bug" },
      {
        title: "Title",
        kind: "bug",
        description: "Body",
        productId: null,
      },
    ],
    [
      "description",
      { description: "New" },
      {
        title: "Title",
        kind: "feature",
        description: "New",
        productId: null,
      },
    ],
  ] as const)(
    "returns the values after the change (%s)",
    (_case, changes, expected) => {
      expect(applyWorkItemChanges(workItem(), changes)).toEqual(expected);
    },
  );

  test.each([
    ["no fields", {}],
    ["same values", { title: "Title", kind: "feature", description: "Body" }],
  ] as const)(
    "returns undefined when nothing changes (%s)",
    (_case, changes) => {
      expect(applyWorkItemChanges(workItem(), changes)).toBeUndefined();
    },
  );

  test.each([
    ["undecided to a product", null, ALIVE_PRODUCT],
    ["a product to undecided", ALIVE_PRODUCT, null],
    ["a deleted product to undecided", "product-gone", null],
  ])(
    "treats a change of the product as a change (%s)",
    (_case, stored, sent) => {
      const item = { ...workItem(), productId: stored };

      expect(applyWorkItemChanges(item, { productId: sent })?.productId).toBe(
        sent,
      );
    },
  );

  test("keeps the raw product when no product is sent", () => {
    const item = { ...workItem(), productId: "product-gone" };

    expect(applyWorkItemChanges(item, { title: "New" })?.productId).toBe(
      "product-gone",
    );
  });

  test("writes nothing when the same product is sent", () => {
    const item = { ...workItem(), productId: ALIVE_PRODUCT };

    expect(
      applyWorkItemChanges(item, { productId: ALIVE_PRODUCT }),
    ).toBeUndefined();
  });
});
