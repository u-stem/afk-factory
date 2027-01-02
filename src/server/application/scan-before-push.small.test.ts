import { describe, expect, test } from "bun:test";

import type {
  LeakScanInput,
  LeakScanResult,
  LeakTextInput,
} from "@/server/application/ports/leak-scanner";
import { createRunControl, RunStopped } from "@/server/application/run-control";
import {
  scanCommits,
  scanMergeCommit,
  scanProseSources,
  scanPullRequestText,
} from "@/server/application/scan-before-push";
import {
  type CommitLeakFinding,
  leakFoundDetail,
  mergeCommitLeakDetail,
  prSourceLeakDetail,
  prTextLeakDetail,
  type PrTextLeakFinding,
} from "@/server/domain/leak-findings";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

const FROM = "a".repeat(40);
const TO = "b".repeat(40);
const IGNORE_FROM = "c".repeat(40);

const FILE_FINDING: CommitLeakFinding = {
  kind: "file",
  rule: "aws-access-token",
  file: "a.txt",
  line: 3,
  commit: TO,
  fingerprint: "e".repeat(64),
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

const COMMITS = {
  fullName: "acme/web",
  from: FROM,
  ignoreFrom: IGNORE_FROM,
  to: TO,
} as const;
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

    await scanCommits(leaks, stop, COMMITS);

    expect(commitInputs).toEqual([{ ...COMMITS, signal: stop.signal }]);
  });

  test("returns clean when nothing is found", async () => {
    const { leaks, stop } = setUp();

    expect(await scanCommits(leaks, stop, COMMITS)).toEqual({ kind: "clean" });
  });

  test("returns the findings as the detail", async () => {
    const { leaks, stop, answer } = setUp();
    answer.commits = { kind: "found", findings: [FILE_FINDING] };

    expect(await scanCommits(leaks, stop, COMMITS)).toEqual({
      kind: "found",
      detail: leakFoundDetail([FILE_FINDING], SHORT_SHA_LENGTH),
    });
  });

  test("returns unscanned with the reason when the scan fails", async () => {
    const { leaks, stop, answer } = setUp();
    answer.commits = { kind: "failed", detail: "betterleaks exited with 2" };

    expect(await scanCommits(leaks, stop, COMMITS)).toEqual({
      kind: "unscanned",
      detail: "betterleaks exited with 2",
    });
  });

  test("throws RunStopped instead of a failed scan when stopped during the scan", async () => {
    const { leaks, stop, answer } = setUp({ stopDuring: true });
    answer.commits = { kind: "failed", detail: "aborted" };

    expect(await thrown(scanCommits(leaks, stop, COMMITS))).toBeInstanceOf(
      RunStopped,
    );
  });
});

describe("scanProseSources", () => {
  test("scans the sources in one text, a blank line apart", async () => {
    const { leaks, stop, textInputs } = setUp();

    await scanProseSources(leaks, stop, ["a", "b"]);

    expect(textInputs).toEqual([
      { title: "", body: "a\n\nb", signal: stop.signal },
    ]);
  });

  test("scans nothing when there are no sources", async () => {
    const { leaks, stop, textInputs } = setUp();

    await scanProseSources(leaks, stop, []);

    expect(textInputs).toEqual([]);
  });

  test("returns the findings without the line, which is not a line of the body", async () => {
    const { leaks, stop, answer } = setUp();
    answer.text = { kind: "found", findings: [TEXT_FINDING] };

    expect(await scanProseSources(leaks, stop, ["a"])).toEqual({
      kind: "found",
      detail: prSourceLeakDetail([TEXT_FINDING]),
    });
  });

  test("returns unscanned with the reason when the scan fails", async () => {
    const { leaks, stop, answer } = setUp();
    answer.text = { kind: "failed", detail: "betterleaks timed out" };

    expect(await scanProseSources(leaks, stop, ["a"])).toEqual({
      kind: "unscanned",
      detail: "betterleaks timed out",
    });
  });

  test("throws RunStopped instead of a failed scan when stopped during the scan", async () => {
    const { leaks, stop, answer } = setUp({ stopDuring: true });
    answer.text = { kind: "failed", detail: "aborted" };

    expect(await thrown(scanProseSources(leaks, stop, ["a"]))).toBeInstanceOf(
      RunStopped,
    );
  });
});

