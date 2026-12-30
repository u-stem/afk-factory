import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createWorkspaceUsageFile } from "@/server/infrastructure/workspace-usage-file";

let base: string;
let path: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "workspace-usage-file-"));
  path = join(base, "workspace-usage.json");
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("createWorkspaceUsageFile", () => {
  test("reads the bytes that were written, also after a restart", async () => {
    await createWorkspaceUsageFile(path).write(4_400_000_000);

    expect(await createWorkspaceUsageFile(path).read()).toBe(4_400_000_000);
  });

  test("reads the newest bytes", async () => {
    const file = createWorkspaceUsageFile(path);
    await file.write(10);
    await file.write(20);

    expect(await file.read()).toBe(20);
  });

  test("reads nothing before the first measurement", async () => {
    expect(await createWorkspaceUsageFile(path).read()).toBeNull();
  });

  test.each(["", "{", "null", "{}", '{"bytes":-1}', '{"bytes":"10"}'])(
    "reads nothing from a file that it did not write (%s)",
    async (text) => {
      writeFileSync(path, text);

      expect(await createWorkspaceUsageFile(path).read()).toBeNull();
    },
  );

  test("does not throw when the bytes cannot be written", async () => {
    const file = createWorkspaceUsageFile(join(base, "missing", "usage.json"));

    await file.write(10);

    expect(await file.read()).toBeNull();
  });
});
