import { describe, expect, test } from "bun:test";

import type { AcceptWithWorkItemResult } from "@/server/application/ports/audit-proposal-link-store";
import { createSetAuditProposalTreatment } from "@/server/application/set-audit-proposal-treatment";
import type {
  AuditProposalLink,
  AuditProposalTreatment,
} from "@/server/domain/audit-proposal";
import {
  type AuditItemDestination,
  DEFAULT_FACTORY_SETTINGS,
} from "@/server/domain/factory-settings";
import type { Product } from "@/server/domain/product";
import type { NewWorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-01T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [
    { id: "repository-api", fullName: "acme/api", githubId: null },
  ],
  extension: { fullName: "acme/ext", githubId: "node-ext" },
  workItemCount: 0,
};

const DESTINATION: AuditItemDestination = {
  productId: "product-a",
  repository: "acme/api",
};

const FROM_SCREEN = { source: "ui" } as const;

const IN_PROGRESS: AuditProposalLink = {
  proposalNumber: 3,
  workItem: { id: "item-90", number: 90, status: "running", finishedAt: null },
  seenAt: [NOW],
};

type Draft = ReturnType<
  Parameters<typeof createSetAuditProposalTreatment>[0]["draft"]
>;

function setUp(
  options: {
    exists?: boolean;
    destination?: AuditItemDestination | null;
    link?: AuditProposalLink;
    transaction?: AcceptWithWorkItemResult;
    draft?: Draft;
  } = {},
) {
  const writes: {
    number: number;
    treatment: AuditProposalTreatment;
  }[] = [];
  const accepted: { item: NewWorkItem; proposalNumber: number }[] = [];
  const drafted: number[] = [];
  let issued = 0;
  let hurried = 0;
  const set = createSetAuditProposalTreatment({
    proposals: {
      link: () => options.link,
      setTreatment: (input) => {
        writes.push(input);
        return options.exists !== false;
      },
    },
    links: {
      acceptWithWorkItem: (input) => {
        accepted.push(input);
        return options.transaction ?? { kind: "created", number: 94 };
      },
    },
    draft: (number) => {
      drafted.push(number);
      return (
        options.draft ?? {
          ok: true,
          value: { title: "Fix the prompt", description: "## 目的" },
        }
      );
    },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        auditItemDestination:
          options.destination === undefined ? DESTINATION : options.destination,
      }),
    },
    products: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
    },
    clock: { now: () => NOW },
    idGenerator: {
      generate: () => {
        issued += 1;
        return `id-${issued}`;
      },
    },
    onJudgementWaiting: () => {
      hurried += 1;
    },
  });
  return {
    set,
    writes,
    accepted,
    drafted,
    issuedCount: () => issued,
    hurriedCount: () => hurried,
  };
}

