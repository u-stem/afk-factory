import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createRunFolders,
  removeStaleReadOnlyFolders,
} from "@/server/infrastructure/run-folders";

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
  test("removes the run folder with its contents", async () => {
    mkdirSync(join(runsDir, RUN_ID, "ext"), { recursive: true });
    writeFileSync(join(runsDir, RUN_ID, "agent.jsonl"), "{}\n");

    await createRunFolders({ runsDir }).remove(RUN_ID);

    expect(existsSync(join(runsDir, RUN_ID))).toBe(false);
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

  test("returns the verification folder path of a preparation", () => {
    expect(createRunFolders({ runsDir }).path(`prep-${RUN_ID}`)).toBe(
      join(runsDir, `prep-${RUN_ID}`),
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

describe("removeStaleReadOnlyFolders", () => {
  const modified = new Date("2026-12-07T00:00:00Z");
  // 古いとみなす 2 時間を、少しだけ超えた時刻。
  const pastStaleAge = new Date("2026-12-07T02:00:01Z");
  // 読むだけの実行の時間の上限（60 分）を過ぎても、古いとみなす 2 時間には届かない時刻。
  const withinStaleAge = new Date("2026-12-07T01:30:00Z");

  // 置き場の直下に項目を作り、変更の時刻を `modified` にする。
  function entry(name: string, kind: "folder" | "file"): string {
    const path = join(runsDir, name);
    if (kind === "folder") {
      mkdirSync(join(path, "worktree"), { recursive: true });
    } else {
      writeFileSync(path, "");
    }
    utimesSync(path, modified, modified);
    return path;
  }

  test("removes a run folder older than the stale age", () => {
    const path = entry(RUN_ID, "folder");

    removeStaleReadOnlyFolders({
      dir: runsDir,
      now: pastStaleAge,
      onError: () => {},
    });

    expect(existsSync(path)).toBe(false);
  });

  test("keeps a run folder younger than the stale age", () => {
    const path = entry(RUN_ID, "folder");

    removeStaleReadOnlyFolders({
      dir: runsDir,
      now: withinStaleAge,
      onError: () => {},
    });

    expect(existsSync(path)).toBe(true);
  });

  test.each([
    ["file named like a run", RUN_ID, "file"],
    ["folder not named like a run", "notes", "folder"],
  ] as const)(
    "keeps an entry that is not a run folder (%s)",
    (_case, name, kind) => {
      const path = entry(name, kind);

      removeStaleReadOnlyFolders({
        dir: runsDir,
        now: pastStaleAge,
        onError: () => {},
      });

      expect(existsSync(path)).toBe(true);
    },
  );

  describe("with a run folder that cannot be removed", () => {
    const OTHER_ID = "0190a3b4-1c2d-7e3f-8a9b-0c1d2e3f4a5c";
    let locked: string;

    // 中のフォルダから書く権限を外し、その中のファイルを消せなくする。
    beforeEach(() => {
      const path = entry(RUN_ID, "folder");
      locked = join(path, "worktree");
      writeFileSync(join(locked, "file"), "");
      chmodSync(locked, 0o500);
      utimesSync(path, modified, modified);
    });

    afterEach(() => {
      chmodSync(locked, 0o700);
    });

    test("reports the folder it could not remove", () => {
      const messages: string[] = [];

      removeStaleReadOnlyFolders({
        dir: runsDir,
        now: pastStaleAge,
        onError: (message) => messages.push(message),
      });

      expect(messages).toEqual([
        `Failed to remove the stale read-only run folder ${RUN_ID}:`,
      ]);
    });

    test("removes the other stale run folders", () => {
      const other = entry(OTHER_ID, "folder");

      removeStaleReadOnlyFolders({
        dir: runsDir,
        now: pastStaleAge,
        onError: () => {},
      });

      expect(existsSync(other)).toBe(false);
    });
  });

  test("does nothing when the folder is missing", () => {
    const missing = join(runsDir, "missing");

    const removal = () =>
      removeStaleReadOnlyFolders({
        dir: missing,
        now: pastStaleAge,
        onError: () => {},
      });

    expect(removal).not.toThrow();
  });
});
