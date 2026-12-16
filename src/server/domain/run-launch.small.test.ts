import { describe, expect, test } from "bun:test";

import { claudeCodeVersionsOf } from "@/server/domain/run-launch";

const AT = new Date("2026-12-16T00:00:00.000Z");

function launch(claudeCodeVersion: string | null) {
  return {
    runId: "run-1",
    label: "implementing",
    claudeCodeVersion,
    initializedAt: AT,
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
