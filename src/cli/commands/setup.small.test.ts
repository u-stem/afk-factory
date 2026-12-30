import { describe, expect, test } from "bun:test";

import { cli } from "@/cli/fakes.test-support";
import {
  FACTORY_IDLE,
  fakeHost,
  HOME,
  installedPlist,
  ROOT,
  TOOLS_DIR,
  UNIT,
  USER,
} from "@/cli/service/service.test-support";

const LOCAL = `${HOME}/.local/bin`;
const LOGIN = `${HOME}/.local/share/afktory/claude`;
const PATH = `${LOCAL}:${TOOLS_DIR}:/usr/bin:/bin`;

async function run(
  argv: readonly string[],
  options: Parameters<typeof fakeHost>[0] = {},
) {
  const fake = fakeHost({
    env: { PATH, HOME, USER },
    directories: [LOCAL, LOGIN],
    ...options,
    texts: { [`${LOGIN}/.claude.json`]: "{}", ...options.texts },
  });
  const result = await cli(["setup", ...argv], {}, { service: fake.host });
  return { ...result, fake };
}

describe("afktory setup", () => {
  test("sets a fresh machine up and says what it did", async () => {
    const result = await run([]);

    expect(result.stdout).toBe(
      [
        "afktory のセットアップ",
        "/Users/example/afk-factory",
        "  [完了]   CLI         PATH に置きました  /Users/example/.local/bin/afktory",
        "      リンク先: /Users/example/afk-factory/bin/afktory",
        "  [済み]   GitHub      ログインしています  github.com",
        "  [済み]   Claude      ログインしています  ファクトリー専用",
        "  [完了]   サービス    入れて、起こしました  http://127.0.0.1:23500",
        "      データベース: /Users/example/.local/share/afktory/afktory.db",
        "      データのフォルダ: /Users/example/.local/share/afktory",
        "      定義、ログ、Bun の場所は、次で見られます。",
        "      /Users/example/afk-factory/bin/afktory service status",
        "      PATH や Bun の場所が変わったら、次を、もう一度実行してください。",
        "      /Users/example/afk-factory/bin/afktory service install",
        "  [省略]   通知        スクリプトエディタのアイコンで出ます",
        "      afktory のアイコンに変えるには、ターミナルで、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "  [省略]   デバイス    使う準備をしていません",
        "      準備するには、ターミナルで、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "  [省略]   Docker      使う準備をしていません",
        "      準備するには、ターミナルで、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "準備ができました。",
        "",
      ].join("\n"),
    );
  });

  test("shows a server that does not answer as something to check, without counting it", async () => {
    const result = await run([], { afterStart: { kind: "none" } });

    expect([
      result.code,
      result.stdout.split("\n").filter((line) => line.includes("サービス")),
    ]).toEqual([
      0,
      ["  [要確認] サービス    入れましたが、サーバーがまだ答えていません"],
    ]);
  });

  test("does not call it ready while the server does not answer", async () => {
    const result = await run([], { afterStart: { kind: "none" } });

    expect(result.stdout.trimEnd().split("\n").at(-1)).toBe(
      "あとはサーバーの起動を確認するだけです。",
    );
  });

  test("exits with 0 when everything is ready", async () => {
    const result = await run([]);

    expect(result.code).toBe(0);
  });

  test("does the same job the second time without a change", async () => {
    const fake = fakeHost({
      env: { PATH, HOME, USER },
      directories: [LOCAL, LOGIN],
      texts: { [`${LOGIN}/.claude.json`]: "{}" },
    });
    await cli(["setup"], {}, { service: fake.host });

    const second = await cli(["setup"], {}, { service: fake.host });

    expect(second.stdout).toBe(
      [
        "afktory のセットアップ",
        "/Users/example/afk-factory",
        "  [済み]   CLI         PATH にあります  /Users/example/.local/bin/afktory",
        "  [済み]   GitHub      ログインしています  github.com",
        "  [済み]   Claude      ログインしています  ファクトリー専用",
        "  [済み]   サービス    動いています  http://127.0.0.1:23500",
        "  [省略]   通知        スクリプトエディタのアイコンで出ます",
        "      afktory のアイコンに変えるには、ターミナルで、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "  [省略]   デバイス    使う準備をしていません",
        "      準備するには、ターミナルで、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "  [省略]   Docker      使う準備をしていません",
        "      準備するには、ターミナルで、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "準備ができました。",
        "",
      ].join("\n"),
    );
  });

  test("reports what is left and exits with 1 when a login is missing", async () => {
    const result = await run([], { gh: "logged-out", claude: "logged-out" });

    expect([result.code, result.stdout.split("\n").slice(4, 8)]).toEqual([
      1,
      [
        "  [要対応] GitHub      ログインしていません  github.com",
        "      gh auth login",
        "  [要対応] Claude      ログインしていません  ファクトリー専用",
        `      CLAUDE_CONFIG_DIR=${LOGIN} claude auth login`,
      ],
    ]);
  });

  test("counts what is left and says how to run it again", async () => {
    const result = await run([], { gh: "logged-out", claude: "logged-out" });

    expect(result.stdout.split("\n").slice(-3)).toEqual([
      "あと2件で準備ができます。",
      "済ませたら、もう一度実行してください: /Users/example/afk-factory/bin/afktory setup",
      "",
    ]);
  });

  test("checks without a change and exits with 1 on a fresh machine", async () => {
    const result = await run(["--check"]);

    expect([result.code, result.stdout]).toEqual([
      1,
      [
        "afktory のセットアップ",
        "/Users/example/afk-factory",
        "確認だけで、何も変えません",
        "  [要対応] CLI         PATH にありません",
        "      置き場所: /Users/example/.local/bin/afktory",
        "      置くには、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "  [済み]   GitHub      ログインしています  github.com",
        "  [済み]   Claude      ログインしています  ファクトリー専用",
        "  [要対応] サービス    入っていません",
        "      入れるには、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "  [省略]   通知        スクリプトエディタのアイコンで出ます",
        "      afktory のアイコンに変えるには、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "  [省略]   デバイス    サーバーが応答しないので、確認していません",
        "  [省略]   Docker      サーバーが応答しないので、確認していません",
        "あと2件で準備ができます。",
        "整えるには、実行してください: /Users/example/afk-factory/bin/afktory setup",
        "手で済ませる項目は、各項目の下に書いてあります。",
        "",
      ].join("\n"),
    ]);
  });

  test("writes nothing when it checks", async () => {
    const result = await run(["--check"]);

    expect(result.fake.memory.log).toEqual([]);
  });

  test("does not run claude when it checks a login folder without a login file", async () => {
    const fake = fakeHost({
      env: { PATH, HOME, USER },
      directories: [LOCAL, LOGIN],
    });

    await cli(["setup", "--check"], {}, { service: fake.host });

    expect(fake.toolCalls.map((call) => call.command[0])).toEqual([
      `${TOOLS_DIR}/gh`,
    ]);
  });

  test("exits with 0 when it checks a machine that is ready", async () => {
    const result = await run(["--check"], {
      links: { [`${LOCAL}/afktory`]: `${ROOT}/bin/afktory` },
      texts: { [UNIT]: installedPlist({ PATH }) },
      launchd: { loaded: true, running: true },
      server: FACTORY_IDLE,
    });

    expect(result.code).toBe(0);
  });

  test("is ready for a service that was installed with places and from another PATH", async () => {
    const result = await run(["--check"], {
      links: { [`${LOCAL}/afktory`]: `${ROOT}/bin/afktory` },
      texts: {
        [UNIT]: installedPlist({
          PATH: `/usr/local/bin:${TOOLS_DIR}`,
          DATABASE_PATH: "/Users/example/t/a.db",
          AFKTORY_DATA_DIR: "/Users/example/t",
        }),
      },
      launchd: { loaded: true, running: true },
      server: FACTORY_IDLE,
    });

    expect([result.code, result.stdout.split("\n").slice(-16)]).toEqual([
      0,
      [
        "確認だけで、何も変えません",
        "  [済み]   CLI         PATH にあります  /Users/example/.local/bin/afktory",
        "  [済み]   GitHub      ログインしています  github.com",
        "  [済み]   Claude      ログインしています  ファクトリー専用",
        "  [済み]   サービス    動いています  http://127.0.0.1:23500",
        "  [省略]   通知        スクリプトエディタのアイコンで出ます",
        "      afktory のアイコンに変えるには、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "  [省略]   デバイス    使う準備をしていません",
        "      準備するには、ターミナルで、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "  [省略]   Docker      使う準備をしていません",
        "      準備するには、ターミナルで、次を実行してください。",
        "      /Users/example/afk-factory/bin/afktory setup",
        "すべて整っています。",
        "",
      ],
    ]);
  });

  test("passes the port to the service", async () => {
    const result = await run(["--port", "23999"], { serverPort: 23999 });

    expect(result.stdout).toContain("  http://127.0.0.1:23999\n");
  });

  test("passes the places to the service", async () => {
    const result = await run([
      "--database",
      "/Users/example/t/a.db",
      "--data-dir",
      "/Users/example/t",
    ]);

    expect(result.fake.memory.texts.get(UNIT)).toContain(
      "<string>/Users/example/t/a.db</string>",
    );
  });

  test("refuses a port that is not a port with a usage error", async () => {
    const result = await run(["--port", "x"]);

    expect([result.code, result.fake.memory.log]).toEqual([2, []]);
  });

  test("refuses an option of service install that it does not take", async () => {
    const result = await run(["--now"]);

    expect(result.code).toBe(2);
  });

  test("refuses an extra argument", async () => {
    const result = await run(["now"]);

    expect(result.code).toBe(2);
  });

  test("refuses to run as root", async () => {
    const result = await run([], { uid: 0 });

    expect(result.stderr).toContain("root では、afktory setup を使えません。");
  });

  test("refuses to run from a git worktree", async () => {
    const result = await run([], { git: "file" });

    expect(result.stderr).toContain("git の worktree です");
  });

  test("works without the server, even with an unusable address", async () => {
    const fake = fakeHost({
      env: { PATH, HOME, USER },
      directories: [LOCAL, LOGIN],
    });

    const result = await cli(
      ["setup", "--check"],
      {},
      { service: fake.host, env: { AFKTORY_URL: "http://example.com" } },
    );

    expect(result.code).toBe(1);
  });

  test("is listed in the help", async () => {
    const result = await cli(["--help"]);

    expect(result.stdout).toContain("setup");
  });

  test("has its own help", async () => {
    const result = await cli(["setup", "--help"]);

    expect(result.stdout).toContain("--check");
  });
});

