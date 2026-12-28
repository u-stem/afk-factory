import { describe, expect, test } from "bun:test";

import type { Audited } from "@/server/application/ports/merged-audit-store";
import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import {
  createParentOf,
  createWorkItemLineage,
} from "@/server/application/work-item-lineage";
import type { WorkItem } from "@/server/domain/work-item";

const AT = new Date("2026-12-01T09:00:00.000Z");

function workItem(overrides: Partial<WorkItem>): WorkItem {
  return {
    id: "work",
    source: "ui",
    number: 18,
    title: "Add search",
    kind: "feature",
    description: "",
    productId: "product-a",
    effectiveProductId: "product-a",
    repository: null,
    status: "in_review",
    position: 0,
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

const PARENT = workItem({
  id: "parent",
  number: 10,
  title: "Rework the shop",
  status: "awaiting_children",
});
const WORK = workItem({});
const REVIEW = workItem({
  id: "review",
  number: 21,
  title: "Review of acme/blog#7",
  kind: "review",
  source: "github_pull_request",
  status: "running",
});
const AUDIT = workItem({
  id: "audit",
  number: 30,
  title: "Audit of acme/blog#7",
  kind: "investigation",
  source: "audit",
  status: "reported",
});

const TARGET: PullRequestTarget = {
  id: "PR_1",
  repository: "acme/blog",
  repositoryId: "R_1",
  number: 7,
  url: "https://github.com/acme/blog/pull/7",
  headShaAtLabel: null,
  superseded: false,
  rereviewPending: null,
  relabelKept: false,
};

function setUp(
  options: {
    /** 削除の印のないタスク。 */
    readonly items?: readonly WorkItem[];
    /** サブタスクの ID から、親の ID。 */
    readonly parents?: Readonly<Record<string, string>>;
    /** レビューが、今の PR のいちばん新しいレビューか。 */
    readonly current?: boolean;
    /** レビューした PR を、ファクトリーが作っていないとする。 */
    readonly byHand?: boolean;
    readonly audited?: Audited | undefined;
    /** 元のタスクを引くときに起きる例外。 */
    readonly broken?: Error;
  } = {},
) {
  const items = options.items ?? [PARENT, WORK, REVIEW, AUDIT];
  const asked: (readonly [PullRequestTarget | undefined, string])[] = [];
  const errors: unknown[] = [];
  const repository = {
    findById: (id: string) => items.find((item) => item.id === id),
  };
  const onError = (error: unknown) => {
    errors.push(error);
  };
  const lineageOf = createWorkItemLineage({
    repository,
    parentOf: createParentOf({
      repository,
      splits: { findParentOf: (id) => options.parents?.[id] },
      onError,
    }),
    pullRequests: {
      findByWorkItem: (id) => (id === REVIEW.id ? TARGET : undefined),
    },
    reviewLinks: {
      originForHandoff: (target, reviewItemId) => {
        asked.push([target, reviewItemId]);
        if (options.broken !== undefined) throw options.broken;
        const item = items.find(({ id }) => id === WORK.id);
        if (options.byHand === true || item === undefined) return null;
        return {
          item,
          originRunId: "run-1",
          verified: true,
          current: options.current ?? true,
        };
      },
    },
    audits: {
      findAudited: () =>
        "audited" in options
          ? options.audited
          : { workItemId: WORK.id, pullRequest: null },
    },
    onError,
  });
  return Object.assign(lineageOf, { asked, errors });
}

const WORK_LINK = {
  id: "work",
  number: 18,
  title: "Add search",
  status: "in_review",
  productId: "product-a",
  parent: null,
} as const;
const PARENT_LINK = {
  id: "parent",
  number: 10,
  title: "Rework the shop",
  status: "awaiting_children",
} as const;

describe("createWorkItemLineage", () => {
  test("links nothing for an item that stands on its own", () => {
    expect(setUp()(WORK)).toEqual({ parent: null, origin: null });
  });

  test("links a sub-item to its parent", () => {
    const lineageOf = setUp({ parents: { work: "parent" } });

    expect(lineageOf(WORK)).toEqual({ parent: PARENT_LINK, origin: null });
  });

  test("links no parent that is in the trash", () => {
    const lineageOf = setUp({ items: [WORK], parents: { work: "parent" } });

    expect(lineageOf(WORK).parent).toBeNull();
  });

  test("links a review to the item that made the pull request", () => {
    const lineageOf = setUp();

    expect(lineageOf(REVIEW)).toEqual({ parent: null, origin: WORK_LINK });
    expect(lineageOf.asked).toEqual([[TARGET, "review"]]);
  });

  test("links nothing for an item whose records cannot be read, and tells the error", () => {
    const broken = new Error("invalid row");
    const lineageOf = setUp({ broken });

    expect(lineageOf(REVIEW)).toEqual({ parent: null, origin: null });
    expect(lineageOf.errors).toEqual([broken]);
  });

  test("tells the parent of the item that a review belongs to", () => {
    const lineageOf = setUp({ parents: { work: "parent" } });

    expect(lineageOf(REVIEW).origin).toEqual({
      ...WORK_LINK,
      parent: PARENT_LINK,
    });
  });

  test("links no origin for a pull request made by hand", () => {
    expect(setUp({ byHand: true })(REVIEW).origin).toBeNull();
  });

  test("links no origin for a review that is not the newest one of the current pull request", () => {
    expect(setUp({ current: false })(REVIEW).origin).toBeNull();
  });

  test("links an audit to the item that made the pull request", () => {
    expect(setUp()(AUDIT)).toEqual({ parent: null, origin: WORK_LINK });
  });

  test("links no origin for an audit whose record is gone", () => {
    expect(setUp({ audited: undefined })(AUDIT).origin).toBeNull();
  });

  test("links no origin that is in the trash", () => {
    expect(setUp({ items: [AUDIT] })(AUDIT).origin).toBeNull();
  });

  test("links no origin in another product, because the page of a product would lose the item", () => {
    const lineageOf = setUp();

    expect(
      lineageOf({ ...AUDIT, effectiveProductId: "product-b" }).origin,
    ).toBeNull();
  });

  test("links the origin of an item without a product", () => {
    const lineageOf = setUp();

    expect(lineageOf({ ...REVIEW, effectiveProductId: null }).origin).toEqual(
      WORK_LINK,
    );
  });
});

describe("createParentOf", () => {
  test("links no parent when the record cannot be read, and tells the error", () => {
    const broken = new Error("invalid row");
    const errors: unknown[] = [];
    const parentOf = createParentOf({
      repository: {
        findById: () => {
          throw broken;
        },
      },
      splits: { findParentOf: () => "parent" },
      onError: (error) => {
        errors.push(error);
      },
    });

    expect(parentOf("work")).toBeNull();
    expect(errors).toEqual([broken]);
  });
});
