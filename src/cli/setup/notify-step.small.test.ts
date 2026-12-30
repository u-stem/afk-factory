import { describe, expect, test } from "bun:test";
import { basename } from "node:path";

import type { ServiceHost } from "@/cli/service/host";
import { currentBuild, notifierPaths } from "@/cli/service/notifier-app";
import {
  fakeHost,
  fakeSay,
  HOME,
  ROOT,
} from "@/cli/service/service.test-support";
import { checkNotifier } from "@/cli/setup/notify-step";
import type { LinePrompt } from "@/cli/setup/prompt";

// 通知の確かめと設定。道具(`osacompile`、`open` など)と、利用者の答えは、偽物である。本物は動かさない。

const PATHS = notifierPaths(HOME);
const LAUNCHER = `${ROOT}/bin/afktory`;
const SETUP = `${LAUNCHER} setup`;
const FALLBACK_TEXT = "スクリプトエディタのアイコンで出ます";
const UNCHANGED_LINE =
  "更新が止まったときの通知は、今までのまま、スクリプトエディタのアイコンで出ます。";
const SAMPLE_BODY =
  "これは見本の通知です。更新が止まったときも、このアイコンで出ます。";

type RunOptions = {
  readonly host?: Parameters<typeof fakeHost>[0];
  readonly check?: boolean;
  /** 利用者の答え。順に返し、尽きたら入力が閉じたことにする。なければ、端末でない。 */
  readonly answers?: readonly (string | undefined)[];
  /** 作ってあるアプリの印の指紋。なければ、アプリも印もない。 */
  readonly installed?: string;
};

// 印の中身。
const markerOf = (build: string) => `${JSON.stringify({ format: 1, build })}\n`;

async function run(options: RunOptions = {}) {
  const fake = fakeHost({
    ...options.host,
    ...(options.installed === undefined
      ? {}
      : {
          directories: [PATHS.app, ...(options.host?.directories ?? [])],
          texts: {
            [PATHS.marker]: markerOf(options.installed),
            ...options.host?.texts,
          },
        }),
  });
  // 道具の呼び出しと、利用者への問いと答えを、起きた順に残す。
  const trace: string[] = [];
  const host: ServiceHost = {
    ...fake.host,
    runTool: async (command, toolOptions) => {
      const [tool = "", ...rest] = command;
      const name = basename(tool);
      trace.push(
        name === "open"
          ? `open ${rest.slice(rest.indexOf("--args") + 1).join(" | ")}`
          : name,
      );
      return await fake.host.runTool(command, toolOptions);
    },
  };
  const said = fakeSay();
  const lines: string[] = [];
  const answers = [...(options.answers ?? [])];
  const prompt: LinePrompt | undefined =
    options.answers === undefined
      ? undefined
      : {
          readLine: async () => {
            trace.push("read");
            return answers.shift();
          },
        };
  const outcome = await checkNotifier(
    { host, say: said.say },
    { check: options.check ?? false, prompt },
    {
      line: (text) => {
        trace.push(`line ${text}`);
        lines.push(text);
      },
      ask: (text) => trace.push(`raw ${text}`),
    },
  );
  return { fake, host, said, outcomes: [outcome], lines, trace };
}

describe("on a machine that is not macOS", () => {
  test("skips with one line", async () => {
    const { outcomes } = await run({ host: { supported: false } });

    expect(outcomes).toEqual([
      {
        state: "skipped",
        label: "通知",
        text: "macOS だけが対象です",
        next: ["通知のアプリは、この環境では、作りません。"],
      },
    ]);
  });

  test("touches nothing", async () => {
    const { fake, trace } = await run({ host: { supported: false } });

    expect([fake.memory.log, trace]).toEqual([[], []]);
  });
});

