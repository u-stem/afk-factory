import { describe, expect, test } from "bun:test";

import type { FieldError } from "@/server/domain/validation";
import {
  ADDABLE_KINDS,
  applyWorkItemChanges,
  createWorkItem,
  crossesFlowBoundary,
  FINISHED_WORK_ITEM_STATUSES,
  flowOf,
  followsPullRequest,
  holdsRepository,
  isSetupKind,
  isWorkItemKind,
  isWorkItemStatus,
  kindsOfFlow,
  leavesResultText,
  locksQuestion,
  restoreWorkItem,
  restoreWorkItemSummary,
  UNFINISHED_WORK_ITEM_STATUSES,
  validateWorkItemChanges,
  validateWorkItemInput,
  type ValidWorkItemChanges,
  WORK_ITEM_STATUSES,
  type WorkItem,
  type WorkItemStatus,
  writesPullRequest,
} from "@/server/domain/work-item";

const ITEM_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";
const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const ALIVE_PRODUCT = "product-alive";
const OTHER_PRODUCT = "product-other";
const WEB = "acme/web";
const API = "acme/api";
const NOTES = "acme/notes";

// 生きているプロダクトは ALIVE_PRODUCT と OTHER_PRODUCT だけ。ほかの ID は、消したか、ないプロダクトとして扱う。
const REPOSITORIES = new Map<string, readonly string[]>([
  [ALIVE_PRODUCT, [WEB, API]],
  [OTHER_PRODUCT, [NOTES]],
]);
const repositoriesOf = (productId: string) => REPOSITORIES.get(productId);

type Input = Parameters<typeof validateWorkItemInput>[0];
type Changes = Parameters<typeof validateWorkItemChanges>[0];

function input(overrides: Partial<Input> = {}): Input {
  return {
    title: "Add a work item",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    ...overrides,
  };
}

// 変更を確かめるタスク。`canceledMidRun` は、使う側が最新の実行から決める値。
type EditableItem = WorkItem & { readonly canceledMidRun: boolean };

function workItem(): EditableItem {
  return {
    canceledMidRun: false,
    id: ITEM_ID,
    source: "ui",
    number: 1,
    title: "Title",
    kind: "feature",
    description: "Body",
    productId: null,
    effectiveProductId: null,
    repository: null,
    position: 0,
    status: "todo",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  };
}

// ALIVE_PRODUCT の WEB を選んだ、指定の状態のタスク。
function placedItem(status: WorkItemStatus): EditableItem {
  return {
    ...workItem(),
    status,
    productId: ALIVE_PRODUCT,
    effectiveProductId: ALIVE_PRODUCT,
    repository: WEB,
  };
}

describe("validateWorkItemInput", () => {
  test("takes the choice to use Docker for a setup", () => {
    const result = validateWorkItemInput(
      { ...input(), kind: "setup", docker: true },
      repositoriesOf,
    );

    expect(result).toMatchObject({ ok: true, value: { docker: true } });
  });

  test("refuses the choice to use Docker for another kind", () => {
    const result = validateWorkItemInput(
      { ...input(), kind: "feature", docker: true },
      repositoriesOf,
    );

    expect(result).toEqual({
      ok: false,
      errors: [{ field: "docker", code: "invalid_value" }],
    });
  });

  test("returns the input as it is when it is valid", () => {
    const result = validateWorkItemInput(input(), repositoriesOf);

    expect(result).toEqual({
      ok: true,
      value: {
        title: "Add a work item",
        kind: "feature",
        description: "",
        productId: null,
        repository: null,
        causedBy: null,
        pattern: null,
        patternChosenBy: null,
        startAfter: null,
        recording: false,
        docker: false,
      },
    });
  });

  test("trims the title", () => {
    const result = validateWorkItemInput(
      input({ title: "  Title  " }),
      repositoriesOf,
    );

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ title: "Title" }),
    });
  });

  test("keeps the description as written", () => {
    const result = validateWorkItemInput(
      input({ description: "  Line 1\n" }),
      repositoriesOf,
    );

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({ description: "  Line 1\n" }),
    });
  });

  test.each(["feature", "bug", "chore", "setup", "investigation"])(
    "accepts a known kind (%s)",
    (kind) => {
      const result = validateWorkItemInput(input({ kind }), repositoriesOf);

      expect(result.ok).toBe(true);
    },
  );

  test("rejects the review kind that the entries of a person cannot add", () => {
    const result = validateWorkItemInput(
      input({ kind: "review" }),
      repositoriesOf,
    );

    expect(result).toEqual({
      ok: false,
      errors: [{ field: "kind", code: "invalid_value" }],
    });
  });

  test("accepts the review kind for an entry that is told to accept it", () => {
    const result = validateWorkItemInput(
      input({ kind: "review" }),
      repositoriesOf,
      ["review"],
    );

    expect(result.ok).toBe(true);
  });

  test.each<[string, Partial<Input>]>([
    ["title at the limit", { title: "a".repeat(200) }],
    ["title of combined emoji at the limit", { title: "👨‍👩‍👧‍👦".repeat(200) }],
    ["description at the limit", { description: "a".repeat(10_000) }],
    ["empty description", { description: "" }],
  ])("accepts values within the limits (%s)", (_case, overrides) => {
    const result = validateWorkItemInput(input(overrides), repositoriesOf);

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
    const result = validateWorkItemInput(input(overrides), repositoriesOf);

    expect(result).toEqual({ ok: false, errors });
  });

  test("reports every broken rule at once", () => {
    const result = validateWorkItemInput(
      input({ title: "", kind: "epic" }),
      repositoriesOf,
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
    const result = validateWorkItemInput(input({ productId }), repositoriesOf);

    expect(result.ok && result.value.productId).toBe(productId);
  });

  test("rejects a product that is not alive", () => {
    const result = validateWorkItemInput(
      input({ productId: "product-gone" }),
      repositoriesOf,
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
      return [];
    });

    expect(asked).toEqual([]);
  });

  test("reports the product among the other broken rules", () => {
    const result = validateWorkItemInput(
      input({ title: "", productId: "product-gone" }),
      repositoriesOf,
    );

    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "title", code: "required" },
        { field: "productId", code: "invalid_value" },
      ],
    });
  });

  test("reports only the product when the product is gone", () => {
    const result = validateWorkItemInput(
      input({ productId: "product-gone", repository: WEB }),
      repositoriesOf,
    );

    expect(result).toEqual({
      ok: false,
      errors: [{ field: "productId", code: "invalid_value" }],
    });
  });

  test("keeps a repository of the product", () => {
    const result = validateWorkItemInput(
      input({ productId: ALIVE_PRODUCT, repository: API }),
      repositoriesOf,
    );

    expect(result.ok && result.value.repository).toBe(API);
  });

  test.each<[string, Partial<Input>]>([
    ["not in the product", { productId: ALIVE_PRODUCT, repository: NOTES }],
    ["undecided product", { productId: null, repository: WEB }],
  ])("rejects the repository (%s)", (_case, overrides) => {
    const result = validateWorkItemInput(input(overrides), repositoriesOf);

    expect(result).toEqual({
      ok: false,
      errors: [{ field: "repository", code: "invalid_value" }],
    });
  });
});

