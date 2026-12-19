import { describe, expect, test } from "bun:test";

import { locationsOf } from "@/cli/service/definition";
import {
  fakeHost,
  HOME,
  ROOT,
  TOOLS_DIR,
  USER,
} from "@/cli/service/service.test-support";
import {
  checkClaudeLogin,
  checkGhLogin,
  claudeLoginCommand,
  type Environment,
} from "@/cli/setup/logins";
import type { Outcome } from "@/cli/setup/outcome";

const LOGIN = `${HOME}/.local/share/afk-factory/claude`;
const PATH = `${TOOLS_DIR}:/usr/bin:/bin`;
const LOGIN_FILE = `${LOGIN}/.claude.json`;

// `gh` と `claude` の確かめを、この順にして、結果を並べる。
async function checkLogins(
  host: Parameters<typeof checkGhLogin>[0],
  locations: Parameters<typeof checkClaudeLogin>[1],
  environment: Environment,
  fromService: boolean,
): Promise<Outcome[]> {
  return [
    await checkGhLogin(host, environment, fromService),
    await checkClaudeLogin(host, locations, environment, fromService),
  ];
}

// サービスの環境変数で、2つの確かめをした結果を返す。ログインのファイルは、既定である。
async function check(
  options: Parameters<typeof fakeHost>[0] = {},
  service: { environment?: Environment; fromService?: boolean } = {},
) {
  const fake = fakeHost({
    directories: [LOGIN],
    ...options,
    texts: { [LOGIN_FILE]: "{}", ...options.texts },
  });
  const outcomes = await checkLogins(
    fake.host,
    locationsOf({}, ROOT, HOME),
    service.environment ?? { PATH },
    service.fromService ?? false,
  );
  return { ...fake, outcomes };
}