describe("a check", () => {
  test("skips and tells how to change the icon when the app is not there", async () => {
    const { outcomes } = await run({ check: true });

    expect(outcomes).toEqual([
      {
        state: "skipped",
        label: "通知",
        text: FALLBACK_TEXT,
        next: [
          "AFK Factory のアイコンに変えるには、次を実行してください。",
          { command: SETUP },
        ],
      },
    ]);
  });

  test("changes nothing and asks nothing when the app is not there", async () => {
    const { fake, trace } = await run({ check: true, answers: ["y"] });

    expect([fake.memory.log, trace]).toEqual([[], []]);
  });

  test("is ready when the build of the app is the one of the checkout", async () => {
    const build = await currentBuild(fakeHost().host);
    const { outcomes } = await run({ check: true, installed: build });

    expect(outcomes).toEqual([
      { state: "ok", label: "通知", text: "AFK Factory のアイコンで出ます" },
    ]);
  });

  test("is ready and tells that the app can be built again when the build is old", async () => {
    const { outcomes } = await run({ check: true, installed: "old" });

    expect(outcomes).toEqual([
      {
        state: "ok",
        label: "通知",
        text: "AFK Factory のアイコンで出ます",
        next: [
          "アプリの作りが新しくなっています。次を実行すると、作り直せます。",
          { command: SETUP },
        ],
      },
    ]);
  });

  test("changes nothing when the build is old", async () => {
    const { fake, trace } = await run({ check: true, installed: "old" });

    expect([fake.memory.log, trace]).toEqual([[], []]);
  });

  test("is ready without a word on the build when the checkout has no icon", async () => {
    const { outcomes } = await run({
      check: true,
      installed: "old",
      host: { noIcon: true },
    });

    expect(outcomes.map((outcome) => outcome.next)).toEqual([undefined]);
  });
});

describe("an app that is there and marked", () => {
  test("is ready when the build is the one of the checkout", async () => {
    const build = await currentBuild(fakeHost().host);
    const { outcomes } = await run({ installed: build });

    expect(outcomes.map((outcome) => outcome.state)).toEqual(["ok"]);
  });

  test("is left as it is when the build is the one of the checkout", async () => {
    const build = await currentBuild(fakeHost().host);
    const { trace } = await run({ installed: build });

    expect(trace).toEqual([]);
  });

  test("is built again without asking when the build is old", async () => {
    const { trace } = await run({ installed: "old", answers: [] });

    expect(trace.filter((entry) => entry.startsWith("read"))).toEqual([]);
  });

  test("is built again with the tools of the build", async () => {
    const { trace } = await run({ installed: "old" });

    expect(trace).toEqual([
      "osacompile",
      "plutil",
      "plutil",
      "plutil",
      "plutil",
      "plutil",
      "plutil",
      "plutil",
      "plutil",
      "iconutil",
      "codesign",
      "codesign",
    ]);
  });

  test("gets the marker of the new build when it was built again", async () => {
    const fake = await run({ installed: "old" });

    expect(await fake.host.files.readText(PATHS.marker)).toBe(
      markerOf(await currentBuild(fake.host)),
    );
  });

  test("says that it built the app again and that the permission stays", async () => {
    const { outcomes } = await run({ installed: "old" });

    expect(outcomes).toEqual([
      {
        state: "done",
        label: "通知",
        text: "通知のアプリを、新しい作りに直しました",
        next: ["許可は、そのまま残っています。"],
      },
    ]);
  });

  test("never asks for the permission again when it built the app again", async () => {
    const { trace } = await run({ installed: "old", answers: ["y"] });

    expect(trace.some((entry) => entry.includes("--request-permission"))).toBe(
      false,
    );
  });

  test("keeps the old marker and says why when it cannot build the app again", async () => {
    const { outcomes, host } = await run({
      installed: "old",
      host: { notifierTools: { failOn: ["codesign --force"] } },
    });

    expect([outcomes, await host.files.readText(PATHS.marker)]).toEqual([
      [
        {
          state: "skipped",
          label: "通知",
          text: "通知のアプリを作り直せませんでした",
          next: [
            "codesign の終了コードは 1 です",
            "今までのアプリで、通知は出ます。",
          ],
        },
      ],
      markerOf("old"),
    ]);
  });
});

