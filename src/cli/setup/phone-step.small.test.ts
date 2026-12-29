import { describe, expect, test } from "bun:test";

import type { PhonesAnswer, TunnelKind } from "@/cli/service/host";
import {
  fakeHost,
  fakeSay,
  HOME,
  NO_TAILSCALE,
  ROOT,
} from "@/cli/service/service.test-support";
import { checkPhone } from "@/cli/setup/phone-step";

// デバイスの準備。Tailscale の様子と、道具と、利用者の答えは、偽物である。本物は動かさない。

const SETUP = `${ROOT}/bin/afkctl setup`;
const SCREEN = "http://127.0.0.1:23500/settings/devices";
const DATA_HOME = `${HOME}/.local/share/afk-factory`;
const BREW = "/opt/homebrew/bin/brew";
const TAILSCALE = "/opt/homebrew/bin/tailscale";
const MAC = "mac.example.ts.net";

const state = (kind: TunnelKind, registered = 0): PhonesAnswer => ({
  kind,
  host: kind === "ready" || kind === "not_served" ? MAC : null,
  registered,
});

type RunOptions = {
  readonly host?: Parameters<typeof fakeHost>[0];
  readonly check?: boolean;
  readonly ready?: boolean;
  /** 利用者の答え。順に返し、尽きたら入力が閉じたことにする。なければ、端末でない。 */
  readonly answers?: readonly (string | undefined)[];
  readonly opens?: boolean;
};

async function run(options: RunOptions = {}) {
  const fake = fakeHost({
    env: { PATH: "/opt/homebrew/bin:/usr/bin", HOME },
    extraExecutables: [BREW, TAILSCALE],
    phones: () => NO_TAILSCALE,
    ...options.host,
  });
  const said: string[] = [];
  const opened: string[] = [];
  const answers = [...(options.answers ?? [])];
  const outcome = await checkPhone(
    { host: fake.host, say: fakeSay().say },
    {
      check: options.check ?? false,
      ready: options.ready ?? true,
      prompt:
        options.answers === undefined
          ? undefined
          : { readLine: async () => answers.shift() },
      port: 23500,
      dataHome: DATA_HOME,
      openScreen: async (url) => {
        opened.push(url);
        return options.opens ?? true;
      },
    },
    { line: (text) => said.push(text), ask: (text) => said.push(text) },
  );
  return { fake, outcome, said, opened, left: answers.length };
}

// 道具を1つ動かすたびに、次の様子へ進む Tailscale。並びの最後の様子に留まる。
const advancing =
  (...kinds: readonly [TunnelKind, ...TunnelKind[]]) =>
  (attached: readonly (readonly string[])[]): PhonesAnswer => {
    const index = Math.min(attached.length, kinds.length - 1);
    return state(kinds[index] ?? "ready");
  };

describe("without a question", () => {
  test("skips on a machine that is not macOS", async () => {
    const { outcome } = await run({ host: { supported: false } });

    expect(outcome).toEqual({
      state: "skipped",
      label: "デバイス",
      text: "macOS だけが対象です",
    });
  });

  test("skips when the server does not answer", async () => {
    const { outcome } = await run({ host: { phones: () => undefined } });

    expect(outcome).toEqual({
      state: "skipped",
      label: "デバイス",
      text: "サーバーが答えないので、確かめていません",
    });
  });

  test("tells how many phones are registered", async () => {
    const { outcome } = await run({
      host: { phones: () => state("ready", 2) },
    });

    expect(outcome).toEqual({
      state: "ok",
      label: "デバイス",
      text: "2台を登録しています",
      sub: `https://${MAC}`,
    });
  });

  test("leaves the address out when the server does not name the Mac", async () => {
    const { outcome } = await run({
      host: { phones: () => ({ ...state("ready", 1), host: null }) },
    });

    expect(outcome.sub).toBeUndefined();
  });

  test("leads to the registration when only the Mac is prepared", async () => {
    const { outcome } = await run({ host: { phones: () => state("ready") } });

    expect(outcome).toEqual({
      state: "ok",
      label: "デバイス",
      text: "この Mac の準備はできています",
      sub: `https://${MAC}`,
      next: ["デバイスは、次の画面の「登録を始める」で登録します。", SCREEN],
    });
  });

  test.each(["no_owner", "public", "shared", "moved"] as const)(
    "leaves %s to the user, and points at the screen that explains it",
    async (kind) => {
      const { outcome, fake, said } = await run({
        host: { phones: () => state(kind) },
        answers: ["y", "y"],
      });

      expect([outcome, fake.attached, said]).toEqual([
        {
          state: "skipped",
          label: "デバイス",
          text: "Tailscale の設定に、あなたが決めることがあります",
          next: [
            "理由と、次にすることは、次の画面の「つながり」に出ます。",
            SCREEN,
          ],
        },
        [],
        [],
      ]);
    },
  );
});

