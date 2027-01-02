import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
    ["home/data/runs/r1/clone.git/HEAD", "ref"],
    ["home/data/runs/r1/clone.git/config", "[core]"],
    ["home/data/runs/r1/clone.git/info/attributes", ""],
    ["home/data/runs/r1/clone.git/hooks/pre-commit", ""],
    ["home/data/runs/r1/clone.git/worktrees/w/commondir", "../.."],
    ["home/data/repos/shared.git/config", "[core]"],
    ["home/data/repos/shared.git/objects/ab/cd", "object"],
    ["home/data/tmp/afk-sync-1/config", "[core]"],
    ["home/data/runs/r1/home/file", "mine"],
    ["home/data/runs/r1/out/recording-script.ts", "script"],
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

// 引用符と円記号は、git の設定では、書き方が要る。
const AUTHOR = { name: 'Taro "T" \\ Yamada', email: "taro@example.com" };

// どのテストも待ち受けないポート。
const UNUSED_PORT = 1;

function confinement(
  command = SANDBOX_EXEC,
  deniedPort = UNUSED_PORT,
  databasePath = "home/.moved/live.db",
  overrides: Partial<Parameters<typeof createConfinement>[0]> = {},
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
    ...overrides,
  });
}

const paths = (data = "home/data"): ConfinedPaths => ({
  worktree: at(`${data}/runs/r1/worktree`),
  clone: at(`${data}/runs/r1/clone.git`),
  home: at(`${data}/runs/r1/home`),
  outputs: at(`${data}/runs/r1/out`),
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
    ["the home of the run", "/bin/cat ../home/file"],
    ["the files of the run", "/bin/cat ../agent.jsonl"],
    ["the clone", "/bin/cat $DATA/runs/r1/clone.git/HEAD"],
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
    ["the shared clone", "/bin/cat $DATA/repos/shared.git/objects/ab/cd"],
    [
      "the temporary files of the factory itself",
      "/bin/cat $DATA/tmp/afk-sync-1/config",
    ],
    ["a database that was moved", "/bin/cat ~/.moved/live.db"],
    ["the files next to that database", "/bin/cat ~/.moved/live.db-wal"],
    ["the backups of that database", "/bin/cat ~/.moved/backups/old.db"],
  ])("cannot read %s", (_what, command) => {
    expect(works(command)).toBe(false);
  });

  test.each([
    ["the worktree", "echo 1 > file"],
    ["the report of a command", "echo 1 > ../out/report.json"],
    [
      "an image in the folder of the screenshots, by a rename",
      "/bin/mkdir -p ../out/screenshots && echo 1 > ../out/screenshots/1.part && /bin/mv ../out/screenshots/1.part ../out/screenshots/1-wide.png",
    ],
    ["the clone", "echo 1 > $DATA/runs/r1/clone.git/HEAD"],
    [
      "a hook, which the factory never runs",
      "echo 1 > $DATA/runs/r1/clone.git/hooks/pre-commit",
    ],
    [
      "the index of the worktree",
      "echo 1 > $DATA/runs/r1/clone.git/worktrees/w/index",
    ],
    ["the caches of the factory", "echo 1 > $DATA/cache/bun/zod"],
    ["the home of the run", "echo 1 > ../home/file"],
    ["the temporary folder of macOS", "echo 1 > $TEMP/file"],
    [
      "what a tool for hooks keeps next to the attributes",
      "echo 1 > $DATA/runs/r1/clone.git/info/lefthook.checksum",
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
    // ファクトリーは、共有の複製から、次の実行の設定を読む。
    ["a shared object", "echo 1 > $DATA/repos/shared.git/objects/ab/cd"],
    ["a new shared object", "echo 1 > $DATA/repos/shared.git/objects/ab/ef"],
    [
      "the settings of the shared clone",
      "echo 1 > $DATA/repos/shared.git/config",
    ],
    [
      "the temporary files of the factory itself",
      "echo 1 > $DATA/tmp/afk-sync-1/config",
    ],
    ["another run", "echo 1 > $DATA/runs/other/file"],
    [
      "the log of the agent, which the factory appends to",
      "echo 1 > ../agent.jsonl",
    ],
    [
      "the place next to the run where the images are sorted out",
      "/bin/mkdir $DATA/runs/r1.screenshots",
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
    ["the settings", "echo 1 > $DATA/runs/r1/clone.git/config"],
    [
      "the settings by a rename",
      "echo 1 > $DATA/runs/r1/clone.git/c && /bin/mv $DATA/runs/r1/clone.git/c $DATA/runs/r1/clone.git/config",
    ],
    [
      "the settings of a worktree",
      "echo 1 > $DATA/runs/r1/clone.git/worktrees/w/config.worktree",
    ],
    [
      "the place of the settings of the clone",
      "echo x > $DATA/runs/r1/clone.git/commondir",
    ],
    // macOS のディスクは、大文字と小文字を区別しない。
    [
      "the same place in capitals",
      "echo x > $DATA/runs/r1/clone.git/COMMONDIR",
    ],
    ["the settings in capitals", "echo 1 > $DATA/runs/r1/clone.git/CONFIG"],
    ["the attributes", "echo 1 > $DATA/runs/r1/clone.git/info/attributes"],
    [
      "the place that objects are borrowed from",
      "/bin/mkdir -p $DATA/runs/r1/clone.git/objects/info; echo 1 > $DATA/runs/r1/clone.git/objects/info/alternates",
    ],
    [
      "the place of the clone",
      "echo 1 > $DATA/runs/r1/clone.git/worktrees/w/commondir",
    ],
    [
      "the folder of a worktree",
      "/bin/mv $DATA/runs/r1/clone.git/worktrees/w $DATA/runs/r1/clone.git/x",
    ],
  ])("cannot write what git reads outside: %s", (_what, command) => {
    expect(works(command)).toBe(false);
  });

  // 次のコマンドの囲いは、リンクをたどった先を許す。差し替えられると、ホームの全体に届く。
  test.each([
    ["the worktree", "$DATA/runs/r1/worktree"],
    ["the clone", "$DATA/runs/r1/clone.git"],
    ["the caches", "$DATA/cache"],
    ["the home of the run", "$DATA/runs/r1/home"],
    ["the folder of what commands report", "$DATA/runs/r1/out"],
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
    expect(await confinement().prepare(paths(), AUTHOR)).toBeUndefined();
  });
});

