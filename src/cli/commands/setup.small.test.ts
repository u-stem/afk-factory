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
const LOGIN = `${HOME}/.local/share/afk-factory/claude`;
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

describe("afkctl setup", () => {
  test("sets a fresh machine up and says what it did", async () => {
    const result = await run([]);

    expect(result.stdout).toBe(
      [
        "afkctl のセットアップをします: /Users/example/afk-factory",
        "1. afkctl を PATH に置く",
        "  [完了] afkctl を PATH に置きました: /Users/example/.local/bin/afkctl",
        "      /Users/example/afk-factory/bin/afkctl へのリンクです。",
        "2. ログイン",
        "  [済み] gh（github.com）に、ログインしています。",
        "  [済み] claude（ファクトリー専用）に、ログインしています。",
        "3. サービス",
        "  サービスを入れます（afkctl service install と同じ処理です）。",
        "    サービスを入れました",
        "      定義: /Users/example/Library/LaunchAgents/afk-factory.server.plist",
        "      ログ: /Users/example/Library/Logs/afk-factory/server.log",
        "      チェックアウト: /Users/example/afk-factory",
        "      Bun: /Users/example/.mise/bin/bun",
        "    使う場所:",
        "      データベース       /Users/example/.local/share/afk-factory/afk-factory.db",
        "      データのフォルダ   /Users/example/.local/share/afk-factory",
        "      Claude のログイン  /Users/example/.local/share/afk-factory/claude",
        "      ポート             23500",
        "    起動しました（pid 4242）。",
        "  [完了] サービスを入れて、起こしました。",
        "4. 通知",
        "  [省略] 更新が止まったときの通知は、スクリプトエディタのアイコンで出ます。",
        "      ターミナルで /Users/example/afk-factory/bin/afkctl setup を実行すると、AFK Factory のアイコンに変えられます。",
        "準備ができました。",
        "画面: http://127.0.0.1:23500",
        "",
      ].join("\n"),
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
        "afkctl のセットアップをします: /Users/example/afk-factory",
        "1. afkctl を PATH に置く",
        "  [済み] afkctl は、すでに PATH にあります: /Users/example/.local/bin/afkctl",
        "2. ログイン",
        "  [済み] gh（github.com）に、ログインしています。",
        "  [済み] claude（ファクトリー専用）に、ログインしています。",
        "3. サービス",
        "  [済み] サービスは、入っていて、動いています。",
        "      データベース: /Users/example/.local/share/afk-factory/afk-factory.db",
        "      データのフォルダ: /Users/example/.local/share/afk-factory",
        "4. 通知",
        "  [省略] 更新が止まったときの通知は、スクリプトエディタのアイコンで出ます。",
        "      ターミナルで /Users/example/afk-factory/bin/afkctl setup を実行すると、AFK Factory のアイコンに変えられます。",
        "準備ができました。",
        "画面: http://127.0.0.1:23500",
        "",
      ].join("\n"),
    );
  });

  test("reports what is left and exits with 1 when a login is missing", async () => {
    const result = await run([], { gh: "logged-out", claude: "logged-out" });

    expect([result.code, result.stdout.split("\n").slice(4, 10)]).toEqual([
      1,
      [
        "2. ログイン",
        "  [要対応] gh（github.com）に、ログインしていません。",
        "      gh auth login",
        "  [要対応] claude（ファクトリー専用）に、ログインしていません。",
        `      CLAUDE_CONFIG_DIR=${LOGIN} claude auth login`,
        "3. サービス",
      ],
    ]);
  });

  test("checks without a change and exits with 1 on a fresh machine", async () => {
    const result = await run(["--check"]);

    expect([result.code, result.stdout]).toEqual([
      1,
      [
        "afkctl のセットアップを確かめます（何も変えません）: /Users/example/afk-factory",
        "1. afkctl を PATH に置く",
        "  [要対応] afkctl が PATH にありません。置き場所: /Users/example/.local/bin/afkctl",
        "      置くには、/Users/example/afk-factory/bin/afkctl setup を実行してください。",
        "2. ログイン",
        "  [済み] gh（github.com）に、ログインしています。",
        "  [済み] claude（ファクトリー専用）に、ログインしています。",
        "3. サービス",
        "  [要対応] サービスが、入っていません。",
        "      /Users/example/afk-factory/bin/afkctl setup で入れます。",
        "4. 通知",
        "  [省略] 更新が止まったときの通知は、スクリプトエディタのアイコンで出ます。",
        "      /Users/example/afk-factory/bin/afkctl setup で、AFK Factory のアイコンに変えられます。",
        "要対応が2件あります。",
        "整えるには、実行してください: /Users/example/afk-factory/bin/afkctl setup（手で済ませる項目は、各項目の下に書いてあります）",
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
      links: { [`${LOCAL}/afkctl`]: `${ROOT}/bin/afkctl` },
      texts: { [UNIT]: installedPlist({ PATH }) },
      launchd: { loaded: true, running: true },
      server: FACTORY_IDLE,
    });

    expect(result.code).toBe(0);
  });

  test("is ready for a service that was installed with places and from another PATH", async () => {
    const result = await run(["--check"], {
      links: { [`${LOCAL}/afkctl`]: `${ROOT}/bin/afkctl` },
      texts: {
        [UNIT]: installedPlist({
          PATH: `/usr/local/bin:${TOOLS_DIR}`,
          DATABASE_PATH: "/Users/example/t/a.db",
          AFK_FACTORY_DATA_DIR: "/Users/example/t",
        }),
      },
      launchd: { loaded: true, running: true },
      server: FACTORY_IDLE,
    });

    expect([result.code, result.stdout.split("\n").slice(-9)]).toEqual([
      0,
      [
        "  [済み] サービスは、入っていて、動いています。",
        "      データベース: /Users/example/t/a.db",
        "      データのフォルダ: /Users/example/t",
        "4. 通知",
        "  [省略] 更新が止まったときの通知は、スクリプトエディタのアイコンで出ます。",
        "      /Users/example/afk-factory/bin/afkctl setup で、AFK Factory のアイコンに変えられます。",
        "すべて整っています。",
        "画面: http://127.0.0.1:23500",
        "",
      ],
    ]);
  });

  test("passes the port to the service", async () => {
    const result = await run(["--port", "23999"], { serverPort: 23999 });

    expect(result.stdout).toContain("画面: http://127.0.0.1:23999");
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

    expect(result.stderr).toContain("root では、afkctl setup を使えません。");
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
      { service: fake.host, env: { AFK_FACTORY_URL: "http://example.com" } },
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

describe("afkctl service install and the PATH", () => {
  test("points to setup when afkctl is not on the PATH", async () => {
    const fake = fakeHost();

    const result = await cli(
      ["service", "install"],
      {},
      { service: fake.host },
    );

    expect(result.stderr).toContain(
      `afkctl が PATH にありません。${ROOT}/bin/afkctl setup で、PATH に置けます。`,
    );
  });

  test("points to setup when the afkctl on the PATH is another checkout", async () => {
    const fake = fakeHost({
      env: { PATH, HOME, USER },
      directories: [LOCAL],
      links: { [`${LOCAL}/afkctl`]: "/Users/example/other/bin/afkctl" },
      extraExecutables: ["/Users/example/other/bin/afkctl"],
    });

    const result = await cli(
      ["service", "install"],
      {},
      { service: fake.host },
    );

    expect(result.stderr).toContain(
      `PATH の afkctl は、別のチェックアウトのものです。${ROOT}/bin/afkctl setup --check で、確かめられます。`,
    );
  });

  test("says nothing about setup when afkctl is on the PATH", async () => {
    const fake = fakeHost({
      env: { PATH, HOME, USER },
      directories: [LOCAL],
      links: { [`${LOCAL}/afkctl`]: `${ROOT}/bin/afkctl` },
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
          readLine: async () => {
            asked.push("read");
            return rest.shift();
          },
        },
      );
      return { ...result, asked };
    }

    test("asks on a terminal", async () => {
      const { asked } = await ask({ inIsTty: true, outIsTty: true }, ["n"]);

      expect(asked).toEqual(["read"]);
    });

    test("skips the question on a terminal that says no", async () => {
      const { stdout } = await ask({ inIsTty: true, outIsTty: true }, ["n"]);

      expect(stdout).toContain("  [省略] 通知のアプリを作りませんでした。");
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
