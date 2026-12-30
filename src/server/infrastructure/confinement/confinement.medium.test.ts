import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type { ConfinedPaths } from "@/server/domain/run-place";
import { createConfinement } from "@/server/infrastructure/confinement/confinement";

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

// 本物の囲いを使えるか。macOS でないときと、もう囲いの中にいるときは、使えない(囲いは重ねられない)。
const USABLE =
  process.platform === "darwin" &&
  Bun.spawnSync([SANDBOX_EXEC, "-p", "(version 1)(allow default)", "/bin/ls"])
    .success;

let folder: string;

// 偽のホームと、その中のファクトリーの置き場を作る。本物のホームには触れない。
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "confinement-")));
  for (const [path, text] of [
    ["home/.ssh/key", "secret"],
    ["home/.zshrc", "rc"],
    ["home/ws/other/.env", "secret"],
    ["home/.tools/bin", "tool"],
    ["home/Library/Caches/tool", "cache"],
    ["home/Library/Keychains/login", "secret"],
    ["home/.cache/theme.zsh", "sourced"],
    ["home/data/claude/login", "secret"],
    ["home/data/runs/other/file", "secret"],
    ["home/data/runs/r1/agent.jsonl", "log"],
    ["home/data/runs/r1/worktree/file", "mine"],
    ["home/data/runs/r1/worktree/.git", "gitdir: x"],
    ["home/data/repos/clone.git/HEAD", "ref"],
    ["home/data/repos/clone.git/config", "[core]"],
    ["home/data/repos/clone.git/info/attributes", ""],
    ["home/data/repos/clone.git/hooks/pre-commit", ""],
    ["home/data/repos/clone.git/worktrees/w/commondir", "../.."],
    ["home/data/cache/bun/zod", "cached"],
    ["home/data/gh-empty/config.yml", "empty"],
    ["home/.moved/live.db", "secret"],
    ["home/.moved/live.db-wal", "secret"],
    ["home/.moved/backups/old.db", "secret"],
    ["home/.moved/tool", "tool"],
    ["temp/file", "temp"],
    ["temp/live.db", "secret"],
    ["temp/xcrun_db", "tools"],
  ] as const) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const at = (path: string) => join(folder, path);

// どのテストも待ち受けないポート。
const UNUSED_PORT = 1;

function confinement(
  command = SANDBOX_EXEC,
  deniedPort = UNUSED_PORT,
  databasePath = "home/.moved/live.db",
) {
  return createConfinement({
    command,
    home: at("home"),
    dataFolders: [at("home/data")],
    databasePath: at(databasePath),
    readableFolders: [at("home/data/gh-empty")],
    cacheDir: at("home/data/cache"),
    systemTempFolders: [at("temp")],
    deniedPorts: () => [deniedPort],
  });
}

const paths = (data = "home/data"): ConfinedPaths => ({
  worktree: at(`${data}/runs/r1/worktree`),
  clone: at(`${data}/repos/clone.git`),
  outputs: [at(`${data}/runs/r1/report.json`)],
  runFolders: [at(`${data}/runs/r1`)],
});

// 囲いの中で、作業のフォルダからシェルのコマンドを流す。`$DATA` は、偽の置き場である。
function confined(command: string, deniedPort?: number) {
  return Bun.spawnSync(
    confinement(SANDBOX_EXEC, deniedPort).wrap(paths(), [
      "/bin/sh",
      "-c",
      command,
    ]),
    {
      cwd: paths().worktree,
      env: { HOME: at("home"), DATA: at("home/data"), TEMP: at("temp") },
    },
  );
}

const works = (command: string) => confined(command).exitCode === 0;