describe("createWorkItem", () => {
  const valid = {
    title: "Add a work item",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    causedBy: null,
    pattern: null,
    patternChosenBy: null,
    startAfter: null,
    recording: false,
    docker: false,
  } as const;

  const supply = {
    generateId: () => ITEM_ID,
    now: () => CREATED_AT,
  };

  const UI_TODO = { source: "ui", status: "todo" } as const;

  test("creates a todo item from the screen", () => {
    const item = createWorkItem(valid, supply, UI_TODO);

    expect(item).toEqual({
      id: ITEM_ID,
      title: "Add a work item",
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      source: "ui",
      status: "todo",
      causedBy: null,
      pattern: null,
      patternChosenBy: null,
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      docker: false,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
  });

  test.each<[string, "ui" | "mcp" | "cli"]>([
    ["screen", "ui"],
    ["MCP", "mcp"],
    ["CLI", "cli"],
  ])("keeps the source of the entry (%s)", (_case, source) => {
    const item = createWorkItem(valid, supply, { source, status: "todo" });

    expect(item.source).toBe(source);
  });

  test.each<["todo" | "on_hold"]>([["todo"], ["on_hold"]])(
    "starts in the status of the entry (%s)",
    (status) => {
      const item = createWorkItem(valid, supply, { source: "mcp", status });

      expect(item.status).toBe(status);
    },
  );

  test("uses one reading of the clock for both times", () => {
    let readings = 0;
    const countingSupply = {
      generateId: () => ITEM_ID,
      now: () => {
        readings += 1;
        return new Date(readings * 1000);
      },
    };

    const item = createWorkItem(valid, countingSupply, UI_TODO);

    expect(item.updatedAt).toEqual(item.createdAt);
  });

  test("keeps the product of the input", () => {
    const item = createWorkItem(
      {
        title: "Title",
        kind: "feature",
        description: "",
        productId: ALIVE_PRODUCT,
        repository: null,
        causedBy: null,
        pattern: null,
        patternChosenBy: null,
        startAfter: null,
        recording: false,
        docker: false,
      },
      supply,
      UI_TODO,
    );

    expect(item.productId).toBe(ALIVE_PRODUCT);
  });

  test("keeps the repository of the input", () => {
    const item = createWorkItem(
      { ...valid, productId: ALIVE_PRODUCT, repository: WEB },
      supply,
      UI_TODO,
    );

    expect(item.repository).toBe(WEB);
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
  repository: null,
  position: 3,
  source: "mcp",
  status: "todo",
  pattern: null,
  patternChosenBy: null,
  patternReason: null,
  patternHardToUndo: null,
  patternJudgedAt: null,
  textUpdatedAt: null,
  finishedAt: null,
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
};

describe("restoreWorkItem", () => {
  test("restores a stored row without checking the limits", () => {
    const result = restoreWorkItem(STORED);

    expect(result).toEqual({
      ok: true,
      value: { ...STORED, kind: "bug", source: "mcp", status: "todo" },
    });
  });

  test.each([
    "running",
    "paused",
    "awaiting_input",
    "in_review",
    "done",
    "canceled",
    "failed",
  ])("restores a stored row in the %s status", (status) => {
    const result = restoreWorkItem({ ...STORED, status });

    expect(result).toEqual({
      ok: true,
      value: { ...STORED, kind: "bug", source: "mcp", status },
    });
  });

  test.each<[string, Partial<typeof STORED>, string]>([
    ["unknown kind", { kind: "epic" }, "kind"],
    ["unknown status", { status: "doing" }, "status"],
    ["unknown source", { source: "api" }, "source"],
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

  test("keeps the time the item finished", () => {
    const result = restoreWorkItem({
      ...STORED,
      status: "done",
      finishedAt: CREATED_AT,
    });

    expect(result.ok && result.value.finishedAt).toEqual(CREATED_AT);
  });

  test("rejects a broken finish time", () => {
    expect(
      restoreWorkItem({ ...STORED, finishedAt: new Date(Number.NaN) }),
    ).toEqual({
      ok: false,
      errors: [{ field: "finishedAt", code: "invalid_value" }],
    });
  });

  test("reports kind, status, source, createdAt, number and updatedAt in this order", () => {
    const result = restoreWorkItem({
      ...STORED,
      kind: "epic",
      status: "doing",
      source: "api",
      number: 0,
      createdAt: new Date(Number.NaN),
      updatedAt: new Date(Number.NaN),
    });

    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "kind", code: "invalid_value" },
        { field: "status", code: "invalid_value" },
        { field: "source", code: "invalid_value" },
        { field: "createdAt", code: "invalid_value" },
        { field: "number", code: "invalid_value" },
        { field: "updatedAt", code: "invalid_value" },
      ],
    });
  });
});

describe("restoreWorkItemSummary", () => {
  const summary = {
    id: ITEM_ID,
    number: 1,
    title: "Title",
    kind: "chore",
    position: 0,
    status: "todo",
    createdAt: CREATED_AT,
    effectiveProductId: null,
    repository: "acme/web",
    source: "ui",
    finishedAt: null,
  };

  test.each([
    ["unfinished", null],
    ["finished", new Date("2026-12-04T00:00:00.000Z")],
  ])("restores a stored summary row (%s)", (_case, finishedAt) => {
    const result = restoreWorkItemSummary({ ...summary, finishedAt });

    expect(result).toEqual({
      ok: true,
      value: {
        ...summary,
        finishedAt,
        kind: "chore",
        source: "ui",
        status: "todo",
      },
    });
  });

  test("rejects an invalid finish time", () => {
    const result = restoreWorkItemSummary({
      ...summary,
      finishedAt: new Date(Number.NaN),
    });

    expect(result).toEqual({
      ok: false,
      errors: [{ field: "finishedAt", code: "invalid_value" }],
    });
  });

  test("adds an invalid finish time to the other errors", () => {
    const result = restoreWorkItemSummary({
      ...summary,
      kind: "epic",
      finishedAt: new Date(Number.NaN),
    });

    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "kind", code: "invalid_value" },
        { field: "finishedAt", code: "invalid_value" },
      ],
    });
  });
});