// claude が、この作業のフォルダの会話を置くフォルダの名前。
const ownSessions = () => paths().worktree.replaceAll(/[^a-zA-Z0-9]/g, "-");

// claude の代わりに、claude と同じ形で、前置きにコマンドの文を渡す。
function byClaude(
  line: string,
  {
    command = SANDBOX_EXEC,
    env = {},
  }: {
    readonly command?: string;
    readonly env?: Readonly<Record<string, string>>;
  } = {},
) {
  const dir = at("home/data/runs/r1/claude");
  const added = confinement(command).wrapAgent(paths(), {
    dir,
    loginDir: at("home/data/claude"),
    env: { INSIDE: "it's in", DROPPED: null },
  });
  const { stdout, exitCode } = Bun.spawnSync(
    [added["CLAUDE_CODE_SHELL_PREFIX"] ?? "", line],
    {
      cwd: paths().worktree,
      env: {
        PATH: "/usr/bin:/bin",
        HOME: at("home"),
        DATA: at("home/data"),
        DROPPED: "1",
        ...added,
        ...env,
      },
    },
  );
  return { output: stdout.toString().trimEnd(), exitCode };
}

// 囲いを使わずに、前置きの渡し方だけを確かめる。`-p` と決まりを飛ばして、残りを動かす偽の `sandbox-exec` を使う。
describe("the prefix for the commands of claude", () => {
  const through = (line: string, env?: Readonly<Record<string, string>>) =>
    byClaude(line, {
      command: placeFakeCommand(at("fake"), 'shift 2; exec "$@"'),
      ...(env === undefined ? {} : { env }),
    }).output;

  test("runs the line of the Bash tool in zsh", () => {
    expect(through('echo "${ZSH_VERSION:+zsh}"')).toBe("zsh");
  });

  // フックと MCP サーバーの文は、`/bin/sh` のものである。claude は、この2つにだけ、この変数を渡す。
  test("runs the line of a hook in sh", () => {
    expect(
      through('two="a b"; set -- $two; echo "$#${ZSH_VERSION:+zsh}"', {
        CLAUDE_PROJECT_DIR: "/work",
      }),
    ).toBe("2");
  });

  test("passes the line as it is", () => {
    expect(through(`printf '%s|' "it's" 'a  b' '$HOME'`)).toBe(
      "it's|a  b|$HOME|",
    );
  });

  test("adds and drops variables for the commands only", () => {
    expect(through('echo "$INSIDE/${DROPPED-none}"')).toBe("it's in/none");
  });

  test("keeps the caches of the tools apart from those of the user", () => {
    expect(through('echo "$BUN_INSTALL_CACHE_DIR"')).toBe(
      at("home/data/cache/bun"),
    );
  });

  test("hands on the exit code", () => {
    const command = placeFakeCommand(at("fake"), 'shift 2; exec "$@"');
    expect(byClaude("exit 7", { command }).exitCode).toBe(7);
  });

  test("does not run the line when sandbox-exec is missing", () => {
    expect(byClaude("echo ran", { command: at("missing") }).output).toBe("");
  });
});