describe.skipIf(!USABLE)("a command in the confinement", () => {
  test.each([
    ["the worktree", "/bin/cat file"],
    ["the files of the run", "/bin/cat ../agent.jsonl"],
    ["the clone", "/bin/cat $DATA/repos/clone.git/HEAD"],
    ["the empty settings of gh", "/bin/cat $DATA/gh-empty/config.yml"],
    ["a tool in a hidden folder of the home", "/bin/cat ~/.tools/bin"],
    ["the settings of the shell", "/bin/cat ~/.zshrc"],
    ["another file next to a moved database", "/bin/cat ~/.moved/tool"],
    ["a cache of the user", "/bin/cat ~/Library/Caches/tool"],
    ["the names in the folders above the run", "/bin/ls ../../.. ../.. ~"],
  ])("reads %s", (_what, command) => {
    expect(works(command)).toBe(true);
  });

  test.each([
    ["the keys of SSH", "/bin/cat ~/.ssh/key"],
    ["the keychains", "/bin/cat ~/Library/Keychains/login"],
    ["another repository of the user", "/bin/cat ~/ws/other/.env"],
    ["the login of the factory", "/bin/cat $DATA/claude/login"],
    ["another run", "/bin/cat $DATA/runs/other/file"],
    ["a database that was moved", "/bin/cat ~/.moved/live.db"],
    ["the files next to that database", "/bin/cat ~/.moved/live.db-wal"],
    ["the backups of that database", "/bin/cat ~/.moved/backups/old.db"],
  ])("cannot read %s", (_what, command) => {
    expect(works(command)).toBe(false);
  });

  test.each([
    ["the worktree", "echo 1 > file"],
    ["the report of a command", "echo 1 > ../report.json"],
    ["the clone", "echo 1 > $DATA/repos/clone.git/HEAD"],
    [
      "a hook, which the factory never runs",
      "echo 1 > $DATA/repos/clone.git/hooks/pre-commit",
    ],
    [
      "the index of the worktree",
      "echo 1 > $DATA/repos/clone.git/worktrees/w/index",
    ],
    ["the caches of the factory", "echo 1 > $DATA/cache/bun/zod"],
    ["the temporary folder of macOS", "echo 1 > $TEMP/file"],
    [
      "what a tool for hooks keeps next to the attributes",
      "echo 1 > $DATA/repos/clone.git/info/lefthook.checksum",
    ],
  ])("writes %s", (_what, command) => {
    expect(works(command)).toBe(true);
  });

  test.each([
    ["the settings of the shell", "echo 1 >> ~/.zshrc"],
    ["what the shell reads from a cache", "echo 1 > ~/.cache/theme.zsh"],
    ["a cache of the user", "echo 1 > ~/Library/Caches/tool"],
    [
      "the settings of the shell by a hard link",
      "/bin/ln ~/.zshrc z && echo 1 >> z",
    ],
    ["the empty settings of gh", "echo 1 > $DATA/gh-empty/config.yml"],
    ["another run", "echo 1 > $DATA/runs/other/file"],
    [
      "the log of the agent, which the factory appends to",
      "echo 1 > ../agent.jsonl",
    ],
    ["the place of the tools of Xcode", "echo 1 > $TEMP/xcrun_db"],
    [
      "that place in capitals before it is there",
      "echo 1 > $TEMP/XCRUN_DB-new",
    ],
  ])("cannot write %s", (_what, command) => {
    expect(works(command)).toBe(false);
  });

  // 囲いの外の git が、ここに書いたコマンドを動かす。
  test.each([
    ["the pointer of the worktree", "echo 1 > .git"],
    ["the settings", "echo 1 > $DATA/repos/clone.git/config"],
    [
      "the settings by a rename",
      "echo 1 > $DATA/repos/clone.git/c && /bin/mv $DATA/repos/clone.git/c $DATA/repos/clone.git/config",
    ],
    [
      "the settings of a worktree",
      "echo 1 > $DATA/repos/clone.git/worktrees/w/config.worktree",
    ],
    [
      "the place of the settings of the clone",
      "echo x > $DATA/repos/clone.git/commondir",
    ],
    // macOS のディスクは、大文字と小文字を区別しない。
    ["the same place in capitals", "echo x > $DATA/repos/clone.git/COMMONDIR"],
    ["the settings in capitals", "echo 1 > $DATA/repos/clone.git/CONFIG"],
    ["the attributes", "echo 1 > $DATA/repos/clone.git/info/attributes"],
    [
      "the place of the clone",
      "echo 1 > $DATA/repos/clone.git/worktrees/w/commondir",
    ],
    [
      "the folder of a worktree",
      "/bin/mv $DATA/repos/clone.git/worktrees/w $DATA/repos/clone.git/x",
    ],
  ])("cannot write what git reads outside: %s", (_what, command) => {
    expect(works(command)).toBe(false);
  });

  // 次のコマンドの囲いは、リンクをたどった先を許す。差し替えられると、ホームの全体に届く。
  test.each([
    ["the worktree", "$DATA/runs/r1/worktree"],
    ["the clone", "$DATA/repos/clone.git"],
    ["the caches", "$DATA/cache"],
    ["the temporary folder", "$TEMP"],
  ])("cannot replace %s with a link", (_what, root) => {
    confined(`/bin/rm -rf ${root}; /bin/ln -s ~ ${root}`);

    expect(works(`[ -L ${root} ]`)).toBe(false);
  });

  test.each([
    ["in a folder that tools may read", "home/Library/live.db"],
    ["behind a link", "home/.link.db"],
  ])("cannot read a database %s", (_where, path) => {
    writeFileSync(at("home/Library/live.db"), "secret");
    symlinkSync(at("home/Library/live.db"), at("home/.link.db"));

    const { success } = Bun.spawnSync(
      confinement(SANDBOX_EXEC, UNUSED_PORT, path).wrap(paths(), [
        "/bin/cat",
        at("home/Library/live.db"),
      ]),
    );

    expect(success).toBe(false);
  });

  test("cannot read a login that is kept elsewhere behind a link", () => {
    symlinkSync(at("home/.tools"), at("home/.aws"));

    expect(works("/bin/cat ~/.tools/bin")).toBe(false);
  });

  // 履歴を残さないために、こうする人がいる。
  test("can read /dev/null when a private file is a link to it", () => {
    symlinkSync("/dev/null", at("home/.bash_history"));

    expect(works("/bin/cat < /dev/null")).toBe(true);
  });

  test("cannot touch a database that was moved to a temporary folder", () => {
    const tried = ["/bin/cat", "/bin/rm"].map(
      (tool) =>
        Bun.spawnSync(
          confinement(SANDBOX_EXEC, UNUSED_PORT, "temp/live.db").wrap(paths(), [
            tool,
            at("temp/live.db"),
          ]),
        ).success,
    );

    expect(tried).toEqual([false, false]);
  });

  test("cannot reach a forbidden port of this Mac", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("ok"),
    });
    const reach = `/usr/bin/nc -z -w 2 127.0.0.1 ${server.port}`;

    const reached = [UNUSED_PORT, server.port].map(
      (denied) => confined(reach, denied).exitCode === 0,
    );

    await server.stop(true);
    expect(reached).toEqual([true, false]);
  });

  test("reaches a socket in its own folder, but not one in the home", () => {
    const listeners = ["home/data/cache/s", "home/.s"].map((path) =>
      Bun.listen({ unix: at(path), socket: { data() {} } }),
    );

    const reached = ["$DATA/cache/s", "~/.s"].map((path) =>
      works(`echo | /usr/bin/nc -w 1 -U ${path}`),
    );

    for (const listener of listeners) listener.stop(true);
    expect(reached).toEqual([true, false]);
  });

  test("cannot start a tool that runs programs outside", () => {
    expect(works("/usr/bin/osascript -e 1")).toBe(false);
  });

  test("runs ps, which needs to leave the confinement", () => {
    expect(works("/bin/ps -p $$")).toBe(true);
  });

  test("keeps the exit code of a command that was stopped by a signal", () => {
    expect(confined("/bin/sh -c 'kill -TERM $$'; exit $?").exitCode).toBe(143);
  });

  test("follows a link to the data of the factory", () => {
    symlinkSync(at("home/data"), at("home/.link"));
    const linked = createConfinement({
      command: SANDBOX_EXEC,
      home: at("home"),
      dataFolders: [at("home/.link")],
      databasePath: at("home/data/live.db"),
      readableFolders: [],
      cacheDir: at("home/.link/cache"),
      systemTempFolders: [],
      deniedPorts: () => [UNUSED_PORT],
    });

    const read = (path: string) =>
      Bun.spawnSync(linked.wrap(paths("home/.link"), ["/bin/cat", at(path)]))
        .success;

    expect([
      read("home/data/runs/r1/worktree/file"),
      read("home/data/claude/login"),
    ]).toEqual([true, false]);
  });

  test("commits in a worktree of a real clone", () => {
    const git = (...args: string[]) =>
      Bun.spawnSync(["git", ...args], { env: { PATH: process.env.PATH } });
    const { worktree, clone } = paths();
    for (const path of [worktree, clone]) rmSync(path, { recursive: true });
    git("init", "--quiet", "--bare", "--initial-branch=main", clone);
    git("-C", clone, "worktree", "add", "--quiet", "--orphan", worktree);

    const { stderr, exitCode } = Bun.spawnSync(
      confinement().wrap(paths(), [
        "/bin/sh",
        "-c",
        "echo 1 > a && git add a && git -c user.name=n -c user.email=e@example.com commit --quiet -m a && git status --porcelain",
      ]),
      { cwd: worktree, env: { PATH: process.env.PATH, HOME: at("home") } },
    );

    expect([exitCode, stderr.toString()]).toEqual([0, ""]);
  });

  test("passes the check", async () => {
    expect(await confinement().check(paths())).toBeUndefined();
  });
});

