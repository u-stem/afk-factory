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
      "afkctl — afk-factory を、端末から操作します",
    ]);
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
      "afkctl add — 作業項目を足す",
    ]);
  });

  test("does not call the server to print the help", async () => {
    const result = await cli(["list", "--help"]);

    expect(result.calls).toEqual([]);
  });

  test("suggests the closest command for a typo", async () => {
    const result = await cli(["lst"]);

    expect([result.code, result.stderr]).toEqual([
      2,
      [
        "afkctl: 不明なコマンドです: lst",
        "  もしかして: afkctl list",
        "  使い方: afkctl --help",
        "",
      ].join("\n"),
    ]);
  });

  test("does not suggest anything when nothing is close", async () => {
    const result = await cli(["zzzzzz"]);

    expect(result.stderr).toBe(
      [
        "afkctl: 不明なコマンドです: zzzzzz",
        "  使い方: afkctl --help",
        "",
      ].join("\n"),
    );
  });

  test("suggests the closest option for a typo", async () => {
    const result = await cli(["list", "--dnoe"]);

    expect([result.code, result.stderr]).toEqual([
      2,
      [
        "afkctl: 不明なオプションです: --dnoe",
        "  もしかして: --done",
        "  使い方: afkctl list --help",
        "",
      ].join("\n"),
    ]);
  });

  test("tells an option that lacks its value", async () => {
    const result = await cli(["add", "t", "--kind"]);

    expect(result.stderr.split("\n")[0]).toBe(
      "afkctl: --kind には値が必要です。",
    );
  });

  test("tells a flag that is given a value", async () => {
    const result = await cli(["list", "--done=yes"]);

    expect(result.stderr.split("\n")[0]).toBe(
      "afkctl: --done には値を付けません。",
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
      1,
      [
        "afkctl: afk-factory に接続できませんでした（http://127.0.0.1:23500）。",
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
      "afkctl: afk-factory が想定外の応答を返しました（HTTP 500）。",
    ]);
  });

  test("exits with 1 for an exception that is not expected", async () => {
    const result = await cli(["status"], {
      "GET /api/factory": json({ settings: null }),
    });

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      1,
      expect.stringContaining("afkctl: 予期しないエラーが起きました"),
    ]);
  });

  test("paints the name of the tool in red only on a terminal", async () => {
    const result = await cli(["lst"], {}, { errIsTty: true });

    expect(result.stderr.split("\n")[0]).toBe(
      "\u001b[31mafkctl:\u001b[39m 不明なコマンドです: lst",
    );
  });

  test("does not paint with NO_COLOR", async () => {
    const result = await cli(
      ["lst"],
      {},
      {
        errIsTty: true,
        env: { NO_COLOR: "1" },
      },
    );

    expect(result.stderr.split("\n")[0]).toBe(
      "afkctl: 不明なコマンドです: lst",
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

    expect(result.stdout.split("\n")[0]).toBe(
      "\u001b[2m自動進行\u001b[22m      切",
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
});
