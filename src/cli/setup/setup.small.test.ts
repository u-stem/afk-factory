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
  USER,
} from "@/cli/service/service.test-support";
import type { LinePrompt } from "@/cli/setup/prompt";
import { runSetup } from "@/cli/setup/setup";

const LAUNCHER = `${ROOT}/bin/afktory`;
const LOCAL = `${HOME}/.local/bin`;
const LOGIN = `${HOME}/.local/share/afktory/claude`;
const PATH = `${LOCAL}:${TOOLS_DIR}:/usr/bin:/bin`;
// 画面を開かない。
const noScreen = async () => {};
const NO_FLAGS: InstallFlags = {
  database: undefined,
  dataDir: undefined,
  port: undefined,
};

// ふだんの利用者の環境に近い、偽の環境。リンクを置ける `~/.local/bin` と、ログインのフォルダがある。
function machine(
  options: Parameters<typeof fakeHost>[0] = {},
  login: { readonly file: boolean } = { file: true },
) {
  return fakeHost({
    env: { PATH, HOME, USER },
    directories: [LOCAL, LOGIN],
    ...options,
    texts: {
      ...(login.file ? { [`${LOGIN}/.claude.json`]: "{}" } : {}),
      ...options.texts,
    },
  });
}

async function setup(
  options: Parameters<typeof fakeHost>[0] = {},
  run: {
    check?: boolean;
    flags?: Partial<InstallFlags>;
    loginFile?: boolean;
    prompt?: LinePrompt;
  } = {},
) {
  const fake = machine(options, { file: run.loginFile ?? true });
  const said = fakeSay();
  const opened: string[] = [];
  const result = await runSetup(
    { host: fake.host, say: said.say },
    {
      flags: { ...NO_FLAGS, ...run.flags },
      check: run.check ?? false,
      prompt: run.prompt,
      openScreen: async (url) => opened.push(url),
    },
  );
  return { ...fake, ...said, result, opened };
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

  test("goes through the seven items in order", async () => {
    const run = await setup();

    expect(
      run.out.flatMap((line) => {
        const name = /^ {2}\[[^\]]+\] +(\S+)/.exec(line)?.[1];
        return name === undefined ? [] : [name];
      }),
    ).toEqual([
      "CLI",
      "GitHub",
      "Claude",
      "サービス",
      "通知",
      "デバイス",
      "Docker",
    ]);
  });

  test("tells the name and the checkout in the first lines", async () => {
    const run = await setup();

    expect(run.out.slice(0, 2)).toEqual(["afktory のセットアップ", ROOT]);
  });

  test("tells in the third line that a check changes nothing", async () => {
    const run = await setup({}, { check: true });

    expect(run.out[2]).toBe("確認だけで、何も変えません");
  });

  test("does not tell that in a run that changes things", async () => {
    const run = await setup();

    expect(run.out[2]).not.toBe("確認だけで、何も変えません");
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

    expect(run.out.slice(-2)).toEqual([
      "あと1件で準備ができます。",
      `済ませたら、もう一度実行してください: ${LAUNCHER} setup`,
    ]);
  });

  test("tells how to fix when it only checks", async () => {
    const run = await setup({ gh: "logged-out" }, { check: true });

    expect(run.out.slice(-3)).toEqual([
      "あと3件で準備ができます。",
      `整えるには、実行してください: ${LAUNCHER} setup`,
      "手で済ませる項目は、各項目の下に書いてあります。",
    ]);
  });

  test("says everything is in order when a check finds nothing", async () => {
    const run = await setup(
      {
        links: { [`${LOCAL}/afktory`]: LAUNCHER },
        texts: { [UNIT]: installedPlist({ PATH }) },
        launchd: { loaded: true, running: true },
        server: FACTORY_IDLE,
      },
      { check: true },
    );

    expect(run.out.at(-1)).toBe("すべて整っています。");
  });

  test("changes nothing when it only checks", async () => {
    const run = await setup({}, { check: true });

    expect([run.memory.log, run.launchd.calls]).toEqual([
      [],
      ["print gui/501/afktory.server"],
    ]);
  });

  test("writes no file the second time", async () => {
    const fake = machine();
    await runSetup(
      { host: fake.host, say: fakeSay().say },
      {
        flags: NO_FLAGS,
        check: false,
        prompt: undefined,
        openScreen: noScreen,
      },
    );
    const written = fake.memory.log.length;

    await runSetup(
      { host: fake.host, say: fakeSay().say },
      {
        flags: NO_FLAGS,
        check: false,
        prompt: undefined,
        openScreen: noScreen,
      },
    );

    expect(fake.memory.log).toHaveLength(written);
  });

  test("only reads launchd the second time", async () => {
    const fake = machine();
    await runSetup(
      { host: fake.host, say: fakeSay().say },
      {
        flags: NO_FLAGS,
        check: false,
        prompt: undefined,
        openScreen: noScreen,
      },
    );
    const before = fake.launchd.calls.length;

    await runSetup(
      { host: fake.host, say: fakeSay().say },
      {
        flags: NO_FLAGS,
        check: false,
        prompt: undefined,
        openScreen: noScreen,
      },
    );

    expect(fake.launchd.calls.slice(before)).toEqual([
      "print gui/501/afktory.server",
    ]);
  });

  test("has nothing left the second time", async () => {
    const fake = machine();
    await runSetup(
      { host: fake.host, say: fakeSay().say },
      {
        flags: NO_FLAGS,
        check: false,
        prompt: undefined,
        openScreen: noScreen,
      },
    );

    const second = await runSetup(
      { host: fake.host, say: fakeSay().say },
      {
        flags: NO_FLAGS,
        check: false,
        prompt: undefined,
        openScreen: noScreen,
      },
    );

    expect(second).toEqual({ needs: 0 });
  });

  test("shows the address after the service line when the server answers", async () => {
    const run = await setup({
      texts: { [UNIT]: installedPlist({ PATH }) },
      launchd: { loaded: true, running: true },
      server: FACTORY_IDLE,
    });

    expect(run.out).toContain(
      "  [済み]   サービス    動いています  http://127.0.0.1:23500",
    );
  });

  test("shows no address when the server does not answer", async () => {
    const run = await setup({}, { check: true });

    expect(run.out.some((line) => line.includes("http://"))).toBe(false);
  });

  test("shows the port of the installed service", async () => {
    const run = await setup({
      texts: { [UNIT]: installedPlist({ PORT: "23999" }) },
      launchd: { loaded: true, running: true },
      serverPort: 23999,
      server: FACTORY_IDLE,
    });

    expect(run.out.join("\n")).toContain("  http://127.0.0.1:23999");
  });

  test("shows the port of the option when the service is not installed", async () => {
    const run = await setup(
      { serverPort: 23999 },
      { flags: { port: "23999" } },
    );

    expect(run.out.join("\n")).toContain("  http://127.0.0.1:23999");
  });

  test("looks for the login where the installed service keeps it", async () => {
    const login = "/Users/example/xdg/afktory/claude";
    const run = await setup({
      directories: [LOCAL, login],
      texts: {
        [UNIT]: installedPlist({ XDG_DATA_HOME: "/Users/example/xdg" }),
        [`${login}/.claude.json`]: "{}",
      },
      launchd: { loaded: true, running: true },
    });

    expect(run.toolCalls[1]?.env["CLAUDE_CONFIG_DIR"]).toBe(login);
  });

  test("looks for the login where the planned service will keep it", async () => {
    const login = "/Users/example/xdg/afktory/claude";
    const run = await setup({
      env: { PATH, HOME, USER, XDG_DATA_HOME: "/Users/example/xdg" },
      directories: [LOCAL, login],
      texts: { [`${login}/.claude.json`]: "{}" },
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

describe("runSetup and the tools that it runs", () => {
  const commandsOf = (calls: readonly { command: readonly string[] }[]) =>
    calls.map((call) => call.command[0]);

  test("asks gh and claude when it only checks", async () => {
    const run = await setup({}, { check: true });

    expect(commandsOf(run.toolCalls)).toEqual([
      `${TOOLS_DIR}/gh`,
      `${TOOLS_DIR}/claude`,
    ]);
  });

  test("does not run claude when it only checks and the login folder has no login file", async () => {
    const run = await setup({}, { check: true, loginFile: false });

    expect(commandsOf(run.toolCalls)).toEqual([`${TOOLS_DIR}/gh`]);
  });

  test("does not run claude when it installs and the login folder has no login file", async () => {
    const run = await setup({}, { loginFile: false });

    expect(commandsOf(run.toolCalls)).toEqual([`${TOOLS_DIR}/gh`]);
  });

  test("says claude is logged out when the login folder has no login file", async () => {
    const run = await setup({}, { check: true, loginFile: false });

    expect(run.result).toEqual({ needs: 3 });
  });

  test("uses the environment of the installed service for the gh login", async () => {
    const run = await setup({
      env: { PATH, HOME, USER, GH_CONFIG_DIR: "/shell/gh" },
      texts: { [UNIT]: installedPlist({ GH_CONFIG_DIR: "/service/gh" }) },
      launchd: { loaded: true, running: true },
    });

    expect(run.toolCalls[0]?.env["GH_CONFIG_DIR"]).toBe("/service/gh");
  });

  test("does not use the gh folder of the shell when the installed service has none", async () => {
    const run = await setup({
      env: { PATH, HOME, USER, GH_CONFIG_DIR: "/shell/gh" },
      texts: { [UNIT]: installedPlist() },
      launchd: { loaded: true, running: true },
    });

    expect(run.toolCalls[0]?.env).not.toHaveProperty("GH_CONFIG_DIR");
  });

  test("looks for the tools in the PATH of the installed service", async () => {
    const run = await setup({
      texts: { [UNIT]: installedPlist({ PATH: "/usr/bin" }) },
      launchd: { loaded: true, running: true },
    });

    expect(run.out).toContain(
      "      調べた PATH は、入っているサービスの定義のものです。",
    );
  });

  test("finds the tools in the PATH of the installed service that the shell lacks", async () => {
    const run = await setup({
      env: { PATH: `${LOCAL}:/usr/bin`, HOME, USER },
      texts: { [UNIT]: installedPlist() },
      launchd: { loaded: true, running: true },
    });

    expect(run.result).toEqual({ needs: 0 });
  });

  test("uses the environment that it will install when nothing is installed", async () => {
    const run = await setup({
      env: {
        PATH,
        HOME,
        XDG_CONFIG_HOME: "/shell/xdg",
        GH_TOKEN: "secret-token",
      },
    });

    expect(run.toolCalls[0]?.env).toMatchObject({
      PATH,
      XDG_CONFIG_HOME: "/shell/xdg",
    });
  });

  test("does not hand a relative location of the shell to gh", async () => {
    const run = await setup({
      env: {
        PATH,
        HOME,
        XDG_CONFIG_HOME: "relative-xdg",
        GH_CONFIG_DIR: "relative/gh",
      },
    });

    expect(Object.keys(run.toolCalls[0]?.env ?? {})).not.toContain(
      "XDG_CONFIG_HOME",
    );
  });

  test("never hands the token of the shell to gh", async () => {
    const run = await setup({
      env: { PATH, HOME, USER, GH_TOKEN: "secret-token" },
    });

    expect(run.toolCalls[0]?.env).not.toHaveProperty("GH_TOKEN");
  });
});

describe("runSetup when the definition cannot be read", () => {
  async function unreadable(check: boolean) {
    const fake = machine({ texts: { [UNIT]: "x" } });
    const host = {
      ...fake.host,
      files: {
        ...fake.host.files,
        readText: async () => {
          throw new Error("EACCES: permission denied");
        },
      },
    };
    const said = fakeSay();
    const result = await runSetup(
      { host, say: said.say },
      { flags: NO_FLAGS, check, prompt: undefined, openScreen: noScreen },
    );
    return { ...fake, ...said, result };
  }

  test("reports the service as the one thing to do", async () => {
    const run = await unreadable(false);

    expect(run.result).toEqual({ needs: 1 });
  });

  test("says why", async () => {
    const run = await unreadable(false);

    expect(run.out).toContain("  [要対応] サービス    定義を読めませんでした");
  });

  test("still reports the PATH step", async () => {
    const run = await unreadable(false);

    expect(run.out).toContain(
      `  [完了]   CLI         PATH に置きました  ${LOCAL}/afktory`,
    );
  });

  test("still reports the logins", async () => {
    const run = await unreadable(false);

    expect(run.out).toContain(
      "  [済み]   GitHub      ログインしています  github.com",
    );
  });

  test("does not install the service", async () => {
    const run = await unreadable(false);

    expect(run.launchd.calls).toEqual([]);
  });
});

describe("runSetup refuses", () => {
  test("to run as root", async () => {
    const fake = machine({ uid: 0 });

    const error = await refusalOf(
      runSetup(
        { host: fake.host, say: fakeSay().say },
        {
          flags: NO_FLAGS,
          check: false,
          prompt: undefined,
          openScreen: noScreen,
        },
      ),
    );

    expect(error.message).toBe("root では、afktory setup を使えません。");
  });

  test("to run as root off macOS", async () => {
    const fake = machine({ uid: 0, supported: false });

    const error = await refusalOf(
      runSetup(
        { host: fake.host, say: fakeSay().say },
        {
          flags: NO_FLAGS,
          check: false,
          prompt: undefined,
          openScreen: noScreen,
        },
      ),
    );

    expect(error.exitCode).toBe(1);
  });

  test("to run from a git worktree", async () => {
    const fake = machine({ git: "file" });

    const error = await refusalOf(
      runSetup(
        { host: fake.host, say: fakeSay().say },
        {
          flags: NO_FLAGS,
          check: false,
          prompt: undefined,
          openScreen: noScreen,
        },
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
      {
        flags: NO_FLAGS,
        check: false,
        prompt: undefined,
        openScreen: noScreen,
      },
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
          prompt: undefined,
          openScreen: noScreen,
        },
      ),
    );

    expect([error.exitCode, fake.memory.log]).toEqual([2, []]);
  });
});

describe("the phone at the end of runSetup", () => {
  // 答えを順に返す端末。通知の質問には、いつも「n」と答える。
  const answering = (...answers: readonly string[]): LinePrompt => {
    const left = ["n", ...answers];
    return { readLine: async () => left.shift() };
  };

  test("asks once every other item is ready", async () => {
    const run = await setup({}, { prompt: answering("n") });

    expect(run.out).toContain("  準備を始めますか？ [y/N] ");
  });

  test("does not ask while a login is missing", async () => {
    const run = await setup(
      { gh: "logged-out" },
      { prompt: answering("y", "y") },
    );

    expect([
      run.out.includes("  準備を始めますか？ [y/N] "),
      run.attached,
    ]).toEqual([false, []]);
  });

  test("does not ask while the server has not answered yet", async () => {
    const run = await setup(
      { afterStart: { kind: "none" } },
      { prompt: answering("y", "y") },
    );

    expect(run.attached).toEqual([]);
  });

  test("never counts as something that needs the user", async () => {
    const run = await setup(
      { attachedCode: () => 1, extraExecutables: [`${TOOLS_DIR}/brew`] },
      { prompt: answering("y", "y") },
    );

    expect([run.attached.length, run.result]).toEqual([1, { needs: 0 }]);
  });

  test("uses the place and the port of the service", async () => {
    const tailscale = "/opt/homebrew/bin/tailscale";
    const run = await setup(
      {
        env: { PATH, HOME, USER, XDG_DATA_HOME: "/Volumes/data" },
        directories: [LOCAL, "/Volumes/data/afktory/claude"],
        texts: { "/Volumes/data/afktory/claude/.claude.json": "{}" },
        serverPort: 23999,
        extraExecutables: [tailscale],
        phones: (attached) => ({
          kind: attached.length === 0 ? "not_served" : "ready",
          host: "mac.example.ts.net",
          registered: 0,
        }),
      },
      {
        flags: { port: "23999" },
        prompt: answering("y", "y"),
      },
    );

    expect([run.attached, run.opened]).toEqual([
      [
        [
          "sudo",
          tailscale,
          "serve",
          "--bg",
          "unix:/Volumes/data/afktory/phone/23999.sock",
        ],
      ],
      ["http://127.0.0.1:23999/settings/devices"],
    ]);
  });
});
