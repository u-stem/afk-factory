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
  installed: true,
  problem: "docker_not_ready",
};
const NO_CLAUDE: DockerAnswer = {
  installed: true,
  problem: "docker_login_missing",
};
const GITHUB_STORED: DockerAnswer = {
  installed: true,
  problem: "docker_github_login",
};
const READY: DockerAnswer = { installed: true, problem: null };

const INSTALL = [
  ["brew", "trust", "docker/tap"],
  ["brew", "install", "docker/tap/sbx"],
];
const SIGN_IN = [[SBX, "login"]];
const CLAUDE_SIGN_IN = [
  [SBX, "settings", "set", "telemetry.disabled", "true"],
  [SBX, "settings", "set", "ssh.agentForwardingEnabled", "false"],
  [SBX, "daemon", "restart"],
  [SBX, "create", "--name", "afktory-login", "claude"],
  [SBX, "exec", "-it", "afktory-login", "claude", "auth", "login"],
];

type RunOptions = {
  readonly host?: Parameters<typeof fakeHost>[0];
  readonly check?: boolean;
  readonly ready?: boolean;
  /** 端末につながない `sbx` の呼び出しを受けた時に動かす。 */
  readonly onQuiet?: (words: string) => void;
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
  // `sbx` の呼び出しを、端末につないだものも、そうでないものも、動いた順に控える。
  const order: string[] = [];
  const { runTool, runAttached } = fake.host;
  const record = (command: readonly string[]) => {
    const words = command.filter((word) => word !== "--no-input");
    if (command[0] === SBX) order.push(words.slice(1).join(" "));
  };
  const host: typeof fake.host = {
    ...fake.host,
    runTool: async (command, toolOptions) => {
      record(command);
      options.onQuiet?.(order.at(-1) ?? "");
      return await runTool(command, toolOptions);
    },
    runAttached: async (command) => {
      record(command);
      return await runAttached(command);
    },
  };
  const outcome = await checkDocker(
    { host, say: fakeSay().say },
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
  return { fake, outcome, said, order };
}

// Claude のログインの段で、道具の外で動かすもの。
const QUIET = [
  "policy init balanced",
  "rm --force afktory-login",
  "rm --force afktory-login",
];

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
      "when the state cannot be read",
      { docker: () => undefined },
      "サーバーから様子を読めないので、確認していません",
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
        docker: advancing([2, SIGNED_OUT], [3, NO_CLAUDE], [8, READY]),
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
      host: { docker: advancing([0, SIGNED_OUT], [1, READY]) },
      answers: ["y", ""],
    });

    expect(fake.attached).toEqual(SIGN_IN);
  });
});

describe("the login to Docker", () => {
  test("goes no further when the login fails", async () => {
    const { outcome, order } = await run({
      host: { docker: () => SIGNED_OUT, attachedCode: () => 1 },
      answers: ["y", ""],
    });

    expect([outcome.text, order]).toEqual([
      "コマンドが失敗しました",
      ["login"],
    ]);
  });
});

describe("the login of Claude", () => {
  const NEEDED = { docker: advancing([0, NO_CLAUDE], [5, READY]) };

  // 通信の決まりがないと、VM を作れない。前から Docker にログインしていた Mac では、この段から始まる。
  test("makes the VM after the settings, and removes it at the end", async () => {
    const { order } = await run({ host: NEEDED, answers: ["y", ""] });

    expect(order).toEqual([
      ...QUIET.slice(0, 2),
      ...CLAUDE_SIGN_IN.map((command) => command.slice(1).join(" ")),
      "rm --force afktory-login",
    ]);
  });

  test("removes the VM when a command fails", async () => {
    const { order } = await run({
      host: { ...NEEDED, attachedCode: () => 1 },
      answers: ["y", ""],
    });

    expect(order.slice(-1)).toEqual(["rm --force afktory-login"]);
  });

  // 利用者の設定と、同じ名前の VM を、断ったのに変えないため。
  test("touches nothing when the user says no", async () => {
    const { order } = await run({ host: NEEDED, answers: ["y", "n"] });

    expect(order).toEqual([]);
  });

  test("says what it changes for the VMs of the user", async () => {
    const { said } = await run({ host: NEEDED, answers: ["y", "n"] });

    expect(said).toEqual(
      expect.arrayContaining([
        "  - 利用状況を、Docker に送らないようにします。",
        "  - この Mac の SSH の鍵を、VM から使えないようにします。",
        "  - 通信の決まりがまだなければ、`sbx policy init balanced` で決めます。",
        "  変えた後に起動し直すので、動いている VM は止まります。",
      ]),
    );
  });

  test("changes no setting after Ctrl-C at the beginning", async () => {
    const { outcome, order } = await run({
      host: NEEDED,
      answers: ["y", ""],
      onQuiet: (words) => {
        if (words.startsWith("policy")) process.emit("SIGINT");
      },
    });

    expect([outcome.text, order]).toEqual(["準備の途中でやめました", QUIET]);
  });

  // 受けた道具が、成功として終わることもあるため。
  test("runs no further command after Ctrl-C, even when the command ends well", async () => {
    const { order } = await run({
      host: {
        ...NEEDED,
        attachedCode: () => {
          process.emit("SIGINT");
          return 0;
        },
      },
      answers: ["y", ""],
    });

    expect(order.slice(2)).toEqual([
      "settings set telemetry.disabled true",
      "rm --force afktory-login",
    ]);
  });

  // Ctrl-C を重ねて押しても、VM を残さないため。
  test("keeps Ctrl-C away from the calls that clean up", async () => {
    const { fake } = await run({ host: NEEDED, answers: ["y", ""] });

    expect(fake.toolCalls.map(({ killGroup }) => killGroup)).toEqual(
      QUIET.map(() => true),
    );
  });

  test.each(["SIGINT", "SIGHUP"] as const)(
    "removes the VM and stops after %s",
    async (signal) => {
      const { outcome, order } = await run({
        host: {
          ...NEEDED,
          attachedCode: (command) => {
            if (command[1] !== "exec") return 0;
            process.emit(signal);
            return 130;
          },
        },
        answers: ["y", ""],
      });

      expect([outcome.text, order.at(-1)]).toEqual([
        "準備の途中でやめました",
        "rm --force afktory-login",
      ]);
    },
  );
});

describe("a GitHub login that is stored for every VM", () => {
  // 利用者が、自分の VM のために登録したものかもしれないため。
  test("is left to the user", async () => {
    const { outcome, order } = await run({
      host: { docker: () => GITHUB_STORED },
      answers: ["y"],
    });

    expect([outcome.text, outcome.next?.at(-1), order]).toEqual([
      "GitHub の認証が登録されています",
      { command: "sbx secret rm github" },
      [],
    ]);
  });

  test("is told also when it shows only after the logins", async () => {
    const { outcome } = await run({
      host: { docker: advancing([0, NO_CLAUDE], [5, GITHUB_STORED]) },
      answers: ["y", ""],
    });

    expect(outcome.text).toBe("GitHub の認証が登録されています");
  });
});

test("hands no more than the PATH and the home to the quiet calls", async () => {
  const { fake } = await run({
    host: {
      env: { HOME, GH_TOKEN: "x" },
      docker: advancing([0, NO_CLAUDE], [5, READY]),
    },
    answers: ["y", ""],
  });

  expect(fake.toolCalls.map(({ env }) => env)).toEqual(
    QUIET.map(() => ({ PATH: "", HOME })),
  );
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
