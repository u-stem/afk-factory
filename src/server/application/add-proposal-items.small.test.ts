import { describe, expect, test } from "bun:test";

import { createAddProposalItems } from "@/server/application/add-proposal-items";
import type { AuditProposalLinkStore } from "@/server/application/ports/audit-proposal-link-store";
import type {
  AuditProposalSource,
  AuditSightingPlace,
} from "@/server/domain/audit-proposal";
import {
  type AuditItemDestination,
  DEFAULT_FACTORY_SETTINGS,
} from "@/server/domain/factory-settings";
import type { Product } from "@/server/domain/product";

const NOW = new Date("2026-12-10T00:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "Factory",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [
    { id: "repository-a", fullName: "acme/factory", githubId: null },
  ],
  extension: { fullName: "acme/ext", githubId: "node-ext" },
  workItemCount: 0,
};

const DESTINATION: AuditItemDestination = {
  productId: "product-a",
  repository: "acme/factory",
};

const place = (
  overrides: Partial<AuditSightingPlace> = {},
): AuditSightingPlace => ({
  workItemId: "audit-a",
  workItemNumber: 41,
  pullRequest: "acme/web#7",
  startedAt: NOW,
  findingIndex: 0,
  severity: "moderate",
  at: NOW,
  ...overrides,
});

const TWICE = [place(), place({ workItemId: "audit-b", workItemNumber: 42 })];

const source = (
  overrides: Partial<AuditProposalSource> = {},
): AuditProposalSource => ({
  number: 3,
  title: "レビューに差分を渡す",
  stage: "レビュー",
  treatment: "open",
  workItem: null,
  sightings: TWICE,
  ...overrides,
});

function setUp(
  input: {
    readonly sources?: readonly AuditProposalSource[];
    readonly destination?: AuditItemDestination | null;
    /** プロダクトを引ける回数。超えると、消えたものとして答える。 */
    readonly productReads?: number;
  } = {},
) {
  const {
    sources = [source()],
    destination = DESTINATION,
    productReads = Number.POSITIVE_INFINITY,
  } = input;
  const added: Parameters<AuditProposalLinkStore["addWorkItem"]>[0][] = [];
  const calls: string[] = [];
  const logs: string[] = [];
  let reads = 0;
  const run = createAddProposalItems({
    proposals: {
      sources: () => sources,
      fixes: () => [{ workItemNumber: 12, pullRequest: "acme/factory#5" }],
      findingTexts: (refs) =>
        refs.map(({ workItemId }) => ({
          title: `【中】${workItemId}`,
          body: "本文",
        })),
    },
    links: { addWorkItem: (entry) => void added.push(entry) },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        auditItemDestination: destination,
      }),
    },
    products: {
      findById: (id) => {
        reads += 1;
        return id === PRODUCT.id && reads <= productReads ? PRODUCT : undefined;
      },
    },
    clock: { now: () => NOW },
    idGenerator: { generate: () => "new-item" },
    onItemsAdded: () => void calls.push("added"),
    log: (message) => void logs.push(message),
  });
  run();
  return { added, calls, logs };
}

describe("createAddProposalItems", () => {
  test("adds a task in the destination for a proposal that two audits raised", () => {
    expect(setUp().added).toEqual([
      {
        proposalNumber: 3,
        item: expect.objectContaining({
          title: "レビューに差分を渡す",
          description: expect.stringContaining("監査の提案 #3 に対応します。"),
          kind: "chore",
          productId: "product-a",
          repository: "acme/factory",
          source: "audit_proposal",
          status: "todo",
        }),
      },
    ]);
  });

  test("quotes the findings that raised it, the larger audit first", () => {
    expect(setUp().added[0]?.item.description).toMatch(
      /> 【中】audit-b[\s\S]*> 【中】audit-a/u,
    );
  });

  test("tells the earlier tasks of the proposal", () => {
    expect(setUp().added[0]?.item.description).toContain(
      "- 前の対応: AFK-12（acme/factory#5）",
    );
  });

  test("passes over the proposals that need no task", () => {
    expect(
      setUp({
        sources: [
          source({ number: 1, sightings: [place()] }),
          source({ number: 2 }),
          source({ number: 4, treatment: "dismissed" }),
        ],
      }).added.map(({ proposalNumber }) => proposalNumber),
    ).toEqual([2]);
  });

  test("hurries the start once for all the tasks that it added", () => {
    expect(setUp({ sources: [source(), source({ number: 4 })] }).calls).toEqual(
      ["added"],
    );
  });

  test("hurries nothing when it added no task", () => {
    expect(setUp({ sources: [] }).calls).toEqual([]);
  });

  test.each<[string, AuditItemDestination | null]>([
    ["no destination is set", null],
    ["the product is gone", { ...DESTINATION, productId: "product-gone" }],
    ["the repository left the product", { ...DESTINATION, repository: "a/b" }],
    [
      "the destination is the extension repository",
      { ...DESTINATION, repository: "acme/ext" },
    ],
  ])("adds nothing when %s", (_case, destination) => {
    expect(setUp({ destination }).added).toEqual([]);
  });

  test("logs the proposal whose task breaks the rules of tasks", () => {
    expect(setUp({ productReads: 1 }).logs).toEqual([
      "Added no work item for the audit proposal 3",
    ]);
  });

  test("hurries nothing when the only task broke the rules", () => {
    expect(setUp({ productReads: 1 }).calls).toEqual([]);
  });
});
