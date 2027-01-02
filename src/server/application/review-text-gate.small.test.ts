import { describe, expect, test } from "bun:test";

import type { LeakTextInput } from "@/server/application/ports/leak-scanner";
import { createReviewTextGate } from "@/server/application/review-text-gate";
import type { ReviewReport } from "@/server/domain/pull-request-review";

const REPORT: ReviewReport = {
  outcome: "reviewed",
  mode: "executing",
  executed: true,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
  headSha: "a".repeat(40),
  summary: "Summary.",
  stopReason: null,
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  findings: [
    {
      label: "imo",
      depth: null,
      aspect: null,
      title: "Reads twice",
      path: "src/a.ts",
      line: 3,
      body: "Body.",
      checked: [],
    },
  ],
};

// 書き換えない準備と、この Mac の名前、走査の結果を決められる関所を作る。
function setUp(
  options: {
    settled?: boolean;
    scan?: "clean" | "found" | "failed";
  } = {},
) {
  const scans: LeakTextInput[] = [];
  const gate = createReviewTextGate({
    markdown: {
      prepare: (text) => ({ text, settled: options.settled ?? true }),
    },
    local: {
      folders: [{ path: "/Users/someone", placeholder: "~" }],
      people: [],
      userName: "someone",
    },
    leaks: {
      scanText: async (input) => {
        scans.push(input);
        const kind = options.scan ?? "clean";
        if (kind === "found") return { kind, findings: [] };
        if (kind === "failed") return { kind, detail: "boom" };
        return { kind };
      },
    },
  });
  return { gate, scans };
}

describe("createReviewTextGate", () => {
  test("holds a review that tells this Mac in what was checked", async () => {
    const { gate } = setUp();
    const rendered = gate.render({
      ...REPORT,
      checked: ["Ran the tests in /Users/someone/work"],
    });

    expect(await gate.gate(rendered, "memo")).toBe("local_path");
  });

  test("leaves the path of an image of a run out of a finding", () => {
    const { gate } = setUp();
    const findings = REPORT.findings.map((finding) => ({
      ...finding,
      path: "/data/runs/01a2afe9-8f04-760a-bf67-019af4430f31/images/image-1.png",
    }));

    expect(JSON.stringify(gate.render({ ...REPORT, findings }))).not.toContain(
      "image-1",
    );
  });

  test("scans what was checked of a finding for leaks", async () => {
    const { gate, scans } = setUp();
    const findings = REPORT.findings.map((finding) => ({
      ...finding,
      checked: ["Broke the parser."],
    }));

    await gate.gate(gate.render({ ...REPORT, findings }), "memo");

    expect(scans[0]?.body).toContain("Broke the parser.");
  });

  test("scans what was checked for leaks", async () => {
    const { gate, scans } = setUp();

    await gate.gate(
      gate.render({ ...REPORT, checked: ["Ran the parser."] }),
      "memo",
    );

    expect(scans[0]?.body).toContain("Ran the parser.");
  });

  test("passes a clean report", async () => {
    const { gate } = setUp();

    expect(await gate.gate(gate.render(REPORT), "run-1")).toBeUndefined();
  });

  test("stops a text that did not settle", async () => {
    const { gate } = setUp({ settled: false });

    expect(await gate.gate(gate.render(REPORT), "run-1")).toBe("mention_found");
  });

  test("stops a rendered text that shows a name of this Mac", async () => {
    const { gate } = setUp();
    const report = {
      ...REPORT,
      summary: "See /Users/someone/work/a.ts",
    };

    expect(await gate.gate(gate.render(report), "run-1")).toBe("local_path");
  });

  test("stops a secret that the scan found", async () => {
    const { gate } = setUp({ scan: "found" });

    expect(await gate.gate(gate.render(REPORT), "run-1")).toBe("leak_found");
  });

  test("tells that the scan could not finish", async () => {
    const { gate } = setUp({ scan: "failed" });

    expect(await gate.gate(gate.render(REPORT), "run-1")).toBe(
      "leak_scan_failed",
    );
  });

  test("does not scan again a text that passed", async () => {
    const { gate, scans } = setUp();
    const rendered = gate.render(REPORT);
    await gate.gate(rendered, "run-1");

    await gate.gate(rendered, "run-1");

    expect(scans).toHaveLength(1);
  });

  describe("the raw texts that are handed off", () => {
    test("scans the raw title and body too", async () => {
      const { gate, scans } = setUp();

      await gate.gate(gate.render(REPORT), "run-1", ["Raw title", "Raw body"]);

      expect(scans[0]?.body).toContain("Raw body");
    });

    test("stops a secret that only the raw text holds", async () => {
      const gate = createReviewTextGate({
        markdown: { prepare: (text) => ({ text, settled: true }) },
        local: { folders: [], people: [], userName: "" },
        leaks: {
          scanText: async (input) =>
            input.body.includes("RAW-SECRET")
              ? { kind: "found", findings: [] }
              : { kind: "clean" },
        },
      });

      expect(
        await gate.gate(gate.render(REPORT), "run-1", ["RAW-SECRET"]),
      ).toBe("leak_found");
    });

    test("stops a name of this Mac that only the raw text holds", async () => {
      const { gate } = setUp();

      expect(
        await gate.gate(gate.render(REPORT), "run-1", [
          "Open /Users/someone/work/a.ts",
        ]),
      ).toBe("local_path");
    });
  });
});
