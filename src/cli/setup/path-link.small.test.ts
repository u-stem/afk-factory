import { describe, expect, test } from "bun:test";

import {
  fakeHost,
  HOME,
  ROOT,
  TOOLS_DIR,
} from "@/cli/service/service.test-support";
import { inspectPathLink, launcherPath, placeCli } from "@/cli/setup/path-link";

const LAUNCHER = `${ROOT}/bin/afktory`;
const LOCAL = `${HOME}/.local/bin`;
const BUN_BIN = `${HOME}/.bun/bin`;
const OTHER = "/Users/example/other/bin/afktory";

// PATH に、決まったフォルダを並べた偽の環境。フォルダは、すべて存在して、書き込める。
function fake(
  path: readonly string[],
  options: Parameters<typeof fakeHost>[0] = {},
) {
  return fakeHost({
    env: { PATH: path.join(":"), HOME },
    directories: [LOCAL, BUN_BIN],
    ...options,
  });
}

describe("launcherPath", () => {
  test("is the bin/afktory of the checkout", () => {
    expect(launcherPath(fakeHost().host)).toBe(LAUNCHER);
  });
});

describe("inspectPathLink", () => {
  test("says a link to this checkout is linked", async () => {
    const { host } = fake([LOCAL, TOOLS_DIR], {
      links: { [`${LOCAL}/afktory`]: LAUNCHER },
    });

    expect(await inspectPathLink(host)).toEqual({
      kind: "linked",
      path: `${LOCAL}/afktory`,
    });
  });

  test("follows a chain of links, as bun link makes", async () => {
    const { host } = fake([BUN_BIN], {
      links: {
        [`${BUN_BIN}/afktory`]: "/Users/example/.bun/global/afktory",
        "/Users/example/.bun/global/afktory": LAUNCHER,
      },
    });

    expect(await inspectPathLink(host)).toMatchObject({ kind: "linked" });
  });

  test("says the launcher itself is linked when its folder is on the PATH", async () => {
    const { host } = fake([`${ROOT}/bin`]);

    expect(await inspectPathLink(host)).toEqual({
      kind: "linked",
      path: LAUNCHER,
    });
  });

  test("compares with the path of the launcher when it cannot be resolved", async () => {
    const { host } = fake([LOCAL], {
      links: { [`${LOCAL}/afktory`]: LAUNCHER },
    });
    const unresolved = {
      ...host,
      files: {
        ...host.files,
        realPath: async (path: string) =>
          path === LAUNCHER ? undefined : host.files.realPath(path),
      },
    };

    expect(await inspectPathLink(unresolved)).toMatchObject({ kind: "linked" });
  });

  test("says a link to another checkout is elsewhere", async () => {
    const { host } = fake([LOCAL], {
      links: { [`${LOCAL}/afktory`]: OTHER },
      extraExecutables: [OTHER],
    });

    expect(await inspectPathLink(host)).toEqual({
      kind: "elsewhere",
      path: `${LOCAL}/afktory`,
      entry: "symlink",
      target: OTHER,
    });
  });

  test("skips a file that cannot run, as a shell does", async () => {
    const { host } = fake([LOCAL, BUN_BIN], {
      texts: { [`${LOCAL}/afktory`]: "notes" },
      links: { [`${BUN_BIN}/afktory`]: LAUNCHER },
    });

    expect(await inspectPathLink(host)).toEqual({
      kind: "linked",
      path: `${BUN_BIN}/afktory`,
    });
  });

  test("skips a folder named afktory, as a shell does", async () => {
    const { host } = fake([LOCAL, BUN_BIN], {
      directories: [LOCAL, BUN_BIN, `${LOCAL}/afktory`],
      links: { [`${BUN_BIN}/afktory`]: LAUNCHER },
    });

    expect(await inspectPathLink(host)).toMatchObject({
      kind: "linked",
      path: `${BUN_BIN}/afktory`,
    });
  });

  test("skips a broken link, as a shell does", async () => {
    const { host } = fake([LOCAL, BUN_BIN], {
      links: {
        [`${LOCAL}/afktory`]: "/gone/afktory",
        [`${BUN_BIN}/afktory`]: LAUNCHER,
      },
    });

    expect(await inspectPathLink(host)).toMatchObject({
      kind: "linked",
      path: `${BUN_BIN}/afktory`,
    });
  });

  test("says a broken link in the first place blocks it", async () => {
    const { host } = fake([LOCAL, BUN_BIN], {
      links: { [`${LOCAL}/afktory`]: "/gone/afktory" },
    });

    expect(await inspectPathLink(host)).toEqual({
      kind: "blocked",
      path: `${LOCAL}/afktory`,
      entry: "symlink",
      target: undefined,
    });
  });

  test("does not look at a place that is not on the PATH for a blocking entry", async () => {
    const { host } = fake([BUN_BIN], {
      texts: { [`${LOCAL}/afktory`]: "notes" },
    });

    expect(await inspectPathLink(host)).toEqual({
      kind: "place",
      dir: BUN_BIN,
    });
  });

  test("reads only the first afktory on the PATH", async () => {
    const { host } = fake([LOCAL, BUN_BIN], {
      links: { [`${LOCAL}/afktory`]: OTHER, [`${BUN_BIN}/afktory`]: LAUNCHER },
      extraExecutables: [OTHER],
    });

    expect(await inspectPathLink(host)).toMatchObject({
      kind: "elsewhere",
      path: `${LOCAL}/afktory`,
    });
  });

  test("skips relative and empty entries of the PATH", async () => {
    const { host } = fake(["", "bin", ".", LOCAL]);

    expect(await inspectPathLink(host)).toEqual({ kind: "place", dir: LOCAL });
  });

  test("reads a folder written with a trailing slash", async () => {
    const { host } = fake([`${LOCAL}/`]);

    expect(await inspectPathLink(host)).toEqual({ kind: "place", dir: LOCAL });
  });

  test("reads a folder that is twice in the PATH once", async () => {
    const { host } = fake([LOCAL, LOCAL], {
      links: { [`${LOCAL}/afktory`]: LAUNCHER },
    });

    expect(await inspectPathLink(host)).toMatchObject({ kind: "linked" });
  });

  test("copes with a PATH that is not set", async () => {
    const { host } = fake([], { env: {} });

    expect(await inspectPathLink(host)).toMatchObject({ kind: "none" });
  });

  test("prefers ~/.local/bin over ~/.bun/bin", async () => {
    const { host } = fake([BUN_BIN, LOCAL]);

    expect(await inspectPathLink(host)).toEqual({ kind: "place", dir: LOCAL });
  });

  test("falls back to ~/.bun/bin when ~/.local/bin is not on the PATH", async () => {
    const { host } = fake([BUN_BIN, TOOLS_DIR]);

    expect(await inspectPathLink(host)).toEqual({
      kind: "place",
      dir: BUN_BIN,
    });
  });

  test("skips a folder that cannot be written", async () => {
    const { host } = fake([LOCAL, BUN_BIN], { unwritable: [LOCAL] });

    expect(await inspectPathLink(host)).toEqual({
      kind: "place",
      dir: BUN_BIN,
    });
  });

  test("skips a folder that does not exist", async () => {
    const { host } = fake([LOCAL, BUN_BIN], { directories: [BUN_BIN] });

    expect(await inspectPathLink(host)).toEqual({
      kind: "place",
      dir: BUN_BIN,
    });
  });

  test("does not use a folder of the home that is not a preferred one", async () => {
    const { host } = fake([`${HOME}/bin`], { directories: [`${HOME}/bin`] });

    expect(await inspectPathLink(host)).toMatchObject({ kind: "none" });
  });

  test("says there is no place when none of the folders can be used", async () => {
    const { host } = fake([TOOLS_DIR, "/usr/bin"]);

    expect(await inspectPathLink(host)).toEqual({
      kind: "none",
      suggestedOnPath: false,
    });
  });

  test("remembers that ~/.local/bin is on the PATH when it cannot be written", async () => {
    const { host } = fake([LOCAL], { unwritable: [LOCAL] });

    expect(await inspectPathLink(host)).toEqual({
      kind: "none",
      suggestedOnPath: true,
    });
  });
});

