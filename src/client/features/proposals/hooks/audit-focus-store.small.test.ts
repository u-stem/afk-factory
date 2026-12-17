import { describe, expect, test } from "bun:test";

import {
  beginAddFromRow,
  currentAddRow,
  setPendingMove,
  takePendingMove,
} from "@/client/features/proposals/hooks/audit-focus-store";

describe("the row that the add dialog was opened from", () => {
  test("remembers the number until the dialog closes", () => {
    beginAddFromRow(4);

    expect(currentAddRow()).toBe(4);
  });

  test("forgets the number when the move is taken", () => {
    beginAddFromRow(4);
    takePendingMove();

    expect(currentAddRow()).toBeUndefined();
  });
});

describe("the move that waits for the dialog to close", () => {
  test("gives back the candidates that were set", () => {
    beginAddFromRow(4);
    setPendingMove([{ kind: "main-heading" }]);

    expect(takePendingMove()).toEqual([{ kind: "main-heading" }]);
  });

  test("gives them back once", () => {
    beginAddFromRow(4);
    setPendingMove([{ kind: "main-heading" }]);
    takePendingMove();

    expect(takePendingMove()).toBeUndefined();
  });

  test("gives nothing back when no row moved", () => {
    beginAddFromRow(4);

    expect(takePendingMove()).toBeUndefined();
  });

  test("drops the candidates of an earlier dialog when a new one opens", () => {
    beginAddFromRow(4);
    setPendingMove([{ kind: "main-heading" }]);
    beginAddFromRow(5);

    expect(takePendingMove()).toBeUndefined();
  });
});
