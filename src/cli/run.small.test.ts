import { describe, expect, test } from "bun:test";

import { cli, factory, json, urlOf } from "@/cli/fakes.test-support";

describe("runCli", () => {
  test.each([
    ["no arguments", []],
    ["--help", ["--help"]],
    ["-h", ["-h"]],
    ["help", ["help"]],
  ])("prints the list of commands for %s", async (_case, argv) => {
    const result = await cli(argv);

    expect([result.code, result.stdout.split("\n")[0]]).toEqual([
      0,
      "afktory — タスクとサービスを端末から操作します",
    ]);
  });

  test.each([
    ["--version", ["--version"], "afktory"],
    ["-V", ["-V"], "afktory"],
    ["version", ["version"], "CLI"],
  ])("prints the version for %s", async (_case, argv, label) => {
    const result = await cli(argv);

    expect([result.code, result.stdout]).toEqual([0, `${label} abc1234\n`]);
  });

  test("leaves out the commit when there is none", async () => {
    const result = await cli(
      ["--version"],
      {},
      {
        version: async () => ({
          version: "1.2.3",
          tag: undefined,
          commit: undefined,
        }),
      },
    );

    expect(result.stdout).toBe("afktory 1.2.3\n");
  });

  test("prints the version even when AFK_FACTORY_URL cannot be used", async () => {
    const result = await cli(
      ["--version"],
      {},
      { env: { AFK_FACTORY_URL: "http://example.com" } },
    );

    expect(result.code).toBe(0);
  });

  test("rejects a value after --version", async () => {
    const result = await cli(["--version", "x"]);

    expect(result.code).toBe(2);
  });

  test("names the URL it uses in the help", async () => {
    const result = await cli(
      ["--help"],
      {},
      {
        env: { AFK_FACTORY_URL: "http://127.0.0.1:9999" },
      },
    );

    expect(result.stdout).toContain("接続先は http://127.0.0.1:9999 です");
  });

  test.each([
    ["--help after the command", ["add", "--help"]],
    ["-h after the command", ["add", "-h"]],
    ["help before the command", ["help", "add"]],
  ])("prints the help of one command for %s", async (_case, argv) => {
    const result = await cli(argv);

    expect([result.code, result.stdout.split("\n")[0]]).toEqual([
      0,
      "afktory add — タスクを追加する",
    ]);
  });

  test("prints the help of help itself", async () => {
    const result = await cli(["help", "help"]);

    expect([result.code, result.stdout.split("\n")[0]]).toEqual([
      0,
      "afktory help — コマンドのヘルプを表示する",
    ]);
  });

  test("does not call the server to print the help", async () => {
    const result = await cli(["list", "--help"]);

    expect(result.calls).toEqual([]);
  });

  test("suggests the closest command when help is asked for a typo", async () => {
    const result = await cli(["help", "lst"]);

    expect([result.code, result.stderr.split("\n").slice(0, 2)]).toEqual([
      2,
      ["afktory: 不明なコマンドです: lst", "  もしかして: afktory list"],
    ]);
  });

  test("suggests the closest command for a typo", async () => {
    const result = await cli(["lst"]);

    expect([result.code, result.stderr]).toEqual([
      2,
      [
        "afktory: 不明なコマンドです: lst",
        "  もしかして: afktory list",
        "  使い方: afktory --help",
        "",
      ].join("\n"),
    ]);
  });

  test("does not suggest anything when nothing is close", async () => {
    const result = await cli(["zzzzzz"]);

    expect(result.stderr).toBe(
      [
        "afktory: 不明なコマンドです: zzzzzz",
        "  使い方: afktory --help",
        "",
      ].join("\n"),
    );
  });

  test("suggests the closest option for a typo", async () => {
    const result = await cli(["list", "--dnoe"]);

    expect([result.code, result.stderr]).toEqual([
      2,
      [
        "afktory: 不明なオプションです: --dnoe",
        "  もしかして: --done",
        "  使い方: afktory list --help",
        "",
      ].join("\n"),
    ]);
  });

  test("tells an option that lacks its value", async () => {
    const result = await cli(["add", "t", "--kind"]);

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: --kind には値が必要です。",
    );
  });

  test("tells a flag that is given a value", async () => {
    const result = await cli(["list", "--done=yes"]);

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: --done には値を付けません。",
    );
  });

  test("shows the URL and how to start the server when it cannot connect", async () => {
    const result = await cli(
      ["list"],
      {},
      {
        transport: async () => {
          throw new Error("Unable to connect");
        },
      },
    );

    expect([result.code, result.stderr]).toEqual([
      5,
      [
        "afktory: afktory に接続できませんでした（http://127.0.0.1:23500）。",
        "  サーバーを起動してください: bun start",
        "  別の接続先は AFK_FACTORY_URL で指せます。",
        "",
      ].join("\n"),
    ]);
  });

  test("connects to the URL in AFK_FACTORY_URL", async () => {
    const requested: string[] = [];

    const result = await cli(
      ["status"],
      {},
      {
        env: { AFK_FACTORY_URL: "http://127.0.0.1:9999/" },
        transport: async (input) => {
          requested.push(urlOf(input));
          return json(factory());
        },
      },
    );

    expect([result.code, requested]).toEqual([
      0,
      ["http://127.0.0.1:9999/api/factory"],
    ]);
  });

  test("uses the default URL when AFK_FACTORY_URL is empty", async () => {
    const requested: string[] = [];

    await cli(
      ["status"],
      {},
      {
        env: { AFK_FACTORY_URL: "" },
        transport: async (input) => {
          requested.push(urlOf(input));
          return json(factory());
        },
      },
    );

    expect(requested).toEqual(["http://127.0.0.1:23500/api/factory"]);
  });

  test("exits with 2 for a URL that cannot be read", async () => {
    const result = await cli(
      ["status"],
      {},
      {
        env: { AFK_FACTORY_URL: "not a url" },
      },
    );

    expect(result.code).toBe(2);
  });

  test("exits with 1 and tells to restart the server for an unexpected answer", async () => {
    const result = await cli(["status"], {
      "GET /api/factory": json({}, 500),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      "afktory: afktory が想定外の応答を返しました（HTTP 500）。",
    ]);
  });

  test("exits with 1 for an exception that is not expected", async () => {
    const result = await cli(["status"], {
      "GET /api/factory": json({ settings: null }),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      expect.stringContaining("afktory: 予期しないエラーが起きました"),
    ]);
  });

  test("starts the error with a red mark on a terminal", async () => {
    const result = await cli(["lst"], {}, { errIsTty: true });

    expect(result.stderr.split("\n")[0]).toBe(
      "\u001b[31m✗\u001b[39m 不明なコマンドです: lst",
    );
  });

  test("dims the next step of an error and paints its command on a terminal", async () => {
    const result = await cli(["lst"], {}, { errIsTty: true });

    expect(result.stderr.split("\n")[1]).toBe(
      "  \u001b[2mもしかして: \u001b[22m\u001b[36mafktory list\u001b[39m",
    );
  });

  test("paints the command of the usage line on a terminal", async () => {
    const result = await cli(["list", "--dnoe"], {}, { errIsTty: true });

    expect(result.stderr).toContain(
      "\u001b[2m使い方: \u001b[22m\u001b[36mafktory list --help\u001b[39m",
    );
  });

  test("starts the error with the name of the tool when only the output is a terminal", async () => {
    const result = await cli(["lst"], {}, { outIsTty: true });

    expect(result.stderr.split("\n")[0]).toBe(
      "afktory: 不明なコマンドです: lst",
    );
  });

  test("keeps the mark but does not paint with NO_COLOR", async () => {
    const result = await cli(
      ["lst"],
      {},
      {
        errIsTty: true,
        env: { NO_COLOR: "1" },
      },
    );

    expect(result.stderr.split("\n")[0]).toBe("✗ 不明なコマンドです: lst");
  });

  test.each([
    ["before the command", ["--no-color", "status"]],
    ["after the command", ["status", "--no-color"]],
  ])("does not paint the output with --no-color %s", async (_case, argv) => {
    const result = await cli(
      argv,
      { "GET /api/factory": json(factory()) },
      { outIsTty: true, columns: 80 },
    );

    expect(result.stdout.split("\n")[4]).toBe("    自動進行  無効");
  });

  test("does not paint the error with --no-color", async () => {
    const result = await cli(["lst", "--no-color"], {}, { errIsTty: true });

    expect(result.stderr).not.toContain("\u001b");
  });

  test("does not paint the help with --no-color", async () => {
    const result = await cli(["--no-color"], {}, { outIsTty: true });

    expect(result.stdout).not.toContain("\u001b");
  });

  test("keeps --no-color after -- as a title", async () => {
    const result = await cli(
      ["add", "--", "--no-color"],
      {
        "GET /api/products": json({ items: [] }),
        "POST /api/work-items": json({ id: "x" }, 201),
      },
      { outIsTty: true },
    );

    expect(result.calls.find((call) => call.method === "POST")?.body).toEqual(
      expect.objectContaining({ title: "--no-color" }),
    );
  });

  test("fits the output to the terminal width and colors it on a terminal", async () => {
    const result = await cli(
      ["status"],
      {
        "GET /api/factory": json(factory()),
      },
      { outIsTty: true, columns: 80 },
    );

    expect(result.stdout.split("\n")[4]).toBe(
      "    \u001b[2m自動進行\u001b[22m  無効",
    );
  });

  test("assumes 80 columns on a terminal that does not tell its width", async () => {
    const result = await cli(
      ["list", "--done"],
      {
        "GET /api/products": json({ items: [] }),
        "GET /api/work-items/done?limit=50": json({
          items: [],
          hasMore: false,
        }),
      },
      { outIsTty: true, columns: undefined },
    );

    expect(result.code).toBe(0);
  });

  test("prints the help even when AFK_FACTORY_URL cannot be used, and marks the value", async () => {
    const result = await cli(
      ["--help"],
      {},
      { env: { AFK_FACTORY_URL: "not a url" } },
    );

    expect(result.stdout).toContain(
      "  AFK_FACTORY_URL の値は使えません: not a url（http://127.0.0.1 か http://localhost の URL にしてください。既定は http://127.0.0.1:23500）",
    );
  });

  test("prints the help even when AFK_FACTORY_URL points outside the Mac", async () => {
    const result = await cli(
      [],
      {},
      { env: { AFK_FACTORY_URL: "http://example.com:23500" } },
    );

    expect(result.code).toBe(0);
  });

  test("cleans and shortens the URL it shows in the help", async () => {
    const result = await cli(
      ["--help"],
      {},
      {
        env: {
          AFK_FACTORY_URL: `http://example.com/\u001b[2J${"a".repeat(80)}`,
        },
      },
    );

    expect(result.stdout).not.toContain("\u001b");
  });

  test("exits with 2 for a URL outside the Mac and says why", async () => {
    const result = await cli(
      ["list"],
      {},
      { env: { AFK_FACTORY_URL: "http://example.com:23500" } },
    );

    expect([result.code, result.stderr.split("\n").slice(0, 2)]).toEqual([
      2,
      [
        "afktory: 接続先はこの Mac の中（127.0.0.1 か localhost）にしてください: http://example.com:23500",
        "  タスクのタイトルや説明をほかのマシンに送らないためです。サーバーもそれ以外の宛先を拒否します。",
      ],
    ]);
  });

  test("does not send anything to a URL outside the Mac", async () => {
    const requested: string[] = [];

    await cli(
      ["add", "t"],
      {},
      {
        env: { AFK_FACTORY_URL: "https://example.com" },
        transport: async (input) => {
          requested.push(urlOf(input));
          return json({});
        },
      },
    );

    expect(requested).toEqual([]);
  });

  test("removes control characters from the error", async () => {
    const result = await cli(["\u001b[2J"]);

    expect(result.stderr).not.toContain("\u001b[2J");
  });

  test("removes control characters from the next step of an error", async () => {
    const result = await cli(["add", "t"], {
      "GET /api/products": json({ items: [] }),
      "POST /api/work-items": json(
        { errors: [{ field: "x\u001b[2Jy", code: "required" }] },
        400,
      ),
    });

    expect(result.stderr).toContain("x[2Jy: 入力してください。");
  });

  test("removes control characters from the text of an exception", async () => {
    const result = await cli(
      ["status"],
      {},
      {
        transport: async () => new Response("{", { status: 200 }),
      },
    );

    expect(result.stderr).not.toContain("\u001b");
  });
});