describe("validateWorkItemChanges", () => {
  test("trims the title", () => {
    expect(
      validateWorkItemChanges(
        { title: "  New title  " },
        workItem(),
        repositoriesOf,
      ),
    ).toEqual({
      ok: true,
      value: { title: "New title" },
    });
  });

  test("leaves out the fields that were not sent", () => {
    expect(
      validateWorkItemChanges({ kind: "bug" }, workItem(), repositoriesOf),
    ).toEqual({
      ok: true,
      value: { kind: "bug" },
    });
  });

  test("keeps the description as written", () => {
    expect(
      validateWorkItemChanges(
        { description: "  Body\n" },
        workItem(),
        repositoriesOf,
      ),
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
    expect(
      validateWorkItemChanges(changes, workItem(), repositoriesOf),
    ).toEqual({
      ok: false,
      errors,
    });
  });

  test("reports every broken rule at once", () => {
    const result = validateWorkItemChanges(
      { title: "", kind: "epic" },
      workItem(),
      repositoriesOf,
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
    expect(
      validateWorkItemChanges({ productId }, workItem(), repositoriesOf),
    ).toEqual({
      ok: true,
      value: { productId },
    });
  });

  test("leaves out a product that was not sent", () => {
    expect(
      validateWorkItemChanges({ title: "New" }, workItem(), repositoriesOf),
    ).toEqual({
      ok: true,
      value: { title: "New" },
    });
  });

  test("rejects a sent product that is not alive", () => {
    expect(
      validateWorkItemChanges(
        { productId: "product-gone" },
        workItem(),
        repositoriesOf,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "productId", code: "invalid_value" }],
    });
  });

  test("reports only the product when the sent product is gone", () => {
    expect(
      validateWorkItemChanges(
        { productId: "product-gone", repository: WEB },
        workItem(),
        repositoriesOf,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "productId", code: "invalid_value" }],
    });
  });

  test.each([
    ["a repository of the product", API],
    ["no repository", null],
  ])("keeps a sent repository (%s)", (_case, repository) => {
    const item = { ...workItem(), productId: ALIVE_PRODUCT };

    expect(
      validateWorkItemChanges({ repository }, item, repositoriesOf),
    ).toEqual({ ok: true, value: { repository } });
  });

  test("checks the repository against the product after the change", () => {
    const item = { ...workItem(), productId: ALIVE_PRODUCT };

    expect(
      validateWorkItemChanges(
        { productId: OTHER_PRODUCT, repository: NOTES },
        item,
        repositoriesOf,
      ),
    ).toEqual({
      ok: true,
      value: { productId: OTHER_PRODUCT, repository: NOTES },
    });
  });

  test.each<[string, string | null, Changes]>([
    ["not in the current product", ALIVE_PRODUCT, { repository: NOTES }],
    [
      "not in the sent product",
      ALIVE_PRODUCT,
      { productId: OTHER_PRODUCT, repository: WEB },
    ],
    [
      "undecided after the change",
      ALIVE_PRODUCT,
      { productId: null, repository: WEB },
    ],
    ["product of the item is gone", "product-gone", { repository: WEB }],
  ])("rejects the repository (%s)", (_case, productId, changes) => {
    const item = { ...workItem(), productId };

    expect(validateWorkItemChanges(changes, item, repositoriesOf)).toEqual({
      ok: false,
      errors: [{ field: "repository", code: "invalid_value" }],
    });
  });

  test.each<[string, WorkItemStatus, Changes, string]>([
    ["running, repository", "running", { repository: API }, "repository"],
    ["paused, repository", "paused", { repository: API }, "repository"],
    [
      "awaiting input, repository",
      "awaiting_input",
      { repository: API },
      "repository",
    ],
    ["in review, repository", "in_review", { repository: API }, "repository"],
    ["running, product", "running", { productId: OTHER_PRODUCT }, "productId"],
    ["paused, product", "paused", { productId: OTHER_PRODUCT }, "productId"],
    [
      "awaiting input, product",
      "awaiting_input",
      { productId: OTHER_PRODUCT },
      "productId",
    ],
    [
      "in review, product",
      "in_review",
      { productId: OTHER_PRODUCT },
      "productId",
    ],
    [
      "canceled mid run, repository",
      "canceled",
      { repository: API },
      "repository",
    ],
    [
      "canceled mid run, product",
      "canceled",
      { productId: OTHER_PRODUCT },
      "productId",
    ],
  ])(
    "refuses to move an item that holds its repository (%s)",
    (_case, status, changes, field) => {
      const item = {
        ...placedItem(status),
        canceledMidRun: status === "canceled",
      };

      expect(validateWorkItemChanges(changes, item, repositoriesOf)).toEqual({
        ok: false,
        errors: [{ field, code: "locked" }],
      });
    },
  );

  test("lets an item that waits for input change the title and the description", () => {
    const item = placedItem("awaiting_input");

    expect(
      validateWorkItemChanges(
        { title: "Other", description: "Other" },
        item,
        repositoriesOf,
      ),
    ).toEqual({ ok: true, value: { title: "Other", description: "Other" } });
  });

  test("judges the lock by the product the item uses, not the deleted one", () => {
    // 消えたプロダクトのリポジトリを答える保存先でも、消えたプロダクトのリポジトリを、タスクが使うものとみなさない。
    const item = {
      ...placedItem("running"),
      productId: "product-gone",
      effectiveProductId: null,
      repository: null,
    };
    const listingDeleted = (productId: string) =>
      productId === "product-gone" ? [WEB] : repositoriesOf(productId);

    expect(
      validateWorkItemChanges({ repository: null }, item, listingDeleted),
    ).toEqual({ ok: true, value: { repository: null } });
  });

  test("accepts a new repository for an item canceled without a run to continue", () => {
    const item = placedItem("canceled");

    expect(
      validateWorkItemChanges({ repository: API }, item, repositoriesOf),
    ).toEqual({ ok: true, value: { repository: API } });
  });

  test("accepts a change to other fields while the item holds its repository", () => {
    const item = placedItem("running");

    expect(
      validateWorkItemChanges({ title: "New" }, item, repositoriesOf),
    ).toEqual({ ok: true, value: { title: "New" } });
  });

  test.each<[string, EditableItem, ValidWorkItemChanges]>([
    [
      "same product and repository",
      placedItem("running"),
      { productId: ALIVE_PRODUCT, repository: WEB },
    ],
    [
      "the only repository, not chosen",
      {
        ...placedItem("running"),
        productId: OTHER_PRODUCT,
        effectiveProductId: OTHER_PRODUCT,
        repository: null,
      },
      { repository: NOTES },
    ],
  ])(
    "accepts the values the item uses while it holds its repository (%s)",
    (_case, item, changes) => {
      expect(validateWorkItemChanges(changes, item, repositoriesOf)).toEqual({
        ok: true,
        value: changes,
      });
    },
  );

  test("does not ask about the product when neither product nor repository is sent", () => {
    const asked: string[] = [];
    const item = { ...workItem(), productId: ALIVE_PRODUCT };

    validateWorkItemChanges({ title: "New" }, item, (productId) => {
      asked.push(productId);
      return [];
    });

    expect(asked).toEqual([]);
  });
});

