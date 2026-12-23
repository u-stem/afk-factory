import { describe, expect, test } from "bun:test";

import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import type { Product } from "@/server/domain/product";

const NOW = new Date("2026-12-01T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [
    { id: "repository-api", fullName: "acme/api", githubId: null },
  ],
  extension: null,
  workItemCount: 0,
};

function setUp() {
  const calls: string[] = [];
  const assembler = createWorkItemAssembler({
    products: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
    },
    clock: {
      now: () => {
        calls.push("now");
        return NOW;
      },
    },
    idGenerator: {
      generate: () => {
        calls.push("id");
        return "item-1";
      },
    },
  });
  return { assembler, calls };
}

const VALID = {
  title: "Add a work item",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
};

describe("validate", () => {
  test("accepts an input that follows the rules", () => {
    const { assembler } = setUp();

    expect(assembler.validate(VALID).ok).toBe(true);
  });

  test("rejects an input that breaks the rules", () => {
    const { assembler } = setUp();

    expect(assembler.validate({ ...VALID, title: "" }).ok).toBe(false);
  });

  test("looks up the repositories of the product that the input names", () => {
    const { assembler } = setUp();

    expect(
      assembler.validate({
        ...VALID,
        productId: "product-a",
        repository: "acme/api",
      }).ok,
    ).toBe(true);
  });

  test("rejects a repository that the product does not have", () => {
    const { assembler } = setUp();

    expect(
      assembler.validate({
        ...VALID,
        productId: "product-a",
        repository: "acme/web",
      }).ok,
    ).toBe(false);
  });

  test("does not take an ID or the time", () => {
    const { assembler, calls } = setUp();

    assembler.validate({ ...VALID, title: "" });

    expect(calls).toEqual([]);
  });
});

describe("assemble", () => {
  test("takes the ID first and the time once", () => {
    const { assembler, calls } = setUp();
    const fields = assembler.validate(VALID);

    if (fields.ok)
      assembler.assemble(fields.value, { source: "ui", status: "todo" });

    expect(calls).toEqual(["id", "now"]);
  });

  test("makes the item with the entry that the caller gave", () => {
    const { assembler } = setUp();
    const fields = assembler.validate(VALID);

    const item = fields.ok
      ? assembler.assemble(fields.value, { source: "cli", status: "on_hold" })
      : undefined;

    expect(item).toEqual(
      expect.objectContaining({
        id: "item-1",
        source: "cli",
        status: "on_hold",
        createdAt: NOW,
      }),
    );
  });
});