describe("checkLogins for gh", () => {
  test("says gh is logged in", async () => {
    const { outcomes } = await check();

    expect(outcomes[0]).toEqual({
      state: "ok",
      label: "GitHub",
      text: "ログインしています",
      sub: "github.com",
    });
  });

  test("asks with the arguments that the server uses, and asks for JSON", async () => {
    const { toolCalls } = await check();

    expect(toolCalls[0]?.command).toEqual([
      `${TOOLS_DIR}/gh`,
      "auth",
      "status",
      "--hostname",
      "github.com",
      "--active",
      "--json",
      "hosts",
    ]);
  });

  test("asks with the environment of the service", async () => {
    const { toolCalls } = await check(
      {},
      {
        environment: {
          PATH,
          GH_CONFIG_DIR: "/Users/example/gh",
          XDG_CONFIG_HOME: "/Users/example/xdg",
          UNRELATED: "x",
        },
      },
    );

    expect(toolCalls[0]?.env).toEqual({
      PATH,
      HOME,
      GH_CONFIG_DIR: "/Users/example/gh",
      XDG_CONFIG_HOME: "/Users/example/xdg",
      GH_HOST: "github.com",
      GH_PROMPT_DISABLED: "1",
      LC_ALL: "C",
      NO_COLOR: "1",
      CLICOLOR_FORCE: "0",
      GH_TELEMETRY: "false",
    });
  });

  test("uses the gh folder of the service, not the one of the shell", async () => {
    const { toolCalls } = await check(
      { env: { PATH, GH_CONFIG_DIR: "/shell/gh", GH_TOKEN: "secret-token" } },
      { environment: { PATH, GH_CONFIG_DIR: "/service/gh" } },
    );

    expect(toolCalls[0]?.env["GH_CONFIG_DIR"]).toBe("/service/gh");
  });

  test("does not pass a location of the shell that the service does not have", async () => {
    const { toolCalls } = await check(
      {
        env: {
          PATH,
          XDG_CONFIG_HOME: "/shell/xdg",
          GH_CONFIG_DIR: "/shell/gh",
          GH_TOKEN: "secret-token",
        },
      },
      { environment: { PATH } },
    );

    expect(Object.keys(toolCalls[0]?.env ?? {}).sort()).toEqual([
      "CLICOLOR_FORCE",
      "GH_HOST",
      "GH_PROMPT_DISABLED",
      "GH_TELEMETRY",
      "HOME",
      "LC_ALL",
      "NO_COLOR",
      "PATH",
    ]);
  });

  test("leaves out an empty location variable", async () => {
    const { toolCalls } = await check(
      {},
      { environment: { PATH, GH_CONFIG_DIR: "" } },
    );

    expect(toolCalls[0]?.env).not.toHaveProperty("GH_CONFIG_DIR");
  });

  test("never hands a relative location to gh", async () => {
    const { toolCalls } = await check(
      {},
      {
        environment: {
          PATH,
          GH_CONFIG_DIR: "relative/gh",
          XDG_CONFIG_HOME: "relative-xdg",
        },
      },
    );

    expect(
      Object.keys(toolCalls[0]?.env ?? {}).filter((name) =>
        ["GH_CONFIG_DIR", "XDG_CONFIG_HOME"].includes(name),
      ),
    ).toEqual([]);
  });

  test("gives gh a time limit", async () => {
    const { toolCalls } = await check();

    expect(toolCalls[0]?.timeoutMs).toBe(10_000);
  });

  test("tells how to log in when gh has no account for github.com", async () => {
    const { outcomes } = await check({ gh: "logged-out" });

    expect(outcomes[0]).toEqual({
      state: "needs",
      label: "GitHub",
      text: "ログインしていません",
      sub: "github.com",
      next: [{ command: "gh auth login" }],
    });
  });

  test("says it could not check when gh could not reach GitHub", async () => {
    const { outcomes } = await check({ gh: "unverified" });

    expect(outcomes[0]).toEqual({
      state: "needs",
      label: "GitHub",
      text: "ログインを確かめられませんでした",
      next: [
        "gh auth status は、GitHub に問い合わせます。ネットワークにつながっているかを、確かめてください。",
        "つながっていても続くときは、次を手で実行して、確かめてください。",
        { command: "gh auth status" },
      ],
    });
  });

  test("does not tell to log in when it could not check", async () => {
    const { outcomes } = await check({ gh: "unverified" });

    expect(outcomes[0]?.next).not.toContainEqual({ command: "gh auth login" });
  });

  test("says it could not check when gh does not answer in time", async () => {
    const { outcomes } = await check({ gh: "unavailable" });

    expect(outcomes[0]?.text).toBe("ログインを確かめられませんでした");
  });

  test("says it could not check when the answer is not JSON", async () => {
    const { outcomes } = await check({ gh: "garbled" });

    expect(outcomes[0]?.text).toBe("ログインを確かめられませんでした");
  });

  test("says it could not check when the answer has another shape", async () => {
    const fake = fakeHost({ texts: { [LOGIN_FILE]: "{}" } });
    const host = {
      ...fake.host,
      runTool: async () => ({ code: 0, stdout: '{"hosts":[]}' }),
    };

    const outcomes = await checkLogins(
      host,
      locationsOf({}, ROOT, HOME),
      { PATH },
      false,
    );

    expect(outcomes[0]?.text).toBe("ログインを確かめられませんでした");
  });

  test("says gh is missing when it is not on the PATH", async () => {
    const { outcomes, toolCalls } = await check({ missingTools: ["gh"] });

    expect([outcomes[0], toolCalls.length]).toEqual([
      {
        state: "needs",
        label: "GitHub",
        text: "gh が PATH に見つかりません",
        next: [
          "このリポジトリの道具（gh、Bun）は、次を実行すると、その実行の PATH に足されます。",
          { command: `${ROOT}/setup` },
          "mise の shims か activate で、PATH に通すこともできます。",
        ],
      },
      1,
    ]);
  });

  test("says which PATH it looked at when the PATH is the one of the service", async () => {
    const { outcomes } = await check(
      { missingTools: ["gh"] },
      { fromService: true },
    );

    expect(outcomes[0]?.next?.[0]).toBe(
      "調べた PATH は、入っているサービスの定義のものです。",
    );
  });

  test("looks for gh in the PATH of the service, not in the one of the shell", async () => {
    const { outcomes } = await check({}, { environment: { PATH: "/usr/bin" } });

    expect(outcomes.map((outcome) => outcome.text)).toEqual([
      "gh が PATH に見つかりません",
      "claude が PATH に見つかりません",
    ]);
  });

  test("finds gh in the PATH of the service when the shell has no gh", async () => {
    const { outcomes } = await check(
      { env: { PATH: "/usr/bin", USER } },
      { environment: { PATH } },
    );

    expect(outcomes.map((outcome) => outcome.state)).toEqual(["ok", "ok"]);
  });

  test("finds neither tool without a PATH", async () => {
    const { outcomes } = await check({}, { environment: {} });

    expect(outcomes.map((outcome) => outcome.text)).toEqual([
      "gh が PATH に見つかりません",
      "claude が PATH に見つかりません",
    ]);
  });
});

