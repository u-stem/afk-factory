import { describe, expect, test } from "bun:test";

import { decideSaveClose } from "@/client/lib/save-close";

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
