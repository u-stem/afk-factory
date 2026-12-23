import { describe, expect, test } from "bun:test";

import { createListRepositorySetups } from "@/server/application/list-repository-setups";
import type { ProductListItem } from "@/server/application/ports/product-repository";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import type { StoredRepository } from "@/server/domain/repository-identity";
import type {
  WorkItemKind,
  WorkItemStatus,
  WorkItemSummary,
} from "@/server/domain/work-item";

const PRODUCTS: ProductListItem[] = [
  { id: "store", name: "Store", repositories: ["acme/docs", "acme/web"] },
  { id: "blog", name: "Blog", repositories: ["acme/blog"] },
];

const ROWS: StoredRepository[] = [
  { id: "r1", productId: "store", fullName: "acme/docs", githubId: "R_docs" },
  { id: "r2", productId: "store", fullName: "acme/web", githubId: "R_web" },
  { id: "r3", productId: "blog", fullName: "acme/blog", githubId: null },
];

function item(
  id: string,
  overrides: Partial<WorkItemSummary> = {},
): WorkItemSummary {
  return {
    id,
    source: "ui",
    number: 1,
    title: "Set up",
    kind: "setup",
    status: "todo",
    position: 0,
    effectiveProductId: "store",
    repository: "acme/docs",
    createdAt: new Date("2026-12-01T09:00:00.000Z"),
    finishedAt: null,
    ...overrides,
  };
}

const MISSING: RepoConfigRead = { kind: "missing" };

function presentConfig(
  recording: { readonly run: string } | undefined,
): RepoConfigRead {
  return {
    kind: "present",
    config: {
      setup: [],
      checks: [{ name: "test", run: "bun test" }],
      recording,
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
    },
  };
}

function listSetups(options: {
  readonly items?: WorkItemSummary[];
  readonly reads?: Record<string, RepoConfigRead>;
  readonly rows?: StoredRepository[];
  readonly products?: ProductListItem[];
}) {
  return createListRepositorySetups({
    products: {
      list: () => options.products ?? PRODUCTS,
      listRegisteredRepositories: () => options.rows ?? ROWS,
    },
    workItems: { listUnfinished: () => options.items ?? [] },
    configs: {
      last: (repository) => {
        const read = options.reads?.[repository];
        return read === undefined ? undefined : { sha: "sha", read };
      },
    },
  })();
}

function find(
  setups: ReturnType<typeof listSetups>,
  repository: string,
  productId = "store",
) {
  return setups.find(
    (setup) => setup.repository === repository && setup.productId === productId,
  );
}

describe("createListRepositorySetups", () => {
  test("lists every registered repository with its product", () => {
    expect(
      listSetups({}).map((setup) => [setup.productId, setup.repository]),
    ).toEqual([
      ["store", "acme/docs"],
      ["store", "acme/web"],
      ["blog", "acme/blog"],
    ]);
  });

  test("calls a repository not read yet unknown", () => {
    expect(find(listSetups({}), "acme/docs")?.config).toBe("unknown");
  });

  test("reports a missing config file", () => {
    const setups = listSetups({ reads: { "acme/docs": MISSING } });

    expect(find(setups, "acme/docs")?.config).toBe("missing");
  });

  test("reports an invalid config file", () => {
    const setups = listSetups({
      reads: {
        "acme/docs": { kind: "invalid", issues: { items: [], omitted: 0 } },
      },
    });

    expect(find(setups, "acme/docs")?.config).toBe("invalid");
  });

  test("reports a present config file", () => {
    const setups = listSetups({
      reads: {
        "acme/docs": {
          kind: "present",
          config: {
            setup: [],
            checks: [{ name: "test", run: "bun test" }],
            prTemplate: null,
            protectedPaths: [],
            workflowChanges: "hold",
          },
        },
      },
    });

    expect(find(setups, "acme/docs")?.config).toBe("present");
  });

  test("tells a repository whose config has a recording command", () => {
    const setups = listSetups({
      reads: {
        "acme/docs": presentConfig({ run: "bun record" }),
        "acme/web": presentConfig(undefined),
      },
    });

    expect(find(setups, "acme/docs")?.recording).toBe(true);
    expect(find(setups, "acme/web")?.recording).toBe(false);
  });

  test.each<[string, Record<string, RepoConfigRead>]>([
    ["not read yet", {}],
    ["missing", { "acme/docs": MISSING }],
    [
      "invalid",
      { "acme/docs": { kind: "invalid", issues: { items: [], omitted: 0 } } },
    ],
  ])("knows no recording command for a config that is %s", (_case, reads) => {
    expect(find(listSetups({ reads }), "acme/docs")?.recording).toBe(false);
  });

  test("has no setup item in progress without items", () => {
    expect(find(listSetups({}), "acme/docs")?.setupInProgress).toBe(false);
  });

  test.each<WorkItemStatus>([
    "todo",
    "on_hold",
    "running",
    "paused",
    "in_review",
    "failed",
  ])("counts a setup item in status %s as in progress", (status) => {
    const setups = listSetups({ items: [item("a", { status })] });

    expect(find(setups, "acme/docs")?.setupInProgress).toBe(true);
  });

  test.each<WorkItemKind>(["feature", "bug", "chore"])(
    "ignores an item of kind %s",
    (kind) => {
      const setups = listSetups({ items: [item("a", { kind })] });

      expect(find(setups, "acme/docs")?.setupInProgress).toBe(false);
    },
  );

  test("leaves other repositories of the product alone", () => {
    const setups = listSetups({ items: [item("a")] });

    expect(find(setups, "acme/web")?.setupInProgress).toBe(false);
  });

  test("uses the only repository of the product when the item chose none", () => {
    const setups = listSetups({
      items: [item("a", { effectiveProductId: "blog", repository: null })],
    });

    expect(find(setups, "acme/blog", "blog")?.setupInProgress).toBe(true);
  });

  test("ignores an item whose repository is undecided", () => {
    const setups = listSetups({ items: [item("a", { repository: null })] });

    expect(setups.some((setup) => setup.setupInProgress)).toBe(false);
  });

  test("ignores an item of an unassigned product", () => {
    const setups = listSetups({
      items: [item("a", { effectiveProductId: null })],
    });

    expect(setups.some((setup) => setup.setupInProgress)).toBe(false);
  });

  test("finds the same repository in another product by its GitHub ID", () => {
    const setups = listSetups({
      products: [
        ...PRODUCTS,
        { id: "docs", name: "Docs", repositories: ["acme/docs-renamed"] },
      ],
      rows: [
        ...ROWS,
        {
          id: "r4",
          productId: "docs",
          fullName: "acme/docs-renamed",
          githubId: "R_docs",
        },
      ],
      items: [item("a")],
    });

    expect(find(setups, "acme/docs-renamed", "docs")?.setupInProgress).toBe(
      true,
    );
  });

  test("finds the same repository by name in any case when an ID is missing", () => {
    const setups = listSetups({
      products: [
        ...PRODUCTS,
        { id: "other", name: "Other", repositories: ["ACME/Blog"] },
      ],
      rows: [
        ...ROWS,
        { id: "r4", productId: "other", fullName: "ACME/Blog", githubId: null },
      ],
      items: [item("a", { effectiveProductId: "blog", repository: null })],
    });

    expect(find(setups, "ACME/Blog", "other")?.setupInProgress).toBe(true);
  });
});
