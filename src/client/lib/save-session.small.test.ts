import { describe, expect, test } from "bun:test";

import { judgeSaveSession } from "@/client/lib/save-session";

describe("judgeSaveSession", () => {
  test.each([
    ["same count", 1, 1],
    ["first open", 0, 0],
  ])("keeps the session while it is open (%s)", (_case, startedAt, opens) => {
    const session = judgeSaveSession({ open: true, startedAt, opens });

    expect(session).toBe("current");
  });

  test.each([
    ["same count", 1, 1],
    ["first open", 0, 0],
  ])(
    "treats a dialog closed since the save began as closed (%s)",
    (_case, startedAt, opens) => {
      const session = judgeSaveSession({ open: false, startedAt, opens });

      expect(session).toBe("closed");
    },
  );

  test.each([
    ["still open", true],
    ["closed again", false],
  ])(
    "treats a dialog opened again since the save began as superseded (%s)",
    (_case, open) => {
      const session = judgeSaveSession({ open, startedAt: 1, opens: 2 });

      expect(session).toBe("superseded");
    },
  );
});