describe("the title and the description of an item that waits for input", () => {
  const waiting = { ...workItem(), status: "awaiting_input" as const };

  test.each<[string, Changes, FieldError]>([
    ["a new title", { title: "Other" }, { field: "title", code: "locked" }],
    [
      "a new description",
      { description: "Other" },
      { field: "description", code: "locked" },
    ],
  ])("rejects %s from the MCP entry", (_case, changes, error) => {
    expect(
      validateWorkItemChanges(
        changes,
        { ...waiting, entry: "mcp" },
        repositoriesOf,
      ),
    ).toEqual({ ok: false, errors: [error] });
  });

  test("accepts the values the item has already from the MCP entry", () => {
    const changes = {
      title: waiting.title,
      description: waiting.description,
    };

    expect(
      validateWorkItemChanges(
        changes,
        { ...waiting, entry: "mcp" },
        repositoriesOf,
      ),
    ).toEqual({ ok: true, value: changes });
  });

  test.each<[string, "human" | undefined]>([
    ["the screen and the CLI", "human"],
    ["an entry that is not named", undefined],
  ])("accepts a new title and description from %s", (_case, entry) => {
    const changes = { title: "Other", description: "Other" };

    expect(
      validateWorkItemChanges(
        changes,
        { ...waiting, ...(entry === undefined ? {} : { entry }) },
        repositoriesOf,
      ),
    ).toEqual({ ok: true, value: changes });
  });

  test("rejects a new title from the MCP entry for an item canceled from waiting for input", () => {
    expect(
      validateWorkItemChanges(
        { title: "Other" },
        {
          ...workItem(),
          status: "canceled",
          hasOpenInputRequest: true,
          entry: "mcp",
        },
        repositoriesOf,
      ),
    ).toEqual({ ok: false, errors: [{ field: "title", code: "locked" }] });
  });

  test("accepts a new title from the MCP entry for a canceled item with no open stop", () => {
    const changes = { title: "Other" };

    expect(
      validateWorkItemChanges(
        changes,
        {
          ...workItem(),
          status: "canceled",
          hasOpenInputRequest: false,
          entry: "mcp",
        },
        repositoriesOf,
      ),
    ).toEqual({ ok: true, value: changes });
  });

  test.each(["running", "in_review", "failed"] as const)(
    "does not lock the title for the MCP entry while the item is %s",
    (status) => {
      const changes = { title: "Other" };

      expect(
        validateWorkItemChanges(
          changes,
          { ...workItem(), status, entry: "mcp" },
          repositoriesOf,
        ),
      ).toEqual({ ok: true, value: changes });
    },
  );
});

describe("the values of a proposal of the factory", () => {
  const proposal = {
    ...workItem(),
    source: "improvement" as const,
    kind: "chore" as const,
    status: "on_hold" as const,
  };

  test.each<[string, Changes, string]>([
    ["a new title", { title: "Other" }, "title"],
    ["a new description", { description: "Other" }, "description"],
    ["a new kind", { kind: "feature" }, "kind"],
    ["a new product", { productId: null }, "productId"],
    ["a new repository", { repository: null }, "repository"],
    ["a cause", { causedBy: null }, "causedBy"],
  ])("rejects %s from the MCP entry", (_case, changes, field) => {
    expect(
      validateWorkItemChanges(
        changes,
        { ...proposal, entry: "mcp" },
        repositoriesOf,
      ),
    ).toEqual({ ok: false, errors: [{ field, code: "locked" }] });
  });

  test("rejects every value that is sent from the MCP entry", () => {
    const result = validateWorkItemChanges(
      { title: "Other", description: "Other" },
      { ...proposal, entry: "mcp" },
      repositoriesOf,
    );

    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "title", code: "locked" },
        { field: "description", code: "locked" },
      ],
    });
  });

  test.each(["todo", "running", "in_review", "failed", "done"] as const)(
    "rejects a new title from the MCP entry while the proposal is %s",
    (status) => {
      expect(
        validateWorkItemChanges(
          { title: "Other" },
          { ...proposal, status, entry: "mcp" },
          repositoriesOf,
        ),
      ).toEqual({ ok: false, errors: [{ field: "title", code: "locked" }] });
    },
  );

  test("accepts a change that sends nothing from the MCP entry", () => {
    expect(
      validateWorkItemChanges(
        {},
        { ...proposal, entry: "mcp" },
        repositoriesOf,
      ),
    ).toEqual({ ok: true, value: {} });
  });

  test.each<["human" | undefined]>([["human"], [undefined]])(
    "accepts a new title and description from the screen and the CLI (%p)",
    (entry) => {
      const changes = { title: "Other", description: "Other" };

      expect(
        validateWorkItemChanges(
          changes,
          { ...proposal, ...(entry === undefined ? {} : { entry }) },
          repositoriesOf,
        ),
      ).toEqual({ ok: true, value: changes });
    },
  );

  test("accepts a new title from the MCP entry for an item of another source", () => {
    const changes = { title: "Other" };

    expect(
      validateWorkItemChanges(
        changes,
        { ...proposal, source: "mcp", entry: "mcp" },
        repositoriesOf,
      ),
    ).toEqual({ ok: true, value: changes });
  });
});

describe("the values of an audit of the factory", () => {
  const audit = {
    ...workItem(),
    source: "audit" as const,
    kind: "investigation" as const,
    status: "todo" as const,
  };

  test.each<[string, Changes, string]>([
    ["a new title", { title: "Other" }, "title"],
    ["a new description", { description: "Other" }, "description"],
    ["a new repository", { repository: null }, "repository"],
  ])("rejects %s from the MCP entry", (_case, changes, field) => {
    expect(
      validateWorkItemChanges(
        changes,
        { ...audit, entry: "mcp" },
        repositoriesOf,
      ),
    ).toEqual({ ok: false, errors: [{ field, code: "locked" }] });
  });

  test("accepts a new description from the screen and the CLI", () => {
    const changes = { description: "Other" };

    expect(
      validateWorkItemChanges(
        changes,
        { ...audit, entry: "human" },
        repositoriesOf,
      ),
    ).toEqual({ ok: true, value: changes });
  });
});

