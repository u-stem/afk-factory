import { describe, expect, test } from "bun:test";

import {
  checkIssueLabelPrefix,
  DEFAULT_ISSUE_LABEL_PREFIX,
  effectiveIssueLabelPrefix,
  ISSUE_LABEL_PREFIX_MAX_LENGTH,
  issueLabelName,
  type LabeledProduct,
  sharedLabelProducts,
  validateProductIssueLabelPrefix,
} from "@/server/domain/issue-label";

describe("DEFAULT_ISSUE_LABEL_PREFIX", () => {
  test("is afk", () => {
    expect(DEFAULT_ISSUE_LABEL_PREFIX).toBe("afk");
  });
});

describe("ISSUE_LABEL_PREFIX_MAX_LENGTH", () => {
  test("leaves room for the suffix within the 50 characters of a GitHub label", () => {
    expect(ISSUE_LABEL_PREFIX_MAX_LENGTH + "-agent".length).toBe(50);
  });
});

describe("checkIssueLabelPrefix", () => {
  test.each([
    ["letters", "afk"],
    ["digits", "team2"],
    ["hyphens", "my-team"],
    ["a single character", "a"],
    ["a trailing hyphen", "blog-"],
    ["a leading digit", "2team"],
    ["the longest prefix", "a".repeat(ISSUE_LABEL_PREFIX_MAX_LENGTH)],
  ])("accepts %s", (_case, input) => {
    expect(checkIssueLabelPrefix(input, "prefix")).toEqual({
      ok: true,
      value: input,
    });
  });

  test("rejects an empty prefix as required", () => {
    expect(checkIssueLabelPrefix("", "prefix")).toEqual({
      ok: false,
      errors: [{ field: "prefix", code: "required" }],
    });
  });

  test.each([
    ["an uppercase letter", "Afk"],
    ["a space", "my team"],
    ["surrounding spaces", " afk "],
    ["a trailing newline", "afk\n"],
    ["an underscore", "my_team"],
    ["a non-ASCII letter", "チーム"],
    ["a full-width letter", "ａｆｋ"],
    ["a slash", "a/b"],
    ["only a hyphen", "-"],
    ["a leading hyphen", "-x"],
  ])("rejects %s without changing it", (_case, input) => {
    expect(checkIssueLabelPrefix(input, "prefix")).toEqual({
      ok: false,
      errors: [{ field: "prefix", code: "invalid_value" }],
    });
  });

  test.each([
    ["a number", 3],
    ["null", null],
    ["an object", {}],
  ])("rejects %s as an invalid value", (_case, input) => {
    expect(checkIssueLabelPrefix(input, "prefix")).toEqual({
      ok: false,
      errors: [{ field: "prefix", code: "invalid_value" }],
    });
  });

  test("rejects a prefix one character over the limit", () => {
    expect(
      checkIssueLabelPrefix(
        "a".repeat(ISSUE_LABEL_PREFIX_MAX_LENGTH + 1),
        "prefix",
      ),
    ).toEqual({
      ok: false,
      errors: [
        {
          field: "prefix",
          code: "too_long",
          max: ISSUE_LABEL_PREFIX_MAX_LENGTH,
        },
      ],
    });
  });

  test("names the field that the caller gives", () => {
    expect(checkIssueLabelPrefix("", "issueLabelPrefix")).toEqual({
      ok: false,
      errors: [{ field: "issueLabelPrefix", code: "required" }],
    });
  });
});

describe("validateProductIssueLabelPrefix", () => {
  test.each([
    ["null", null],
    ["an empty string", ""],
  ])("takes %s as following the prefix of the factory", (_case, input) => {
    expect(validateProductIssueLabelPrefix(input)).toEqual({
      ok: true,
      value: null,
    });
  });

  test("accepts a prefix as it is", () => {
    expect(validateProductIssueLabelPrefix("blog")).toEqual({
      ok: true,
      value: "blog",
    });
  });

  test("accepts a trailing hyphen", () => {
    expect(validateProductIssueLabelPrefix("blog-")).toEqual({
      ok: true,
      value: "blog-",
    });
  });

  test.each([
    ["a leading hyphen", "-blog"],
    ["only a hyphen", "-"],
    ["a leading hyphen before one letter", "-x"],
  ])("rejects %s because gh reads it as a flag", (_case, input) => {
    expect(validateProductIssueLabelPrefix(input)).toEqual({
      ok: false,
      errors: [{ field: "prefix", code: "invalid_value" }],
    });
  });

  test("rejects a trailing newline", () => {
    expect(validateProductIssueLabelPrefix("blog\n")).toEqual({
      ok: false,
      errors: [{ field: "prefix", code: "invalid_value" }],
    });
  });

  test.each([
    ["an uppercase letter", "Blog"],
    ["a space", " blog"],
  ])("rejects %s without changing it", (_case, input) => {
    expect(validateProductIssueLabelPrefix(input)).toEqual({
      ok: false,
      errors: [{ field: "prefix", code: "invalid_value" }],
    });
  });

  test("rejects a prefix over the limit", () => {
    expect(validateProductIssueLabelPrefix("a".repeat(45))).toEqual({
      ok: false,
      errors: [{ field: "prefix", code: "too_long", max: 44 }],
    });
  });
});