describe("checkLogins for claude", () => {
  test("says claude is logged in", async () => {
    const { outcomes } = await check();

    expect(outcomes[1]).toEqual({
      state: "ok",
      label: "Claude",
      text: "ログインしています",
      sub: "ファクトリー専用",
    });
  });

  test("asks with the login folder of the factory", async () => {
    const { toolCalls } = await check();

    expect(toolCalls[1]).toEqual({
      command: [`${TOOLS_DIR}/claude`, "auth", "status", "--json"],
      env: { PATH, HOME, USER, CLAUDE_CONFIG_DIR: LOGIN },
      timeoutMs: 10_000,
    });
  });

  test("passes what the server passes to its children from the shell", async () => {
    const { toolCalls } = await check({
      env: { PATH, HOME, USER, LANG: "C", TMPDIR: "/tmp/x", SHELL: "/bin/zsh" },
    });

    expect(toolCalls[1]?.env).toEqual({
      PATH,
      HOME,
      USER,
      LANG: "C",
      TMPDIR: "/tmp/x",
      SHELL: "/bin/zsh",
      CLAUDE_CONFIG_DIR: LOGIN,
    });
  });

  test("leaves out an empty user name", async () => {
    const { toolCalls } = await check({ env: { PATH, HOME, USER: "" } });

    expect(toolCalls[1]?.env).toEqual({ PATH, HOME, CLAUDE_CONFIG_DIR: LOGIN });
  });

  test("says claude is logged out when the shell has no user name", async () => {
    const { outcomes } = await check({ env: { PATH, HOME } });

    expect(outcomes[1]?.text).toBe("ログインしていません");
  });

  test("tells how to log in when claude is logged out", async () => {
    const { outcomes } = await check({ claude: "logged-out" });

    expect(outcomes[1]).toEqual({
      state: "needs",
      label: "Claude",
      text: "ログインしていません",
      sub: "ファクトリー専用",
      next: [{ command: `CLAUDE_CONFIG_DIR=${LOGIN} claude auth login` }],
    });
  });

  test("does not run claude when the login folder has no login file", async () => {
    const fake = fakeHost({ directories: [LOGIN] });

    const outcomes = await checkLogins(
      fake.host,
      locationsOf({}, ROOT, HOME),
      { PATH },
      false,
    );

    expect([
      outcomes[1]?.state,
      fake.toolCalls.map((call) => call.command[0]),
    ]).toEqual(["needs", [`${TOOLS_DIR}/gh`]]);
  });

  test("says claude is logged out when there is no login folder at all", async () => {
    const fake = fakeHost();

    const outcomes = await checkLogins(
      fake.host,
      locationsOf({}, ROOT, HOME),
      { PATH },
      false,
    );

    expect(outcomes[1]?.text).toBe("ログインしていません");
  });

  test("reads an answer that is not JSON as logged out", async () => {
    const { outcomes } = await check({ claude: "garbled" });

    expect(outcomes[1]?.text).toBe("ログインしていません");
  });

  test("says it could not check when claude does not answer", async () => {
    const { outcomes } = await check({ claude: "unavailable" });

    expect(outcomes[1]).toEqual({
      state: "needs",
      label: "Claude",
      text: "ログインを確かめられませんでした",
      sub: "ファクトリー専用",
      next: [
        "次を手で実行して、確かめてください。",
        { command: "claude auth status" },
      ],
    });
  });

  test("says claude is missing when it is not on the PATH", async () => {
    const { outcomes } = await check({ missingTools: ["claude"] });

    expect(outcomes[1]).toEqual({
      state: "needs",
      label: "Claude",
      text: "claude が PATH に見つかりません",
      next: [
        "Claude Code を入れて、PATH に通してください（https://docs.anthropic.com/en/docs/claude-code）。",
      ],
    });
  });
});

describe("claudeLoginCommand", () => {
  test("writes the folder as it is when it is safe", () => {
    expect(claudeLoginCommand("/Users/example/claude")).toBe(
      "CLAUDE_CONFIG_DIR=/Users/example/claude claude auth login",
    );
  });

  test("quotes a folder with a space", () => {
    expect(claudeLoginCommand("/Users/my name/claude")).toBe(
      "CLAUDE_CONFIG_DIR='/Users/my name/claude' claude auth login",
    );
  });
});
