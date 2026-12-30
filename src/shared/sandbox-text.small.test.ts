import { describe, expect, test } from "bun:test";

import { containersNoteOf, sandboxMemoryText } from "@/shared/sandbox-text";

describe("sandboxMemoryText", () => {
  test("tells the used part and the whole", () => {
    expect(
      sandboxMemoryText({ used: 1_234_000_000, total: 8_590_000_000 }),
    ).toBe("メモリ 1.2 GB / 8.6 GB");
  });
});

describe("containersNoteOf", () => {
  const DB = { name: "db", state: "running", memoryBytes: null } as const;

  test.each([
    ["Docker did not answer", null, 0, "Docker の様子を読めません"],
    ["there is none", [], 0, "コンテナはありません"],
    ["some were left out", [DB], 3, "ほか3件"],
    ["all are listed", [DB], 0, undefined],
  ] as const)(
    "tells what the list does not when %s",
    (_case, containers, omittedContainers, note) => {
      expect(containersNoteOf({ containers, omittedContainers })).toBe(note);
    },
  );
});
