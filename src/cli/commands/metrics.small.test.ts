import { describe, expect, test } from "bun:test";

import { cli, json, metrics } from "@/cli/fakes.test-support";

describe("afkctl metrics", () => {
  test("shows the numbers of the whole time", async () => {
    const result = await cli(["metrics"], {
      "GET /api/metrics": json(metrics()),
    });

    expect(result.stdout.split("\n").slice(0, 3)).toEqual([
      "期間                             すべて",
      "PR の件数                        4",
      "  マージした                     3",
    ]);
  });

  test("sends the dates and names them in the first line", async () => {
    const result = await cli(
      ["metrics", "--since", "2026-12-01", "--until", "2026-12-06"],
      {
        "GET /api/metrics?since=2026-12-01&until=2026-12-06": json(metrics()),
      },
    );

    expect(result.stdout.split("\n")[0]).toContain(
      "2026-12-01 〜 2026-12-06（JST）",
    );
  });

  test("prints the response as it is with --json", async () => {
    const numbers = metrics();

    const result = await cli(["metrics", "--json"], {
      "GET /api/metrics": json(numbers),
    });

    expect(JSON.parse(result.stdout)).toEqual(numbers);
  });

  test("writes nothing to the standard error on success", async () => {
    const result = await cli(["metrics"], {
      "GET /api/metrics": json(metrics()),
    });

    expect(result.stderr).toBe("");
  });

  test("exits with 2 and says how to write the dates when the server refuses them", async () => {
    const result = await cli(
      ["metrics", "--since", "2026-12-06", "--until", "2026-12-01"],
      {
        "GET /api/metrics?since=2026-12-06&until=2026-12-01": json(
          { errors: [{ field: "until", code: "invalid_type" }] },
          400,
        ),
      },
    );

    expect([result.code, result.stderr]).toEqual([
      2,
      [
        "afkctl: --since と --until を読めません。",
        "  暦にある日付を YYYY-MM-DD の形で書き、--since は --until より後にしないでください。",
        "  使い方: afkctl metrics --help",
        "",
      ].join("\n"),
    ]);
  });

  test("exits with 2 for a word that is not an option", async () => {
    const result = await cli(["metrics", "2026-12-01"], {});

    expect([result.code, result.calls]).toEqual([2, []]);
  });

  test("exits with 1 when the server cannot be reached", async () => {
    const result = await cli(
      ["metrics"],
      {},
      {
        transport: async () => {
          throw new Error("Unable to connect");
        },
      },
    );

    expect(result.code).toBe(1);
  });
});
