import { describe, expect, test } from "bun:test";

import {
  nextResume,
  nextWorkItem,
  type ResumeCandidate,
  resumeOrder,
  type StartCandidate,
} from "@/server/domain/next-work-item";

const item = (
  id: string,
  position: number,
  overrides: Partial<StartCandidate> = {},
): StartCandidate => ({
  id,
  position,
  kind: "feature",
  status: "todo",
  repository: "acme/web",
  ...overrides,
});

describe("nextWorkItem", () => {
  test("picks the waiting item highest in the order", () => {
    expect(nextWorkItem([item("b", 2), item("a", 1)], new Set())).toBe("a");
  });

  test.each<[string, StartCandidate]>([
    ["not waiting", item("a", 1, { status: "failed" })],
    ["no repository", item("a", 1, { repository: null })],
  ])("skips an item that cannot start (%s)", (_case, skipped) => {
    expect(nextWorkItem([skipped, item("b", 2)], new Set())).toBe("b");
  });

  test("skips a blocked item", () => {
    expect(nextWorkItem([item("a", 1), item("b", 2)], new Set(["a"]))).toBe(
      "b",
    );
  });

  test("returns undefined when nothing can start", () => {
    expect(
      nextWorkItem([item("a", 1, { status: "done" })], new Set()),
    ).toBeUndefined();
  });
});

describe("nextResume", () => {
  function candidate(
    runId: string,
    requestedAtMs: number | null,
    autoResumeAtMs: number | null = null,
  ): ResumeCandidate {
    return { runId, requestedAtMs, autoResumeAtMs };
  }

  test("picks the earliest request", () => {
    expect(
      nextResume([candidate("b", 20), candidate("a", 10)], false, 100),
    ).toBe("a");
  });

  test("puts a request before an automatic resume", () => {
    expect(
      nextResume(
        [candidate("auto", null, 0), candidate("asked", 50)],
        true,
        100,
      ),
    ).toBe("asked");
  });

  test("picks the earliest due automatic resume when auto run is on", () => {
    expect(
      nextResume(
        [candidate("later", null, 90), candidate("sooner", null, 80)],
        true,
        100,
      ),
    ).toBe("sooner");
  });

  test.each([
    ["auto run is off", false, 50],
    ["the time has not come", true, 150],
  ])("does not resume by itself when %s", (_case, autoRun, at) => {
    expect(
      nextResume([candidate("auto", null, at)], autoRun, 100),
    ).toBeUndefined();
  });

  test("picks nothing without a request or an automatic resume", () => {
    expect(nextResume([candidate("a", null)], true, 100)).toBeUndefined();
  });
});

describe("resumeOrder", () => {
  function candidate(
    runId: string,
    requestedAtMs: number | null,
    autoResumeAtMs: number | null = null,
  ): ResumeCandidate {
    return { runId, requestedAtMs, autoResumeAtMs };
  }

  test("lists the requests in the order they were made", () => {
    expect(
      resumeOrder([candidate("b", 20), candidate("a", 10)], false, 100),
    ).toEqual(["a", "b"]);
  });

  test("lists the requests before the automatic resumes", () => {
    expect(
      resumeOrder(
        [candidate("auto", null, 0), candidate("asked", 50)],
        true,
        100,
      ),
    ).toEqual(["asked", "auto"]);
  });

  test("lists the due automatic resumes in the order of their time", () => {
    expect(
      resumeOrder(
        [candidate("later", null, 90), candidate("sooner", null, 80)],
        true,
        100,
      ),
    ).toEqual(["sooner", "later"]);
  });

  test("lists a run once when it was asked for and is due", () => {
    expect(resumeOrder([candidate("a", 10, 0)], true, 100)).toEqual(["a"]);
  });

  test("keeps the order of the list for the same time", () => {
    expect(
      resumeOrder([candidate("x", 10), candidate("y", 10)], false, 100),
    ).toEqual(["x", "y"]);
  });

  test("lists no automatic resume when auto run is off", () => {
    expect(resumeOrder([candidate("auto", null, 0)], false, 100)).toEqual([]);
  });

  test("lists no automatic resume before its time", () => {
    expect(resumeOrder([candidate("auto", null, 150)], true, 100)).toEqual([]);
  });
});
