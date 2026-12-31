import { describe, expect, test } from "bun:test";

import { createAddWorkItem } from "@/server/application/add-work-item";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { Product } from "@/server/domain/product";
import type { NewWorkItem, WorkItem } from "@/server/domain/work-item";
import type { NewWorkItemImage } from "@/server/domain/work-item-image";

const FROM_SCREEN = { source: "ui" } as const;

const NOW = new Date("2026-12-01T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [
    { id: "repository-api", fullName: "acme/api", githubId: null },
    { id: "repository-web", fullName: "acme/web", githubId: null },
  ],
  extension: null,
  workItemCount: 0,
};

type Input = Parameters<ReturnType<typeof createAddWorkItem>>[0];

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

const CAUSE: WorkItem = {
  id: "item-cause",
  source: "ui",
  number: 5,
  title: "Cause",
  kind: "feature",
  description: "",
  productId: null,
  effectiveProductId: null,
  repository: null,
  status: "done",
  position: 0,
  createdAt: NOW,
  updatedAt: NOW,
};

// 時刻が固定の Clock と、決まった順に ID を返す IdGenerator で組み立てる。
// `others` は、ID で引けるタスク。原因のタスクを引くのに使う。
// `knownProposals` は、実在する提案の番号。結びを書いたタスクは `linked` に並ぶ。
function setUp(
  others: readonly WorkItem[] = [],
  knownProposals: readonly number[] = [],
) {
  const added: NewWorkItem[] = [];
  const linked: {
    item: NewWorkItem;
    images: readonly NewWorkItemImage[];
    proposalNumber: number;
  }[] = [];
  const attached: (readonly NewWorkItemImage[] | undefined)[] = [];
  const repository: WorkItemRepository = {
    add: (item, images) => {
      added.push(item);
      attached.push(images);
    },
    listUnfinished: () => [],
    listFinished: () => [],
    countFinished: () => new Map(),
    findById: (id) => others.find((item) => item.id === id),
    findIdByNumber: () => undefined,
    update: () => {},
    markDeleted: () => false,
    restore: () => false,
    purgeDeletedBefore: () => 0,
    move: () => "moved",
    setStatus: () => false,
    finish: () => false,
    listStartCandidates: () => [],
    countByStatus: () => 0,
    countUnfinishedBySource: () => 0,
    markPatternJudged: () => false,
    clearPatternJudged: () => false,
    chooseRoutedPattern: () => false,
    startRevision: () => false,
    parkForInput: () => false,
    startContinuation: () => false,
    redoGate: () => false,
    redoMockup: () => false,
    approveSplit: () => false,
    lastStatusChange: () => undefined,
    countOpenPullRequests: () => 0,
    listDefects: () => [],
  };
  let issued = 0;
  const notified: string[] = [];
  const addWorkItem = createAddWorkItem({
    repository,
    products: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
    },
    links: {
      addLinkedWorkItem: (link) => {
        if (!knownProposals.includes(link.proposalNumber)) return false;
        linked.push(link);
        return true;
      },
    },
    clock: { now: () => NOW },
    idGenerator: {
      generate: () => {
        issued += 1;
        return `id-${issued}`;
      },
    },
    onJudgementWaiting: () => {
      notified.push("waiting");
    },
  });
  return {
    addWorkItem,
    added,
    attached,
    linked,
    notified,
    issuedCount: () => issued,
  };
}

describe("createAddWorkItem and the images", () => {
  const CONTENTS = [
    { mediaType: "image/png", data: new Uint8Array([1]) },
    { mediaType: "image/gif", data: new Uint8Array([2]) },
  ] as const;
  const SAVED = CONTENTS.map((content, index) => ({
    ...content,
    id: `id-${index + 2}`,
    createdAt: NOW,
  }));

  test("saves the images with the item, in the order they were given", () => {
    const { addWorkItem, attached } = setUp();

    addWorkItem(input({ images: CONTENTS }), FROM_SCREEN);

    expect(attached).toEqual([SAVED]);
  });

  test("saves the images with an item that is tied to a proposal", () => {
    const { addWorkItem, linked } = setUp([], [3]);

    addWorkItem(input({ auditProposal: 3, images: CONTENTS }), FROM_SCREEN);

    expect(linked.map(({ images }) => images)).toEqual([SAVED]);
  });
});

