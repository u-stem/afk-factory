import { describe, expect, test } from "bun:test";

import { CI_DIAGNOSIS_FORMAT } from "@/server/infrastructure/agent/ci-diagnosis";

describe("CI_DIAGNOSIS_FORMAT", () => {
  test("reads the number and the cause of each job", () => {
    const jobs = [
      { number: 1, cause: "pull_request" },
      { number: 2, cause: "undecided" },
    ];

    expect(CI_DIAGNOSIS_FORMAT.parse({ jobs })).toEqual([
      { number: 1, cause: "pull_request" },
      { number: 2, cause: "undecided" },
    ]);
  });

  test.each([
    ["no answer", undefined],
    ["an unknown cause", { jobs: [{ number: 1, cause: "other" }] }],
    ["a number that no job has", { jobs: [{ number: 0, cause: "unrelated" }] }],
    [
      "a text next to the cause",
      { jobs: [{ number: 1, cause: "unrelated", reason: "text" }] },
    ],
  ])("rejects %s", (_name, value) => {
    expect(CI_DIAGNOSIS_FORMAT.parse(value)).toBeUndefined();
  });

  test("asks for the causes and no text", () => {
    expect(JSON.parse(CI_DIAGNOSIS_FORMAT.jsonSchema)).toMatchObject({
      additionalProperties: false,
      required: ["jobs"],
      properties: {
        jobs: {
          items: {
            additionalProperties: false,
            required: ["number", "cause"],
          },
        },
      },
    });
  });
});
