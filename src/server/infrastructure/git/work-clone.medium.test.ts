import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  copyObjects,
  prepareWorkClone,
  requireSelfContained,
} from "@/server/infrastructure/git/work-clone";

const URL = String.raw`https://example.com/a"b\c.git`;

let folder: string;
const at = (path: string) => join(folder, path);
const put = (path: string, text: string) => {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text);
};

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "work-clone-"));
  put("own.git/config", "[core]\n\tbare = true\n");
  put("own.git/objects/ab/mine", "mine");
  put("shared.git/objects/ab/both", "shared");
  put("shared.git/objects/pack/a.pack", "shared");
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

test("the settings of a new clone come after those of git", () => {
  prepareWorkClone(at("own.git"), URL);

  const git = Bun.spawnSync([
    "git",
    "config",
    "--file",
    at("own.git/config"),
    "--list",
  ]);
  expect(git.stdout.toString().trimEnd().split("\n")).toEqual([
    "core.bare=true",
    `remote.origin.url=${URL}`,
    "gc.auto=0",
    "maintenance.auto=false",
  ]);
});

describe("copyObjects", () => {
  const copy = () => copyObjects(at("shared.git"), at("own.git"));
  const read = (path: string) => readFileSync(at(path), "utf8");

  test("adds the shared objects to those of the run", async () => {
    await copy();

    expect(
      ["ab/mine", "ab/both", "pack/a.pack"].map((name) =>
        read(`own.git/objects/${name}`),
      ),
    ).toEqual(["mine", "shared", "shared"]);
  });

  // git のオブジェクトは、読むだけのファイルである。2回目の写しが、上書きしようとして失敗しないこと。
  test("can be done again", async () => {
    chmodSync(at("shared.git/objects/pack/a.pack"), 0o444);
    await copy();
    put("shared.git/objects/cd/new", "new");

    await copy();

    expect(read("own.git/objects/cd/new")).toBe("new");
  });

  // ほかの実行の fetch が、作っては消すファイルである。
  test("leaves out the files that a fetch has not finished", async () => {
    put("shared.git/objects/pack/tmp_idx_1", "half");
    put("shared.git/objects/pack/a.keep", "");

    await copy();

    expect(readdirSync(at("own.git/objects/pack"))).toEqual(["a.pack"]);
  });

  test("fails when the shared clone is gone", async () => {
    rmSync(at("shared.git"), { recursive: true });

    expect(await copy().catch((error: unknown) => String(error))).toContain(
      "ENOENT",
    );
  });

  // 写している間に、ほかの実行の fetch が、ファイルを消すことがある。
  test("starts over when a file disappears halfway", async () => {
    let calls = 0;
    await copyObjects(at("shared.git"), at("own.git"), async (...args) => {
      calls += 1;
      if (calls === 1) await cp(at("gone"), at("own.git/objects/gone"));
      await cp(...args);
    });

    expect([calls, read("own.git/objects/pack/a.pack")]).toEqual([2, "shared"]);
  });

  // ハードリンクだと、作業のコマンドが、共有の複製の中身を書き換えられる。
  test("does not share the files with the shared clone", async () => {
    await copy();

    writeFileSync(at("own.git/objects/ab/both"), "forged");

    expect(read("shared.git/objects/ab/both")).toBe("shared");
  });
});

describe("requireSelfContained", () => {
  const check = async () => {
    try {
      await requireSelfContained(at("own.git"));
      return "passed";
    } catch (error) {
      return String(error);
    }
  };

  test("accepts a clone with objects of its own", async () => {
    expect(await check()).toBe("passed");
  });

  // フックをリンクで入れる道具がある。ファクトリーの git は、フックを読まない。
  test.each([
    ["the repository", "own.git"],
    ["a submodule", "own.git/worktrees/w/modules/sub"],
    ["a submodule in a folder", "own.git/worktrees/w/modules/lib/sub"],
  ])("accepts hooks of %s that are links", async (_what, repository) => {
    put(`${repository}/HEAD`, "ref: refs/heads/main\n");
    mkdirSync(at(`${repository}/objects`), { recursive: true });
    mkdirSync(at(`${repository}/hooks`));
    symlinkSync(at("private.git"), at(`${repository}/hooks/pre-commit`));

    expect(await check()).toBe("passed");
  });

  // どれも、作業のコマンドができることである。リンクの先は、囲いや VM の中からは読めない場所でもよい。
  test.each<[string, () => void, () => string]>([
    [
      "borrows from another repository",
      () => {
        put(
          "own.git/objects/info/alternates",
          `${at("private.git/objects")}\n`,
        );
      },
      () => "borrows from another repository",
    ],
    [
      "has a link in place of an object",
      () => symlinkSync(at("private.git"), at("own.git/objects/ab/cd")),
      () => `has a link: ${at("own.git/objects/ab/cd")}`,
    ],
    [
      "has a link in place of its objects",
      () => {
        renameSync(at("own.git/objects"), at("moved"));
        symlinkSync(at("moved"), at("own.git/objects"));
      },
      () => `has a link: ${at("own.git/objects")}`,
    ],
    [
      "has a link among its refs",
      () => {
        mkdirSync(at("own.git/refs"));
        symlinkSync(at("private.git"), at("own.git/refs/heads"));
      },
      () => `has a link: ${at("own.git/refs/heads")}`,
    ],
    // フックの置き場ではないのに、名前が `hooks` のフォルダ。
    ...[
      ["its branches", "refs/heads/hooks"],
      [
        "the branches of a submodule",
        "worktrees/w/modules/sub/refs/heads/hooks",
      ],
      ["a submodule named hooks", "worktrees/w/modules/lib/hooks"],
    ].map(([what, path]): [string, () => void, () => string] => [
      `has a link in ${what}`,
      () => {
        mkdirSync(at(`own.git/${path}`), { recursive: true });
        symlinkSync(at("private.git"), at(`own.git/${path}/a`));
      },
      () => `has a link: ${at(`own.git/${path}/a`)}`,
    ]),
    [
      "has a link in a submodule",
      () => {
        mkdirSync(at("own.git/worktrees/w/modules"), { recursive: true });
        symlinkSync(at("private.git"), at("own.git/worktrees/w/modules/sub"));
      },
      () => `has a link: ${at("own.git/worktrees/w/modules/sub")}`,
    ],
    [
      "is a link itself",
      () => {
        renameSync(at("own.git"), at("moved"));
        symlinkSync(at("moved"), at("own.git"));
      },
      () => `has a link: ${at("own.git")}`,
    ],
    [
      "is gone",
      () => {
        rmSync(at("own.git"), { recursive: true });
      },
      () => "is missing",
    ],
    // リンクの先に入ると、数え終わらない。
    [
      "has a link that leads back to it",
      () => symlinkSync(at("own.git"), at("own.git/objects/a")),
      () => `has a link: ${at("own.git/objects/a")}`,
    ],
  ])("refuses a clone that %s", async (_what, change, reason) => {
    change();

    expect(await check()).toBe(`Error: the clone of the run ${reason()}`);
  });
});
