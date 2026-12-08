import { describe, expect, test } from "bun:test";

import type { ApprovalConfig } from "@/client/features/products/api/products-api";
import {
  appendRow,
  type ApprovalDraft,
  approvalDraftKey,
  approvalDraftPrefix,
  createRowIds,
  initialApproval,
  parseApprovalDraft,
  rowAfterRemoval,
  serializeApprovalDraft,
  toApprovalConfig,
  toFormValues,
  updateRow,
  withoutRow,
} from "@/client/features/products/lib/approval-form";

const CONFIG: ApprovalConfig = {
  setup: ["bun install"],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: null,
  protectedPaths: [".github/**"],
};

const DRAFT = {
  setup: [{ run: "bun install", source: null, reason: "r", edited: false }],
  checks: [
    { name: "test", run: "bun test", source: null, reason: "r", edited: false },
  ],
  prTemplate: ".github/pull_request_template.md",
  protectedPaths: ["docs/**"],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
  claudeMd: null,
};

function draftOf(config: ApprovalConfig, claudeMd = false): ApprovalDraft {
  return { config, claudeMd };
}

function valuesOf(config: ApprovalConfig, claudeMd = false) {
  return toFormValues(draftOf(config, claudeMd), createRowIds());
}

describe("createRowIds", () => {
  test("gives each row a new ID", () => {
    const nextId = createRowIds();

    expect([nextId(), nextId()]).toEqual(["row-1", "row-2"]);
  });
});

describe("initialApproval", () => {
  test("starts from the saved approval", () => {
    const preparation = {
      kind: "awaiting_approval" as const,
      id: "p",
      version: 2,
      draft: DRAFT,
      approval: CONFIG,
      notice: null,
    };

    expect(initialApproval(preparation)).toEqual(CONFIG);
  });

  test("starts from the draft without a saved approval", () => {
    const preparation = {
      kind: "awaiting_approval" as const,
      id: "p",
      version: 2,
      draft: DRAFT,
      approval: null,
      notice: null,
    };

    expect(initialApproval(preparation)).toEqual({
      setup: ["bun install"],
      checks: [{ name: "test", run: "bun test" }],
      prTemplate: ".github/pull_request_template.md",
      protectedPaths: ["docs/**"],
    });
  });
});

describe("toFormValues", () => {
  test("gives every row an ID", () => {
    expect(valuesOf(CONFIG)).toEqual({
      setup: [{ id: "row-1", run: "bun install" }],
      checks: [{ id: "row-2", name: "test", run: "bun test" }],
      prTemplate: "",
      protectedPaths: [{ id: "row-3", path: ".github/**" }],
      claudeMd: false,
    });
  });

  test("keeps the CLAUDE.md switch", () => {
    expect(valuesOf(CONFIG, true).claudeMd).toBe(true);
  });
});

describe("toApprovalConfig", () => {
  test("round-trips a config", () => {
    expect(toApprovalConfig(valuesOf(CONFIG))).toEqual(CONFIG);
  });

  test("sends an empty template as none", () => {
    const values = { ...valuesOf(CONFIG), prTemplate: "" };

    expect(toApprovalConfig(values).prTemplate).toBeNull();
  });

  test("sends a written template as it is", () => {
    const values = { ...valuesOf(CONFIG), prTemplate: " t.md" };

    expect(toApprovalConfig(values).prTemplate).toBe(" t.md");
  });
});

describe("approvalDraftKey", () => {
  test("keys the draft by the repository, the attempt, and the version", () => {
    expect(approvalDraftKey("r", "p", 3)).toBe(
      "preparation-approval-draft:r:p:3",
    );
  });

  test("starts with the prefix of the repository", () => {
    expect(
      approvalDraftKey("r", "p", 3).startsWith(approvalDraftPrefix("r")),
    ).toBe(true);
  });
});

describe("serializeApprovalDraft", () => {
  test("stores nothing for the starting values", () => {
    expect(
      serializeApprovalDraft(valuesOf(CONFIG), draftOf(CONFIG)),
    ).toBeNull();
  });

  test("stores nothing after the input returns to the starting values", () => {
    const values = { ...valuesOf(CONFIG), prTemplate: "" };

    expect(serializeApprovalDraft(values, draftOf(CONFIG))).toBeNull();
  });

  test("stores a changed input as a config", () => {
    const values = { ...valuesOf(CONFIG), prTemplate: "t.md" };

    expect(
      parseApprovalDraft(serializeApprovalDraft(values, draftOf(CONFIG))),
    ).toEqual({
      config: { ...CONFIG, prTemplate: "t.md" },
      claudeMd: false,
    });
  });

  test("stores a changed CLAUDE.md switch", () => {
    const values = valuesOf(CONFIG, false);

    expect(
      parseApprovalDraft(
        serializeApprovalDraft(
          { ...values, claudeMd: true },
          draftOf(CONFIG, false),
        ),
      ),
    ).toEqual({ config: CONFIG, claudeMd: true });
  });

  test("stores nothing after the switch returns to the starting value", () => {
    expect(
      serializeApprovalDraft(valuesOf(CONFIG, true), draftOf(CONFIG, true)),
    ).toBeNull();
  });

  test("treats a reordered list as changed", () => {
    const config = { ...CONFIG, setup: ["a", "b"] };
    const values = valuesOf({ ...CONFIG, setup: ["b", "a"] });

    expect(serializeApprovalDraft(values, draftOf(config))).not.toBeNull();
  });
});

describe("parseApprovalDraft", () => {
  test.each([
    ["nothing stored", null],
    ["a value that is not JSON", "{"],
    ["a value without the CLAUDE.md switch", JSON.stringify(CONFIG)],
    [
      "a value with an unknown key",
      JSON.stringify({ ...CONFIG, claudeMd: false, extra: 1 }),
    ],
    [
      "a check with an unknown key",
      JSON.stringify({
        ...CONFIG,
        claudeMd: false,
        checks: [{ name: "t", run: "r", extra: 1 }],
      }),
    ],
  ])("reads nothing from %s", (_case, saved) => {
    expect(parseApprovalDraft(saved)).toBeUndefined();
  });
});

describe("appendRow", () => {
  test("adds the row at the end", () => {
    const rows = [{ id: "a", run: "x" }];

    expect(appendRow(rows, { id: "b", run: "" })).toEqual([
      { id: "a", run: "x" },
      { id: "b", run: "" },
    ]);
  });
});

describe("updateRow", () => {
  test("changes only the row with the ID", () => {
    const rows = [
      { id: "a", run: "x" },
      { id: "b", run: "y" },
    ];

    expect(updateRow(rows, "b", { run: "z" })).toEqual([
      { id: "a", run: "x" },
      { id: "b", run: "z" },
    ]);
  });
});

describe("withoutRow", () => {
  test("removes the row with the ID", () => {
    const rows = [
      { id: "a", run: "x" },
      { id: "b", run: "y" },
    ];

    expect(withoutRow(rows, "a")).toEqual([{ id: "b", run: "y" }]);
  });
});

describe("rowAfterRemoval", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];

  test.each([
    ["the next row", "b", "c"],
    ["the previous row after the last one", "c", "b"],
  ])("moves to %s", (_case, removed, expected) => {
    expect(rowAfterRemoval(rows, removed)).toBe(expected);
  });

  test("moves to the add button after the only row", () => {
    expect(rowAfterRemoval([{ id: "a" }], "a")).toBeNull();
  });
});