describe("when it may not ask", () => {
  const howToStart = (registered: number) => ({
    state: "skipped" as const,
    label: "デバイス",
    text:
      registered === 0
        ? "使う準備をしていません"
        : "登録したデバイスとつながっていません",
    next: [
      "準備するには、ターミナルで、次を実行してください。",
      { command: SETUP },
    ],
  });

  test("tells how to start in a check", async () => {
    const { outcome, said } = await run({ check: true, answers: ["y"] });

    expect([outcome, said]).toEqual([howToStart(0), []]);
  });

  test("tells how to start without a terminal", async () => {
    const { outcome } = await run();

    expect(outcome).toEqual(howToStart(0));
  });

  test("names the registered phones that lost the connection", async () => {
    const { outcome } = await run({
      check: true,
      host: { phones: () => state("signed_out", 1) },
    });

    expect(outcome).toEqual(howToStart(1));
  });

  test("waits while another item needs the user", async () => {
    const { outcome, said } = await run({ ready: false, answers: ["y"] });

    expect([outcome, said]).toEqual([
      {
        state: "skipped",
        label: "デバイス",
        text: "使う準備をしていません",
        next: ["ほかの項目が整ったら、始めるかを聞きます。"],
      },
      [],
    ]);
  });
});

describe("the question", () => {
  const declined = {
    state: "skipped" as const,
    label: "デバイス",
    text: "使う準備をしていません",
    next: ["使うときは、次を、もう一度実行してください。", { command: SETUP }],
  };

  test("says what it is for before it asks", async () => {
    const { said } = await run({ answers: [""] });

    expect(said).toEqual([
      "  スマートフォンなど、ほかのデバイスからも、作業を見たり、足したり、承認したりできます。",
      "  Tailscale というサービスで、この Mac とほかのデバイスを直接つなぎます。",
      "  Tailscale のアカウントが要ります。個人の利用は、無料です。",
      "  準備を始めますか？ [y/N] ",
    ]);
  });

  test.each([
    ["Enter alone", ""],
    ["n", "n"],
  ])("takes %s as no", async (_name, answer) => {
    const { outcome, fake } = await run({ answers: [answer] });

    expect([outcome, fake.attached]).toEqual([declined, []]);
  });

  test("takes a closed input as no, and ends the line of the question", async () => {
    const { outcome, said } = await run({ answers: [] });

    expect([outcome, said.at(-1)]).toEqual([declined, ""]);
  });
});

