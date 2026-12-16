import { describe, expect, test } from "bun:test";

import {
  CLAUDE_CODE_VERSION_PATTERN,
  claudeCodeVersionsOf,
  distinctClaudeCodeVersions,
} from "@/server/domain/run-launch";

const AT = new Date("2026-12-16T00:00:00.000Z");

function launch(claudeCodeVersion: string | null) {
  return {
    runId: "run-1",
    label: "implementing",
    claudeCodeVersion,
    initializedAt: AT,
    telemetryKey: null,
  } as const;
}

describe("claudeCodeVersionsOf", () => {
  test("returns nothing for a run without launches", () => {
    expect(claudeCodeVersionsOf([])).toEqual([]);
  });

  test("returns the versions in the order the launches ran", () => {
    expect(
      claudeCodeVersionsOf([launch("2.1.348"), launch("2.1.349")]),
    ).toEqual(["2.1.348", "2.1.349"]);
  });

  test("returns a version once when launches share it", () => {
    expect(
      claudeCodeVersionsOf([launch("2.1.348"), launch("2.1.348")]),
    ).toEqual(["2.1.348"]);
  });

  test("keeps the first place of a version that comes back", () => {
    expect(
      claudeCodeVersionsOf([
        launch("2.1.348"),
        launch("2.1.349"),
        launch("2.1.348"),
      ]),
    ).toEqual(["2.1.348", "2.1.349"]);
  });

  test("leaves out the launches that did not report a version", () => {
    expect(claudeCodeVersionsOf([launch(null), launch("2.1.348")])).toEqual([
      "2.1.348",
    ]);
  });
});

describe("distinctClaudeCodeVersions", () => {
  test("keeps the first place of each version", () => {
    expect(
      distinctClaudeCodeVersions(["2.1.348", "2.1.349", "2.1.348"]),
    ).toEqual(["2.1.348", "2.1.349"]);
  });

  test("leaves out the unknown versions", () => {
    expect(distinctClaudeCodeVersions([null, "2.1.348", null])).toEqual([
      "2.1.348",
    ]);
  });
});

describe("CLAUDE_CODE_VERSION_PATTERN", () => {
  test.each(["2.1.348", "2.1.348-beta+1", "a"])("accepts %s", (version) => {
    expect(CLAUDE_CODE_VERSION_PATTERN.test(version)).toBe(true);
  });

  test.each(["", "2.1 348", "2.1.348\n", "x".repeat(41), "2.1.348\u001b[2J"])(
    "rejects %j",
    (version) => {
      expect(CLAUDE_CODE_VERSION_PATTERN.test(version)).toBe(false);
    },
  );
});
