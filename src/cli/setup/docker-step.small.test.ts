import { describe, expect, test } from "bun:test";

import type { DockerAnswer } from "@/cli/service/host";
import {
  fakeHost,
  fakeSay,
  HOME,
  NO_SBX,
  ROOT,
} from "@/cli/service/service.test-support";
import { checkDocker, SBX } from "@/cli/setup/docker-step";
import { resolveSbxCommand } from "@/server/infrastructure/sandbox/sbx-command";

// Docker の準備。`sbx` の様子と、道具と、利用者の答えは、偽物である。本物は動かさない。

const SETUP = `${ROOT}/bin/afktory setup`;
const SCREEN = "http://127.0.0.1:23500/settings/docker";
const BREW = "/opt/homebrew/bin/brew";

const SIGNED_OUT: DockerAnswer = {
  version: "0.57.0",
  problem: "docker_not_ready",
};
const NO_CLAUDE: DockerAnswer = {
  version: "0.57.0",
  problem: "docker_login_missing",
};
const READY: DockerAnswer = { version: "0.57.0", problem: null };

const INSTALL = [
  ["brew", "trust", "docker/tap"],
  ["brew", "install", "docker/tap/sbx"],
];
const SIGN_IN = [
  [SBX, "login"],
  [SBX, "settings", "set", "telemetry.disabled", "true"],
  [SBX, "daemon", "restart"],
];
const CLAUDE_SIGN_IN = [
  [SBX, "settings", "set", "ssh.agentForwardingEnabled", "false"],
  [SBX, "create", "--name", "afktory-login", "claude"],
  [SBX, "exec", "-it", "afktory-login", "claude", "auth", "login"],
];

type RunOptions = {
  readonly host?: Parameters<typeof fakeHost>[0];
  readonly check?: boolean;
  readonly ready?: boolean;
  /** 利用者の答え。順に返し、尽きたら入力が閉じたことにする。なければ、端末でない。 */
  readonly answers?: readonly string[];
};

async function run(options: RunOptions = {}) {
  const fake = fakeHost({
    env: { PATH: "/opt/homebrew/bin:/usr/bin", HOME },
    extraExecutables: [BREW],
    docker: () => NO_SBX,
    ...options.host,
  });
  const said: string[] = [];
  const answers = [...(options.answers ?? [])];
  const outcome = await checkDocker(
    { host: fake.host, say: fakeSay().say },
    {
      check: options.check ?? false,
      ready: options.ready ?? true,
      prompt:
        options.answers === undefined
          ? undefined
          : { readLine: async () => answers.shift() },
      port: 23500,
    },
    { line: (text) => said.push(text), ask: (text) => said.push(text) },
  );
  const quiet = fake.toolCalls
    .filter(({ command }) => command[0] === SBX)
    .map(({ command }) => command.slice(2).join(" "));
  return { fake, outcome, said, quiet, left: answers.length };
}

// コマンドを `after` 個動かすと、次の様子へ進む。
const advancing =
  (...steps: readonly (readonly [number, DockerAnswer])[]) =>
  (attached: readonly unknown[]): DockerAnswer =>
    steps.findLast(([after]) => attached.length >= after)?.[1] ?? NO_SBX;

test("uses the same sbx as the server", () => {
  expect(resolveSbxCommand({})).toBe(SBX);
});

describe("without a question", () => {
  test.each([
    [
      "on a machine that is not macOS",
      { supported: false },
      "macOS だけが対象です",
    ],
    [
      "when the server does not answer",
      { docker: () => undefined },
      "サーバーが応答しないので、確認していません",
    ],
  ])("skips %s", async (_case, host, text) => {
    const { outcome } = await run({ host });

    expect(outcome).toEqual({ state: "skipped", label: "Docker", text });
  });

  test("is fine when nothing is missing", async () => {
    const { outcome } = await run({ host: { docker: () => READY } });

    expect(outcome).toEqual({
      state: "ok",
      label: "Docker",
      text: "準備ができています",
    });
  });

  test("waits for the other items", async () => {
    const { outcome, said } = await run({ ready: false, answers: ["y"] });

    expect([outcome.state, outcome.next, said]).toEqual([
      "skipped",
      ["ほかの項目が整ったら、始めるかを聞きます。"],
      [],
    ]);
  });

  test.each([
    ["it only checks", { check: true, answers: ["y"] }],
    ["there is no terminal", {}],
  ])("tells how to start when %s", async (_case, options) => {
    const { outcome, fake } = await run(options);

    expect([outcome.next, fake.attached]).toEqual([
      [
        "準備するには、ターミナルで、次を実行してください。",
        { command: SETUP },
      ],
      [],
    ]);
  });
});