describe("scanPullRequestText", () => {
  test("scans the title and body with the stop signal of the flow", async () => {
    const { leaks, stop, textInputs } = setUp();

    await scanPullRequestText(leaks, stop, TEXT);

    expect(textInputs).toEqual([{ ...TEXT, signal: stop.signal }]);
  });

  test("returns clean when nothing is found", async () => {
    const { leaks, stop } = setUp();

    expect(await scanPullRequestText(leaks, stop, TEXT)).toEqual({
      kind: "clean",
    });
  });

  test("returns the findings as the detail", async () => {
    const { leaks, stop, answer } = setUp();
    answer.text = { kind: "found", findings: [TEXT_FINDING] };

    expect(await scanPullRequestText(leaks, stop, TEXT)).toEqual({
      kind: "found",
      detail: prTextLeakDetail([TEXT_FINDING]),
    });
  });

  test("returns unscanned with the reason when the scan fails", async () => {
    const { leaks, stop, answer } = setUp();
    answer.text = { kind: "failed", detail: "betterleaks timed out" };

    expect(await scanPullRequestText(leaks, stop, TEXT)).toEqual({
      kind: "unscanned",
      detail: "betterleaks timed out",
    });
  });

  test("throws RunStopped instead of a failed scan when stopped during the scan", async () => {
    const { leaks, stop, answer } = setUp({ stopDuring: true });
    answer.text = { kind: "failed", detail: "aborted" };

    expect(await thrown(scanPullRequestText(leaks, stop, TEXT))).toBeInstanceOf(
      RunStopped,
    );
  });
});

describe("scanMergeCommit", () => {
  const OBJECT = [
    "tree abc",
    "author Ann <ann@example.com> 0 +0000",
    "committer Ann <ann@example.com> 0 +0000",
    "",
    "Merge",
  ].join("\n");

  test("scans the whole raw object as text with the stop signal of the flow", async () => {
    const { leaks, stop, textInputs } = setUp();

    await scanMergeCommit(leaks, stop, OBJECT);

    expect(textInputs.map((input) => input.signal)).toEqual([stop.signal]);
  });

  test("scans the raw object first in the text", async () => {
    const { leaks, stop, textInputs } = setUp();

    await scanMergeCommit(leaks, stop, OBJECT);

    expect(textInputs[0]?.body.startsWith(`${OBJECT}\n`)).toBe(true);
  });

  test("adds the name, the local part and the domain on their own lines", async () => {
    const { leaks, stop, textInputs } = setUp();

    await scanMergeCommit(leaks, stop, OBJECT);

    expect(textInputs[0]?.body.slice(OBJECT.length + 1)).toBe(
      "Ann\nann\nexample.com",
    );
  });

  test("scans the parts as read from the headers of the object", async () => {
    const { leaks, stop, textInputs } = setUp();
    const object = OBJECT.replaceAll("ann@example.com", "x@host.test");

    await scanMergeCommit(leaks, stop, object);

    expect(textInputs[0]?.body.endsWith("\nAnn\nx\nhost.test")).toBe(true);
  });

  test("leaves the title empty", async () => {
    const { leaks, stop, textInputs } = setUp();

    await scanMergeCommit(leaks, stop, OBJECT);

    expect(textInputs[0]?.title).toBe("");
  });

  test("returns unscanned without scanning when the headers cannot be read", async () => {
    const { leaks, stop, textInputs } = setUp();

    const verdict = await scanMergeCommit(leaks, stop, "tree abc\n\nMerge");

    expect({ verdict, scans: textInputs.length }).toEqual({
      verdict: {
        kind: "unscanned",
        detail:
          "could not read the author and the committer from the merge commit",
      },
      scans: 0,
    });
  });

  test("returns clean when nothing is found", async () => {
    const { leaks, stop } = setUp();

    expect(await scanMergeCommit(leaks, stop, OBJECT)).toEqual({
      kind: "clean",
    });
  });

  test("returns the findings as the detail of the merge commit", async () => {
    const { leaks, stop, answer } = setUp();
    answer.text = { kind: "found", findings: [TEXT_FINDING] };

    expect(await scanMergeCommit(leaks, stop, OBJECT)).toEqual({
      kind: "found",
      detail: mergeCommitLeakDetail([TEXT_FINDING]),
    });
  });

  test("returns unscanned with the reason when the scan fails", async () => {
    const { leaks, stop, answer } = setUp();
    answer.text = { kind: "failed", detail: "betterleaks timed out" };

    expect(await scanMergeCommit(leaks, stop, OBJECT)).toEqual({
      kind: "unscanned",
      detail: "betterleaks timed out",
    });
  });

  test("throws RunStopped instead of a failed scan when stopped during the scan", async () => {
    const { leaks, stop, answer } = setUp({ stopDuring: true });
    answer.text = { kind: "failed", detail: "aborted" };

    expect(await thrown(scanMergeCommit(leaks, stop, OBJECT))).toBeInstanceOf(
      RunStopped,
    );
  });
});