describe("afktory service install and the PATH", () => {
  test("points to setup when the CLI is not on the PATH", async () => {
    const fake = fakeHost();

    const result = await cli(
      ["service", "install"],
      {},
      { service: fake.host },
    );

    expect(result.stderr).toContain(
      `afktory が PATH にありません。${ROOT}/bin/afktory setup で、PATH に置けます。`,
    );
  });

  test("points to setup when the CLI on the PATH is another checkout", async () => {
    const fake = fakeHost({
      env: { PATH, HOME, USER },
      directories: [LOCAL],
      links: { [`${LOCAL}/afktory`]: "/Users/example/other/bin/afktory" },
      extraExecutables: ["/Users/example/other/bin/afktory"],
    });

    const result = await cli(
      ["service", "install"],
      {},
      { service: fake.host },
    );

    expect(result.stderr).toContain(
      `PATH の afktory は、別のチェックアウトのものです。${ROOT}/bin/afktory setup --check で確認できます。`,
    );
  });

  test("says nothing about setup when the CLI is on the PATH", async () => {
    const fake = fakeHost({
      env: { PATH, HOME, USER },
      directories: [LOCAL],
      links: { [`${LOCAL}/afktory`]: `${ROOT}/bin/afktory` },
    });

    const result = await cli(
      ["service", "install"],
      {},
      { service: fake.host },
    );

    expect(result.stderr).not.toContain("setup");
  });

  test("says nothing about setup when the install fails", async () => {
    const fake = fakeHost({ missingTools: ["gh"] });

    const result = await cli(
      ["service", "install"],
      {},
      { service: fake.host },
    );

    expect(result.stderr).not.toContain("setup");
  });

  describe("the question about the notification", () => {
    // 端末の入出力で、答えを順に返す。尽きたら、入力が閉じたことにする。
    async function ask(
      terminal: { inIsTty: boolean; outIsTty: boolean },
      answers: readonly (string | undefined)[],
    ) {
      const fake = fakeHost({
        env: { PATH, HOME, USER },
        directories: [LOCAL, LOGIN],
        texts: { [`${LOGIN}/.claude.json`]: "{}" },
      });
      const rest = [...answers];
      const asked: string[] = [];
      const result = await cli(
        ["setup"],
        {},
        {
          service: fake.host,
          ...terminal,
          env: { NO_COLOR: "1" },
          readLine: async () => {
            asked.push("read");
            return rest.shift();
          },
        },
      );
      return { ...result, asked };
    }

    test("asks about the notification, the phone and Docker on a terminal", async () => {
      const { asked } = await ask({ inIsTty: true, outIsTty: true }, [
        "n",
        "n",
        "n",
      ]);

      expect(asked).toEqual(["read", "read", "read"]);
    });

    test("skips the question on a terminal that says no", async () => {
      const { stdout } = await ask({ inIsTty: true, outIsTty: true }, ["n"]);

      expect(stdout).toContain(
        "  - 通知        通知のアプリを作りませんでした\n",
      );
    });

    test("ends with 0 when the question was answered with no", async () => {
      const { code } = await ask({ inIsTty: true, outIsTty: true }, ["n"]);

      expect(code).toBe(0);
    });

    test("does not ask when the input is not a terminal", async () => {
      const { asked } = await ask({ inIsTty: false, outIsTty: true }, ["y"]);

      expect(asked).toEqual([]);
    });

    test("does not ask when the output is not a terminal", async () => {
      const { asked } = await ask({ inIsTty: true, outIsTty: false }, ["y"]);

      expect(asked).toEqual([]);
    });
  });
});