describe("issueLabelName", () => {
  test("joins the prefix and the fixed suffix", () => {
    expect(issueLabelName("afk")).toBe("afk-agent");
  });
});

describe("effectiveIssueLabelPrefix", () => {
  test("uses the prefix of the product when it has one", () => {
    expect(effectiveIssueLabelPrefix("blog", "afk")).toBe("blog");
  });

  test("uses the prefix of the factory when the product has none", () => {
    expect(effectiveIssueLabelPrefix(null, "afk")).toBe("afk");
  });
});

function product(
  id: string,
  issueLabelPrefix: string | null,
  repositories: readonly {
    fullName: string;
    githubId?: string | null;
  }[],
  options: { name?: string } = {},
): LabeledProduct {
  return {
    id,
    name: options.name ?? id,
    issueLabelPrefix,
    repositories: repositories.map((repository) => ({
      fullName: repository.fullName,
      githubId: repository.githubId ?? null,
    })),
  };
}

describe("sharedLabelProducts", () => {
  test("returns the other product that shares a repository under the same label", () => {
    const products = [
      product("a", null, [{ fullName: "acme/web" }]),
      product("b", null, [{ fullName: "acme/web" }]),
    ];

    expect(sharedLabelProducts("a", products, "afk")).toEqual([
      { id: "b", name: "b", repositories: ["acme/web"] },
    ]);
  });

  test("returns nothing when the labels differ", () => {
    const products = [
      product("a", "blog", [{ fullName: "acme/web" }]),
      product("b", null, [{ fullName: "acme/web" }]),
    ];

    expect(sharedLabelProducts("a", products, "afk")).toEqual([]);
  });

  test("compares the effective labels, not the stored prefixes", () => {
    const products = [
      product("a", "afk", [{ fullName: "acme/web" }]),
      product("b", null, [{ fullName: "acme/web" }]),
    ];

    expect(sharedLabelProducts("a", products, "afk").map((p) => p.id)).toEqual([
      "b",
    ]);
  });

  test("compares the labels without regard to case", () => {
    const products = [
      product("a", "Blog", [{ fullName: "acme/web" }]),
      product("b", "blog", [{ fullName: "acme/web" }]),
    ];

    expect(sharedLabelProducts("a", products, "afk").map((p) => p.id)).toEqual([
      "b",
    ]);
  });

  test("returns nothing when no repository is shared", () => {
    const products = [
      product("a", null, [{ fullName: "acme/web" }]),
      product("b", null, [{ fullName: "acme/api" }]),
    ];

    expect(sharedLabelProducts("a", products, "afk")).toEqual([]);
  });

  test("lists only the repositories that are shared, in the order of the product", () => {
    const products = [
      product("a", null, [
        { fullName: "acme/api" },
        { fullName: "acme/docs" },
        { fullName: "acme/web" },
      ]),
      product("b", null, [{ fullName: "acme/web" }, { fullName: "acme/api" }]),
    ];

    expect(sharedLabelProducts("a", products, "afk")).toEqual([
      { id: "b", name: "b", repositories: ["acme/api", "acme/web"] },
    ]);
  });

  test("finds a repository by its GitHub ID even after a rename", () => {
    const products = [
      product("a", null, [{ fullName: "acme/web", githubId: "R_1" }]),
      product("b", null, [{ fullName: "acme/site", githubId: "R_1" }]),
    ];

    expect(sharedLabelProducts("a", products, "afk")).toEqual([
      { id: "b", name: "b", repositories: ["acme/web"] },
    ]);
  });

  test("finds a repository by its name without regard to case when an ID is missing", () => {
    const products = [
      product("a", null, [{ fullName: "acme/Web", githubId: "R_1" }]),
      product("b", null, [{ fullName: "acme/web" }]),
    ];

    expect(sharedLabelProducts("a", products, "afk")).toEqual([
      { id: "b", name: "b", repositories: ["acme/Web"] },
    ]);
  });

  test("keeps the order of the given products", () => {
    const products = [
      product("c", null, [{ fullName: "acme/web" }]),
      product("a", null, [{ fullName: "acme/web" }]),
      product("b", null, [{ fullName: "acme/web" }]),
    ];

    expect(sharedLabelProducts("a", products, "afk").map((p) => p.id)).toEqual([
      "c",
      "b",
    ]);
  });

  test("does not list the product itself", () => {
    const products = [product("a", null, [{ fullName: "acme/web" }])];

    expect(sharedLabelProducts("a", products, "afk")).toEqual([]);
  });

  test("returns nothing for a product that is not in the list", () => {
    const products = [product("b", null, [{ fullName: "acme/web" }])];

    expect(sharedLabelProducts("a", products, "afk")).toEqual([]);
  });

  test("carries the name of the other product", () => {
    const products = [
      product("a", null, [{ fullName: "acme/web" }]),
      product("b", null, [{ fullName: "acme/web" }], { name: "ブログ" }),
    ];

    expect(sharedLabelProducts("a", products, "afk")[0]?.name).toBe("ブログ");
  });
});
