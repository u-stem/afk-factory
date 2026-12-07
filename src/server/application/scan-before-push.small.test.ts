import { describe, expect, test } from "bun:test";

import type {
  LeakScanInput,
  LeakScanResult,
  LeakTextInput,
} from "@/server/application/ports/leak-scanner";
import { createRunControl, RunStopped } from "@/server/application/run-control";
import {
  scanCommits,
  scanPullRequestText,
} from "@/server/application/scan-before-push";
import {
  type CommitLeakFinding,
  leakFoundDetail,
  prTextLeakDetail,
  type PrTextLeakFinding,
} from "@/server/domain/leak-findings";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

const FROM = "a".repeat(40);
const TO = "b".repeat(40);

const FILE_FINDING: CommitLeakFinding = {
  kind: "file",
  rule: "aws-access-token",
  file: "a.txt",
  line: 3,
  commit: TO,
};

const TEXT_FINDING: PrTextLeakFinding = {
  kind: "pr_text",
  rule: "github-pat",
  field: "body",
  line: 5,
};

// 走査の答えを決め、渡された入力を覚える。`stopDuring` なら、走査の間に止める合図を出す。
function setUp(options: { readonly stopDuring?: boolean } = {}) {
  const control = createRunControl();
  const stop = control.begin("p1");
  const commitInputs: LeakScanInput[] = [];
  const textInputs: LeakTextInput[] = [];
  const answer: {
    commits: LeakScanResult<CommitLeakFinding>;
    text: LeakScanResult<PrTextLeakFinding>;
  } = { commits: { kind: "clean" }, text: { kind: "clean" } };
  const halt = () => {
    if (options.stopDuring === true) control.stop("p1");
  };
  const leaks = {
    scan: async (input: LeakScanInput) => {
      commitInputs.push(input);
      halt();
      return answer.commits;
    },
    scanText: async (input: LeakTextInput) => {
      textInputs.push(input);
      halt();
      return answer.text;
    },
  };
  return { leaks, stop, answer, commitInputs, textInputs };
}

const COMMITS = { fullName: "acme/web", from: FROM, to: TO } as const;
const TEXT = { title: "title", body: "body" } as const;

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("scanCommits", () => {
  test("scans the range with the stop signal of the flow", async () => {
    const { leaks, stop, commitInputs } = setUp();

    await scanCommits(leaks, stop, { ...COMMITS, agentRetry: true });

    expect(commitInputs).toEqual([{ ...COMMITS, signal: stop.signal }]);
  });

  test("returns clean when nothing is found", async () => {
    const { leaks, stop } = setUp();

    expect(
      await scanCommits(leaks, stop, { ...COMMITS, agentRetry: true }),
    ).toEqual({ kind: "clean" });
  });

  test.each([
    [
      true,
      leakFoundDetail([FILE_FINDING], SHORT_SHA_LENGTH, { agentRetry: true }),
    ],
    [
      false,
      leakFoundDetail([FILE_FINDING], SHORT_SHA_LENGTH, { agentRetry: false }),
    ],
  ])(
    "returns the findings as the detail (agentRetry %p)",
    async (agentRetry, detail) => {
      const { leaks, stop, answer } = setUp();
      answer.commits = { kind: "found", findings: [FILE_FINDING] };

      expect(
        await scanCommits(leaks, stop, { ...COMMITS, agentRetry }),
      ).toEqual({ kind: "found", detail });
    },
  );

  test("returns unscanned with the reason when the scan fails", async () => {
    const { leaks, stop, answer } = setUp();
    answer.commits = { kind: "failed", detail: "gitleaks exited with 2" };

    expect(
      await scanCommits(leaks, stop, { ...COMMITS, agentRetry: true }),
    ).toEqual({ kind: "unscanned", detail: "gitleaks exited with 2" });
  });

  test("throws RunStopped instead of a failed scan when stopped during the scan", async () => {
    const { leaks, stop, answer } = setUp({ stopDuring: true });
    answer.commits = { kind: "failed", detail: "aborted" };

    expect(
      await thrown(scanCommits(leaks, stop, { ...COMMITS, agentRetry: true })),
    ).toBeInstanceOf(RunStopped);
  });
});

describe("scanPullRequestText", () => {
  test("scans the title and body with the stop signal of the flow", async () => {
    const { leaks, stop, textInputs } = setUp();

    await scanPullRequestText(leaks, stop, { ...TEXT, agentRetry: true });

    expect(textInputs).toEqual([{ ...TEXT, signal: stop.signal }]);
  });

  test("returns clean when nothing is found", async () => {
    const { leaks, stop } = setUp();

    expect(
      await scanPullRequestText(leaks, stop, { ...TEXT, agentRetry: true }),
    ).toEqual({ kind: "clean" });
  });

  test.each([
    [true, prTextLeakDetail([TEXT_FINDING], { agentRetry: true })],
    [false, prTextLeakDetail([TEXT_FINDING], { agentRetry: false })],
  ])(
    "returns the findings as the detail (agentRetry %p)",
    async (agentRetry, detail) => {
      const { leaks, stop, answer } = setUp();
      answer.text = { kind: "found", findings: [TEXT_FINDING] };

      expect(
        await scanPullRequestText(leaks, stop, { ...TEXT, agentRetry }),
      ).toEqual({ kind: "found", detail });
    },
  );

  test("returns unscanned with the reason when the scan fails", async () => {
    const { leaks, stop, answer } = setUp();
    answer.text = { kind: "failed", detail: "gitleaks timed out" };

    expect(
      await scanPullRequestText(leaks, stop, { ...TEXT, agentRetry: true }),
    ).toEqual({ kind: "unscanned", detail: "gitleaks timed out" });
  });

  test("throws RunStopped instead of a failed scan when stopped during the scan", async () => {
    const { leaks, stop, answer } = setUp({ stopDuring: true });
    answer.text = { kind: "failed", detail: "aborted" };

    expect(
      await thrown(
        scanPullRequestText(leaks, stop, { ...TEXT, agentRetry: true }),
      ),
    ).toBeInstanceOf(RunStopped);
  });
});
