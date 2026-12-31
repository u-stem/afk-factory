import { describe, expect, test } from "bun:test";

import { expectForAll } from "@tools/test-support/property.test-support";
import { array, boolean, integer, record } from "fast-check";

import {
  allotLogLengths,
  CI_JOB_LOG_LINE_MAX,
  CI_JOB_LOG_MAX,
  CI_JOB_LOG_MIN,
  CI_JOB_LOGS_TOTAL_MAX,
  type CiJobStep,
  failedStepLog,
  laterJobs,
  logLength,
  pickLogLines,
} from "@/server/domain/ci-job-log";
import type { CheckJob } from "@/server/domain/commit-checks";

function at(second: number): Date {
  return new Date(Date.UTC(2026, 11, 9, 0, 0, second));
}

// 時刻の付いたログの行。
function line(second: number, text: string): string {
  return `${at(second).toISOString().replace("Z", "1234Z")} ${text}`;
}

function step(
  name: string,
  conclusion: string | null,
  from: number | null,
  to: number | null,
): CiJobStep {
  return {
    name,
    conclusion,
    startedAt: from === null ? null : at(from),
    completedAt: to === null ? null : at(to),
  };
}

const EXIT = "##[error]Process completed with exit code 1.";

describe("failedStepLog", () => {
  const LOG = [
    line(1, "installing"),
    line(5, "running the tests"),
    line(9, EXIT),
    line(9, "cleaning up"),
    line(12, "Post job cleanup."),
  ].join("\n");

  test("keeps only the lines of the failed step, up to its exit line", () => {
    expect(
      failedStepLog(LOG, [
        step("Install", "success", 0, 2),
        step("Test", "failure", 5, 9),
        step("Clean", "success", 9, 12),
      ]),
    ).toEqual({
      steps: ["Test"],
      lines: ["running the tests", EXIT],
      clipped: false,
    });
  });

  test("keeps the lines up to the end of the step when the runner wrote no exit line", () => {
    const log = [line(5, "a"), line(6, "b"), line(8, "c")].join("\n");

    expect(failedStepLog(log, [step("Test", "timed_out", 5, 6)]).lines).toEqual(
      ["a", "b"],
    );
  });

  test("does not stop at the exit line of the step before, in the same second", () => {
    const log = [line(5, EXIT), line(5, "tests"), line(9, EXIT)].join("\n");

    expect(failedStepLog(log, [step("Test", "failure", 5, 9)]).lines).toEqual([
      EXIT,
      "tests",
      EXIT,
    ]);
  });

  test.each([
    ["in the second it starts", 5, 6],
    ["in the only second it ran", 5, 5],
  ])(
    "keeps the step without an exit line when the step before wrote one %s",
    (_case, from, to) => {
      const log = [line(5, EXIT), line(5, "tests"), line(to, "broken")];

      expect(
        failedStepLog(log.join("\n"), [step("Test", "failure", from, to)])
          .lines,
      ).toEqual([EXIT, "tests", "broken"]);
    },
  );

  test("keeps what the step wrote after an exit line in the middle of it", () => {
    const log = [line(5, "a"), line(7, EXIT), line(9, "broken")].join("\n");

    expect(failedStepLog(log, [step("Test", "failure", 5, 9)]).lines).toEqual([
      "a",
      EXIT,
      "broken",
    ]);
  });

  test("keeps the lines of every failed step in the order of the log", () => {
    const log = [line(1, "a"), line(3, "b"), line(5, "c")].join("\n");

    expect(
      failedStepLog(log, [
        step("A", "failure", 1, 1),
        step("B", "success", 3, 3),
        step("C", "cancelled", 5, 5),
      ]),
    ).toEqual({ steps: ["A", "C"], lines: ["a", "c"], clipped: false });
  });

  test("gives a line without a time to the line before it", () => {
    const log = [line(5, "10%"), "50%", line(9, "done")].join("\n");

    expect(failedStepLog(log, [step("Test", "failure", 5, 6)]).lines).toEqual([
      "10%",
      "50%",
    ]);
  });

  test.each([
    ["no step failed", [step("Test", "success", 5, 9)]],
    ["the step has not finished", [step("Test", null, 5, null)]],
    ["the start is unknown", [step("Test", "failure", null, 9)]],
    ["the end is unknown", [step("Test", "failure", 5, null)]],
    ["no line is in the time of the step", [step("Test", "failure", 30, 40)]],
    ["the steps are unknown", []],
  ])("keeps the whole log when %s", (_case, steps) => {
    const { steps: names, lines } = failedStepLog(LOG, steps);

    expect([names, lines.length]).toEqual([[], 5]);
  });

  test("keeps the whole log when the lines have no time", () => {
    expect(failedStepLog("a\nb", [step("Test", "failure", 5, 9)])).toEqual({
      steps: [],
      lines: ["a", "b"],
      clipped: false,
    });
  });

  test("removes the control characters and the characters that cannot be seen", () => {
    expect(
      failedStepLog("\uFEFFa\u0007b\u202Ec\u{E0041}\u3164\r\nd", []).lines,
    ).toEqual(["abc", "d"]);
  });

  test.each([["empty", ""] as const, ["blank", " \n\n"] as const])(
    "has no line for an %s log",
    (_case, log) => {
      expect(failedStepLog(log, []).lines).toEqual([]);
    },
  );

  test("keeps a line as long as the limit", () => {
    const long = "😀".repeat(CI_JOB_LOG_LINE_MAX);

    expect(failedStepLog(long, [])).toMatchObject({
      lines: [long],
      clipped: false,
    });
  });

  test("cuts a line longer than the limit", () => {
    const { lines, clipped } = failedStepLog(
      "😀".repeat(CI_JOB_LOG_LINE_MAX + 1),
      [],
    );

    expect([lines, clipped]).toEqual([
      [`${"😀".repeat(CI_JOB_LOG_LINE_MAX - 1)}…`],
      true,
    ]);
  });
});