describe("createAddWorkItem and the notice of the pattern judgement", () => {
  function notifiedBy(
    overrides: Parameters<typeof input>[0],
    entry: Parameters<ReturnType<typeof setUp>["addWorkItem"]>[1] = FROM_SCREEN,
  ) {
    const { addWorkItem, notified } = setUp([], [3]);
    addWorkItem(input(overrides), entry);
    return notified;
  }

  test.each(["ui", "cli", "mcp"] as const)(
    "tells that an item from %s without a pattern waits for the judgement",
    (source) => {
      expect(notifiedBy({}, { source })).toEqual(["waiting"]);
    },
  );

  test("tells for an item that is tied to a proposal", () => {
    expect(notifiedBy({ auditProposal: 3 })).toEqual(["waiting"]);
  });

  test.each(["implementation", "design_first", null])(
    "does not tell when a human chose the pattern %p",
    (pattern) => {
      expect(notifiedBy({ pattern })).toEqual([]);
    },
  );

  test("does not tell for an investigation", () => {
    expect(notifiedBy({ kind: "investigation" })).toEqual([]);
  });

  test("does not tell for an item that is added on hold", () => {
    expect(notifiedBy({}, { source: "ui", status: "on_hold" })).toEqual([]);
  });
});

describe("createAddWorkItem", () => {
  test("returns the id of the added item", () => {
    const { addWorkItem } = setUp();

    const result = addWorkItem(input(), FROM_SCREEN);

    expect(result).toEqual({ ok: true, value: { id: "id-1" } });
  });

  test("stores the item with the id and the time from the ports", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input(), FROM_SCREEN);

    expect(added).toEqual([
      {
        id: "id-1",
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
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]);
  });

  test("stores the pattern that a person chose", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ pattern: "design_first" }), FROM_SCREEN);

    expect(added.map((item) => item.pattern)).toEqual(["design_first"]);
  });

  test("records the human as the chooser of the pattern", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ pattern: "design_first" }), FROM_SCREEN);

    expect(added.map((item) => item.patternChosenBy)).toEqual(["human"]);
  });

  test("records the human when a person chose the default pattern", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ pattern: "implementation" }), FROM_SCREEN);

    expect(added.map((item) => item.patternChosenBy)).toEqual(["human"]);
  });

  test.each([["design_first"], ["implementation"], [null]] as const)(
    "rejects a pattern (%s) from the MCP entry",
    (pattern) => {
      const { addWorkItem } = setUp();

      expect(addWorkItem(input({ pattern }), { source: "mcp" })).toEqual({
        ok: false,
        errors: [{ field: "pattern", code: "locked" }],
      });
    },
  );

  test("stores nothing and draws no id for a pattern from the MCP entry", () => {
    const { addWorkItem, added, issuedCount } = setUp();

    addWorkItem(input({ pattern: "design_first" }), { source: "mcp" });

    expect([added, issuedCount()]).toEqual([[], 0]);
  });

  test("rejects a pattern that the kind cannot choose", () => {
    const { addWorkItem } = setUp();

    expect(
      addWorkItem(
        input({ kind: "setup", pattern: "design_first" }),
        FROM_SCREEN,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "pattern", code: "invalid_value" }],
    });
  });

  test.each<["ui" | "mcp"]>([["ui"], ["mcp"]])(
    "stores the source of the entry (%s)",
    (source) => {
      const { addWorkItem, added } = setUp();

      addWorkItem(input(), { source });

      expect(added.map((item) => item.source)).toEqual([source]);
    },
  );

  test("queues the item when the entry gives no status", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input(), { source: "mcp" });

    expect(added.map((item) => item.status)).toEqual(["todo"]);
  });

  test("stores the item on hold when the entry asks for it", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input(), { source: "mcp", status: "on_hold" });

    expect(added.map((item) => item.status)).toEqual(["on_hold"]);
  });

  test("stores the product of the item", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ productId: "product-a" }), FROM_SCREEN);

    expect(added.map((item) => item.productId)).toEqual(["product-a"]);
  });

  test("rejects a product that is gone", () => {
    const { addWorkItem } = setUp();

    expect(addWorkItem(input({ productId: "product-x" }), FROM_SCREEN)).toEqual(
      {
        ok: false,
        errors: [{ field: "productId", code: "invalid_value" }],
      },
    );
  });

  test("stores nothing for a product that is gone", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ productId: "product-x" }), FROM_SCREEN);

    expect(added).toEqual([]);
  });

  test("stores the repository of the item", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(
      input({ productId: "product-a", repository: "acme/web" }),
      FROM_SCREEN,
    );

    expect(added.map((item) => item.repository)).toEqual(["acme/web"]);
  });

  test("rejects a repository that the product does not have", () => {
    const { addWorkItem } = setUp();

    expect(
      addWorkItem(
        input({ productId: "product-a", repository: "acme/other" }),
        FROM_SCREEN,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "repository", code: "invalid_value" }],
    });
  });

  test("stores nothing when a rule is broken", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ title: "" }), FROM_SCREEN);

    expect(added).toEqual([]);
  });

  test("draws no id when the input is rejected", () => {
    const { addWorkItem, issuedCount } = setUp();

    addWorkItem(input({ title: "" }), FROM_SCREEN);

    expect(issuedCount()).toBe(0);
  });
});

