import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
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

  test("makes the folder where commands write", async () => {
    await createRunFolders({ runsDir }).create(RUN_ID);

    expect(readdirSync(join(runsDir, RUN_ID))).toEqual(["out"]);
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

  // Go は、取り寄せたモジュールのフォルダを、書けないようにする。
  test("removes a folder that nothing may be written in", async () => {
    const folder = join(runsDir, RUN_ID, "home/go/pkg");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "go.mod"), "");
    chmodSync(folder, 0o555);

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

describe("the homes of the commands", () => {
  const add = (...names: readonly string[]) => {
    for (const name of names) {
      mkdirSync(join(runsDir, RUN_ID, name), { recursive: true });
    }
  };
  const left = async () => {
    await createRunFolders({ runsDir }).removeUnusedHomes();
    return readdirSync(join(runsDir, RUN_ID)).sort();
  };

  test("go when the working folder of the run is gone", async () => {
    add("home/.cargo", "ext");

    expect(await left()).toEqual(["ext"]);
  });

  test("stay while the run has its working folder", async () => {
    add("home/.cargo", "worktree");

    expect(await left()).toEqual(["home", "worktree"]);
  });

  // 消す途中でサーバーが終わると、名前を替えたフォルダが残る。
  test("go when an earlier removal did not finish", async () => {
    add("home", "home.removing-1/.cargo", "ext");

    expect(await left()).toEqual(["ext"]);
  });

  test("go after they were dropped, and leave the place to a new one", async () => {
    add("home/old", "worktree");
    createRunFolders({ runsDir }).dropHome(RUN_ID);
    add("home/new");

    expect([await left(), readdirSync(join(runsDir, RUN_ID, "home"))]).toEqual([
      ["home", "worktree"],
      ["new"],
    ]);
  });

  test("need not be there to be dropped", () => {
    expect(() => {
      createRunFolders({ runsDir }).dropHome(RUN_ID);
    }).not.toThrow();
  });

  // 囲いの中のコマンドは、自分のファイルを、消せないようにできる。ここでは、入れ物を書けないようにして、消すのを失敗させる。
  test("that cannot be removed do not keep the others", async () => {
    const stuck = join(runsDir, "0190a3b4-1c2d-7e3f-8a9b-000000000000");
    mkdirSync(join(stuck, "home.removing-1"), { recursive: true });
    chmodSync(stuck, 0o555);
    add("home/.cargo");

    const failure = await rejection(
      createRunFolders({ runsDir }).removeUnusedHomes(),
    );
    chmodSync(stuck, 0o755);

    expect([failure, readdirSync(join(runsDir, RUN_ID))]).toMatchObject([
      { message: "1 home(s) could not be removed" },
      [],
    ]);
  });

  test("are looked for only in the folders of runs", async () => {
    mkdirSync(join(runsDir, "other/home"), { recursive: true });

    await createRunFolders({ runsDir }).removeUnusedHomes();

    expect(existsSync(join(runsDir, "other/home"))).toBe(true);
  });

  test("are not looked for before the first run", async () => {
    const folders = createRunFolders({ runsDir: join(runsDir, "missing") });

    expect(await rejection(folders.removeUnusedHomes())).toBeUndefined();
  });
});
