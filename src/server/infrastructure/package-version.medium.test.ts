import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readPackageVersion } from "@/server/infrastructure/package-version";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "package-version-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("readPackageVersion", () => {
  test("reads the version of package.json", async () => {
    writeFileSync(join(root, "package.json"), '{"name":"x","version":"1.2.3"}');

    expect(await readPackageVersion(root)).toBe("1.2.3");
  });

  test("answers unknown when there is no package.json", async () => {
    expect(await readPackageVersion(root)).toBe("unknown");
  });

  test.each([
    ["is not JSON", "{"],
    ["has no version", '{"name":"x"}'],
    ["has a version that is not a string", '{"version":1}'],
  ])("answers unknown when package.json %s", async (_case, text) => {
    writeFileSync(join(root, "package.json"), text);

    expect(await readPackageVersion(root)).toBe("unknown");
  });
});
