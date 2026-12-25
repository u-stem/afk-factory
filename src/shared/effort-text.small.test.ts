import { describe, expect, test } from "bun:test";

import { modelAndEffortText } from "@/shared/effort-text";

type Efforts = Parameters<typeof modelAndEffortText>[0]["efforts"];

function effort(
  requested: string | null,
  actual: string | null,
  pending = false,
) {
  return { requested, actual, pending };
}

function textOf(efforts: Efforts) {
  return modelAndEffortText({ models: [], modelMismatch: false, efforts });
}

describe("modelAndEffortText", () => {
  test.each<[string, Efforts, string]>([
    [
      "the actual value of a launch that asked for none",
      [effort(null, "medium")],
      "effort medium（指定なし）",
    ],
    [
      "only the value of a launch that ran as asked",
      [effort("high", "high")],
      "effort high",
    ],
    [
      "that a launch that asked for a value has not ended",
      [effort("high", null, true)],
      "effort high（指定した値。起動中）",
    ],
    [
      "that a launch that asked for none has not ended",
      [effort(null, null, true)],
      "effort 指定なし（起動中）",
    ],
    [
      "that the actual value of a launch that asked for one is not recorded",
      [effort("high", null)],
      "effort high（指定した値。実際の値の記録なし）",
    ],
    [
      "nothing guessed when no value was asked for or recorded",
      [effort(null, null)],
      "effort 指定なし",
    ],
    [
      "both values when a launch ran on another value than asked",
      [effort("high", "medium")],
      "effort medium（指定は high）",
    ],
    [
      "every value of a run that mixed them, in the order given",
      [effort("high", "high"), effort("high", "medium")],
      "effort high、medium（指定は high）",
    ],
    [
      "every value of a run that asked for none and mixed them",
      [effort(null, "high"), effort(null, "medium")],
      "effort high、medium（指定なし）",
    ],
    [
      "what each value was asked as when the request changed in the run",
      [effort("high", "high"), effort("low", "low"), effort(null, "medium")],
      "effort high（指定は high）、low（指定は low）、medium（指定なし）",
    ],
    [
      "that a launch has not ended over another without a record",
      [effort("high", null), effort("high", null, true)],
      "effort high（指定した値。起動中）",
    ],
    [
      "a value that the factory does not list, as it is",
      [effort(null, "ultra-2")],
      "effort ultra-2（指定なし）",
    ],
  ])("writes %s", (_name, efforts, text) => {
    expect(textOf(efforts)).toBe(text);
  });

  test("writes the models before the effort", () => {
    expect(
      modelAndEffortText({
        models: ["claude-opus-5-6", "claude-haiku-5-5"],
        modelMismatch: false,
        efforts: [effort(null, "medium")],
      }),
    ).toBe(
      "モデル claude-opus-5-6、claude-haiku-5-5 · effort medium（指定なし）",
    );
  });

  test("marks the models of a run that ran on another model than asked", () => {
    expect(
      modelAndEffortText({
        models: ["claude-sonnet-5-6"],
        modelMismatch: true,
        efforts: [effort("high", "high")],
      }),
    ).toBe("モデル claude-sonnet-5-6（指定と違うモデル） · effort high");
  });

  test("is nothing for a run without a record of a launch", () => {
    expect(textOf([])).toBeUndefined();
  });
});
