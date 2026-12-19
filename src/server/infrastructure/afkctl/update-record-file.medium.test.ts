import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUpdateRecordFile } from "@/server/infrastructure/afkctl/update-record-file";

const RECORD = {
  format: 1,
  pid: 4321,
  from: null,
  to: null,
  phase: "fetch",
  outcome: null,
  message: null,
  startedAt: "2026-12-19T00:00:00.000Z",
  updatedAt: "2026-12-19T00:00:00.000Z",
};

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "update-record-"));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("createUpdateRecordFile", () => {
  test("reads the record in the file", async () => {
    const path = join(folder, "update.json");
    await writeFile(path, `${JSON.stringify(RECORD)}\n`);

    expect(await createUpdateRecordFile(path).read()).toMatchObject({
      phase: "fetch",
    });
  });

  test("answers undefined when there is no file", async () => {
    expect(
      await createUpdateRecordFile(join(folder, "none.json")).read(),
    ).toBeUndefined();
  });

  test("answers undefined when the path is a folder", async () => {
    expect(await createUpdateRecordFile(folder).read()).toBeUndefined();
  });

  test("answers undefined for a file that is larger than a record can be", async () => {
    const path = join(folder, "update.json");
    await writeFile(
      path,
      JSON.stringify({ ...RECORD, message: "x".repeat(20 * 1024) }),
    );

    expect(await createUpdateRecordFile(path).read()).toBeUndefined();
  });

  test("answers undefined for an empty file", async () => {
    const path = join(folder, "update.json");
    await writeFile(path, "");

    expect(await createUpdateRecordFile(path).read()).toBeUndefined();
  });
});
