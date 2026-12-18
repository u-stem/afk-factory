import { describe, expect, test } from "bun:test";

import type { InstallFlags } from "@/cli/service/definition";
import { refusalOf } from "@/cli/service/rejection.test-support";
import {
  FACTORY_IDLE,
  fakeHost,
  fakeSay,
  HOME,
  installedPlist,
  ROOT,
  TOOLS_DIR,
  UNIT,
} from "@/cli/service/service.test-support";
import { runSetup } from "@/cli/setup/setup";

const LAUNCHER = `${ROOT}/bin/afkctl`;
const LOCAL = `${HOME}/.local/bin`;
const LOGIN = `${HOME}/.local/share/afk-factory/claude`;
const PATH = `${LOCAL}:${TOOLS_DIR}:/usr/bin:/bin`;
const NO_FLAGS: InstallFlags = {
  database: undefined,
  dataDir: undefined,
  port: undefined,
};

// ふだんの利用者の環境に近い、偽の環境。リンクを置ける `~/.local/bin` と、ログインのフォルダがある。
function machine(options: Parameters<typeof fakeHost>[0] = {}) {
  return fakeHost({
    env: { PATH, HOME },
    directories: [LOCAL, LOGIN],
    ...options,
  });
}

async function setup(
  options: Parameters<typeof fakeHost>[0] = {},
  run: { check?: boolean; flags?: Partial<InstallFlags> } = {},
) {
  const fake = machine(options);
  const said = fakeSay();
  const result = await runSetup(
    { host: fake.host, say: said.say },
    { flags: { ...NO_FLAGS, ...run.flags }, check: run.check ?? false },
  );
  return { ...fake, ...said, result };
}

describe("runSetup", () => {
  test("has nothing left to do on a machine that is ready", async () => {
    const run = await setup();

    expect(run.result).toEqual({ needs: 0 });
  });

  test("says it is ready", async () => {
    const run = await setup();

    expect(run.out).toContain("準備ができました。");
  });

  test("goes through the three steps in order", async () => {
    const run = await setup();

    expect(run.out.filter((line) => /^[0-9]\. /.test(line))).toEqual([
      "1. afkctl を PATH に置く",
      "2. ログイン",
      "3. サービス",
    ]);
  });

  test("tells the checkout in the first line", async () => {
    const run = await setup();

    expect(run.out[0]).toBe(`afkctl のセットアップをします: ${ROOT}`);
  });

  test("tells the checkout in the first line of a check", async () => {
    const run = await setup({}, { check: true });

    expect(run.out[0]).toBe(
      `afkctl のセットアップを確かめます（何も変えません）: ${ROOT}`,
    );
  });

  test("counts the things that need the user", async () => {
    const run = await setup({ gh: "logged-out", claude: "logged-out" });

    expect(run.result).toEqual({ needs: 2 });
  });

  test("goes on to the service when a login is missing", async () => {
    const run = await setup({ gh: "logged-out" });

    expect(run.memory.texts.get(UNIT)).toBeDefined();
  });

  test("tells how to do the things left, after the install", async () => {
    const run = await setup({ gh: "logged-out" });

    expect(run.out.slice(-3)).toEqual([
      "要対応が1件あります。",
      `済ませたら、もう一度実行してください: ${LAUNCHER} setup`,
      "画面: http://127.0.0.1:23500",
    ]);
  });

  test("tells how to fix when it only checks", async () => {
    const run = await setup({ gh: "logged-out" }, { check: true });

    expect(run.out.slice(-2)).toEqual([
      "要対応が3件あります。",
      `整えるには、実行してください: ${LAUNCHER} setup（手で済ませる項目は、各項目の下に書いてあります）`,
    ]);
  });

  test("says everything is in order when a check finds nothing", async () => {
    const run = await setup(
      {
        links: { [`${LOCAL}/afkctl`]: LAUNCHER },
        texts: { [UNIT]: installedPlist({ PATH }) },
        launchd: { loaded: true, running: true },
        server: FACTORY_IDLE,
      },
      { check: true },
    );

    expect(run.out.slice(-2)).toEqual([
      "すべて整っています。",
      "画面: http://127.0.0.1:23500",
    ]);
  });

  test("changes nothing when it only checks", async () => {
    const run = await setup({}, { check: true });

    expect([run.memory.log, run.launchd.calls]).toEqual([
      [],
      ["print gui/501/afk-factory.server"],
    ]);
  });

  test("writes no file the second time", async () => {
    const fake = machine();
    await runSetup(
      { host: fake.host, say: fakeSay().say },
      { flags: NO_FLAGS, check: false },
    );
    const written = fake.memory.log.length;

    await runSetup(
      { host: fake.host, say: fakeSay().say },
      { flags: NO_FLAGS, check: false },
    );

    expect(fake.memory.log).toHaveLength(written);
  });

  test("only reads launchd the second time", async () => {
    const fake = machine();
    await runSetup(
      { host: fake.host, say: fakeSay().say },
      { flags: NO_FLAGS, check: false },
    );
    const before = fake.launchd.calls.length;

    await runSetup(
      { host: fake.host, say: fakeSay().say },
      { flags: NO_FLAGS, check: false },
    );

    expect(fake.launchd.calls.slice(before)).toEqual([
      "print gui/501/afk-factory.server",
    ]);
  });

  test("has nothing left the second time", async () => {
    const fake = machine();
    await runSetup(
      { host: fake.host, say: fakeSay().say },
      { flags: NO_FLAGS, check: false },
    );

    const second = await runSetup(
      { host: fake.host, say: fakeSay().say },
      { flags: NO_FLAGS, check: false },
    );

    expect(second).toEqual({ needs: 0 });
  });

  test("shows no address when the server does not answer", async () => {
    const run = await setup({}, { check: true });

    expect(run.out.some((line) => line.startsWith("画面:"))).toBe(false);
  });

  test("shows the port of the installed service", async () => {
    const run = await setup({
      texts: { [UNIT]: installedPlist({ PORT: "23999" }) },
      launchd: { loaded: true, running: true },
      serverPort: 23999,
      server: FACTORY_IDLE,
    });

    expect(run.out.at(-1)).toBe("画面: http://127.0.0.1:23999");
  });

  test("shows the port of the option when the service is not installed", async () => {
    const run = await setup(
      { serverPort: 23999 },
      { flags: { port: "23999" } },
    );

    expect(run.out.at(-1)).toBe("画面: http://127.0.0.1:23999");
  });

  test("looks for the login where the installed service keeps it", async () => {
    const login = "/Users/example/xdg/afk-factory/claude";
    const run = await setup({
      directories: [LOCAL, login],
      texts: {
        [UNIT]: installedPlist({ XDG_DATA_HOME: "/Users/example/xdg" }),
      },
      launchd: { loaded: true, running: true },
    });

    expect(run.toolCalls[1]?.env["CLAUDE_CONFIG_DIR"]).toBe(login);
  });

  test("looks for the login where the planned service will keep it", async () => {
    const login = "/Users/example/xdg/afk-factory/claude";
    const run = await setup({
      env: { PATH, HOME, XDG_DATA_HOME: "/Users/example/xdg" },
      directories: [LOCAL, login],
    });

    expect(run.toolCalls[1]?.env["CLAUDE_CONFIG_DIR"]).toBe(login);
  });

  test("looks for the login of the plan when the installed definition cannot be read", async () => {
    const run = await setup({ texts: { [UNIT]: "garbage" } });

    expect(run.toolCalls[1]?.env["CLAUDE_CONFIG_DIR"]).toBe(LOGIN);
  });

  test("does not read the definition off macOS", async () => {
    const run = await setup({ supported: false });

    expect(run.memory.reads).toEqual([]);
  });

  test("is ready off macOS when the rest is in order", async () => {
    const run = await setup({ supported: false });

    expect(run.result).toEqual({ needs: 0 });
  });
});

