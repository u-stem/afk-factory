import { describe, expect, test } from "bun:test";

import { createAddModelReview } from "@/server/application/add-model-review";
import {
  type AuditItemDestination,
  DEFAULT_FACTORY_SETTINGS,
} from "@/server/domain/factory-settings";
import type { Product } from "@/server/domain/product";
import type { LaunchModels } from "@/server/domain/run-launch";
import type { NewWorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-22T00:00:00.000Z");
const MODEL = "claude-opus-5-6";

const PRODUCT: Product = {
  id: "product-factory",
  name: "Factory",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [{ id: "repo-1", fullName: "acme/factory", githubId: null }],
  extension: null,
  workItemCount: 0,
};

function launchOf(model: string): LaunchModels {
  return { requestedModel: null, model, usedModels: null };
}

type Options = {
  launches?: readonly LaunchModels[];
  reviewed?: readonly string[];
  destination?: AuditItemDestination | null;
  /** 名前が、読んだ後に、先に記録されたか。 */
  taken?: boolean;
  /** 1件を足した後に、サーバーを止めるか。 */
  stopAfterAdd?: boolean;
  stopped?: boolean;
  readError?: Error;
};

// 偽の ports で1回分を組み立て、足したタスクを記録する。
function setUp(options: Options = {}) {
  const added: { item: NewWorkItem; model: string }[] = [];
  const logs: string[] = [];
  const errors: unknown[] = [];
  let stopped = options.stopped === true;
  const run = createAddModelReview({
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        auditItemDestination:
          options.destination === undefined
            ? { productId: PRODUCT.id, repository: "acme/factory" }
            : options.destination,
      }),
    },
    products: { findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined) },
    reviews: {
      listLaunchModels: () => {
        if (options.readError !== undefined) throw options.readError;
        return options.launches ?? [launchOf(MODEL)];
      },
      listReviewed: () => options.reviewed ?? [],
      add: (input) => {
        if (options.taken === true) return false;
        added.push(input);
        if (options.stopAfterAdd === true) stopped = true;
        return true;
      },
    },
    clock: { now: () => NOW },
    idGenerator: { generate: () => `item-${added.length + 1}` },
    isStopped: () => stopped,
    log: (message) => {
      logs.push(message);
    },
    onError: (error) => {
      errors.push(error);
    },
  });
  return { run, added, logs, errors };
}

describe("createAddModelReview", () => {
  test("adds a held item with the source of an improvement at the destination", async () => {
    const { run, added } = setUp();

    await run();

    expect(added).toEqual([
      {
        model: MODEL,
        item: expect.objectContaining({
          kind: "chore",
          status: "on_hold",
          source: "improvement",
          productId: PRODUCT.id,
          repository: "acme/factory",
          title: expect.stringContaining(MODEL),
        }),
      },
    ]);
  });

  test("adds one item for each new model", async () => {
    const { run, added } = setUp({
      launches: [
        launchOf(MODEL),
        launchOf("claude-fable-5-2"),
        launchOf(MODEL),
      ],
    });

    await run();

    expect(added.map(({ model }) => model)).toEqual([
      MODEL,
      "claude-fable-5-2",
    ]);
  });

  test("adds nothing for a model that was reviewed", async () => {
    const { run, added } = setUp({ reviewed: [MODEL] });

    await run();

    expect(added).toEqual([]);
  });

  test.each([
    ["is not chosen", null],
    [
      "is a product that is gone",
      { productId: "x", repository: "acme/factory" },
    ],
    [
      "is a repository that was removed",
      { productId: PRODUCT.id, repository: "acme/gone" },
    ],
  ])("adds nothing while the destination %s", async (_case, destination) => {
    const { run, added } = setUp({ destination });

    await run();

    expect(added).toEqual([]);
  });

  test("logs the model it added", async () => {
    const { run, logs } = setUp();

    await run();

    expect(logs).toEqual([
      `Added an instruction review for the model ${MODEL}`,
    ]);
  });

  test("logs nothing when the name was recorded first by another round", async () => {
    const { run, logs } = setUp({ taken: true });

    await run();

    expect(logs).toEqual([]);
  });

  test("records nothing for a model that breaks the rules of a work item, and goes on", async () => {
    const long = "m".repeat(200);
    const { run, added, logs } = setUp({
      launches: [launchOf(long), launchOf(MODEL)],
    });

    await run();

    expect([added.map(({ model }) => model), logs[0]]).toEqual([
      [MODEL],
      `Skipped the instruction review for the model ${long}: could not place it`,
    ]);
  });

  test("adds nothing when the server is stopped", async () => {
    const { run, added } = setUp({ stopped: true });

    await run();

    expect(added).toEqual([]);
  });

  test("adds no more after the server stops", async () => {
    const { run, added } = setUp({
      launches: [launchOf(MODEL), launchOf("claude-fable-5-2")],
      stopAfterAdd: true,
    });

    await run();

    expect(added).toHaveLength(1);
  });

  test("passes an error to the handler", async () => {
    const failure = new Error("SECRET");
    const { run, errors } = setUp({ readError: failure });

    await run();

    expect(errors).toEqual([failure]);
  });
});