describe.skipIf(!USABLE)("a command of claude in the confinement", () => {
  beforeEach(() => {
    for (const path of [
      "shell-snapshots",
      "projects",
      `projects/${ownSessions()}`,
      "projects/-another-worktree",
    ]) {
      mkdirSync(at(`home/data/claude/${path}`));
      writeFileSync(at(`home/data/claude/${path}/file`), "text");
    }
  });

  test.each([
    [
      "reads the snapshot of the shell",
      "/bin/cat $DATA/claude/shell-snapshots/file",
    ],
    [
      "writes the folder that it ends in",
      "pwd >| $CLAUDE_CODE_TMPDIR/claude-1a2b-cwd",
    ],
    ["writes the worktree", "echo 1 >| file"],
  ])("%s", (_what, line) => {
    expect(byClaude(line).exitCode).toBe(0);
  });

  // 長い出力の全文が、ここに残る。続きの起動で、囲いの外の claude も読むので、書かせない。
  test("reads what claude kept of its own sessions, but cannot write it", () => {
    const file = `$DATA/claude/projects/${ownSessions()}/file`;

    expect(
      [`/bin/cat ${file}`, `echo 1 >| ${file}`].map(
        (line) => byClaude(line).exitCode === 0,
      ),
    ).toEqual([true, false]);
  });

  test.each([
    ["the keys of SSH", "/bin/cat ~/.ssh/key"],
    ["the login of the factory", "/bin/cat $DATA/claude/login"],
    [
      "the sessions of another run",
      "/bin/cat $DATA/claude/projects/-another-worktree/file",
    ],
    ["the file that shows the confinement", "/bin/cat $AFK_CONFINEMENT_CANARY"],
  ])("cannot read %s", (_what, line) => {
    writeFileSync(at("home/data/confinement-check"), "");

    expect(byClaude(line).exitCode).not.toBe(0);
  });

  // どちらも、claude が囲いの外で使う。
  test.each([
    ["the prefix itself", "echo 1 >| $CLAUDE_CODE_SHELL_PREFIX"],
    [
      "the other temporary files of claude",
      "/bin/mkdir $CLAUDE_CODE_TMPDIR/claude-501",
    ],
    [
      "the snapshot of the shell",
      "echo 1 >| $DATA/claude/shell-snapshots/file",
    ],
  ])("cannot write %s", (_what, line) => {
    expect(byClaude(line).exitCode).not.toBe(0);
  });
});