function noise(count: number, text = "cleaning up the cache"): string[] {
  return Array.from({ length: count }, (_, index) => `${text} ${index}`);
}

describe("pickLogLines", () => {
  test("keeps everything that is exactly as long as the limit", () => {
    const lines = ["a".repeat(499), "b".repeat(500)];

    expect(pickLogLines(lines, 1000)).toEqual({
      text: lines.join("\n"),
      cut: false,
    });
  });

  test("cuts a log one character longer than the limit", () => {
    const { text, cut } = pickLogLines(
      ["a".repeat(500), "b".repeat(500)],
      1000,
    );

    expect([cut, text]).toEqual([true, `[1行を省略]\n${"b".repeat(500)}`]);
  });

  test("keeps the name and the reason of a failed test that long output follows", () => {
    const failure = [
      "error: expect(received).toBe(expected)",
      "",
      "Expected: 4",
      "Received: 3",
      "",
      "      at <anonymous> (/work/src/add.test.ts:11:23)",
      "(fail) add > adds two numbers [0.50ms]",
    ];

    const { text } = pickLogLines(
      [...noise(3000, "(pass) reads an error"), ...failure, ...noise(3000)],
      CI_JOB_LOG_MAX,
    );

    expect(text).toContain(failure.join("\n"));
  });

  test("keeps the refusal of the registry in the middle of a long install", () => {
    const refusal =
      "npm http fetch GET 403 https://registry.npmjs.org/left-pad 120ms";

    const { text } = pickLogLines(
      [...noise(3000), refusal, ...noise(3000)],
      CI_JOB_LOG_MAX,
    );

    expect(text).toContain(refusal);
  });

  test.each([
    "##[error]src/a.ts(1,2): not assignable",
    "(fail) adds",
    "  ✘  3 [chromium] › a.spec.ts:3:1 › opens",
    "  1) [chromium] › a.spec.ts:3:1 › opens ─────",
    "--- FAIL: TestAdd (0.00s)",
    "FAILED tests/test_a.py::test_add",
    "not ok 3 - adds",
  ])(
    "prefers the line that names a failure over the ones that may (%s)",
    (name) => {
      const { text } = pickLogLines(
        [...noise(500, "an error may follow"), name, ...noise(500)],
        1000,
      );

      expect(text).toContain(name);
    },
  );

  test("does not take a passed test for a failure", () => {
    const passed = "(pass) prints (fail) for an error";

    const { text } = pickLogLines([...noise(500), passed, ...noise(500)], 1000);

    expect(text).not.toContain(passed);
  });

  test("keeps the reasons at the end when passed tests surround the names of the failed ones", () => {
    const passed = (count: number) =>
      noise(count, `  ✓  1 [chromium] › ${"opens the page ".repeat(14)}`);
    const names = ["first", "second", "third"];
    const reasonOf = (name: string) => [
      `    Error: ${name} is not visible`,
      ...noise(20, `      at the step of ${name}`),
      `    Expected: ${name}`,
    ];
    const lines = [
      ...names.flatMap((name) => [
        ...passed(40),
        `  ✘  1 [chromium] › a.spec.ts:3:1 › ${name}`,
      ]),
      ...passed(40),
      ...names.flatMap((name, index) => [
        `  ${index + 1}) [chromium] › a.spec.ts:3:1 › ${name} ─────`,
        "",
        ...reasonOf(name),
      ]),
    ];

    const kept = pickLogLines(lines, CI_JOB_LOG_MAX).text.split("\n");

    expect(
      names.flatMap(reasonOf).filter((one) => !kept.includes(one)),
    ).toEqual([]);
  });

  // Playwright の形のログ。落ちたテストの一覧の後ろに、理由の付いた見出しがまとまって出る。
  const playwrightLog = (names: readonly string[], between: number) => {
    const server = (name: string) =>
      noise(between, `[WebServer] ${name} ${"served a page ".repeat(13)}`);
    const reasonOf = (name: string) => [
      `    Error: ${name} is not visible`,
      `    Locator: getByText(${name})`,
      `    Expected: ${name}`,
      `    Received: hidden ${name}`,
    ];
    return {
      reasonOf,
      lines: [
        ...names.flatMap((name) => [
          ...server(name),
          `  ✘  1 [chromium] › a.spec.ts:3:1 › ${name}`,
        ]),
        ...server("last"),
        ...names.flatMap((name, index) => [
          `  ${index + 1}) [chromium] › a.spec.ts:3:1 › ${name} ─────`,
          "",
          ...reasonOf(name),
        ]),
      ],
    };
  };

  test("shares the room between the names of the failed tests and the reasons at the end", () => {
    const names = ["first", "second", "third"];
    const { lines, reasonOf } = playwrightLog(names, 40);

    const kept = pickLogLines(lines, CI_JOB_LOG_MAX).text.split("\n");

    const besideNames = lines.flatMap((one, index) =>
      one.includes("✘") ? lines.slice(index - 1, index + 2) : [],
    );
    expect(besideNames).toHaveLength(9);
    expect(
      [...besideNames, ...names.flatMap(reasonOf)].filter(
        (one) => !kept.includes(one),
      ),
    ).toEqual([]);
  });

  test("keeps the headings at the end when the list of the failed tests is longer than half of the room", () => {
    const names = Array.from({ length: 150 }, (_, index) => `test ${index}`);
    const { lines } = playwrightLog(names, 1);

    const { text } = pickLogLines(lines, CI_JOB_LOG_MAX);

    expect(text).toContain("✘  1 [chromium] › a.spec.ts:3:1 › test 0\n");
    expect(text).toContain("  150) [chromium] › a.spec.ts:3:1 › test 149 ");
    expect(text).toContain("    Received: hidden test 147\n");
  });

  test("keeps a line at the end that may tell the failure when many before it may too", () => {
    const { text } = pickLogLines(
      [...noise(500, "an error may follow"), "the last error", ...noise(100)],
      1000,
    );

    expect(text).toContain("the last error");
  });

  test("fills the rest of the room from the end without the passed tests", () => {
    const { text } = pickLogLines(
      [
        ...noise(500),
        ...noise(500, "  ✓  1 [chromium] › opens"),
        "3 skipped",
        ...noise(5, "(pass) adds"),
      ],
      1000,
    );

    expect(text).not.toMatch(/✓|\(pass\)/);
    expect(text).toContain("cache 499\n[500行を省略]\n3 skipped\n[5行を省略]");
  });

  test("leaves half of the room to what surrounds the names, when many tests fail", () => {
    const lines = Array.from({ length: 500 }, (_, index) => [
      `reason ${index}`,
      `(fail) test ${index}`,
    ]).flat();

    const { text } = pickLogLines(lines, CI_JOB_LOG_MAX);

    expect(text).toContain("reason 0\n(fail) test 0");
    // 名前だけで枠を使い切ると、理由は1つも入らない。
    expect(text.match(/\(fail\)/g)?.length).toBeGreaterThan(100);
    expect(text.match(/reason/g)?.length).toBeGreaterThan(50);
  });

  test("keeps the first name even when it is longer than half of the room", () => {
    const name = `(fail) ${"x".repeat(490)}`;

    expect(
      pickLogLines([...noise(100), name, ...noise(100)], 1000).text,
    ).toContain(name);
  });

  test("goes past a name that does not fit to the shorter ones after it", () => {
    const long = (mark: string) => `(fail) ${mark.repeat(400)}`;
    const lines = [long("a"), "x", long("b"), "x", "(fail) short"];

    expect(
      pickLogLines([...noise(100), ...lines, ...noise(100)], 1000).text,
    ).toContain("(fail) short");
  });

  test("keeps the end when no line speaks of a failure", () => {
    const { text } = pickLogLines(noise(1000), 1000);

    expect([text.startsWith("["), text.endsWith("cache 999")]).toEqual([
      true,
      true,
    ]);
  });

  test("writes how many lines were left out at each place", () => {
    const { text } = pickLogLines(
      [...noise(500), "##[error]broken", ...noise(500)],
      1000,
    );
    const kept = text.split("\n");
    const omitted = kept.flatMap((one) => {
      const count = /^\[(\d+)行を省略\]$/.exec(one)?.[1];
      return count === undefined ? [] : [Number(count)];
    });

    expect(
      omitted.reduce((total, count) => total + count, 0) +
        kept.length -
        omitted.length,
    ).toBe(1001);
  });

  test("never gets longer than the limit, whatever the lines are", () => {
    const words = [
      "(fail) a",
      "error b",
      "😀".repeat(200),
      "",
      "c",
      "(pass) d",
    ];
    const lines = Array.from(
      { length: 2000 },
      (_, index) => words[(index * index + 3 * index) % 7] ?? "plain",
    );
    const limits = Array.from({ length: 40 }, (_, index) => 1000 + index * 177);

    expect(
      limits.filter(
        (max) => Array.from(pickLogLines(lines, max).text).length > max,
      ),
    ).toEqual([]);
  });
});