describe("a marker whose app is gone", () => {
  // 印だけが残っていて、アプリのフォルダがない。
  const STALE = { host: { texts: { [PATHS.marker]: markerOf("old") } } };

  test("is removed when the sample was not seen", async () => {
    const fake = await run({ ...STALE, answers: ["", "", "n"] });

    expect(await fake.host.files.readText(PATHS.marker)).toBeUndefined();
  });

  test("is removed before the app is built", async () => {
    const fake = await run({ ...STALE, answers: ["", "", "n"] });

    expect(fake.fake.memory.log.indexOf(`remove ${PATHS.marker}`)).toBeLessThan(
      fake.fake.memory.log.findIndex((entry) => entry.startsWith("mkdir")),
    );
  });

  test("is left alone when the question is answered with no", async () => {
    const fake = await run({ ...STALE, answers: ["n"] });

    expect(await fake.host.files.readText(PATHS.marker)).toBe(markerOf("old"));
  });

  test("is replaced when the sample was seen", async () => {
    const fake = await run({ ...STALE, answers: ["", "", "y"] });

    expect(await fake.host.files.readText(PATHS.marker)).not.toBe(
      markerOf("old"),
    );
  });
});

describe("an app that is not marked", () => {
  test("asks again from the start", async () => {
    const { trace } = await run({
      host: { directories: [PATHS.app] },
      answers: ["n"],
    });

    expect(trace.at(-1)).toBe("read");
  });
});

describe("when the input is not a terminal", () => {
  test("skips and tells to run setup in a terminal", async () => {
    const { outcomes } = await run();

    expect(outcomes).toEqual([
      {
        state: "skipped",
        label: "通知",
        text: FALLBACK_TEXT,
        next: [
          "AFK Factory のアイコンに変えるには、ターミナルで、次を実行してください。",
          { command: SETUP },
        ],
      },
    ]);
  });

  test("builds nothing", async () => {
    const { fake, trace } = await run();

    expect([fake.memory.log, trace]).toEqual([[], []]);
  });
});

