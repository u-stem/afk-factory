import { describe, expect, test } from "bun:test";

import { writeMockupFile } from "@/server/application/mockup-file";
import {
  createFakeDesignMockups,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import type { DesignMockup } from "@/server/domain/design-mockup";

const NOW = new Date("2026-12-25T09:00:00.000Z");
const BASE = {
  runId: "run-design",
  costUsd: 1,
  activeMs: 1000,
  createdAt: NOW,
};
const DRAWN: DesignMockup = {
  ...BASE,
  outcome: "drawn",
  reason: null,
  html: "<p>After</p>",
  assumptions: [],
  openPoints: [],
};

async function write(
  mockup: DesignMockup,
  options: { readonly from?: string | null; readonly fails?: true } = {},
) {
  const base = fakeContext(NOW);
  const written: string[][] = [];
  const logged: string[] = [];
  const file = await writeMockupFile(
    {
      ...base,
      deps: {
        ...base.deps,
        designMockups: createFakeDesignMockups([mockup]),
        replaceFile: async (path, text) => {
          if (options.fails === true) throw new Error("disk full");
          written.push([path, text]);
        },
        logError: (message) => {
          logged.push(message);
        },
      },
    },
    options.from === null ? undefined : (options.from ?? "run-design"),
  );
  return { file, written, logged };
}

describe("writeMockupFile", () => {
  test("writes the mockup of the design into the folder of the run that reads it", async () => {
    const path = "/data/runs/run-1/mockup.html";

    expect(await write(DRAWN)).toEqual({
      file: path,
      written: [[path, "<p>After</p>"]],
      logged: [],
    });
  });

  test("ends the file with what the mockup assumes, which closes no comment early", async () => {
    const assumptions = ["The box is on the left.", "An arrow --> points."];
    const { written } = await write({ ...DRAWN, assumptions });

    expect(written[0]?.[1]).toBe(
      "<p>After</p>\n<!-- 設計に書いていないので、仮に決めて描いたこと:\n- The box is on the left.\n- An arrow → points.\n-->\n",
    );
  });

  test("drops the old comments that a revised mockup copied, and keeps the screens after them", async () => {
    const { written: first } = await write({ ...DRAWN, assumptions: ["Old."] });
    const copied = first[0]?.[1] ?? "";
    const { written } = await write({ ...DRAWN, html: copied + copied });

    expect(written[0]?.[1]).toBe("<p>After</p><p>After</p>");
  });

  test.each<[string, Parameters<typeof write>]>([
    ["no design", [DRAWN, { from: null }]],
    ["a design without a record", [DRAWN, { from: "run-other" }]],
    [
      "a mockup that could not be made",
      [{ ...BASE, outcome: "failed", reason: "no_mockup" }],
    ],
  ])("writes nothing for %s", async (_name, args) => {
    expect(await write(...args)).toEqual({
      file: undefined,
      written: [],
      logged: [],
    });
  });

  test("goes on without the mockup when it cannot be written", async () => {
    expect(await write(DRAWN, { fails: true })).toEqual({
      file: undefined,
      written: [],
      logged: ["Failed to write the mockup for run run-1:"],
    });
  });
});
