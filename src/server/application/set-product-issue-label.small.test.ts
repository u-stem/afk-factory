import { describe, expect, test } from "bun:test";

import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createSetProductIssueLabel } from "@/server/application/set-product-issue-label";

// 書いた引数を記録する保存先で組み立てる。`written` は、書いたときの答え。
function setUp(written: "set" | "not_found" = "set") {
  const calls: { id: string; prefix: string | null }[] = [];
  const saved: string[] = [];
  const repository: Pick<ProductRepository, "setIssueLabelPrefix"> = {
    setIssueLabelPrefix: (id, prefix) => {
      calls.push({ id, prefix });
      return written;
    },
  };
  return {
    setProductIssueLabel: createSetProductIssueLabel({
      repository,
      onSaved: () => {
        saved.push("saved");
      },
    }),
    calls,
    saved,
  };
}

describe("createSetProductIssueLabel", () => {
  test("returns ok after writing the prefix", () => {
    const { setProductIssueLabel } = setUp();

    expect(setProductIssueLabel("product-a", { prefix: "blog" })).toEqual({
      ok: true,
    });
  });

  test("writes the prefix as it was sent", () => {
    const { setProductIssueLabel, calls } = setUp();

    setProductIssueLabel("product-a", { prefix: "blog" });

    expect(calls).toEqual([{ id: "product-a", prefix: "blog" }]);
  });

  test.each([
    ["null", null],
    ["an empty string", ""],
  ])(
    "writes null for %s so that the prefix of the factory is used",
    (_case, prefix) => {
      const { setProductIssueLabel, calls } = setUp();

      setProductIssueLabel("product-a", { prefix });

      expect(calls).toEqual([{ id: "product-a", prefix: null }]);
    },
  );

  test("returns the reasons for a prefix that breaks the rules", () => {
    const { setProductIssueLabel } = setUp();

    expect(setProductIssueLabel("product-a", { prefix: "Blog" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "prefix", code: "invalid_value" }],
    });
  });

  test("writes nothing for a prefix that breaks the rules", () => {
    const { setProductIssueLabel, calls } = setUp();

    setProductIssueLabel("product-a", { prefix: "Blog" });

    expect(calls).toEqual([]);
  });

  test("tells that the prefix was saved", () => {
    const { setProductIssueLabel, saved } = setUp();

    setProductIssueLabel("product-a", { prefix: "blog" });

    expect(saved).toEqual(["saved"]);
  });

  test("tells nothing for a prefix that breaks the rules", () => {
    const { setProductIssueLabel, saved } = setUp();

    setProductIssueLabel("product-a", { prefix: "Blog" });

    expect(saved).toEqual([]);
  });

  test("tells nothing when no product was written", () => {
    const { setProductIssueLabel, saved } = setUp("not_found");

    setProductIssueLabel("product-a", { prefix: "blog" });

    expect(saved).toEqual([]);
  });

  test("returns not_found when no product was written", () => {
    const { setProductIssueLabel } = setUp("not_found");

    expect(setProductIssueLabel("product-a", { prefix: "blog" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