describe("on a terminal", () => {
  test("tells what it does before it asks", async () => {
    const { trace } = await run({ answers: ["n"] });

    expect(trace).toEqual([
      "line   更新に失敗して止まったときの通知を、AFK Factory のアイコンで出します。",
      "line   小さなアプリを作り、macOS が画面の右上で、通知の許可を求めます。",
      "line   許可を求める画面は、30秒ほどで消えます。出たら、すぐ「許可」を押してください。",
      "raw   始めますか？ [Y/n] ",
      "read",
    ]);
  });

  test.each([
    ["no", "n"],
    ["upper case no", "N"],
    ["the word no", "no"],
    ["something else", "あとで"],
  ])("builds nothing when the answer is %s", async (_name, answer) => {
    const { fake } = await run({ answers: [answer] });

    expect(fake.memory.log).toEqual([]);
  });

  test("skips and leaves the way to start later when the answer is no", async () => {
    const { outcomes } = await run({ answers: ["n"] });

    expect(outcomes).toEqual([
      {
        state: "skipped",
        label: "通知",
        text: "通知のアプリを作りませんでした",
        next: [
          UNCHANGED_LINE,
          "作るときは、次を、もう一度実行してください。",
          { command: SETUP },
        ],
      },
    ]);
  });

  test("takes a closed input for no and ends the line of the question", async () => {
    const { trace, outcomes } = await run({ answers: [] });

    expect([trace.slice(-2), outcomes.map((outcome) => outcome.state)]).toEqual(
      [["read", "line "], ["skipped"]],
    );
  });

  test.each([
    ["Enter", ""],
    ["y", "y"],
    ["Y", "Y"],
    ["yes", "yes"],
    ["y with spaces", "  y "],
  ])("starts when the answer is %s", async (_name, answer) => {
    const { trace } = await run({ answers: [answer] });

    expect(trace).toContain("osacompile");
  });

  describe("after the user said yes", () => {
    test("builds the app, asks for the permission, shows the sample and asks if it was seen, in this order", async () => {
      const { trace } = await run({ answers: ["", "", "y"] });

      expect(
        trace.filter(
          (entry) =>
            !entry.startsWith("line   更新") &&
            !entry.startsWith("line   小さな") &&
            !entry.startsWith("line   許可を") &&
            entry !== "plutil",
        ),
      ).toEqual([
        "raw   始めますか？ [Y/n] ",
        "read",
        "line   通知のアプリを作っています…",
        "osacompile",
        "iconutil",
        "codesign",
        "codesign",
        "open --request-permission",
        "line   「許可」を押したら、Enter を押してください。",
        "read",
        `open AFK Factory | ${SAMPLE_BODY}`,
        "raw   見本の通知は見えましたか？ [y/N] ",
        "read",
      ]);
    });

    test("writes no marker before the answer about the sample", async () => {
      const fake = await run({ answers: ["", ""] });

      expect(await fake.host.files.readText(PATHS.marker)).toBeUndefined();
    });

    test("goes on to the sample when the input closes at the permission", async () => {
      const { trace } = await run({ answers: [""] });

      expect(trace.some((entry) => entry.startsWith("open AFK Factory"))).toBe(
        true,
      );
    });

    test.each([
      ["y", "y"],
      ["Y", "Y"],
      ["yes", "yes"],
    ])("writes the marker when the answer is %s", async (_name, answer) => {
      const fake = await run({ answers: ["", "", answer] });

      expect(await fake.host.files.readText(PATHS.marker)).toBe(
        markerOf(await currentBuild(fake.host)),
      );
    });

    test("makes the marker with the build of the app that was built", async () => {
      const fake = await run({ answers: ["", "", "y"] });

      expect(await fake.host.files.readText(PATHS.marker)).toContain(
        await currentBuild(fake.host),
      );
    });

    test("says that the notification has the icon now", async () => {
      const { outcomes } = await run({ answers: ["", "", "y"] });

      expect(outcomes).toEqual([
        {
          state: "done",
          label: "通知",
          text: "AFK Factory のアイコンで出るようにしました",
        },
      ]);
    });

    test.each([
      ["Enter", ""],
      ["no", "n"],
      ["something else", "たぶん"],
      ["a closed input", undefined],
    ])("writes no marker when the answer is %s", async (_name, answer) => {
      const fake = await run({ answers: ["", "", answer] });

      expect(await fake.host.files.readText(PATHS.marker)).toBeUndefined();
    });

    test("keeps the app when the sample was not seen", async () => {
      const fake = await run({ answers: ["", "", "n"] });

      expect(await fake.host.files.isDirectory(PATHS.app)).toBe(true);
    });

    test("tells where to allow the notification when the sample was not seen", async () => {
      const { outcomes } = await run({ answers: ["", "", "n"] });

      expect(outcomes).toEqual([
        {
          state: "skipped",
          label: "通知",
          text: "見本の通知が見えなかったので、設定を終えていません",
          next: [
            UNCHANGED_LINE,
            "システム設定 → 通知 → AFK Factory で、通知を許可してください。",
            "許可したら、次を、もう一度実行してください。",
            { command: SETUP },
          ],
        },
      ]);
    });

    test("ends the line of the question when the input closes", async () => {
      const { trace } = await run({ answers: ["", ""] });

      expect(trace.at(-1)).toBe("line ");
    });

    test("gives the tools the environment of the notification", async () => {
      const { fake } = await run({ answers: ["", "", "y"] });

      expect(
        new Set(fake.toolCalls.map((call) => JSON.stringify(call.env))),
      ).toEqual(new Set([JSON.stringify({ PATH: "/usr/bin:/bin", HOME })]));
    });
  });

  describe("when the app cannot be made", () => {
    test("tells the reason in one line and that nothing changed", async () => {
      const { outcomes } = await run({
        answers: [""],
        host: { notifierTools: { failOn: ["osacompile"] } },
      });

      expect(outcomes).toEqual([
        {
          state: "skipped",
          label: "通知",
          text: "通知のアプリを作れませんでした",
          next: ["osacompile の終了コードは 1 です", UNCHANGED_LINE],
        },
      ]);
    });

    test("does not ask for the permission", async () => {
      const { trace } = await run({
        answers: [""],
        host: { notifierTools: { failOn: ["osacompile"] } },
      });

      expect(trace.some((entry) => entry.startsWith("open"))).toBe(false);
    });

    test("tells that the icon of the checkout is missing", async () => {
      const { outcomes } = await run({
        answers: [""],
        host: { noIcon: true },
      });

      expect(outcomes.map((outcome) => outcome.next?.[0])).toEqual([
        `アイコンの画像がありません: ${ROOT}/src/client/pwa/icons/blue/icon-512.png`,
      ]);
    });

    test("tells the reason when open cannot ask for the permission", async () => {
      const { outcomes } = await run({
        answers: [""],
        host: { notifierTools: { failOn: ["--request-permission"] } },
      });

      expect(outcomes.map((outcome) => outcome.next?.[0])).toEqual([
        "open の終了コードは 1 です",
      ]);
    });

    test("tells the reason when open cannot show the sample", async () => {
      const { outcomes } = await run({
        answers: ["", ""],
        host: { notifierTools: { failOn: ["見本"] } },
      });

      expect(outcomes.map((outcome) => outcome.next?.[0])).toEqual([
        "open の終了コードは 1 です",
      ]);
    });

    test("writes no marker when open cannot show the sample", async () => {
      const fake = await run({
        answers: ["", ""],
        host: { notifierTools: { failOn: ["見本"] } },
      });

      expect(await fake.host.files.readText(PATHS.marker)).toBeUndefined();
    });

    test("does not ask if the sample was seen when open cannot show it", async () => {
      const { trace } = await run({
        answers: ["", ""],
        host: { notifierTools: { failOn: ["見本"] } },
      });

      expect(trace.some((entry) => entry.includes("見えましたか"))).toBe(false);
    });
  });
});

