import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createStopMarks,
  parseStopMarks,
  stopMarkPathOf,
} from "@/server/infrastructure/stop-mark";

let dir: string;
let databasePath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "afk-factory-stop-mark-"));
  databasePath = join(dir, "afk-factory.db");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const WRITTEN = {
  pid: 4242,
  by: "update",
  at: "2026-12-25T09:00:00.000Z",
  confirmed: true,
};
const READ = { ...WRITTEN, by: "update" as const, at: new Date(WRITTEN.at) };

const neverFails = () => {
  throw new Error("the marks failed");
};

describe("parseStopMarks", () => {
  test("leaves out only the marks that cannot be read", () => {
    const text = JSON.stringify({
      marks: [
        { ...WRITTEN, by: "someone" },
        { ...WRITTEN, at: "yesterday" },
        WRITTEN,
      ],
    });

    expect(parseStopMarks(text)).toEqual([READ]);
  });

  test.each([
    ["is not JSON", "{"],
    ["has another shape", "[]"],
  ])("finds nothing in a text that %s", (_case, text) => {
    expect(parseStopMarks(text)).toEqual([]);
  });
});

describe("createStopMarks", () => {
  test("reads the marks next to the database, and removes them", () => {
    writeFileSync(
      stopMarkPathOf(databasePath),
      JSON.stringify({ marks: [WRITTEN] }),
    );
    const marks = createStopMarks(databasePath, neverFails);
    const read = marks.read();
    marks.clear();

    expect([read, existsSync(stopMarkPathOf(databasePath))]).toEqual([
      [READ],
      false,
    ]);
  });

  test("has nothing to read or remove when no one left a mark", () => {
    const marks = createStopMarks(databasePath, neverFails);
    marks.clear();

    expect(marks.read()).toEqual([]);
  });

  test("tells about the marks that it cannot remove, and goes on", () => {
    mkdirSync(stopMarkPathOf(databasePath));
    const errors: unknown[] = [];
    createStopMarks(databasePath, (error) => errors.push(error)).clear();

    expect(errors).toHaveLength(1);
  });

  test("uses no marks for a database in memory", () => {
    const marks = createStopMarks(undefined, neverFails);
    marks.clear();

    expect(marks.read()).toEqual([]);
  });
});