describe("the title and the description of an investigation with a result", () => {
  const reported = {
    ...workItem(),
    kind: "investigation" as const,
    status: "reported" as const,
  };

  test.each<[string, Changes, FieldError]>([
    ["a new title", { title: "Other" }, { field: "title", code: "locked" }],
    [
      "a new description",
      { description: "Other" },
      { field: "description", code: "locked" },
    ],
  ])("rejects %s while the result waits", (_case, changes, error) => {
    expect(validateWorkItemChanges(changes, reported, repositoriesOf)).toEqual({
      ok: false,
      errors: [error],
    });
  });

  describe("the product and the repository", () => {
    const placed = (status: WorkItemStatus) => ({
      ...placedItem(status),
      kind: "investigation" as const,
    });

    test.each(["reported", "done"] as const)(
      "rejects a new product when the investigation is %s",
      (status) => {
        expect(
          validateWorkItemChanges(
            { productId: OTHER_PRODUCT },
            placed(status),
            repositoriesOf,
          ),
        ).toEqual({
          ok: false,
          errors: [{ field: "productId", code: "locked" }],
        });
      },
    );

    test.each(["reported", "done"] as const)(
      "rejects a new repository when the investigation is %s",
      (status) => {
        expect(
          validateWorkItemChanges(
            { repository: API },
            placed(status),
            repositoriesOf,
          ),
        ).toEqual({
          ok: false,
          errors: [{ field: "repository", code: "locked" }],
        });
      },
    );

    test("accepts the product and the repository it already has", () => {
      const changes = { productId: ALIVE_PRODUCT, repository: WEB };

      expect(
        validateWorkItemChanges(changes, placed("reported"), repositoriesOf).ok,
      ).toBe(true);
    });

    test("accepts a new repository once the item waits again", () => {
      expect(
        validateWorkItemChanges(
          { repository: API },
          placed("todo"),
          repositoriesOf,
        ).ok,
      ).toBe(true);
    });
  });

  test("rejects a new title when the item is done", () => {
    const done = { ...reported, status: "done" as const };

    expect(
      validateWorkItemChanges({ title: "Other" }, done, repositoriesOf).ok,
    ).toBe(false);
  });

  test("accepts the title and the description it already has", () => {
    const changes = {
      title: reported.title,
      description: reported.description,
    };

    expect(validateWorkItemChanges(changes, reported, repositoriesOf).ok).toBe(
      true,
    );
  });

  test("accepts a new title once the item waits again", () => {
    const again = { ...reported, status: "todo" as const };

    expect(
      validateWorkItemChanges({ title: "Other" }, again, repositoriesOf).ok,
    ).toBe(true);
  });

  test("accepts a new title of an item that is not an investigation", () => {
    const done = { ...workItem(), status: "done" as const };

    expect(
      validateWorkItemChanges({ title: "Other" }, done, repositoriesOf).ok,
    ).toBe(true);
  });
});

describe("the kind of a work item across the flow boundary", () => {
  test.each<[string, WorkItemStatus, WorkItem["kind"], string]>([
    ["to setup, while waiting", "todo", "feature", "setup"],
    ["to setup, while on hold", "on_hold", "chore", "setup"],
    ["to setup, while running", "running", "bug", "setup"],
    ["from setup, while waiting", "todo", "setup", "feature"],
    ["from setup, while in review", "in_review", "setup", "chore"],
    ["from setup, after a failure", "failed", "setup", "bug"],
    ["to investigation, while waiting", "todo", "feature", "investigation"],
    ["to investigation, while running", "running", "bug", "investigation"],
    ["from investigation, while waiting", "todo", "investigation", "chore"],
    ["from investigation, while reported", "reported", "investigation", "bug"],
    ["from investigation, when done", "done", "investigation", "feature"],
    ["from investigation, after a failure", "failed", "investigation", "setup"],
    ["to setup from investigation", "todo", "investigation", "setup"],
  ])("rejects a change %s", (_case, status, from, to) => {
    const item = { ...workItem(), status, kind: from };

    expect(validateWorkItemChanges({ kind: to }, item, repositoriesOf)).toEqual(
      { ok: false, errors: [{ field: "kind", code: "locked" }] },
    );
  });

  test.each<[WorkItem["kind"], string]>([
    ["setup", "setup"],
    ["investigation", "investigation"],
    ["feature", "bug"],
    ["bug", "chore"],
  ])("accepts a change from %s to %s inside one side", (from, to) => {
    const item = { ...workItem(), kind: from };

    expect(validateWorkItemChanges({ kind: to }, item, repositoriesOf).ok).toBe(
      true,
    );
  });

  test("reports an unknown kind as an invalid value, not as locked", () => {
    const item = { ...workItem(), kind: "setup" as const };

    expect(
      validateWorkItemChanges({ kind: "epic" }, item, repositoriesOf),
    ).toEqual({
      ok: false,
      errors: [{ field: "kind", code: "invalid_value" }],
    });
  });

  test("does not look at the kind when it was not sent", () => {
    const item = { ...workItem(), kind: "setup" as const };

    expect(
      validateWorkItemChanges({ title: "New" }, item, repositoriesOf).ok,
    ).toBe(true);
  });

  test.each([
    ["setup", true],
    ["feature", false],
    ["bug", false],
    ["chore", false],
  ] as const)("tells the setup kind (%s)", (kind, expected) => {
    expect(isSetupKind(kind)).toBe(expected);
  });

  test.each([
    ["feature", "setup", true],
    ["setup", "bug", true],
    ["setup", "setup", false],
    ["feature", "chore", false],
    ["feature", "investigation", true],
    ["investigation", "setup", true],
    ["investigation", "investigation", false],
    ["review", "feature", true],
    ["feature", "review", true],
    ["review", "investigation", true],
    ["review", "review", false],
  ] as const)(
    "tells a change that crosses the boundary (%s to %s)",
    (from, to, expected) => {
      expect(crossesFlowBoundary(from, to)).toBe(expected);
    },
  );

  test.each([
    ["feature", "implementation"],
    ["bug", "implementation"],
    ["chore", "implementation"],
    ["setup", "setup"],
    ["investigation", "investigation"],
    ["review", "review"],
  ] as const)("tells the flow of a kind (%s)", (kind, expected) => {
    expect(flowOf(kind)).toBe(expected);
  });

  test.each([
    ["feature", true],
    ["bug", true],
    ["chore", true],
    ["setup", false],
    ["investigation", false],
    ["review", false],
  ] as const)(
    "tells whether a kind follows a pull request (%s)",
    (kind, expected) => {
      expect(followsPullRequest(kind)).toBe(expected);
    },
  );

  test.each([
    ["feature", true],
    ["bug", true],
    ["chore", true],
    ["setup", true],
    ["investigation", false],
    ["review", false],
  ] as const)(
    "tells whether a kind writes a pull request (%s)",
    (kind, expected) => {
      expect(writesPullRequest(kind)).toBe(expected);
    },
  );

  test.each<[WorkItem["kind"], WorkItemStatus, boolean]>([
    ["investigation", "reported", true],
    ["investigation", "done", true],
    ["investigation", "todo", false],
    ["investigation", "running", false],
    ["investigation", "failed", false],
    ["review", "reported", true],
    ["review", "todo", true],
    ["review", "running", true],
    ["feature", "reported", false],
    ["feature", "done", false],
    ["setup", "done", false],
  ])(
    "tells whether the question of an item is locked (%s, %s)",
    (kind, status, expected) => {
      expect(locksQuestion({ kind, status })).toBe(expected);
    },
  );

  test.each([
    ["feature", false],
    ["setup", false],
    ["investigation", true],
    ["review", true],
  ] as const)(
    "tells whether a kind leaves a result text (%s)",
    (kind, expected) => {
      expect(leavesResultText(kind)).toBe(expected);
    },
  );

  test("lists the kinds of the review flow", () => {
    expect(kindsOfFlow("review")).toEqual(["review"]);
  });

  test("lists the kinds of the implementation flow", () => {
    expect(kindsOfFlow("implementation")).toEqual(["feature", "bug", "chore"]);
  });

  test("does not let the entries of a person add a review", () => {
    expect(ADDABLE_KINDS).not.toContain("review");
  });

  test("accepts a stored row of the setup kind", () => {
    const result = restoreWorkItem({ ...STORED, kind: "setup" });

    expect(result.ok).toBe(true);
  });

  test("accepts a stored kind", () => {
    expect(isWorkItemKind("setup")).toBe(true);
  });

  test("rejects a kind that is not stored", () => {
    expect(isWorkItemKind("epic")).toBe(false);
  });
});

