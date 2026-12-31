import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRunFolders } from "@/server/infrastructure/run-folders";

const RUN_ID = "0190a3b4-1c2d-7e3f-8a9b-0c1d2e3f4a5b";

let runsDir: string;

beforeEach(() => {
  runsDir = mkdtempSync(join(tmpdir(), "run-folders-"));
});

afterEach(() => {
  rmSync(runsDir, { recursive: true, force: true });
});

// 約束が投げた値を返す。投げなければ undefined。
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

describe("createRunFolders", () => {
  test("makes the run folder and tells where it is", async () => {
    const path = await createRunFolders({ runsDir }).create(RUN_ID);

    expect([path, existsSync(path)]).toEqual([join(runsDir, RUN_ID), true]);
  });

  test("leaves what is in an existing run folder", async () => {
    mkdirSync(join(runsDir, RUN_ID, "ext"), { recursive: true });

    await createRunFolders({ runsDir }).create(RUN_ID);

    expect(existsSync(join(runsDir, RUN_ID, "ext"))).toBe(true);
  });

  test("removes the run folder with its contents", async () => {
    mkdirSync(join(runsDir, RUN_ID, "ext"), { recursive: true });
    writeFileSync(join(runsDir, RUN_ID, "agent.jsonl"), "{}\n");

    await createRunFolders({ runsDir }).remove(RUN_ID);

    expect(existsSync(join(runsDir, RUN_ID))).toBe(false);
  });

  test("removes the images that were left next to the run folder", async () => {
    mkdirSync(join(runsDir, `${RUN_ID}.screenshots`));

    await createRunFolders({ runsDir }).remove(RUN_ID);

    expect(readdirSync(runsDir)).toEqual([]);
  });

  test("does nothing for a missing folder", async () => {
    await createRunFolders({ runsDir }).remove(RUN_ID);

    expect(existsSync(runsDir)).toBe(true);
  });

  test("returns the run folder path", () => {
    expect(createRunFolders({ runsDir }).path(RUN_ID)).toBe(
      join(runsDir, RUN_ID),
    );
  });

  test("refuses an id that is not a run id for the path", () => {
    expect(() => createRunFolders({ runsDir }).path("..")).toThrow(
      "Invalid run id: ..",
    );
  });

  test("refuses an id that is not a run id", async () => {
    const removal = createRunFolders({ runsDir }).remove("..");

    expect(await rejection(removal)).toMatchObject({
      message: "Invalid run id: ..",
    });
  });
});