describe("the steps", () => {
  test("go from an empty Mac to the registration, one command at a time", async () => {
    const { outcome, fake, opened } = await run({
      host: {
        phones: advancing(
          "missing",
          "missing",
          "signed_out",
          "not_served",
          "ready",
        ),
      },
      answers: ["y", "", "", ""],
    });

    expect(fake.attached).toEqual([
      ["brew", "install", "tailscale"],
      ["sudo", "brew", "services", "start", "tailscale"],
      ["sudo", TAILSCALE, "up"],
      [
        "sudo",
        TAILSCALE,
        "serve",
        "--bg",
        `unix:${DATA_HOME}/phone/23500.sock`,
      ],
    ]);
    expect([outcome, opened]).toEqual([
      {
        state: "done",
        label: "デバイス",
        text: "この Mac の準備ができました",
        sub: `https://${MAC}`,
        next: [
          "登録するデバイスにも Tailscale のアプリを入れて、同じアカウントでログインしてください。",
          "デバイスは、次の画面の「登録を始める」で登録します。",
          SCREEN,
        ],
      },
      [SCREEN],
    ]);
  });

  test("show the command before they run it", async () => {
    const { said } = await run({ answers: ["y", "n"] });

    expect(said.slice(4)).toEqual([
      "",
      "  Tailscale を入れて、動かします。Mac のパスワードを聞かれます。",
      "    brew install tailscale && sudo brew services start tailscale",
      "  実行しますか？ [Y/n] ",
    ]);
  });

  test("open the app when Tailscale is the app", async () => {
    const app = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
    const { fake } = await run({
      host: {
        extraExecutables: [app],
        phones: advancing("not_running", "ready"),
      },
      answers: ["y", "y"],
    });

    expect(fake.attached).toEqual([["open", "-a", "Tailscale"]]);
  });

  test("do not open the registration when a phone is registered already", async () => {
    const { outcome, opened } = await run({
      host: {
        phones: (attached) =>
          attached.length === 0 ? state("signed_out", 1) : state("ready", 1),
      },
      answers: ["y", "y"],
    });

    expect([outcome, opened]).toEqual([
      {
        state: "done",
        label: "デバイス",
        text: "登録したデバイスとつながりました",
        sub: `https://${MAC}`,
      },
      [],
    ]);
  });

  const stopped = {
    state: "skipped" as const,
    label: "デバイス",
    text: "準備の途中でやめました",
    next: [
      "続きは、次を、もう一度実行すると、ここから始められます。",
      { command: SETUP },
    ],
  };

  test.each([
    ["n", ["y", "n"]],
    ["a closed input", ["y"]],
  ])("stop at %s without running anything", async (_name, answers) => {
    const { outcome, fake } = await run({ answers });

    expect([outcome, fake.attached]).toEqual([stopped, []]);
  });

  test.each([
    ["fails", 1],
    ["cannot start", undefined],
  ])(
    "stop when a command %s, and do not run the next one",
    async (_name, code) => {
      const { outcome, fake } = await run({
        host: { attachedCode: () => code },
        answers: ["y", "y"],
      });

      expect([outcome, fake.attached.length]).toEqual([
        {
          state: "skipped",
          label: "デバイス",
          text: "コマンドが失敗しました",
          next: [
            "上に出た理由を確かめて、次を、もう一度実行してください。",
            { command: SETUP },
          ],
        },
        1,
      ]);
    },
  );

  const unchanged = {
    state: "skipped" as const,
    label: "デバイス",
    text: "Tailscale の様子が変わりませんでした",
    next: [
      "今の様子は、次の画面の「つながり」に出ます。",
      SCREEN,
      "続きは、次を、もう一度実行すると、始められます。",
      { command: SETUP },
    ],
  };

  test("stop after a wait when a command changed nothing", async () => {
    const { outcome, fake } = await run({
      host: { phones: () => NO_TAILSCALE },
      answers: ["y", "y", "y"],
    });

    expect([outcome, fake.attached.length, fake.sleeps.length > 0]).toEqual([
      unchanged,
      2,
      true,
    ]);
  });

  test("stop when they come back to a state they left", async () => {
    const { outcome, fake } = await run({
      host: { phones: advancing("signed_out", "not_running", "signed_out") },
      answers: ["y", "y", "y", "y"],
    });

    expect([outcome, fake.attached.length]).toEqual([unchanged, 2]);
  });

  test("wait for Tailscale to start before they ask for a login", async () => {
    // 動き始めは、ログインしていないように見える。待つと、つながった様子になる。
    let asked = 0;
    const { fake, outcome } = await run({
      host: {
        phones: (attached) => {
          if (attached.length === 0) return state("not_running", 1);
          asked += 1;
          return state(asked < 3 ? "signed_out" : "ready", 1);
        },
      },
      answers: ["y", "y"],
    });

    expect([outcome.state, fake.attached.length]).toEqual(["done", 1]);
  });

  test("stop when the server goes away", async () => {
    const { outcome } = await run({
      host: {
        phones: (attached) =>
          attached.length === 0 ? state("signed_out") : undefined,
      },
      answers: ["y", "y"],
    });

    expect(outcome).toEqual(unchanged);
  });

  test("hand a choice of the user over to the screen", async () => {
    const { outcome } = await run({
      host: { phones: advancing("signed_out", "shared") },
      answers: ["y", "y"],
    });

    expect(outcome.text).toBe(
      "Tailscale の設定に、あなたが決めることがあります",
    );
  });

  test.each([
    ["it is not there", { extraExecutables: [] }],
    ["the shell has no PATH", { env: { HOME } }],
  ])("ask for Homebrew when %s", async (_name, host) => {
    const { outcome, fake } = await run({ host, answers: ["y"] });

    expect([outcome, fake.attached]).toEqual([
      {
        state: "skipped",
        label: "デバイス",
        text: "Homebrew が見つかりません",
        next: [
          "Tailscale は、Homebrew で入れます。",
          "Homebrew を入れてから、次を、もう一度実行してください（https://brew.sh/）。",
          { command: SETUP },
        ],
      },
      [],
    ]);
  });

  test("leave it to the screen when the Tailscale of the server is elsewhere", async () => {
    const { outcome, fake } = await run({
      host: { extraExecutables: [], phones: () => state("signed_out") },
      answers: ["y"],
    });

    expect([outcome.next, fake.attached]).toEqual([
      ["理由と、次にすることは、次の画面の「つながり」に出ます。", SCREEN],
      [],
    ]);
  });
});

describe("the certificate", () => {
  // `asked` 回目より後の問い合わせから、証明書が使える。
  const enabledAfter = (asked: number) => {
    let count = 0;
    return () => {
      count += 1;
      return state(count > asked ? "not_served" : "no_https");
    };
  };

  test("is enabled by the user on the page of Tailscale", async () => {
    const { said } = await run({
      host: { phones: enabledAfter(1) },
      answers: ["y", "", "n"],
    });

    expect(said.slice(4, 9)).toEqual([
      "",
      "  Tailscale の管理画面で、MagicDNS と HTTPS の証明書を有効にしてください。",
      "    https://login.tailscale.com/admin/dns",
      "  有効にしたら、Enter を押してください。やめるときは、n を入力します。 ",
      "  確かめています…",
    ]);
  });

  test("is asked for again while it is not enabled", async () => {
    const { outcome, left } = await run({
      host: { phones: () => state("no_https") },
      answers: ["y", "", "", "n"],
    });

    expect([outcome.text, left]).toEqual(["準備の途中でやめました", 0]);
  });
});