describe("something that goes wrong beside the build", () => {
  // 印を読むと失敗する、偽の環境。
  async function broken(thrown: unknown) {
    const fake = fakeHost();
    const said = fakeSay();
    const outcome = await checkNotifier(
      {
        host: {
          ...fake.host,
          files: {
            ...fake.host.files,
            readText: async () => {
              throw thrown;
            },
          },
        },
        say: said.say,
      },
      { check: false, prompt: undefined },
      { line: () => undefined, ask: () => undefined },
    );
    return [outcome];
  }

  test("tells the reason and that nothing changed", async () => {
    expect(await broken(new Error("denied"))).toEqual([
      {
        state: "skipped",
        label: "通知",
        text: "通知の設定を進められませんでした",
        next: ["denied", UNCHANGED_LINE],
      },
    ]);
  });

  test("tells a thing that was thrown but is not an error", async () => {
    expect((await broken("boom")).map((outcome) => outcome.next?.[0])).toEqual([
      "boom",
    ]);
  });

  test("tells the reason in one line", async () => {
    expect(
      (await broken(new Error("a\nb\tc"))).map((outcome) => outcome.next?.[0]),
    ).toEqual(["a b c"]);
  });
});

describe("whatever happens", () => {
  const states = [
    ["not macOS", { host: { supported: false } }],
    ["check without the app", { check: true }],
    ["check with an old app", { check: true, installed: "old" }],
    ["not a terminal", {}],
    ["no", { answers: ["n"] }],
    ["seen", { answers: ["", "", "y"] }],
    ["not seen", { answers: ["", "", "n"] }],
    [
      "a tool fails",
      { answers: [""], host: { notifierTools: { failOn: ["osacompile"] } } },
    ],
  ] as const;

  test.each(states)(
    "never asks for the hand of the user (%s)",
    async (_name, options) => {
      const { outcomes } = await run(options);

      expect(outcomes.map((outcome) => outcome.state)).not.toContain("needs");
    },
  );
});
