import { describe, expect, test } from "bun:test";

import { locationsOf } from "@/cli/service/definition";
import {
  fakeHost,
  HOME,
  ROOT,
  TOOLS_DIR,
} from "@/cli/service/service.test-support";
import { checkLogins, claudeLoginCommand } from "@/cli/setup/logins";

const LOGIN = `${HOME}/.local/share/afk-factory/claude`;
const PATH = `${TOOLS_DIR}:/usr/bin:/bin`;

// ログインのフォルダがある偽の環境で、2つの確かめの結果を返す。
async function check(options: Parameters<typeof fakeHost>[0] = {}) {
  const fake = fakeHost({ directories: [LOGIN], ...options });
  const outcomes = await checkLogins(fake.host, locationsOf({}, ROOT, HOME));
  return { ...fake, outcomes };
}

describe("checkLogins for gh", () => {
  test("says gh is logged in", async () => {
    const { outcomes } = await check();

    expect(outcomes[0]).toEqual({
      state: "ok",
      text: "gh（github.com）に、ログインしています。",
    });
  });

  test("asks with the arguments that the server uses", async () => {
    const { toolCalls } = await check();

    expect(toolCalls[0]?.command).toEqual([
      `${TOOLS_DIR}/gh`,
      "auth",
      "status",
      "--hostname",
      "github.com",
      "--active",
    ]);
  });

  test("asks with the environment that the service has", async () => {
    const { toolCalls } = await check({
      env: {
        PATH,
        GH_TOKEN: "secret-token",
        GITHUB_TOKEN: "secret-token",
        GH_CONFIG_DIR: "/Users/example/gh",
        XDG_CONFIG_HOME: "/Users/example/xdg",
        UNRELATED: "x",
      },
    });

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

  test("leaves out an empty location variable", async () => {
    const { toolCalls } = await check({
      env: { PATH, GH_CONFIG_DIR: "" },
    });

    expect(toolCalls[0]?.env).not.toHaveProperty("GH_CONFIG_DIR");
  });

  test("gives gh a time limit", async () => {
    const { toolCalls } = await check();

    expect(toolCalls[0]?.timeoutMs).toBe(10_000);
  });

  test("tells how to log in when gh is logged out", async () => {
    const { outcomes } = await check({ gh: "logged-out" });

    expect(outcomes[0]).toEqual({
      state: "needs",
      text: "gh（github.com）に、ログインしていません。",
      next: ["gh auth login"],
    });
  });

  test("says it could not check when gh does not answer", async () => {
    const { outcomes } = await check({ gh: "unavailable" });

    expect(outcomes[0]).toEqual({
      state: "needs",
      text: "gh のログインを確かめられませんでした。",
      next: ["gh auth status を手で実行して、確かめてください。"],
    });
  });

  test("says gh is missing when it is not on the PATH", async () => {
    const { outcomes, toolCalls } = await check({ missingTools: ["gh"] });

    expect([outcomes[0]?.text, toolCalls.length]).toEqual([
      "gh が PATH に見つかりません。",
      1,
    ]);
  });

  test("tells how to get gh when it is missing", async () => {
    const { outcomes } = await check({ missingTools: ["gh"] });

    expect(outcomes[0]?.next).toEqual([
      "mise install で入ります。mise の shims か activate で、PATH に通してください。",
    ]);
  });
});

describe("checkLogins for claude", () => {
  test("says claude is logged in", async () => {
    const { outcomes } = await check();

    expect(outcomes[1]).toEqual({
      state: "ok",
      text: "claude（ファクトリー専用）に、ログインしています。",
    });
  });

  test("asks with the login folder of the factory", async () => {
    const { toolCalls } = await check();

    expect(toolCalls[1]).toEqual({
      command: [`${TOOLS_DIR}/claude`, "auth", "status", "--json"],
      env: { PATH, HOME, CLAUDE_CONFIG_DIR: LOGIN },
      timeoutMs: 10_000,
    });
  });

  test("tells how to log in when claude is logged out", async () => {
    const { outcomes } = await check({ claude: "logged-out" });

    expect(outcomes[1]).toEqual({
      state: "needs",
      text: "claude（ファクトリー専用）に、ログインしていません。",
      next: [`CLAUDE_CONFIG_DIR=${LOGIN} claude auth login`],
    });
  });

  test("does not run claude when there is no login folder", async () => {
    const { outcomes, toolCalls } = await check({ directories: [] });

    expect([outcomes[1]?.state, toolCalls.length]).toEqual(["needs", 1]);
  });

  test("reads an answer that is not JSON as logged out", async () => {
    const { outcomes } = await check({ claude: "garbled" });

    expect(outcomes[1]?.text).toBe(
      "claude（ファクトリー専用）に、ログインしていません。",
    );
  });

  test("says it could not check when claude does not answer", async () => {
    const { outcomes } = await check({ claude: "unavailable" });

    expect(outcomes[1]).toEqual({
      state: "needs",
      text: "claude のログインを確かめられませんでした。",
      next: ["claude auth status を手で実行して、確かめてください。"],
    });
  });

  test("says claude is missing when it is not on the PATH", async () => {
    const { outcomes } = await check({ missingTools: ["claude"] });

    expect(outcomes[1]).toEqual({
      state: "needs",
      text: "claude が PATH に見つかりません。",
      next: [
        "Claude Code を入れて、PATH に通してください（https://docs.anthropic.com/en/docs/claude-code）。",
      ],
    });
  });
});

describe("checkLogins without a PATH", () => {
  test("finds neither tool", async () => {
    const { outcomes } = await check({ env: {} });

    expect(outcomes.map((outcome) => outcome.text)).toEqual([
      "gh が PATH に見つかりません。",
      "claude が PATH に見つかりません。",
    ]);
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