describe("holdsRepository", () => {
  test.each<[WorkItemStatus, boolean]>([
    ["running", true],
    ["paused", true],
    ["awaiting_input", true],
    ["in_review", true],
    ["todo", false],
    ["failed", false],
    ["canceled", false],
  ])("tells whether the %s status holds the repository", (status, expected) => {
    expect(holdsRepository(status)).toBe(expected);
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
        repository: null,
        causedBy: null,
        pattern: null,
        patternChosenBy: null,
        patternReason: null,
        patternHardToUndo: null,
        patternJudgedAt: null,
        startAfter: null,
        recording: false,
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
        repository: null,
        causedBy: null,
        pattern: null,
        patternChosenBy: null,
        patternReason: null,
        patternHardToUndo: null,
        patternJudgedAt: null,
        startAfter: null,
        recording: false,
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
        repository: null,
        causedBy: null,
        pattern: null,
        patternChosenBy: null,
        patternReason: null,
        patternHardToUndo: null,
        patternJudgedAt: null,
        startAfter: null,
        recording: false,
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

  // プロダクト ALIVE_PRODUCT で、リポジトリ WEB を選んだタスク。
  function itemWithRepository(): WorkItem {
    return { ...workItem(), productId: ALIVE_PRODUCT, repository: WEB };
  }

  test("drops the repository when the product changes", () => {
    expect(
      applyWorkItemChanges(itemWithRepository(), { productId: OTHER_PRODUCT })
        ?.repository,
    ).toBeNull();
  });

  test("keeps the repository when the same product is sent", () => {
    expect(
      applyWorkItemChanges(itemWithRepository(), { productId: ALIVE_PRODUCT }),
    ).toBeUndefined();
  });

  test("keeps the repository when another field changes", () => {
    expect(
      applyWorkItemChanges(itemWithRepository(), { title: "New" })?.repository,
    ).toBe(WEB);
  });

  test.each<
    [string, { productId?: string; repository: string | null }, string | null]
  >([
    ["only the repository", { repository: API }, API],
    ["clear the repository", { repository: null }, null],
    [
      "with a new product",
      { productId: OTHER_PRODUCT, repository: NOTES },
      NOTES,
    ],
  ])("writes the sent repository (%s)", (_case, changes, expected) => {
    expect(
      applyWorkItemChanges(itemWithRepository(), changes)?.repository,
    ).toBe(expected);
  });

  test("writes nothing when the same repository is sent", () => {
    expect(
      applyWorkItemChanges(itemWithRepository(), { repository: WEB }),
    ).toBeUndefined();
  });
});

// 原因にできるタスク。生きているタスクだけを引ける。
const CAUSE_ID = "0192ce07-0000-7000-8000-00000000c001";
const REVIEW_ID = "0192ce07-0000-7000-8000-00000000c002";
const GONE_ID = "0192ce07-0000-7000-8000-00000000c003";
const SETUP_ID = "0192ce07-0000-7000-8000-00000000c004";
const OTHER_CAUSE_ID = "0192ce07-0000-7000-8000-00000000c005";

const CAUSES: ReadonlyMap<string, WorkItem["kind"]> = new Map([
  [CAUSE_ID, "feature"],
  [OTHER_CAUSE_ID, "bug"],
  [REVIEW_ID, "review"],
  [SETUP_ID, "setup"],
]);
const findCause = (id: string) => {
  const kind = CAUSES.get(id);
  return kind === undefined ? undefined : { kind };
};

const CAUSED_BY_INVALID: readonly FieldError[] = [
  { field: "causedBy", code: "invalid_value" },
];

describe("the cause of a bug when it is added", () => {
  const bug = (causedBy: string | null) => input({ kind: "bug", causedBy });

  test("keeps the cause of a bug", () => {
    const result = validateWorkItemInput(
      bug(CAUSE_ID),
      repositoriesOf,
      ADDABLE_KINDS,
      findCause,
    );

    expect(result.ok && result.value.causedBy).toBe(CAUSE_ID);
  });

  test("accepts a bug as the cause", () => {
    const result = validateWorkItemInput(
      bug(OTHER_CAUSE_ID),
      repositoriesOf,
      ADDABLE_KINDS,
      findCause,
    );

    expect(result.ok).toBe(true);
  });

  test("has no cause when it is left out", () => {
    const result = validateWorkItemInput(
      input({ kind: "bug" }),
      repositoriesOf,
    );

    expect(result.ok && result.value.causedBy).toBeNull();
  });

  test.each<[string, string]>([
    ["a review item", REVIEW_ID],
    ["a setup item", SETUP_ID],
    ["an item that is deleted or does not exist", GONE_ID],
  ])("rejects %s as the cause", (_case, causeId) => {
    const result = validateWorkItemInput(
      bug(causeId),
      repositoriesOf,
      ADDABLE_KINDS,
      findCause,
    );

    expect(result).toEqual({ ok: false, errors: CAUSED_BY_INVALID });
  });

  test("rejects a cause when no lookup is given", () => {
    const result = validateWorkItemInput(bug(CAUSE_ID), repositoriesOf);

    expect(result).toEqual({ ok: false, errors: CAUSED_BY_INVALID });
  });

  test.each<[string, WorkItem["kind"]]>([
    ["a feature", "feature"],
    ["a chore", "chore"],
    ["an investigation", "investigation"],
  ])("rejects a cause on %s", (_case, kind) => {
    const result = validateWorkItemInput(
      input({ kind, causedBy: CAUSE_ID }),
      repositoriesOf,
      ADDABLE_KINDS,
      findCause,
    );

    expect(result).toEqual({ ok: false, errors: CAUSED_BY_INVALID });
  });
});

describe("the cause of a bug when it is changed", () => {
  const bugWithCause = (causedBy: string | null) => ({
    ...workItem(),
    kind: "bug" as const,
    causedBy,
  });

  test("accepts a new cause", () => {
    const result = validateWorkItemChanges(
      { causedBy: CAUSE_ID },
      bugWithCause(null),
      repositoriesOf,
      findCause,
    );

    expect(result).toEqual({ ok: true, value: { causedBy: CAUSE_ID } });
  });

  test("accepts removing the cause", () => {
    const result = validateWorkItemChanges(
      { causedBy: null },
      bugWithCause(CAUSE_ID),
      repositoriesOf,
      findCause,
    );

    expect(result).toEqual({ ok: true, value: { causedBy: null } });
  });

  test("rejects every cause when no lookup is given", () => {
    const result = validateWorkItemChanges(
      { causedBy: CAUSE_ID },
      bugWithCause(null),
      repositoriesOf,
    );

    expect(result).toEqual({ ok: false, errors: CAUSED_BY_INVALID });
  });

  test("rejects the item itself as its cause", () => {
    const result = validateWorkItemChanges(
      { causedBy: ITEM_ID },
      bugWithCause(null),
      repositoriesOf,
      () => ({ kind: "bug" }),
    );

    expect(result).toEqual({ ok: false, errors: CAUSED_BY_INVALID });
  });

  test("rejects a cause that cannot be found", () => {
    const result = validateWorkItemChanges(
      { causedBy: GONE_ID },
      bugWithCause(null),
      repositoriesOf,
      findCause,
    );

    expect(result).toEqual({ ok: false, errors: CAUSED_BY_INVALID });
  });

  test("rejects a cause on an item that is not a bug", () => {
    const result = validateWorkItemChanges(
      { causedBy: CAUSE_ID },
      workItem(),
      repositoriesOf,
      findCause,
    );

    expect(result).toEqual({ ok: false, errors: CAUSED_BY_INVALID });
  });

  test("locks the change of the kind away from a bug that keeps a visible cause", () => {
    const result = validateWorkItemChanges(
      { kind: "feature" },
      bugWithCause(CAUSE_ID),
      repositoriesOf,
      findCause,
    );

    expect(result).toEqual({
      ok: false,
      errors: [{ field: "causedBy", code: "locked" }],
    });
  });

  test("removes the cause that cannot be seen when the kind leaves a bug", () => {
    const result = validateWorkItemChanges(
      { kind: "feature" },
      bugWithCause(GONE_ID),
      repositoriesOf,
      findCause,
    );

    expect(result).toEqual({
      ok: true,
      value: { kind: "feature", causedBy: null },
    });
  });

  test("keeps a cause that cannot be seen when the kind stays a bug", () => {
    const result = validateWorkItemChanges(
      { title: "New" },
      bugWithCause(GONE_ID),
      repositoriesOf,
      findCause,
    );

    expect(result).toEqual({ ok: true, value: { title: "New" } });
  });

  test("rejects a cause sent with a kind that is not a bug even when the stored one is hidden", () => {
    const result = validateWorkItemChanges(
      { kind: "feature", causedBy: CAUSE_ID },
      bugWithCause(GONE_ID),
      repositoriesOf,
      findCause,
    );

    expect(result).toEqual({ ok: false, errors: CAUSED_BY_INVALID });
  });

  test("accepts the change of the kind away from a bug when the cause is removed", () => {
    const result = validateWorkItemChanges(
      { kind: "feature", causedBy: null },
      bugWithCause(CAUSE_ID),
      repositoriesOf,
      findCause,
    );

    expect(result).toEqual({
      ok: true,
      value: { kind: "feature", causedBy: null },
    });
  });

  test("does not look up the cause again when another field changes", () => {
    const result = validateWorkItemChanges(
      { title: "New" },
      bugWithCause(GONE_ID),
      repositoriesOf,
      findCause,
    );

    expect(result.ok).toBe(true);
  });

  test("does not look up the cause again when the same cause is sent", () => {
    const result = validateWorkItemChanges(
      { causedBy: GONE_ID },
      bugWithCause(GONE_ID),
      repositoriesOf,
      findCause,
    );

    expect(result.ok).toBe(true);
  });

  test("accepts a cause in any status", () => {
    const result = validateWorkItemChanges(
      { causedBy: CAUSE_ID },
      { ...bugWithCause(null), status: "in_review" },
      repositoriesOf,
      findCause,
    );

    expect(result.ok).toBe(true);
  });
});

describe("applyWorkItemChanges for the cause", () => {
  const bugWithCause = (causedBy: string | null): WorkItem => ({
    ...workItem(),
    kind: "bug",
    causedBy,
  });

  test("writes the new cause", () => {
    expect(
      applyWorkItemChanges(bugWithCause(null), { causedBy: CAUSE_ID })
        ?.causedBy,
    ).toBe(CAUSE_ID);
  });

  test("writes null when the cause is removed", () => {
    expect(
      applyWorkItemChanges(bugWithCause(CAUSE_ID), { causedBy: null })
        ?.causedBy,
    ).toBeNull();
  });

  test("keeps the cause when another field changes", () => {
    expect(
      applyWorkItemChanges(bugWithCause(CAUSE_ID), { title: "New" })?.causedBy,
    ).toBe(CAUSE_ID);
  });

  test("writes nothing when the same cause is sent", () => {
    expect(
      applyWorkItemChanges(bugWithCause(CAUSE_ID), { causedBy: CAUSE_ID }),
    ).toBeUndefined();
  });

  test("treats an item without the field as an item without a cause", () => {
    expect(
      applyWorkItemChanges(workItem(), { causedBy: null }),
    ).toBeUndefined();
  });
});

describe("isWorkItemStatus", () => {
  test.each([
    ["known status", "in_review", true],
    ["unknown status", "archived", false],
  ])("answers whether the value is a status (%s)", (_case, value, expected) => {
    expect(isWorkItemStatus(value)).toBe(expected);
  });
});

describe("UNFINISHED_WORK_ITEM_STATUSES", () => {
  test("lists every status that is not finished, and no other", () => {
    const expected = WORK_ITEM_STATUSES.filter(
      (status) => !FINISHED_WORK_ITEM_STATUSES.some((done) => done === status),
    );

    expect(
      UNFINISHED_WORK_ITEM_STATUSES.map((status): string => status),
    ).toEqual(expected);
  });
});

describe("the start time of a work item", () => {
  const NOW = new Date("2026-12-22T00:00:00.000Z");
  const PAST = new Date("2026-12-21T00:00:00.000Z");
  const FUTURE = new Date("2026-12-24T08:00:00.000Z");
  const now = () => NOW;
  const INVALID = {
    ok: false,
    errors: [{ field: "startAfter", code: "invalid_value" }],
  } as const;
  const LOCKED = {
    ok: false,
    errors: [{ field: "startAfter", code: "locked" }],
  } as const;

  const added = (startAfter: Date | null | undefined, clock?: () => Date) =>
    validateWorkItemInput(
      input({ startAfter }),
      repositoriesOf,
      undefined,
      undefined,
      clock,
    );
  const changed = (
    changes: Changes,
    item: Partial<EditableItem> & { readonly entry?: "human" | "mcp" } = {},
  ) =>
    validateWorkItemChanges(
      changes,
      { ...workItem(), ...item },
      repositoriesOf,
      undefined,
      now,
    );

  test("is taken when it is ahead", () => {
    const result = added(FUTURE, now);

    expect(result.ok && result.value.startAfter).toEqual(FUTURE);
  });

  test.each([
    ["null", null],
    ["nothing", undefined],
  ])("is null for %s", (_case, startAfter) => {
    expect(added(startAfter)).toMatchObject({
      ok: true,
      value: { startAfter: null },
    });
  });

  test("is refused when it is past", () => {
    expect(added(PAST, now)).toEqual(INVALID);
  });

  test("is refused without a clock", () => {
    expect(added(FUTURE)).toEqual(INVALID);
  });

  test("is written to the new item", () => {
    const fields = added(FUTURE, now);
    if (!fields.ok) throw new Error("The input must be valid");

    const item = createWorkItem(
      fields.value,
      { generateId: () => ITEM_ID, now },
      { source: "cli", status: "todo" },
    );

    expect(item.startAfter).toEqual(FUTURE);
  });

  test.each(["todo", "on_hold"] as const)("can be changed in %s", (status) => {
    expect(changed({ startAfter: FUTURE }, { status })).toEqual({
      ok: true,
      value: { startAfter: FUTURE },
    });
  });

  test("can be removed after it passed", () => {
    expect(changed({ startAfter: null }, { startAfter: PAST })).toEqual({
      ok: true,
      value: { startAfter: null },
    });
  });

  test("is refused when it is changed to the past", () => {
    expect(changed({ startAfter: PAST }, { startAfter: FUTURE })).toEqual(
      INVALID,
    );
  });

  test("does not stand in the way of another field after it passed", () => {
    expect(
      changed({ title: "New", startAfter: PAST }, { startAfter: PAST }).ok,
    ).toBe(true);
  });

  test.each(
    WORK_ITEM_STATUSES.filter(
      (status) => status !== "todo" && status !== "on_hold",
    ),
  )("is locked in %s", (status) => {
    expect(changed({ startAfter: FUTURE }, { status })).toEqual(LOCKED);
  });

  test("takes the same value in a status that locks it", () => {
    expect(
      changed(
        { startAfter: new Date(PAST) },
        { status: "running", startAfter: PAST },
      ).ok,
    ).toBe(true);
  });

  test("cannot be changed from MCP on a proposal of the factory", () => {
    expect(
      changed({ startAfter: null }, { entry: "mcp", source: "improvement" }),
    ).toEqual(LOCKED);
  });

  test.each([
    ["set", undefined, FUTURE, FUTURE],
    ["moved", PAST, FUTURE, FUTURE],
    ["removed", FUTURE, null, null],
  ])("is a change of the item when it is %s", (_case, from, to, expected) => {
    const item = from === undefined ? {} : { startAfter: from };

    expect(
      applyWorkItemChanges({ ...workItem(), ...item }, { startAfter: to })
        ?.startAfter,
    ).toEqual(expected);
  });

  test("is kept when another field changes", () => {
    expect(
      applyWorkItemChanges(
        { ...workItem(), startAfter: FUTURE },
        { title: "New" },
      )?.startAfter,
    ).toEqual(FUTURE);
  });

  test("changes nothing when the same time is sent", () => {
    expect(
      applyWorkItemChanges(
        { ...workItem(), startAfter: FUTURE },
        { startAfter: new Date(FUTURE) },
      ),
    ).toBeUndefined();
  });

  test("is refused when the stored value cannot be read", () => {
    expect(
      restoreWorkItem({ ...workItem(), startAfter: new Date(Number.NaN) }),
    ).toEqual(INVALID);
  });
});

describe("the choice to keep a recording", () => {
  const LOCKED = {
    ok: false,
    errors: [{ field: "recording", code: "locked" }],
  } as const;

  const changed = (
    recording: boolean,
    item: Partial<EditableItem> & { readonly entry?: "human" | "mcp" } = {},
  ) =>
    validateWorkItemChanges(
      { recording },
      { ...workItem(), ...item },
      repositoriesOf,
    );

  test.each([
    ["on", true, true],
    ["off", false, false],
    ["left out", undefined, false],
  ])("is written to the new item when it is %s", (_case, sent, expected) => {
    const fields = validateWorkItemInput(
      input({ recording: sent }),
      repositoriesOf,
    );
    if (!fields.ok) throw new Error("The input must be valid");

    const item = createWorkItem(
      fields.value,
      { generateId: () => ITEM_ID, now: () => CREATED_AT },
      { source: "cli", status: "todo" },
    );

    expect(item.recording).toBe(expected);
  });

  test("is taken for a kind that changes no screen", () => {
    expect(
      validateWorkItemInput(
        input({ kind: "investigation", recording: true }),
        repositoriesOf,
      ).ok,
    ).toBe(true);
  });

  test.each(["todo", "on_hold"] as const)("can be changed in %s", (status) => {
    expect(changed(true, { status })).toEqual({
      ok: true,
      value: { recording: true },
    });
  });

  const STARTED = WORK_ITEM_STATUSES.filter(
    (status) => status !== "todo" && status !== "on_hold",
  );

  test.each(STARTED)("is locked in %s", (status) => {
    expect([
      changed(true, { status }),
      changed(false, { status, recording: true }),
    ]).toEqual([LOCKED, LOCKED]);
  });

  test.each(STARTED)("takes the same value in %s", (status) => {
    expect([
      changed(false, { status }).ok,
      changed(true, { status, recording: true }).ok,
    ]).toEqual([true, true]);
  });

  test("cannot be changed from MCP on a proposal of the factory", () => {
    expect(changed(false, { entry: "mcp", source: "improvement" })).toEqual(
      LOCKED,
    );
  });

  test.each([
    ["turned on", false, true],
    ["turned off", true, false],
  ])("is a change of the item when it is %s", (_case, from, to) => {
    expect(
      applyWorkItemChanges(
        { ...workItem(), recording: from },
        { recording: to },
      )?.recording,
    ).toBe(to);
  });

  test("is kept when another field changes", () => {
    expect(
      applyWorkItemChanges({ ...workItem(), recording: true }, { title: "New" })
        ?.recording,
    ).toBe(true);
  });

  test("changes nothing when the same value is sent", () => {
    expect(
      applyWorkItemChanges(
        { ...workItem(), recording: true },
        { recording: true },
      ),
    ).toBeUndefined();
  });
});
