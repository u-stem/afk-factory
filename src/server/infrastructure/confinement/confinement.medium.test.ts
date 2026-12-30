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
    ["home/data/runs/r1/file", "mine"],
    ["home/data/repos/clone.git/HEAD", "ref"],
    ["home/data/gh-empty/config.yml", "empty"],
    ["temp/file", "temp"],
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

function confinement(command = SANDBOX_EXEC, deniedPort = UNUSED_PORT) {
  return createConfinement({
    command,
    home: at("home"),
    dataFolders: [at("home/data")],
    readableFolders: [at("home/data/gh-empty")],
    cacheDir: at("home/data/cache"),
    systemTempFolders: [at("temp")],
    deniedPorts: () => [deniedPort],
  });
}

const FOLDERS = ["home/data/runs/r1", "home/data/repos/clone.git"];

// 囲いの中で、実行の場所からシェルのコマンドを流す。
function confined(command: string, deniedPort?: number) {
  return Bun.spawnSync(
    confinement(SANDBOX_EXEC, deniedPort).wrap(FOLDERS.map(at), [
      "/bin/sh",
      "-c",
      command,
    ]),
    { cwd: at("home/data/runs/r1"), env: { HOME: at("home") } },
  );
}

const works = (command: string) => confined(command).exitCode === 0;

describe.skipIf(!USABLE)("a command in the confinement", () => {
  test.each([
    ["the folder of the run", "/bin/cat file"],
    ["the clone", "/bin/cat ../../repos/clone.git/HEAD"],
    ["the empty settings of gh", "/bin/cat ../../gh-empty/config.yml"],
    ["a tool in a hidden folder of the home", "/bin/cat ~/.tools/bin"],
    ["the settings of the shell", "/bin/cat ~/.zshrc"],
    ["a cache of the user", "/bin/cat ~/Library/Caches/tool"],
    ["the names in the folders above the run", "/bin/ls ../.. .. ~"],
  ])("reads %s", (_what, command) => {
    expect(works(command)).toBe(true);
  });

  test.each([
    ["the keys of SSH", "/bin/cat ~/.ssh/key"],
    ["the keychains", "/bin/cat ~/Library/Keychains/login"],
    ["another repository of the user", "/bin/cat ~/ws/other/.env"],
    ["the login of the factory", "/bin/cat ../../claude/login"],
    ["another run", "/bin/cat ../other/file"],
  ])("cannot read %s", (_what, command) => {
    expect(works(command)).toBe(false);
  });

  test.each([
    ["the folder of the run", "echo 1 > file"],
    ["the clone", "echo 1 > ../../repos/clone.git/HEAD"],
    ["the caches of the factory", "/bin/mkdir -p ../../cache/bun"],
    ["the temporary folder of macOS", `echo 1 > "$HOME/../temp/file"`],
  ])("writes %s", (_what, command) => {
    mkdirSync(at("home/data/cache"), { recursive: true });

    expect(works(command)).toBe(true);
  });

  test.each([
    ["the settings of the shell", "echo 1 >> ~/.zshrc"],
    ["what the shell reads from a cache", "echo 1 > ~/.cache/theme.zsh"],
    ["a cache of the user", "echo 1 > ~/Library/Caches/tool"],
    ["the empty settings of gh", "echo 1 > ../../gh-empty/config.yml"],
    ["another run", "echo 1 > ../other/file"],
  ])("cannot write %s", (_what, command) => {
    expect(works(command)).toBe(false);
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
    const listeners = ["home/data/runs/r1/s", "home/.s"].map((path) =>
      Bun.listen({ unix: at(path), socket: { data() {} } }),
    );

    const reached = ["s", "~/.s"].map((path) =>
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
      readableFolders: [],
      cacheDir: at("home/.link/cache"),
      systemTempFolders: [],
      deniedPorts: () => [UNUSED_PORT],
    });

    const read = (path: string) =>
      Bun.spawnSync(
        linked.wrap([at("home/.link/runs/r1")], ["/bin/cat", at(path)]),
      ).success;

    expect([
      read("home/data/runs/r1/file"),
      read("home/data/claude/login"),
    ]).toEqual([true, false]);
  });

  test("passes the check", async () => {
    expect(
      await confinement().check(at(FOLDERS[0] ?? ""), FOLDERS.map(at)),
    ).toBeUndefined();
  });
});

describe("the check of the confinement", () => {
  const check = (body: string) => {
    placeFakeCommand(at("fake"), body);
    return confinement(at("fake")).check(at("home/data/runs/r1"), []);
  };

  test("finds nothing wrong when the command inside succeeds", async () => {
    expect(await check("exit 0")).toBeUndefined();
  });

  test("tells that the data of the factory can still be read", async () => {
    expect(await check('shift 2; exec "$@"')).toBe(
      "the commands could still read the data of the factory",
    );
  });

  test("tells that the folder of the run cannot be written", async () => {
    expect(await check("exit 4")).toBe(
      "the commands could not write in the folder of the run",
    );
  });

  test("tells why sandbox-exec failed", async () => {
    expect(await check("echo not permitted >&2; exit 71")).toBe(
      "sandbox-exec failed with exit code 71: not permitted",
    );
  });

  test("tells that sandbox-exec is missing", async () => {
    expect(
      await confinement(at("missing")).check(at("home/data/runs/r1"), []),
    ).toBe("the check of the confinement was not_started");
  });
});

test("keeps the caches of the tools apart from those of the user", () => {
  expect(confinement().env).toEqual({
    BUN_INSTALL_CACHE_DIR: at("home/data/cache/bun"),
    MISE_CACHE_DIR: at("home/data/cache/mise"),
    MISE_STATE_DIR: at("home/data/cache/mise-state"),
    XDG_CACHE_HOME: at("home/data/cache/xdg"),
    npm_config_cache: at("home/data/cache/npm"),
  });
});
