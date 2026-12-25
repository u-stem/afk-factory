import { afterEach, beforeEach, expect, test } from "bun:test";

import { writeEntryError } from "@/server/presentation/entry-error";

const written: unknown[][] = [];
const original = console.error;

beforeEach(() => {
  written.length = 0;
  console.error = (...args: unknown[]) => {
    written.push(args);
  };
});

afterEach(() => {
  console.error = original;
});

test("writes an error of the store without its message", () => {
  const error = new Error("SECRET");
  error.name = "SQLiteError";

  writeEntryError("Unexpected error in the API:", error);

  expect([written[0]?.[0], String(written[0]?.[1]).includes("SECRET")]).toEqual(
    ["Unexpected error in the API:", false],
  );
});