describe("createSetAuditProposalTreatment", () => {
  test("writes the number and the treatment", () => {
    const { set, writes } = setUp({ destination: null });

    set(3, "accepted", FROM_SCREEN);

    expect(writes).toEqual([{ number: 3, treatment: "accepted" }]);
  });

  test("succeeds for a proposal that exists", () => {
    const { set } = setUp();

    expect(set(3, "dismissed", FROM_SCREEN)).toEqual({
      ok: true,
      workItem: undefined,
    });
  });

  test("answers not_found for a proposal that does not exist", () => {
    const { set } = setUp({ exists: false });

    expect(set(9, "open", FROM_SCREEN)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each(["open", "dismissed"] as const)(
    "does not make an item when the treatment is %s",
    (treatment) => {
      const { set, accepted } = setUp();

      set(3, treatment, FROM_SCREEN);

      expect(accepted).toEqual([]);
    },
  );

  test("makes the item in one transaction when accepting with a destination", () => {
    const { set, accepted } = setUp();

    set(3, "accepted", FROM_SCREEN);

    expect(accepted).toHaveLength(1);
  });

  test("asks to judge the pattern soon when it makes the item", () => {
    const { set, hurriedCount } = setUp();

    set(3, "accepted", FROM_SCREEN);

    expect(hurriedCount()).toBe(1);
  });

  test("does not ask to judge the pattern when no item was made", () => {
    const { set, hurriedCount } = setUp({
      transaction: { kind: "already_linked" },
    });

    set(3, "accepted", FROM_SCREEN);

    expect(hurriedCount()).toBe(0);
  });

  test("does not set the treatment by itself when it makes the item", () => {
    const { set, writes } = setUp();

    set(3, "accepted", FROM_SCREEN);

    expect(writes).toEqual([]);
  });

  test("returns the made item", () => {
    const { set } = setUp();

    expect(set(3, "accepted", FROM_SCREEN)).toEqual({
      ok: true,
      workItem: { id: "id-1", number: 94 },
    });
  });

  test("links the item to the proposal that was accepted", () => {
    const { set, accepted } = setUp();

    set(3, "accepted", FROM_SCREEN);

    expect(accepted[0]?.proposalNumber).toBe(3);
  });

  test("builds the item from the draft, the destination, kind chore and the status todo", () => {
    const { set, accepted } = setUp();

    set(3, "accepted", FROM_SCREEN);

    expect(accepted[0]?.item).toMatchObject({
      title: "Fix the prompt",
      description: "## 目的",
      kind: "chore",
      status: "todo",
      productId: "product-a",
      repository: "acme/api",
    });
  });

  test("takes the source of the item from the entry", () => {
    const { set, accepted } = setUp();

    set(3, "accepted", { source: "cli" });

    expect(accepted[0]?.item.source).toBe("cli");
  });

  test("sets the treatment only when no destination is set", () => {
    const { set, accepted } = setUp({ destination: null });

    set(3, "accepted", FROM_SCREEN);

    expect(accepted).toEqual([]);
  });

  test("returns no item when no destination is set", () => {
    const { set } = setUp({ destination: null });

    expect(set(3, "accepted", FROM_SCREEN)).toEqual({
      ok: true,
      workItem: undefined,
    });
  });

  test("treats a deleted product as no destination", () => {
    const { set, writes } = setUp({
      destination: { productId: "product-gone", repository: "acme/api" },
    });

    set(3, "accepted", FROM_SCREEN);

    expect(writes).toEqual([{ number: 3, treatment: "accepted" }]);
  });

  test("treats an unregistered repository as no destination", () => {
    const { set, accepted } = setUp({
      destination: { productId: "product-a", repository: "acme/gone" },
    });

    set(3, "accepted", FROM_SCREEN);

    expect(accepted).toEqual([]);
  });

  test("treats the extension repository as no destination", () => {
    const { set, accepted } = setUp({
      destination: { productId: "product-a", repository: "acme/ext" },
    });

    set(3, "accepted", FROM_SCREEN);

    expect(accepted).toEqual([]);
  });

  test("sets the treatment only when a live item is already linked", () => {
    const { set, writes } = setUp({ link: IN_PROGRESS });

    set(3, "accepted", FROM_SCREEN);

    expect(writes).toEqual([{ number: 3, treatment: "accepted" }]);
  });

  test("does not read the draft when a live item is already linked", () => {
    const { set, drafted } = setUp({ link: IN_PROGRESS });

    set(3, "accepted", FROM_SCREEN);

    expect(drafted).toEqual([]);
  });

  test("does not use an id when a live item is already linked", () => {
    const { set, issuedCount } = setUp({ link: IN_PROGRESS });

    set(3, "accepted", FROM_SCREEN);

    expect(issuedCount()).toBe(0);
  });

  test("makes an item again when the proposal came after the linked item was done", () => {
    const { set, accepted } = setUp({
      link: {
        ...IN_PROGRESS,
        workItem: {
          ...IN_PROGRESS.workItem,
          status: "done",
          finishedAt: new Date(NOW.getTime() - 1),
        },
      },
    });

    set(3, "accepted", FROM_SCREEN);

    expect(accepted).toHaveLength(1);
  });

  test("returns no item when the transaction finds a live item that appeared meanwhile", () => {
    const { set } = setUp({ transaction: { kind: "already_linked" } });

    expect(set(3, "accepted", FROM_SCREEN)).toEqual({
      ok: true,
      workItem: undefined,
    });
  });

  test("answers not_found when the transaction finds no proposal", () => {
    const { set } = setUp({ transaction: { kind: "not_found" } });

    expect(set(3, "accepted", FROM_SCREEN)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("answers not_found when the draft finds no proposal", () => {
    const { set } = setUp({ draft: { ok: false, reason: "not_found" } });

    expect(set(9, "accepted", FROM_SCREEN)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("answers invalid with the reasons when the draft breaks a rule of work items", () => {
    const { set } = setUp({
      draft: { ok: true, value: { title: "  ", description: "" } },
    });

    expect(set(3, "accepted", FROM_SCREEN)).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "title", code: "required" }],
    });
  });

  test("changes nothing when the draft breaks a rule of work items", () => {
    const { set, writes, accepted } = setUp({
      draft: { ok: true, value: { title: "  ", description: "" } },
    });

    set(3, "accepted", FROM_SCREEN);

    expect([writes, accepted]).toEqual([[], []]);
  });
});