describe("createAddWorkItem for the cause of a bug", () => {
  test("stores the cause of a bug", () => {
    const { addWorkItem, added } = setUp([CAUSE]);

    addWorkItem(input({ kind: "bug", causedBy: "item-cause" }), FROM_SCREEN);

    expect(added.map((item) => item.causedBy)).toEqual(["item-cause"]);
  });

  test("rejects a cause that is not found", () => {
    const { addWorkItem } = setUp();

    expect(
      addWorkItem(input({ kind: "bug", causedBy: "item-gone" }), FROM_SCREEN),
    ).toEqual({
      ok: false,
      errors: [{ field: "causedBy", code: "invalid_value" }],
    });
  });

  test("rejects a cause on an item that is not a bug", () => {
    const { addWorkItem } = setUp([CAUSE]);

    expect(
      addWorkItem(
        input({ kind: "feature", causedBy: "item-cause" }),
        FROM_SCREEN,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "causedBy", code: "invalid_value" }],
    });
  });

  test("does not use an id for a cause that is rejected", () => {
    const { addWorkItem, issuedCount } = setUp();

    addWorkItem(input({ kind: "bug", causedBy: "item-gone" }), FROM_SCREEN);

    expect(issuedCount()).toBe(0);
  });
});

describe("createAddWorkItem for an audit proposal", () => {
  test("returns the id of the item that was linked to the proposal", () => {
    const { addWorkItem } = setUp([], [3]);

    const result = addWorkItem(input({ auditProposal: 3 }), FROM_SCREEN);

    expect(result).toEqual({ ok: true, value: { id: "id-1" } });
  });

  test("links the item to the proposal", () => {
    const { addWorkItem, linked } = setUp([], [3]);

    addWorkItem(input({ auditProposal: 3 }), FROM_SCREEN);

    expect(linked.map((link) => link.proposalNumber)).toEqual([3]);
  });

  test("does not add the item through the plain repository when it is linked", () => {
    const { addWorkItem, added } = setUp([], [3]);

    addWorkItem(input({ auditProposal: 3 }), FROM_SCREEN);

    expect(added).toEqual([]);
  });

  test("rejects a proposal that does not exist as an invalid value", () => {
    const { addWorkItem } = setUp([], [3]);

    const result = addWorkItem(input({ auditProposal: 4 }), FROM_SCREEN);

    expect(result).toEqual({
      ok: false,
      errors: [{ field: "auditProposal", code: "invalid_value" }],
    });
  });

  test("does not link an item that breaks a rule", () => {
    const { addWorkItem, linked } = setUp([], [3]);

    addWorkItem(input({ title: "", auditProposal: 3 }), FROM_SCREEN);

    expect(linked).toEqual([]);
  });

  test("refuses the link from the MCP entry", () => {
    const { addWorkItem } = setUp([], [3]);

    const result = addWorkItem(input({ auditProposal: 3 }), { source: "mcp" });

    expect(result).toEqual({
      ok: false,
      errors: [{ field: "auditProposal", code: "locked" }],
    });
  });

  test("does not write the item that the MCP entry tried to link", () => {
    const { addWorkItem, linked } = setUp([], [3]);

    addWorkItem(input({ auditProposal: 3 }), { source: "mcp" });

    expect(linked).toEqual([]);
  });
});