describe("the check of the confinement", () => {
  const check = (body: string) => {
    placeFakeCommand(at("fake"), body);
    return confinement(at("fake")).prepare(paths(), AUTHOR);
  };

  test("finds nothing wrong when the command inside succeeds", async () => {
    expect(await check("exit 0")).toBeUndefined();
  });

  test("takes a folder of the run that is not there yet", async () => {
    placeFakeCommand(at("fake"), "exit 0");

    expect(
      await confinement(at("fake")).prepare(
        { ...paths(), runFolders: [at("home/data/runs/later")] },
        AUTHOR,
      ),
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
    expect(await confinement(at("missing")).prepare(paths(), AUTHOR)).toBe(
      "the check of the confinement was not_started",
    );
  });
});

describe("the home of the commands", () => {
  const home = () => at("home/data/runs/r1/home");

  // 囲いの代わりに、確かめの目印だけを隠して、そのまま動かす。
  const prepare = () =>
    confinement(
      placeFakeCommand(
        at("fake"),
        `/bin/rm ${at("home/data/confinement-check")}; shift 2; exec "$@"`,
      ),
    ).prepare(paths(), AUTHOR);

  beforeEach(() => {
    rmSync(home(), { recursive: true });
    for (const path of [
      "home/.rustup/settings.toml",
      "home/.local/share/mise/installs/node",
      "home/.bunfig.toml",
      "home/.config/git/ignore",
      "home/.config/git/config",
      "home/.vault-token",
    ]) {
      mkdirSync(dirname(at(path)), { recursive: true });
      writeFileSync(at(path), path);
    }
  });

  test("has the author of the commits", async () => {
    await prepare();

    const { stdout } = Bun.spawnSync(
      ["git", "config", "--global", "--get-regexp", "user"],
      { env: { PATH: process.env.PATH, HOME: home() } },
    );
    expect(stdout.toString()).toBe(
      `user.name ${AUTHOR.name}\nuser.email ${AUTHOR.email}\n`,
    );
  });

  test("shows the tools and the settings that guard the installs, and nothing else of the user", async () => {
    await prepare();

    expect(
      [
        ...new Bun.Glob("**/*").scanSync({
          cwd: home(),
          dot: true,
          onlyFiles: false,
        }),
      ].sort(),
    ).toEqual([
      ".bunfig.toml",
      ".config",
      ".config/git",
      ".config/git/ignore",
      ".gitconfig",
      ".local",
      ".local/share",
      ".local/share/mise",
      ".rustup",
    ]);
  });

  test("shows the tools where the user has them", async () => {
    await prepare();

    expect(readFileSync(join(home(), ".rustup/settings.toml"), "utf8")).toBe(
      "home/.rustup/settings.toml",
    );
  });

  // 続きの実行が、`setup` の入れた道具と設定を使う。
  test("keeps what the commands changed when the run goes on", async () => {
    await prepare();
    writeFileSync(join(home(), ".gitconfig"), "changed");

    await prepare();

    expect(readFileSync(join(home(), ".gitconfig"), "utf8")).toBe("changed");
  });

  test.skipIf(!USABLE)("is made inside the confinement", async () => {
    await confinement().prepare(paths(), AUTHOR);

    expect(readFileSync(join(home(), ".gitconfig"), "utf8")).toContain(
      AUTHOR.email,
    );
  });

  test.skipIf(!USABLE)(
    "does not let the commands write the tools",
    async () => {
      await confinement().prepare(paths(), AUTHOR);

      expect(works("echo 1 > ../home/.rustup/settings.toml")).toBe(false);
    },
  );
});

// 起動のたびに、今あるファイルを見て決める。
describe("the access for an agent with its own confinement", () => {
  const files = () => {
    // コマンドが、書かせたくない場所を指すように書き換えたとする。
    writeFileSync(
      at("home/data/runs/r1/worktree/.git"),
      `gitdir: ${at("home/.ssh")}\n`,
    );
    mkdirSync(at("shared-temp/tmux-501"), { recursive: true });
    return confinement(undefined, undefined, undefined, {
      sharedTemp: at("shared-temp"),
    }).access(paths()).files;
  };

  test.each([
    ["the git folder of the worktree", "worktree", "write"],
    ["the file that leads to the clone", "worktree/commondir", "read"],
  ] as const)("names %s", (_case, name, expected) => {
    expect(
      files().get(at(`home/data/runs/r1/clone.git/worktrees/${name}`)),
    ).toBe(expected);
  });

  test("does not follow where the worktree points", () => {
    expect(files().get(at("home/.ssh"))).toBe("deny");
  });

  test("hides the folders that the home has now", () => {
    expect(files().get(at("home/ws"))).toBe("deny");
  });

  test("does not let it write what other programs keep in the shared temporary folder now", () => {
    expect(files().get("/private/tmp/tmux-501")).toBe("read");
  });
});

test("gives the commands their own home, and shares the caches between the runs", () => {
  expect(confinement().env(paths())).toEqual({
    HOME: at("home/data/runs/r1/home"),
    BUN_INSTALL_CACHE_DIR: at("home/data/cache/bun"),
    HUSKY: "0",
    MISE_CACHE_DIR: at("home/data/cache/mise"),
    MISE_STATE_DIR: at("home/data/cache/mise-state"),
    XDG_CACHE_HOME: at("home/data/cache/xdg"),
    npm_config_cache: at("home/data/cache/npm"),
  });
});
