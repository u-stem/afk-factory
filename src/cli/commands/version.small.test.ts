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
    commit: "cb88c21",
  }),
};

describe("afkctl version", () => {
  test("prints the line of the checkout and the line of the server", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: "v0.2.0", commit: SERVER }),
      CLI_AT_SERVER_COMMIT,
    );

    expect(result.stdout).toBe(
      "afkctl v0.2.0 (cb88c21)\nサーバー v0.2.0 (cb88c21)\n",
    );
  });

  test("prints the package version when the checkout has no tag", async () => {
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

    expect(result.stdout).toBe("afkctl 0.1.0 (abc1234)\n");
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

  test("works with --version and -V", async () => {
    const result = await cli(
      ["-V"],
      serverRoute({ tag: "v0.2.0", commit: SERVER }),
      CLI_AT_SERVER_COMMIT,
    );

    expect(result.stdout.split("\n")[1]).toBe("サーバー v0.2.0 (cb88c21)");
  });

  test("does not say anything about the commits when they agree", async () => {
    const result = await cli(
      ["version"],
      serverRoute({ tag: "v0.2.0", commit: SERVER }),
      CLI_AT_SERVER_COMMIT,
    );

    expect(result.stderr).toBe("");
  });

  test("says in one line that the commits differ", async () => {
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
      "afkctl とサーバーのコミットが違います。食い違うと、操作が失敗することがあります（docs/guide/upgrading.md）。\n",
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

    expect([result.code, result.stdout]).toEqual([
      0,
      "afkctl 1.2.3 (abc1234)\n",
    ]);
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
      "afkctl 1.2.3 (abc1234)\n",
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
      "afkctl 1.2.3 (abc1234)\n",
    ]);
  });
});