// 標準出力と標準エラーが端末のときの出力。色は切って、印と字下げを見る。
async function runInTerminal(
  argv: readonly string[],
  options: Parameters<typeof fakeHost>[0] = {},
  io: Parameters<typeof cli>[2] = {},
) {
  const fake = fakeHost({
    env: { PATH, HOME, USER },
    directories: [LOCAL, LOGIN],
    ...options,
    texts: { [`${LOGIN}/.claude.json`]: "{}", ...options.texts },
  });
  const result = await cli(
    ["setup", ...argv],
    {},
    {
      service: fake.host,
      outIsTty: true,
      errIsTty: true,
      columns: 80,
      env: { NO_COLOR: "1" },
      ...io,
    },
  );
  return { ...result, fake };
}

describe("afktory setup in a terminal", () => {
  test("shows one line for each item with a mark and the next steps under them", async () => {
    const result = await runInTerminal([], { gh: "logged-out" });

    expect(result.stdout).toBe(
      [
        "  afktory のセットアップ",
        "  ~/afk-factory",
        "",
        "  ✓ CLI         PATH に置きました  ~/.local/bin/afktory",
        "                リンク先: ~/afk-factory/bin/afktory",
        "  ! GitHub      ログインしていません  github.com",
        "                gh auth login",
        "  ✓ Claude      ログインしています  ファクトリー専用",
        "  ✓ サービス    入れて、起こしました  http://127.0.0.1:23500",
        "                データベース: ~/.local/share/afktory/afktory.db",
        "                データのフォルダ: ~/.local/share/afktory",
        "                定義、ログ、Bun の場所は、次で見られます。",
        "                /Users/example/afk-factory/bin/afktory service status",
        "                PATH や Bun の場所が変わったら、次を、もう一度実行してください。",
        "                /Users/example/afk-factory/bin/afktory service install",
        "  - 通知        スクリプトエディタのアイコンで出ます",
        "                afktory のアイコンに変えるには、ターミナルで、次を実行してくださ",
        "                い。",
        "                /Users/example/afk-factory/bin/afktory setup",
        "  - デバイス    使う準備をしていません",
        "                ほかの項目が整ったら、始めるかを聞きます。",
        "  - Docker      使う準備をしていません",
        "                ほかの項目が整ったら、始めるかを聞きます。",
        "",
        "  あと1件で準備ができます。",
        "  済ませたら、もう一度実行してください: /Users/example/afk-factory/bin/afktory setup",
        "",
      ].join("\n"),
    );
  });

  test("shows a server that does not answer with a mark and the way to look", async () => {
    const result = await runInTerminal([], { afterStart: { kind: "none" } });

    expect(result.stdout).toContain(
      "  ! サービス    入れましたが、サーバーがまだ答えていません\n                起動が終わったかを次で確認してください。\n                /Users/example/afk-factory/bin/afktory service logs\n",
    );
  });

  test("ends with 1 when something is left", async () => {
    const result = await runInTerminal([], { gh: "logged-out" });

    expect(result.code).toBe(1);
  });

  test("says it is ready when nothing is left", async () => {
    const result = await runInTerminal([]);

    expect(result.stdout.split("\n").slice(-3)).toEqual([
      "",
      "  準備ができました。",
      "",
    ]);
  });

  test("keeps the line of an item that is checked without motion", async () => {
    const result = await runInTerminal(
      [],
      {},
      { env: { NO_COLOR: "1", AFKTORY_NO_MOTION: "1" } },
    );

    expect(result.stdout).toContain(
      "  › GitHub      確認しています\n  ✓ GitHub      ログインしています",
    );
  });

  test("tells where the checkout is with a path under the home shortened", async () => {
    const result = await runInTerminal(["--check"]);

    expect(result.stdout.split("\n").slice(0, 4)).toEqual([
      "  afktory のセットアップ",
      "  ~/afk-factory",
      "  確認だけで、何も変えません",
      "",
    ]);
  });
});

describe("afktory setup asks in a terminal", () => {
  // 描く時計。時刻を聞くたびに進めるので、書くたびに、回っている行が描き直される。
  function drawingClock() {
    let time = 0;
    return {
      now: () => {
        time += 200;
        return time;
      },
      every: () => () => {},
    };
  }

  test("clears the spinning line before the question and does not draw it again before the answer", async () => {
    const events: string[] = [];
    await runInTerminal(
      [],
      {},
      {
        inIsTty: true,
        clock: drawingClock(),
        out: (text) => events.push(`out ${text}`),
        err: (text) => events.push(`err ${JSON.stringify(text)}`),
        readLine: async () => {
          events.push("read");
          return "n";
        },
      },
    );
    const ask = events.findIndex((event) => event.includes("始めますか"));
    const read = events.indexOf("read");

    expect(events.slice(ask, read)).toEqual([events[ask] ?? ""]);
  });
});