describe("logLength", () => {
  test.each([
    [[], 0],
    [["😀a"], 2],
    [["a", "bc"], 4],
  ])(
    "counts the characters and the line breaks between the lines",
    (lines, length) => {
      expect(logLength(lines)).toBe(length);
    },
  );
});

describe("laterJobs", () => {
  const job = (
    runId: number | null,
    from: number | null,
    to: number | null,
  ): CheckJob => ({
    id: 1,
    runId,
    startedAt: from === null ? null : at(from),
    completedAt: to === null ? null : at(to),
  });

  test("finds the job that starts when another failed job of the run has ended", () => {
    expect(laterJobs([job(1, 20, 21), job(1, 0, 20)])).toEqual([true, false]);
  });

  test.each([
    ["ran at the same time", job(1, 0, 20), job(1, 19, 30)],
    ["belongs to another run", job(1, 0, 20), job(2, 21, 30)],
    ["has no run", job(null, 0, 20), job(null, 21, 30)],
    ["has no start", job(1, 0, 20), job(1, null, 30)],
    ["follows a job without an end", job(1, 0, null), job(1, 21, 30)],
  ])("does not find a job that %s", (_case, first, second) => {
    expect(laterJobs([first, second])).toEqual([false, false]);
  });
});

describe("allotLogLengths", () => {
  const first = (length: number) => ({ length, later: false });
  const sharesOf = (jobs: Parameters<typeof allotLogLengths>[0]) =>
    allotLogLengths(jobs).map(({ share }) => share);
  const later = (length: number) => ({ length, later: true });

  test("gives each job nothing, its whole log, or a useful part, within the total", async () => {
    const jobs = array(
      record({
        length: integer({ min: 1, max: CI_JOB_LOG_MAX * 2 }),
        later: boolean(),
      }),
      { maxLength: 40 },
    );

    await expectForAll(jobs, (given) => {
      const shares = sharesOf(given);
      const useful = shares.every(
        (share, index) =>
          share === 0 ||
          share === given[index]?.length ||
          (share >= CI_JOB_LOG_MIN && share <= CI_JOB_LOG_MAX),
      );
      const total = shares.reduce((sum, share) => sum + share, 0);
      return useful && total <= CI_JOB_LOGS_TOTAL_MAX;
    });
  });

  test("gives a job its length, up to the limit of one job", () => {
    expect(
      sharesOf([first(10), first(CI_JOB_LOG_MAX), first(CI_JOB_LOG_MAX + 1)]),
    ).toEqual([10, CI_JOB_LOG_MAX, CI_JOB_LOG_MAX]);
  });

  test("shares the total equally, and hands on what a short log leaves", () => {
    expect(
      sharesOf([first(9000), first(3000), first(9000), first(9000)]),
    ).toEqual([7000, 3000, 7000, 7000]);
  });

  test("gives a later job only what the others leave", () => {
    expect(
      sharesOf([later(9000), first(9000), first(9000), first(5000)]),
    ).toEqual([3000, 8000, 8000, 5000]);
  });

  test("gives nothing to a later job when the others use the total", () => {
    const shares = sharesOf([
      ...Array.from({ length: 4 }, () => first(9000)),
      later(9000),
    ]);

    expect([shares.at(-1), shares.reduce((a, b) => a + b, 0)]).toEqual([
      0,
      CI_JOB_LOGS_TOTAL_MAX,
    ]);
  });

  // 後続でないジョブが、後続に `room` 字を残す。
  const laterShares = (room: number, lengths: readonly number[]) =>
    sharesOf([
      first(CI_JOB_LOG_MAX),
      first(CI_JOB_LOG_MAX),
      first(CI_JOB_LOG_MAX - room),
      ...lengths.map(later),
    ]).slice(3);

  test.each([
    ["both, when each gets just the minimum", 2 * CI_JOB_LOG_MIN, [1000, 1000]],
    ["one, when two would get less", 2 * CI_JOB_LOG_MIN - 1, [1999, 0]],
    ["one, when it gets just the minimum", CI_JOB_LOG_MIN, [1000, 0]],
    ["none, when one would get less", CI_JOB_LOG_MIN - 1, [0, 0]],
  ])("gives a share to %s", (_case, room, shares) => {
    expect(laterShares(room, [9000, 9000])).toEqual(shares);
  });

  test("gives a share to the shorter logs first, and leaves out the longest", () => {
    expect(laterShares(2500, [9000, 3000, 1200])).toEqual([0, 1300, 1200]);
  });

  test("gives a later job its whole log, even when it is shorter than the minimum", () => {
    expect(laterShares(500, [9000, 400])).toEqual([0, 400]);
  });
});