describe("runSetup refuses", () => {
  test("to run as root", async () => {
    const fake = machine({ uid: 0 });

    const error = await refusalOf(
      runSetup(
        { host: fake.host, say: fakeSay().say },
        { flags: NO_FLAGS, check: false },
      ),
    );

    expect(error.message).toBe("root では、afkctl setup を使えません。");
  });

  test("to run as root off macOS", async () => {
    const fake = machine({ uid: 0, supported: false });

    const error = await refusalOf(
      runSetup(
        { host: fake.host, say: fakeSay().say },
        { flags: NO_FLAGS, check: false },
      ),
    );

    expect(error.exitCode).toBe(1);
  });

  test("to run from a git worktree", async () => {
    const fake = machine({ git: "file" });

    const error = await refusalOf(
      runSetup(
        { host: fake.host, say: fakeSay().say },
        { flags: NO_FLAGS, check: false },
      ),
    );

    expect(error.message).toBe(
      "このチェックアウトは、git の worktree です。サービスの置き場所にはできません。",
    );
  });

  test("to write anything before it refuses a worktree", async () => {
    const fake = machine({ git: "file" });

    await runSetup(
      { host: fake.host, say: fakeSay().say },
      { flags: NO_FLAGS, check: false },
    ).catch(() => {});

    expect(fake.memory.log).toEqual([]);
  });

  test("a database without a data folder, before it writes anything", async () => {
    const fake = machine();

    const error = await refusalOf(
      runSetup(
        { host: fake.host, say: fakeSay().say },
        {
          flags: { ...NO_FLAGS, database: "/Users/example/a.db" },
          check: false,
        },
      ),
    );

    expect([error.exitCode, fake.memory.log]).toEqual([2, []]);
  });
});
