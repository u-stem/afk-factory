import { describe, expect, test } from "bun:test";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import { RunStopped } from "@/server/application/run-control";
import {
  fakeContext,
  HEAD,
  NO_GIT,
  START,
} from "@/server/application/run-work-item-context.test-support";
import {
  collectCombinedChanges,
  type MissingChangeReason,
  patchFilesOf,
  recordChildArrival,
} from "@/server/application/run-work-item-siblings";
import { createFakeSplitChild } from "@/server/application/split-parent.test-support";
import type { SplitSibling } from "@/server/domain/work-item-split";

const NOW = new Date("2026-12-24T09:00:00.000Z");
const DIFF =
  "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-const isReady = 0;\n+const isReady = 1;\n";

const ARRIVED: SplitSibling = {
  order: 1,
  title: "Add the box",
  status: "in_review",
  deleted: false,
  arrival: { baseSha: "b".repeat(40), headSha: "c".repeat(40) },
};

function setUp(
  options: {
    readonly siblings?: readonly SplitSibling[];
    readonly git?: Partial<GitWorkspace>;
    readonly stopped?: boolean;
    readonly parentGone?: boolean;
    readonly impactGone?: boolean;
  } = {},
) {
  const logged: string[] = [];
  const written: string[][] = [];
  const siblings = options.siblings ?? [ARRIVED];
  const child = createFakeSplitChild({
    run: fakeContext(NOW).run,
    siblings,
    impactGone: options.impactGone === true,
  });
  const context = fakeContext(NOW, {
    stop: {
      ...fakeContext(NOW).stop,
      check: () => {
        if (options.stopped === true) throw new RunStopped();
      },
    },
    deps: {
      ...child.deps,
      ...(options.parentGone === true
        ? { splits: { ...child.deps.splits, findByParent: () => undefined } }
        : {}),
      git: {
        ...NO_GIT,
        writeTextDiff: async (_repository, from, to, file) => {
          written.push([from, to, file]);
          return DIFF;
        },
        nameUses: async (_repository, commit, names) =>
          names.map((name) => ({ name, path: `src/${commit}.ts`, line: 7 })),
        ...options.git,
      },
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
    },
  });
  return {
    arrivals: child.arrivals,
    logged,
    written,
    arrive: () => recordChildArrival(context, HEAD),
    collect: () => collectCombinedChanges(context, siblings, HEAD),
  };
}

describe("recordChildArrival", () => {
  test("records the range of the change, and reads the other children", () => {
    const { arrive, arrivals } = setUp();

    expect([arrive(), arrivals]).toEqual([
      [ARRIVED],
      [{ baseSha: START, headSha: HEAD }],
    ]);
  });

  test("reads nothing for an item that is no child", () => {
    expect(recordChildArrival(fakeContext(NOW), HEAD)).toEqual([]);
  });
});

describe("collectCombinedChanges", () => {
  test("writes the change of each other child to a file of the run", async () => {
    const { collect, written } = setUp();

    const combined = await collect();

    const file = "/data/runs/run-1/sibling-1.patch";
    expect([combined?.siblings, written, patchFilesOf(combined)]).toEqual([
      [
        {
          order: 1,
          title: "Add the box",
          file,
          lines: 5,
          hiddenCharacters: 0,
        },
      ],
      [["b".repeat(40), "c".repeat(40), file]],
      [file],
    ]);
  });

  test("counts the hidden characters of the change of another child", async () => {
    const { collect } = setUp({
      git: { writeTextDiff: async () => `${DIFF}+a\u200b\u200b\n` },
    });

    expect((await collect())?.siblings).toMatchObject([
      { hiddenCharacters: 2 },
    ]);
  });

  test("has the impact of the design of the parent, and the uses of the names the others changed", async () => {
    const combined = await setUp().collect();

    expect([combined?.impact, combined?.nameUses?.names]).toEqual([
      "The feed uses the same list.",
      [
        {
          name: "isReady",
          places: [{ path: `src/${HEAD}.ts`, line: 7 }],
          more: 0,
        },
      ],
    ]);
  });

  test("has every criterion of the parent with the child that takes it", async () => {
    expect((await setUp().collect())?.criteria).toEqual([
      { text: "The box is above the list", order: 1 },
      { text: "The list narrows", order: 2 },
    ]);
  });

  test.each([
    ["cannot be read", { parentGone: true }],
    ["was written before the impact", { impactGone: true }],
  ])(
    "leaves the impact empty when the design of the parent %s",
    async (_case, options) => {
      expect((await setUp(options).collect())?.impact).toBe("");
    },
  );

  test("collects nothing while another child has not arrived", async () => {
    const { collect, written } = setUp({
      siblings: [
        ARRIVED,
        { ...ARRIVED, order: 3, status: "running", arrival: null },
      ],
    });

    expect([await collect(), written]).toEqual([null, []]);
  });

  test.each<[MissingChangeReason, Partial<SplitSibling>]>([
    ["deleted", { deleted: true }],
    ["canceled", { status: "canceled" }],
    ["unrecorded", { status: "done", arrival: null }],
  ])("tells that the change is missing (%s)", async (missing, sibling) => {
    const combined = await setUp({
      siblings: [{ ...ARRIVED, ...sibling }],
    }).collect();

    expect([combined?.siblings, patchFilesOf(combined)]).toEqual([
      [{ order: 1, title: "Add the box", missing }],
      [],
    ]);
  });

  test("goes on without a change that cannot be read, and logs it", async () => {
    const { collect, logged } = setUp({
      git: {
        writeTextDiff: async () => {
          throw new Error("bad object");
        },
      },
    });

    expect([(await collect())?.siblings, logged]).toEqual([
      [{ order: 1, title: "Add the box", missing: "unreadable" }],
      ["Failed to read the change of child 1 for run run-1: Error: bad object"],
    ]);
  });

  test("lets a stop through", async () => {
    const { collect } = setUp({ stopped: true });

    expect(
      await collect().then(
        () => "finished",
        (error: unknown) => error instanceof RunStopped,
      ),
    ).toBe(true);
  });
});

describe("patchFilesOf", () => {
  test("has no file for a child that is not the last", () => {
    expect(patchFilesOf(null)).toEqual([]);
  });
});