describe("the question", () => {
  test.each(["", "n"])("starts nothing after %p", async (answer) => {
    const { outcome, fake } = await run({ answers: [answer] });

    expect([outcome.state, outcome.text, fake.attached]).toEqual([
      "skipped",
      "使う準備をしていません",
      [],
    ]);
  });

  test("goes from nothing to ready", async () => {
    const { outcome, fake } = await run({
      host: {
        docker: advancing([2, SIGNED_OUT], [5, NO_CLAUDE], [8, READY]),
      },
      answers: ["y", "", "", ""],
    });

    expect([outcome.state, outcome.text]).toEqual(["done", "準備ができました"]);
    expect(fake.attached).toEqual([...INSTALL, ...SIGN_IN, ...CLAUDE_SIGN_IN]);
  });

  test("shows the commands before it asks to run them", async () => {
    const { said } = await run({ answers: ["y", "n"] });

    expect(said.slice(-2)).toEqual([
      "    brew trust docker/tap && brew install docker/tap/sbx",
      "  実行しますか？ [Y/n] ",
    ]);
  });

  test("starts from what is missing now", async () => {
    const { fake } = await run({
      host: { docker: advancing([0, SIGNED_OUT], [3, READY]) },
      answers: ["y", ""],
    });

    expect(fake.attached).toEqual(SIGN_IN);
  });
});

describe("the login to Docker", () => {
  // 全体の決まりがないと、VM を作れない。
  test("sets the network policy once it is signed in", async () => {
    const { quiet } = await run({
      host: { docker: advancing([0, SIGNED_OUT], [3, READY]) },
      answers: ["y", ""],
    });

    expect(quiet).toEqual(["policy init balanced"]);
  });

  test("changes nothing more when the login fails", async () => {
    const { outcome, fake, quiet } = await run({
      host: { docker: () => SIGNED_OUT, attachedCode: () => 1 },
      answers: ["y", ""],
    });

    expect([outcome.text, fake.attached, quiet]).toEqual([
      "コマンドが失敗しました",
      [[SBX, "login"]],
      [],
    ]);
  });
});

describe("the login of Claude", () => {
  test.each([
    ["the login ends", {}, ""],
    ["the login fails", { attachedCode: () => 1 }, ""],
    ["the user stops", {}, "n"],
  ])("leaves no VM when %s", async (_case, host, answer) => {
    const { quiet } = await run({
      host: { docker: advancing([0, NO_CLAUDE], [3, READY]), ...host },
      answers: ["y", answer],
    });

    expect(quiet).toEqual([
      "rm --force afktory-login",
      "rm --force afktory-login",
    ]);
  });
});

test("hands no more than the PATH and the home to the quiet calls", async () => {
  const { fake } = await run({
    host: {
      env: { HOME, GH_TOKEN: "x" },
      docker: advancing([0, SIGNED_OUT], [3, READY]),
    },
    answers: ["y", ""],
  });

  expect(fake.toolCalls.map(({ env }) => env)).toEqual([{ PATH: "", HOME }]);
});

describe("the end before it is ready", () => {
  test("points to Homebrew when it is missing", async () => {
    const { outcome, fake } = await run({
      host: { extraExecutables: [] },
      answers: ["y"],
    });

    expect([outcome.text, fake.attached]).toEqual([
      "Homebrew が見つかりません",
      [],
    ]);
  });

  test.each([
    ["nothing changed", () => SIGNED_OUT],
    [
      "the server stopped answering",
      (attached: readonly unknown[]) =>
        attached.length === 0 ? SIGNED_OUT : undefined,
    ],
  ])("points to the screen when %s", async (_case, docker) => {
    const { outcome } = await run({ host: { docker }, answers: ["y", ""] });

    expect([outcome.text, outcome.next?.[1]]).toEqual([
      "Docker の様子が変わりませんでした",
      SCREEN,
    ]);
  });
});
