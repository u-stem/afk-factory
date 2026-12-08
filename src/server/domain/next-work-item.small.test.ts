import { describe, expect, test } from "bun:test";

import {
  nextResume,
  nextWorkItem,
  type ResumeCandidate,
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
    ciRetryAtMs: number | null = null,
  ): ResumeCandidate {
    return { runId, requestedAtMs, autoResumeAtMs, ciRetryAtMs };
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

  test("retries a run held by the CI checks while auto run is off", () => {
    expect(nextResume([candidate("ci", null, null, 50)], false, 100)).toBe(
      "ci",
    );
  });

  test("puts a request before a CI retry", () => {
    expect(
      nextResume(
        [candidate("ci", null, null, 0), candidate("asked", 50)],
        true,
        100,
      ),
    ).toBe("asked");
  });

  test("puts a CI retry before an automatic resume", () => {
    expect(
      nextResume(
        [candidate("auto", null, 0), candidate("ci", null, null, 50)],
        true,
        100,
      ),
    ).toBe("ci");
  });

  test("picks the earliest due CI retry", () => {
    expect(
      nextResume(
        [
          candidate("later", null, null, 90),
          candidate("sooner", null, null, 80),
        ],
        false,
        100,
      ),
    ).toBe("sooner");
  });

  test("waits for the time of a CI retry", () => {
    expect(
      nextResume([candidate("ci", null, null, 150)], true, 100),
    ).toBeUndefined();
  });
});
