import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import {
  PRIVATE_TEMP_LEFTOVERS,
  privateTemp,
  usePrivateTemp,
} from "@/server/infrastructure/private-temp";

afterEach(() => {
  usePrivateTemp(undefined);
});

describe("privateTemp", () => {
  test("is the folder that the server chose", () => {
    usePrivateTemp("/data/tmp");

    expect(privateTemp()).toBe("/data/tmp");
  });

  test("is the folder of the system until the server chooses one", () => {
    expect(privateTemp()).toBe(tmpdir());
  });
});

describe("PRIVATE_TEMP_LEFTOVERS", () => {
  test.each(["afk-sync-", "afk-leak-scan-"])(
    "knows the name of a folder made with %s",
    (prefix) => {
      const made = mkdtempSync(join(tmpdir(), prefix));
      rmSync(made, { recursive: true });

      expect(PRIVATE_TEMP_LEFTOVERS.names.test(basename(made))).toBe(true);
    },
  );
});
