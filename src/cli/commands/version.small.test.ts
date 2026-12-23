import { describe, expect, test } from "bun:test";

import { cli, factory, json } from "@/cli/fakes.test-support";

const SERVER = "cb88c214e5d7a3b0f1c2d3e4f5a6b7c8d9e0f1a2";

function serverRoute(version: { commit: string | null; tag: string | null }) {
  return { "GET /api/factory": json(factory({ version })) };
}

const CLI_AT_SERVER_COMMIT = {
  version: async () => ({
    version: "0.1.0",
    tag: "v0.2.0",
    commit: SERVER,
  }),
};

describe("afkctl version", () => {
  test("prints both commits with the same seven digits", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: "v0.2.0", commit: SERVER }),
      CLI_AT_SERVER_COMMIT,
    );

    expect(result.stdout).toBe(
      "afkctl v0.2.0 (cb88c21)\nサーバー v0.2.0 (cb88c21)\n",
    );
  });

  test("prints the commit alone when the checkout has no tag", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: null, commit: null }),
      {
        version: async () => ({
          version: "0.1.0",
          tag: undefined,
          commit: "abc1234",
        }),
      },
    );

    expect(result.stdout).toBe("afkctl abc1234\n");
  });

  test("prints the package version when git cannot be read", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: null, commit: null }),
      {
        version: async () => ({
          version: "0.1.0",
          tag: undefined,
          commit: undefined,
        }),
      },
    );

    expect(result.stdout).toBe("afkctl 0.1.0\n");
  });

  test("prints the tag alone when the checkout has a tag but no commit", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: null, commit: null }),
      {
        version: async () => ({
          version: "0.1.0",
          tag: "v0.2.0",
          commit: undefined,
        }),
      },
    );

    expect(result.stdout).toBe("afkctl v0.2.0\n");
  });

  test("prints the commit alone for a server without a tag", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: null, commit: SERVER }),
      CLI_AT_SERVER_COMMIT,
    );

    expect(result.stdout.split("\n")[1]).toBe("サーバー cb88c21");
  });

  test("prints the tag alone for a server without a commit", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: "v0.2.0", commit: null }),
      CLI_AT_SERVER_COMMIT,
    );

    expect(result.stdout.split("\n")[1]).toBe("サーバー v0.2.0");
  });

  test("leaves out the server line when the server knows nothing", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: null, commit: null }),
      CLI_AT_SERVER_COMMIT,
    );

    expect(result.stdout).toBe("afkctl v0.2.0 (cb88c21)\n");
  });

  test.each([["--version"], ["-V"]])(
    "does not call the server for %s",
    async (flag) => {
      const result = await cli(
        [flag],
        serverRoute({ tag: "v0.2.0", commit: SERVER }),
        CLI_AT_SERVER_COMMIT,
      );

      expect([result.stdout, result.calls]).toEqual([
        "afkctl v0.2.0 (cb88c21)\n",
        [],
      ]);
    },
  );

  test("does not say anything about the commits when they agree", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: "v0.2.0", commit: SERVER }),
      CLI_AT_SERVER_COMMIT,
    );

    expect(result.stderr).toBe("");
  });

  test("says that the commits differ, and how to make them agree", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: "v0.2.0", commit: SERVER }),
      {
        version: async () => ({
          version: "0.1.0",
          tag: "v0.3.0",
          commit: "1234567",
        }),
      },
    );

    expect(result.stderr).toBe(
      "afkctl とサーバーのコミットが違います。食い違うと、操作が失敗することがあります。\nそろえるには: afkctl update（サービスのとき。ほかは git pull とサーバーの再起動。docs/reference/upgrading.md）\n",
    );
  });

  test("says that the commits differ when both have all forty digits", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: "v0.2.0", commit: SERVER }),
      {
        version: async () => ({
          version: "0.1.0",
          tag: "v0.3.0",
          commit: "1234567".padEnd(40, "0"),
        }),
      },
    );

    expect(result.stderr).toBe(
      "afkctl とサーバーのコミットが違います。食い違うと、操作が失敗することがあります。\nそろえるには: afkctl update（サービスのとき。ほかは git pull とサーバーの再起動。docs/reference/upgrading.md）\n",
    );
  });

  test("does not compare when the checkout has no commit", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: "v0.2.0", commit: SERVER }),
      {
        version: async () => ({
          version: "0.1.0",
          tag: undefined,
          commit: undefined,
        }),
      },
    );

    expect(result.stderr).toBe("");
  });

  test("does not compare when the server has no commit", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: "v0.2.0", commit: null }),
      {
        version: async () => ({
          version: "0.1.0",
          tag: undefined,
          commit: "1234567",
        }),
      },
    );

    expect(result.stderr).toBe("");
  });

  test("exits with 0 and prints only the checkout line when the server answers with an error", async () => {
    const result = await cli(["version"], {
      "GET /api/factory": json({}, 500),
    });

    expect([result.code, result.stdout]).toEqual([0, "afkctl abc1234\n"]);
  });

  test("exits with 0 and prints only the checkout line when the server cannot be reached", async () => {
    const result = await cli(
      ["version"],
      {},
      {
        transport: async () => {
          throw new TypeError("Unable to connect");
        },
      },
    );

    expect([result.code, result.stdout, result.stderr]).toEqual([
      0,
      "afkctl abc1234\n",
      "",
    ]);
  });

  test("does not call a server whose URL cannot be used", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: "v0.2.0", commit: SERVER }),
      { env: { AFK_FACTORY_URL: "http://example.com" } },
    );

    expect([result.code, result.calls, result.stdout]).toEqual([
      0,
      [],
      "afkctl abc1234\n",
    ]);
  });

  test("prints only the checkout line for a server that does not send a version", async () => {
    const { version: _version, ...older } = factory();

    const result = await cli(["version"], { "GET /api/factory": json(older) });

    expect(result.stdout).toBe("afkctl abc1234\n");
  });

  test.each([
    ["a number", { tag: 5, commit: 7 }],
    ["an object", { tag: {}, commit: [] }],
    ["null", { tag: null, commit: null }],
  ])(
    "prints only the checkout line for %s as the version",
    async (_name, version) => {
      const result = await cli(["version"], {
        "GET /api/factory": json({ ...factory(), version }),
      });

      expect(result.stdout).toBe("afkctl abc1234\n");
    },
  );

  test("prints only the checkout line when version is not an object", async () => {
    const result = await cli(["version"], {
      "GET /api/factory": json({ ...factory(), version: "v0.2.0" }),
    });

    expect(result.stdout).toBe("afkctl abc1234\n");
  });

  test("leaves out a tag that is not a release tag", async () => {
    const result = await cli(["version"], {
      "GET /api/factory": json({
        ...factory(),
        version: { tag: "nightly", commit: SERVER },
      }),
    });

    expect(result.stdout.split("\n")[1]).toBe("サーバー cb88c21");
  });

  test("leaves out a commit that is not hexadecimal", async () => {
    const result = await cli(["version"], {
      "GET /api/factory": json({
        ...factory(),
        version: { tag: "v0.2.0", commit: "zzzzzzzz" },
      }),
    });

    expect(result.stdout.split("\n")[1]).toBe("サーバー v0.2.0");
  });

  test("never prints the control characters of the server", async () => {
    const result = await cli(["version"], {
      "GET /api/factory": json({
        ...factory(),
        version: { tag: "v0.2.0\u001b[31m", commit: "cb88c21\u001b]0;x\u0007" },
      }),
    });

    expect(result.stdout + result.stderr).not.toContain("\u001b");
  });

  test("compares a short commit of the server with the longer one of the checkout", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: null, commit: "cb88c21" }),
      {
        version: async () => ({
          version: "0.1.0",
          tag: undefined,
          commit: "cb88c214",
        }),
      },
    );

    expect(result.stderr).toBe("");
  });

  describe("on a terminal", () => {
    const MISMATCH = {
      version: async () => ({
        version: "0.1.0",
        tag: "v0.3.0",
        commit: "1234567",
      }),
      outIsTty: true,
      errIsTty: true,
    };

    test("aligns the two versions", async () => {
      const result = await cli(
        ["version"],
        serverRoute({ tag: "v0.2.0", commit: SERVER }),
        { ...CLI_AT_SERVER_COMMIT, outIsTty: true, env: { NO_COLOR: "1" } },
      );

      expect(result.stdout).toBe(
        "afkctl    v0.2.0 (cb88c21)\nサーバー  v0.2.0 (cb88c21)\n",
      );
    });

    test("prints the version of afkctl alone when the server knows nothing", async () => {
      const result = await cli(
        ["version"],
        serverRoute({ tag: null, commit: null }),
        { ...CLI_AT_SERVER_COMMIT, outIsTty: true, env: { NO_COLOR: "1" } },
      );

      expect(result.stdout).toBe("afkctl    v0.2.0 (cb88c21)\n");
    });

    test("writes the line of afkctl before it asks the server", async () => {
      const events: string[] = [];

      await cli(["version"], serverRoute({ tag: null, commit: null }), {
        ...CLI_AT_SERVER_COMMIT,
        outIsTty: true,
        env: { NO_COLOR: "1" },
        out: (text) => events.push(text),
        transport: async () => {
          events.push("request");
          return json(factory()).clone();
        },
      });

      expect(events[0]).toBe("afkctl    v0.2.0 (cb88c21)\n");
    });

    test("puts a mark before the line that says the commits differ, and indents the line under it", async () => {
      const result = await cli(
        ["version"],
        serverRoute({ tag: "v0.2.0", commit: SERVER }),
        { ...MISMATCH, env: { NO_COLOR: "1" } },
      );

      expect(result.stderr).toBe(
        "! afkctl とサーバーのコミットが違います。食い違うと、操作が失敗することがあります。\n  そろえるには: afkctl update（サービスのとき。ほかは git pull とサーバーの再起動。docs/reference/upgrading.md）\n",
      );
    });

    test("colors the command to make them agree, and nothing else but the mark", async () => {
      const result = await cli(
        ["version"],
        serverRoute({ tag: "v0.2.0", commit: SERVER }),
        MISMATCH,
      );

      expect(result.stderr.split("\n")[1]).toBe(
        "  \u001b[2mそろえるには: \u001b[22m\u001b[36mafkctl update\u001b[39m\u001b[2m（サービスのとき。ほかは git pull とサーバーの再起動。docs/reference/upgrading.md）\u001b[22m",
      );
    });
  });
});
