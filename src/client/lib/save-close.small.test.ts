import { describe, expect, test } from "bun:test";

import {
  decideSaveClose,
  nextSaveHold,
  type SaveHold,
} from "@/client/lib/save-close";

describe("decideSaveClose", () => {
  test.each([
    ["close not settled", false],
    ["close settled", true],
  ])("closes the dialog while it is open (%s)", (_case, closeSettled) => {
    const decision = decideSaveClose({ open: true, closeSettled });

    expect(decision).toBe("close");
  });

  test("resets at once when the close has already finished", () => {
    const decision = decideSaveClose({ open: false, closeSettled: true });

    expect(decision).toBe("reset");
  });

  test("waits for the close to finish while it is closing", () => {
    const decision = decideSaveClose({ open: false, closeSettled: false });

    expect(decision).toBe("wait");
  });
});

describe("nextSaveHold", () => {
  test("keeps the saving state without freezing the display after a success", () => {
    const step = nextSaveHold("none", { type: "keepAfterSuccess" });

    expect(step).toEqual({ hold: "kept", release: false });
  });

  test("keeps the display frozen when asked to keep after a success", () => {
    const step = nextSaveHold("frozen", { type: "keepAfterSuccess" });

    expect(step).toEqual({ hold: "frozen", release: false });
  });

  test.each<[string, SaveHold]>([
    ["nothing held", "none"],
    ["kept", "kept"],
  ])(
    "freezes until the close ends when a result arrives while closing (%s)",
    (_case, hold) => {
      const step = nextSaveHold(hold, {
        type: "holdUntilClosed",
        closeSettled: false,
      });

      expect(step).toEqual({ hold: "frozen", release: false });
    },
  );

  test("releases at once when a result arrives after the close ended", () => {
    const step = nextSaveHold("none", {
      type: "holdUntilClosed",
      closeSettled: true,
    });

    expect(step).toEqual({ hold: "none", release: true });
  });

  test.each<[string, SaveHold, "close" | "wait"]>([
    ["closing now, nothing held", "none", "close"],
    ["closing now, kept", "kept", "close"],
    ["already closing, nothing held", "none", "wait"],
    ["already closing, kept", "kept", "wait"],
  ])(
    "freezes until the close ends after a success (%s)",
    (_case, hold, decision) => {
      const step = nextSaveHold(hold, { type: "closeAfterSuccess", decision });

      expect(step).toEqual({ hold: "frozen", release: false });
    },
  );

  test.each<[string, SaveHold]>([
    ["nothing held", "none"],
    ["kept", "kept"],
  ])(
    "releases at once when a success arrives after the close ended (%s)",
    (_case, hold) => {
      const step = nextSaveHold(hold, {
        type: "closeAfterSuccess",
        decision: "reset",
      });

      expect(step).toEqual({ hold: "none", release: true });
    },
  );

  test.each<[string, SaveHold, "closeSettled" | "reopened"]>([
    ["kept, close ended", "kept", "closeSettled"],
    ["kept, reopened", "kept", "reopened"],
    ["frozen, close ended", "frozen", "closeSettled"],
    ["frozen, reopened", "frozen", "reopened"],
  ])("releases a held saving state (%s)", (_case, hold, type) => {
    const step = nextSaveHold(hold, { type });

    expect(step).toEqual({ hold: "none", release: true });
  });

  test.each<"closeSettled" | "reopened">(["closeSettled", "reopened"])(
    "leaves a save waiting for its result alone (%s)",
    (type) => {
      const step = nextSaveHold("none", { type });

      expect(step).toEqual({ hold: "none", release: false });
    },
  );
});
