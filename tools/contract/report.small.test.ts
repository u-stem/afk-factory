import { describe, expect, test } from "bun:test";

import { buildReport } from "./report";

// ジョブのログを読んだ、1つの読み出しの結果。
function logRead(stdout: string) {
  return [
    {
      name: "reviewPullRequests.readJobLog",
      failure: undefined,
      schemaIssues: [],
      calls: [
        {
          args: [
            "api",
            "--allow-escape-sequences",
            "--method",
            "GET",
            "repos/a/b/actions/jobs/9/logs",
          ],
          stdout,
          exitCode: 0,
        },
      ],
    },
  ];
}

describe("buildReport", () => {
  const report = buildReport({
    real: logRead("2026-12-09T00:00:00.1Z secret text\n"),
    fake: logRead("2026-12-09T00:00:00.1Z another text\n"),
    nameOfQuery: () => undefined,
    queryNames: [],
  });

  test("does not take the plain text of a log for a failure", () => {
    expect(report.failed).toBe(false);
  });

  test("names the path of the log without the repository, the number and the text", () => {
    expect(report.text).toContain(
      "  GET repos/<repo>/actions/jobs/<n>/logs: no real answer to compare",
    );
    expect(report.text).not.toContain("secret text");
  });
});
