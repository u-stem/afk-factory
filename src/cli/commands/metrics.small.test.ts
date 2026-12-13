import { describe, expect, test } from "bun:test";

import { cli, json, metrics, metricsSeries } from "@/cli/fakes.test-support";

describe("afkctl metrics", () => {
  test("shows the numbers of the whole time", async () => {
    const result = await cli(["metrics"], {
      "GET /api/metrics": json(metrics()),
    });

    expect(result.stdout.split("\n").slice(0, 3)).toEqual([
      "期間                               すべて",
      "PR の件数                          4",
      "  マージした                       3",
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

  test.each([
    [
      "a date in the wrong shape",
      ["--since", "12/01"],
      "afkctl: --since を読めません: 12/01",
    ],
    [
      "a date that is not in the calendar",
      ["--until", "2026-02-30"],
      "afkctl: --until を読めません: 2026-02-30",
    ],
    [
      "a month that does not exist",
      ["--since", "2026-13-01"],
      "afkctl: --since を読めません: 2026-13-01",
    ],
    [
      "a year with fewer than four digits",
      ["--since", "0026-12-01"],
      "afkctl: --since を読めません: 0026-12-01",
    ],
    [
      "a start after the end",
      ["--since", "2026-12-06", "--until", "2026-12-01"],
      "afkctl: --since は --until より後にできません。",
    ],
  ])(
    "exits with 2 before asking the server for %s",
    async (_case, options, message) => {
      const result = await cli(["metrics", ...options], {});

      expect([result.code, result.calls, result.stderr.split("\n")[0]]).toEqual(
        [2, [], message],
      );
    },
  );

  test("says how to write the dates", async () => {
    const result = await cli(["metrics", "--since", "x"], {});

    expect(result.stderr.split("\n")[1]).toBe(
      "  暦にある日付を YYYY-MM-DD の形で書いてください（日本時間）。",
    );
  });

  test("accepts the first and the last day of a leap year", async () => {
    const result = await cli(
      ["metrics", "--since", "2028-02-29", "--until", "2028-12-31"],
      {
        "GET /api/metrics?since=2028-02-29&until=2028-12-31": json(metrics()),
      },
    );

    expect(result.code).toBe(0);
  });

  test("accepts the same day for both ends", async () => {
    const result = await cli(
      ["metrics", "--since", "2026-12-01", "--until", "2026-12-01"],
      {
        "GET /api/metrics?since=2026-12-01&until=2026-12-01": json(metrics()),
      },
    );

    expect(result.code).toBe(0);
  });

  test("exits with 2 for dates that are wrong even when the server is down", async () => {
    const result = await cli(
      ["metrics", "--since", "2026-02-30"],
      {},
      {
        transport: async () => {
          throw new Error("Unable to connect");
        },
      },
    );

    expect(result.code).toBe(2);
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

describe("afkctl metrics --by", () => {
  const WEEKS = "GET /api/metrics/series?since=2026-12-01&by=week";

  test("shows a table with one row for each bucket", async () => {
    const result = await cli(
      ["metrics", "--since", "2026-12-01", "--by", "week"],
      {
        [WEEKS]: json(metricsSeries("week")),
      },
    );

    expect(result.stdout.split("\n").slice(1, 3)).toEqual([
      "2026-12-01 〜 2026-12-07          4           3                   1 / 3         1 / 6                  $2.31",
      "2026-12-08 〜 2026-12-10          0           0                   0 / 0         0 / 0                      —",
    ]);
  });

  test("sends the end only when it is given", async () => {
    const result = await cli(
      [
        "metrics",
        "--since",
        "2026-12-01",
        "--until",
        "2026-12-10",
        "--by",
        "day",
      ],
      {
        "GET /api/metrics/series?since=2026-12-01&by=day&until=2026-12-10":
          json(metricsSeries("day")),
      },
    );

    expect(result.code).toBe(0);
  });

  test("prints the response as it is with --json", async () => {
    const series = metricsSeries("week");

    const result = await cli(
      ["metrics", "--since", "2026-12-01", "--by", "week", "--json"],
      { [WEEKS]: json(series) },
    );

    expect(JSON.parse(result.stdout)).toEqual(series);
  });

  test.each([
    ["no start", ["--by", "week"], "afkctl: --by には --since が要ります。"],
    [
      "a unit that is not offered",
      ["--since", "2026-12-01", "--by", "month"],
      "afkctl: --by を読めません: month",
    ],
    [
      "a start after the end",
      ["--since", "2026-12-06", "--until", "2026-12-01", "--by", "day"],
      "afkctl: --since は --until より後にできません。",
    ],
  ])(
    "exits with 2 before asking the server for %s",
    async (_case, options, message) => {
      const result = await cli(["metrics", ...options], {});

      expect([result.code, result.calls, result.stderr.split("\n")[0]]).toEqual(
        [2, [], message],
      );
    },
  );

  test("says that the buckets are too many when the server refuses the start", async () => {
    const result = await cli(
      ["metrics", "--since", "2026-12-01", "--by", "week"],
      {
        [WEEKS]: json(
          { errors: [{ field: "since", code: "invalid_type" }] },
          400,
        ),
      },
    );

    expect([result.code, result.stderr.split("\n").slice(0, 2)]).toEqual([
      2,
      [
        "afkctl: 区切りの数が上限を超えています。",
        "  --since を新しい日にするか、--by week にして、期間を短くしてください。",
      ],
    ]);
  });

  test("says that the start is after today when the server refuses the end", async () => {
    const result = await cli(
      ["metrics", "--since", "2026-12-01", "--by", "week"],
      {
        [WEEKS]: json(
          { errors: [{ field: "until", code: "invalid_type" }] },
          400,
        ),
      },
    );

    expect([result.code, result.stderr.split("\n")[0]]).toEqual([
      2,
      "afkctl: --since は今日より後にできません。",
    ]);
  });

  test("still shows the numbers of one period without --by", async () => {
    const result = await cli(["metrics", "--since", "2026-12-01"], {
      "GET /api/metrics?since=2026-12-01": json(metrics()),
    });

    expect(result.stdout.split("\n")[0]).toContain("2026-12-01 〜 今（JST）");
  });
});