describe("placeCli", () => {
  test("reports a link that is already there as done before", async () => {
    const { host } = fake([LOCAL], {
      links: { [`${LOCAL}/afktory`]: LAUNCHER },
    });

    expect(await placeCli(host, false)).toEqual({
      state: "ok",
      label: "CLI",
      text: "PATH にあります",
      sub: `${LOCAL}/afktory`,
    });
  });

  test("makes the link to the launcher", async () => {
    const { host, memory } = fake([LOCAL]);

    await placeCli(host, false);

    expect(memory.log).toEqual([`symlink ${LOCAL}/afktory ${LAUNCHER}`]);
  });

  test("says it made the link", async () => {
    const { host } = fake([LOCAL]);

    expect(await placeCli(host, false)).toEqual({
      state: "done",
      label: "CLI",
      text: "PATH に置きました",
      sub: `${LOCAL}/afktory`,
      next: [{ label: "リンク先", path: LAUNCHER }],
    });
  });

  test("does the second run without changing anything", async () => {
    const { host, memory } = fake([LOCAL]);
    await placeCli(host, false);
    const logged = memory.log.length;

    const second = await placeCli(host, false);

    expect([second.state, memory.log.length]).toEqual(["ok", logged]);
  });

  test("makes nothing when it only checks", async () => {
    const { host, memory } = fake([LOCAL]);

    await placeCli(host, true);

    expect(memory.log).toEqual([]);
  });

  test("tells how to make the link when it only checks", async () => {
    const { host } = fake([LOCAL]);

    expect(await placeCli(host, true)).toEqual({
      state: "needs",
      label: "CLI",
      text: "PATH にありません",
      next: [
        { label: "置き場所", path: `${LOCAL}/afktory` },
        "置くには、次を実行してください。",
        { command: `${LAUNCHER} setup` },
      ],
    });
  });

  test("does not overwrite a link to another checkout", async () => {
    const { host, memory } = fake([LOCAL], {
      links: { [`${LOCAL}/afktory`]: OTHER },
      extraExecutables: [OTHER],
    });

    await placeCli(host, false);

    expect(memory.log).toEqual([]);
  });

  test("tells where a link to another checkout leads and how to remove it", async () => {
    const { host } = fake([LOCAL], {
      links: { [`${LOCAL}/afktory`]: OTHER },
      extraExecutables: [OTHER],
    });

    expect(await placeCli(host, false)).toEqual({
      state: "needs",
      label: "CLI",
      text: "別の afktory が PATH にあります",
      sub: `${LOCAL}/afktory`,
      next: [
        `リンクです。リンク先は、${OTHER} です。`,
        "上書きしません。",
        "このチェックアウトのものに替えるなら、先に外してください。",
        { command: `rm ${LOCAL}/afktory` },
        `外さずに使うときは、${LAUNCHER} を、パスを付けて呼んでください。`,
      ],
    });
  });

  test("tells that a regular file of the PATH is another afktory and offers to move it aside", async () => {
    const { host } = fake([LOCAL], {
      texts: { [`${LOCAL}/afktory`]: "#!/bin/sh" },
      extraExecutables: [`${LOCAL}/afktory`],
    });

    expect(await placeCli(host, false)).toEqual({
      state: "needs",
      label: "CLI",
      text: "別の afktory が PATH にあります",
      sub: `${LOCAL}/afktory`,
      next: [
        "ファイルです。",
        "上書きしません。",
        "このチェックアウトのものに替えるなら、先に別の名前へ移してください。",
        { command: `mv ${LOCAL}/afktory ${LOCAL}/afktory.bak` },
        `外さずに使うときは、${LAUNCHER} を、パスを付けて呼んでください。`,
      ],
    });
  });

  test("names the link itself when the target of a runnable link cannot be resolved", async () => {
    const { host } = fake([LOCAL], {
      links: { [`${LOCAL}/afktory`]: OTHER },
      extraExecutables: [OTHER],
    });
    const unresolved = {
      ...host,
      files: {
        ...host.files,
        realPath: async (path: string) =>
          path === `${LOCAL}/afktory` ? undefined : host.files.realPath(path),
      },
    };

    const outcome = await placeCli(unresolved, false);

    expect(outcome.next?.[0]).toBe(
      `リンクです。リンク先は、${LOCAL}/afktory です。`,
    );
  });

  test("never offers to remove a regular file", async () => {
    const { host } = fake([LOCAL], {
      texts: { [`${LOCAL}/afktory`]: "#!/bin/sh" },
      extraExecutables: [`${LOCAL}/afktory`],
    });

    const outcome = await placeCli(host, false);

    expect(JSON.stringify(outcome.next)).not.toContain("rm ");
  });

  test("tells that a broken link blocks the place, and the exact path to remove", async () => {
    const { host, memory } = fake([LOCAL], {
      links: { [`${LOCAL}/afktory`]: "/gone/afktory" },
    });

    const outcome = await placeCli(host, false);

    expect([outcome, memory.log]).toEqual([
      {
        state: "needs",
        label: "CLI",
        text: "壊れたリンクがあり、リンクを置けません",
        sub: `${LOCAL}/afktory`,
        next: [
          "リンク先がないので、外しても、困ることはありません。",
          "自動では、外しません。",
          "外してください。",
          { command: `rm ${LOCAL}/afktory` },
          "そのあとで、もう一度実行してください。",
        ],
      },
      [],
    ]);
  });

  test("tells that a link to something that cannot run blocks the place", async () => {
    const { host } = fake([LOCAL], {
      links: { [`${LOCAL}/afktory`]: "/Users/example/notes.txt" },
      texts: { "/Users/example/notes.txt": "x" },
    });

    expect(await placeCli(host, false)).toEqual({
      state: "needs",
      label: "CLI",
      text: "実行できないものへのリンクがあり、リンクを置けません",
      sub: `${LOCAL}/afktory`,
      next: [
        "リンク先は、/Users/example/notes.txt です。",
        "自動では、外しません。",
        "外すときは、次を実行してください。",
        { command: `rm ${LOCAL}/afktory` },
        "そのあとで、もう一度実行してください。",
      ],
    });
  });

  test("tells that a file that cannot run blocks the place, and offers to move it", async () => {
    const { host, memory } = fake([LOCAL], {
      texts: { [`${LOCAL}/afktory`]: "notes" },
    });

    const outcome = await placeCli(host, false);

    expect([outcome, memory.log]).toEqual([
      {
        state: "needs",
        label: "CLI",
        text: "afktory という実行できないものがあり、リンクを置けません",
        sub: `${LOCAL}/afktory`,
        next: [
          "実行できないファイルです。",
          "自動では、動かしません。",
          "別の名前へ移してください。",
          { command: `mv ${LOCAL}/afktory ${LOCAL}/afktory.bak` },
          "そのあとで、もう一度実行してください。",
        ],
      },
      [],
    ]);
  });

  test("tells that a folder blocks the place, without a command", async () => {
    const { host } = fake([LOCAL], {
      directories: [LOCAL, `${LOCAL}/afktory`],
    });

    const outcome = await placeCli(host, false);

    expect(outcome.next).toEqual([
      "フォルダです。",
      "自動では、動かしません。",
      "別の場所へ移すか、外してください。",
      "そのあとで、もう一度実行してください。",
    ]);
  });

  test("tells the same when it only checks", async () => {
    const { host } = fake([LOCAL], {
      links: { [`${LOCAL}/afktory`]: "/gone/afktory" },
    });

    expect((await placeCli(host, true)).text).toBe(
      "壊れたリンクがあり、リンクを置けません",
    );
  });

  test("tells how to link by hand when there is no place", async () => {
    const { host } = fake([TOOLS_DIR]);

    expect(await placeCli(host, false)).toEqual({
      state: "needs",
      label: "CLI",
      text: "PATH になく、リンクを置けるフォルダもありません",
      next: [
        "PATH にあるフォルダにリンクを置いてください。次の例は、~/.local/bin に置きます。",
        { command: `mkdir -p ${LOCAL}` },
        { command: `ln -s ${LAUNCHER} ${LOCAL}/afktory` },
        "~/.local/bin が PATH になければ、シェルの設定（~/.zshrc など）に、次の行を追加してください。",
        { command: `export PATH="${LOCAL}:$PATH"` },
        "シェルの設定は、書き換えません。",
      ],
    });
  });

  test("leaves out the PATH line when ~/.local/bin is already on the PATH", async () => {
    const { host } = fake([LOCAL], { unwritable: [LOCAL] });

    const outcome = await placeCli(host, false);

    expect(outcome.next).toEqual([
      "PATH にあるフォルダにリンクを置いてください。次の例は、~/.local/bin に置きます。",
      { command: `mkdir -p ${LOCAL}` },
      { command: `ln -s ${LAUNCHER} ${LOCAL}/afktory` },
      "シェルの設定は、書き換えません。",
    ]);
  });

  test("quotes a folder that the shell would expand in the PATH line", async () => {
    const { host } = fake([TOOLS_DIR]);

    const outcome = await placeCli({ ...host, home: "/Users/a$b" }, false);

    expect(outcome.next).toContainEqual({
      command: `export PATH='/Users/a$b/.local/bin:'"$PATH"`,
    });
  });

  test("writes the folder as it is in the PATH line when it has a space", async () => {
    const { host } = fake([TOOLS_DIR]);

    const outcome = await placeCli({ ...host, home: "/Users/a b" }, false);

    expect(outcome.next).toContainEqual({
      command: `export PATH="/Users/a b/.local/bin:$PATH"`,
    });
  });

  test("makes nothing when it tells how to link by hand", async () => {
    const { host, memory } = fake([TOOLS_DIR]);

    await placeCli(host, false);

    expect(memory.log).toEqual([]);
  });

  test("says so when the link cannot be made", async () => {
    const { host } = fake([LOCAL]);
    const failing = {
      ...host,
      files: {
        ...host.files,
        makeSymlink: async () => {
          throw new Error("EEXIST: file already exists");
        },
      },
    };

    expect(await placeCli(failing, false)).toEqual({
      state: "needs",
      label: "CLI",
      text: "リンクを置けませんでした",
      sub: `${LOCAL}/afktory`,
      next: ["Error: EEXIST: file already exists"],
    });
  });
});
