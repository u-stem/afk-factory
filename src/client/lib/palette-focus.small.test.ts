import { describe, expect, test } from "bun:test";

import { decidePaletteCloseFocus } from "@/client/lib/palette-focus";

const closed = {
  reopened: false,
  commandRunning: false,
  restoreRequested: true,
  openedPath: "/items/a",
  currentPath: "/items/a",
};

describe("decidePaletteCloseFocus", () => {
  test("returns focus when it closed on the same screen", () => {
    expect(decidePaletteCloseFocus(closed)).toBe("restore");
  });

  test("waits while the chosen command is still running", () => {
    expect(decidePaletteCloseFocus({ ...closed, commandRunning: true })).toBe(
      "wait",
    );
  });

  test.each<[string, Partial<typeof closed>]>([
    ["reopened", { reopened: true }],
    [
      "reopened while the command runs",
      { reopened: true, commandRunning: true },
    ],
    ["moved to another screen", { currentPath: "/" }],
    ["another part takes focus", { restoreRequested: false }],
  ])("leaves focus alone (%s)", (_case, change) => {
    expect(decidePaletteCloseFocus({ ...closed, ...change })).toBe("keep");
  });
});
