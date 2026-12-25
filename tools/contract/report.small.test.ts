import { describe, expect, test } from "bun:test";

import { buildReport, conclude, JOB_LOG_SHAPE_PROBLEMS } from "./report";
import type { Call, ReadResult } from "./run-reads";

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
  test("tells what only the fake answers and what has another type", () => {
    const answer = (value: unknown): ReadResult[] => [
      {
        name: "repositories.findByName",
        failure: undefined,
        schemaIssues: [],
        calls: [
          {
            args: ["api", "repos/a/b"],
            stdout: JSON.stringify(value),
            exitCode: 0,
          },
        ],
      },
    ];

    expect(
      buildReport({
        real: answer({ id: 1 }),
        fake: answer({ id: "1", odd: true }),
        nameOfQuery: () => undefined,
        queryNames: [],
      }).wrongFakes,
    ).toEqual([
      "fake gh: GET repos/<repo>: type differs: $.id real=number fake=string",
      "fake gh: GET repos/<repo>: only in the fake: $.odd",
    ]);
  });

  const report = buildReport({
    real: logRead("2026-12-09T00:00:00.1Z secret text\n"),
    fake: logRead("2026-12-09T00:00:00.1Z another text\n"),
    nameOfQuery: () => undefined,
    queryNames: [],
  });

  test("does not take the plain text of a log for a failure", () => {
    expect(report.wrongFakes).toEqual([]);
  });

  test("names the path of the log without the repository, the number and the text", () => {
    expect(report.text).toContain(
      "  GET repos/<repo>/actions/jobs/<n>/logs: no real answer to compare",
    );
    expect(report.text).not.toContain("secret text");
  });
});

describe("conclude", () => {
  const PASSED: ReadResult = {
    name: "reader.listIssues",
    failure: undefined,
    schemaIssues: [],
    calls: [],
  };
  const OFFLINE: ReadResult = {
    ...PASSED,
    failure: "gh_network",
    calls: [{ args: [], stdout: "", exitCode: 1 }],
  };
  const NOTHING = {
    discovered: [],
    picked: true,
    real: [PASSED],
    fake: [PASSED],
    wrongFakes: [],
  };

  function shapeBroken(...schemaIssues: string[]): ReadResult {
    return { ...PASSED, failure: "gh_unexpected", schemaIssues };
  }

  // GraphQL の誤りの本文。形は、GitHub が使う graphql-ruby の静的な検証の誤りと同じにする。
  function refusedQuery(...errors: unknown[]): ReadResult {
    const call: Call = {
      args: ["api", "graphql"],
      stdout: JSON.stringify({ errors }),
      exitCode: 1,
    };
    return { ...PASSED, failure: "gh_unexpected", calls: [call] };
  }

  test("passes when every read was parsed, even with parts that were dropped", () => {
    const dropped = { ...PASSED, schemaIssues: ["data.x invalid_type"] };

    expect(conclude({ ...NOTHING, real: [dropped] })).toEqual({
      verdict: "passed",
      problems: [],
    });
  });

  test("passes although a read failed while the choice was made", () => {
    expect(conclude({ ...NOTHING, discovered: [OFFLINE] }).verdict).toBe(
      "passed",
    );
  });

  test.each([
    ["a read that failed", { real: [PASSED, OFFLINE] }],
    ["nothing to read", { picked: false, discovered: [OFFLINE], real: [] }],
    [
      "an error of GitHub of another kind",
      { real: [refusedQuery({ type: "INTERNAL", message: "secret" })] },
    ],
  ])("cannot verify with only %s", (_case, input) => {
    expect(conclude({ ...NOTHING, ...input })).toEqual({
      verdict: "unverified",
      problems: [],
    });
  });

  test("tells the paths of a wrong shape the same whatever was read", () => {
    const first = shapeBroken(
      "data.repository.nodes.3.title invalid_type (expected string)",
    );
    const second = shapeBroken(
      "data.repository.nodes.0.title invalid_type (expected string)",
      "data.repository.nodes.7.title invalid_type (expected string)",
    );
    const expected = {
      verdict: "problem",
      problems: [
        "GitHub: reader.listIssues: schema: data.repository.nodes.<n>.title invalid_type (expected string)",
      ],
    } as const;

    expect(conclude({ ...NOTHING, real: [first, OFFLINE] })).toEqual(expected);
    expect(
      conclude({ ...NOTHING, picked: false, discovered: [second], real: [] }),
    ).toEqual(expected);
  });

  test.each(Object.values(JOB_LOG_SHAPE_PROBLEMS))(
    "takes a job log of another form for a problem (%s)",
    (failure) => {
      expect(conclude({ ...NOTHING, real: [{ ...PASSED, failure }] })).toEqual({
        verdict: "problem",
        problems: [`GitHub: reader.listIssues: ${failure}`],
      });
    },
  );

  test("takes an alias of a query for the same key", () => {
    expect(
      conclude({
        ...NOTHING,
        real: [shapeBroken("data.repository.c0.oid invalid_type")],
      }).problems,
    ).toEqual([
      "GitHub: reader.listIssues: schema: data.repository.<alias>.oid invalid_type",
    ]);
  });

  test("tells the field that GitHub does not know, without its message", () => {
    const result = refusedQuery(
      {
        message: "secret",
        path: ["query", "repository", "gone"],
        extensions: {
          code: "undefinedField",
          typeName: "Repository",
          fieldName: "gone",
        },
      },
      {
        message: "secret",
        extensions: { code: "argumentNotAccepted", typeName: "not a name" },
      },
    );

    expect(conclude({ ...NOTHING, real: [result] })).toEqual({
      verdict: "problem",
      problems: [
        "GitHub: reader.listIssues: argumentNotAccepted",
        "GitHub: reader.listIssues: undefinedField Repository gone",
      ],
    });
  });

  test("tells a call that the guard refused, the fake that cannot be read, and what the fake makes up", () => {
    const refused: ReadResult = {
      ...PASSED,
      failure: "blocked by the guard: not a read command",
      calls: [{ args: ["pr", "merge"], refusal: "not a read command" }],
    };

    expect(
      conclude({
        ...NOTHING,
        real: [refused],
        fake: [OFFLINE],
        wrongFakes: ["fake gh: GET repos/<repo>: only in the fake: $.odd"],
      }),
    ).toEqual({
      verdict: "problem",
      problems: [
        "GitHub: reader.listIssues: blocked by the guard: not a read command",
        "fake gh: GET repos/<repo>: only in the fake: $.odd",
        "fake gh: reader.listIssues: gh_network",
      ],
    });
  });
});