describe("the check of the confinement", () => {
  const check = (body: string) => {
    placeFakeCommand(at("fake"), body);
    return confinement(at("fake")).check(paths());
  };

  test("finds nothing wrong when the command inside succeeds", async () => {
    expect(await check("exit 0")).toBeUndefined();
  });

  test("takes a folder of the run that is not there yet", async () => {
    placeFakeCommand(at("fake"), "exit 0");

    expect(
      await confinement(at("fake")).check({
        ...paths(),
        runFolders: [at("home/data/runs/later")],
      }),
    ).toBeUndefined();
  });

  test("tells that the data of the factory can still be read", async () => {
    expect(await check('shift 2; exec "$@"')).toBe(
      "the commands could still read the data of the factory",
    );
  });

  test("tells that the folder of the run cannot be written", async () => {
    expect(await check("exit 4")).toBe(
      "the commands could not write in their own folders",
    );
  });

  test("tells why sandbox-exec failed", async () => {
    expect(await check("echo not permitted >&2; exit 71")).toBe(
      "sandbox-exec failed with exit code 71: not permitted",
    );
  });

  test("tells that sandbox-exec is missing", async () => {
    expect(await confinement(at("missing")).check(paths())).toBe(
      "the check of the confinement was not_started",
    );
  });
});

test("keeps the caches of the tools apart from those of the user", () => {
  expect(confinement().env).toEqual({
    BUN_INSTALL_CACHE_DIR: at("home/data/cache/bun"),
    HUSKY: "0",
    MISE_CACHE_DIR: at("home/data/cache/mise"),
    MISE_STATE_DIR: at("home/data/cache/mise-state"),
    XDG_CACHE_HOME: at("home/data/cache/xdg"),
    npm_config_cache: at("home/data/cache/npm"),
  });
});
