import { describe, expect, test } from "bun:test";

import {
  CLAUDE_CODE_VERSION_PATTERN,
  claudeCodeVersionsOf,
  distinctClaudeCodeVersions,
  effortsOfLaunches,
  hasModelMismatch,
  instructedModelsOf,
  MAX_LAUNCH_EFFORTS,
  MAX_MODEL_NAMES,
  modelMismatchOf,
  modelsOfLaunches,
  type RunLaunch,
} from "@/server/domain/run-launch";

const AT = new Date("2026-12-16T00:00:00.000Z");

function launch(claudeCodeVersion: string | null) {
  return {
    runId: "run-1",
    label: "implementing",
    claudeCodeVersion,
    initializedAt: AT,
    telemetryKey: null,
    requestedModel: null,
    requestedEffort: null,
    model: null,
    usedModels: null,
    callTotals: null,
  } as const;
}

describe("claudeCodeVersionsOf", () => {
  test("returns nothing for a run without launches", () => {
    expect(claudeCodeVersionsOf([])).toEqual([]);
  });

  test("returns the versions in the order the launches ran", () => {
    expect(
      claudeCodeVersionsOf([launch("2.1.348"), launch("2.1.349")]),
    ).toEqual(["2.1.348", "2.1.349"]);
  });

  test("returns a version once when launches share it", () => {
    expect(
      claudeCodeVersionsOf([launch("2.1.348"), launch("2.1.348")]),
    ).toEqual(["2.1.348"]);
  });

  test("keeps the first place of a version that comes back", () => {
    expect(
      claudeCodeVersionsOf([
        launch("2.1.348"),
        launch("2.1.349"),
        launch("2.1.348"),
      ]),
    ).toEqual(["2.1.348", "2.1.349"]);
  });

  test("leaves out the launches that did not report a version", () => {
    expect(claudeCodeVersionsOf([launch(null), launch("2.1.348")])).toEqual([
      "2.1.348",
    ]);
  });
});

describe("distinctClaudeCodeVersions", () => {
  test("keeps the first place of each version", () => {
    expect(
      distinctClaudeCodeVersions(["2.1.348", "2.1.349", "2.1.348"]),
    ).toEqual(["2.1.348", "2.1.349"]);
  });

  test("leaves out the unknown versions", () => {
    expect(distinctClaudeCodeVersions([null, "2.1.348", null])).toEqual([
      "2.1.348",
    ]);
  });
});

describe("CLAUDE_CODE_VERSION_PATTERN", () => {
  test.each(["2.1.348", "2.1.348-beta+1", "a"])("accepts %s", (version) => {
    expect(CLAUDE_CODE_VERSION_PATTERN.test(version)).toBe(true);
  });

  test.each(["", "2.1 348", "2.1.348\n", "x".repeat(41), "2.1.348\u001b[2J"])(
    "rejects %j",
    (version) => {
      expect(CLAUDE_CODE_VERSION_PATTERN.test(version)).toBe(false);
    },
  );
});

describe("modelMismatchOf", () => {
  test("is false when the model that ran is of the requested family", () => {
    expect(
      modelMismatchOf({
        requestedModel: "haiku",
        usedModels: ["claude-haiku-5-5"],
      }),
    ).toBe(false);
  });

  test("is true when none of the models that ran is of the requested family", () => {
    expect(
      modelMismatchOf({
        requestedModel: "haiku",
        usedModels: ["claude-sonnet-5-5"],
      }),
    ).toBe(true);
  });

  test("is false when one of several models is of the requested family", () => {
    expect(
      modelMismatchOf({
        requestedModel: "opus",
        usedModels: ["claude-haiku-5-5", "claude-opus-5-5"],
      }),
    ).toBe(false);
  });

  test("is unknown when no model was requested", () => {
    expect(
      modelMismatchOf({
        requestedModel: null,
        usedModels: ["claude-sonnet-5-5"],
      }),
    ).toBeNull();
  });

  test("is unknown when the models that ran are not known", () => {
    expect(
      modelMismatchOf({ requestedModel: "haiku", usedModels: null }),
    ).toBeNull();
  });

  test("is unknown when the list of the models that ran is empty", () => {
    expect(
      modelMismatchOf({ requestedModel: "haiku", usedModels: [] }),
    ).toBeNull();
  });

  test("is unknown when the requested alias is not in the list any more", () => {
    expect(
      modelMismatchOf({
        requestedModel: "retired",
        usedModels: ["claude-sonnet-5-5"],
      }),
    ).toBeNull();
  });
});

describe("instructedModelsOf", () => {
  test.each([
    {
      case: "only the names of the requested family",
      launch: {
        requestedModel: "opus",
        model: "claude-opus-5-6",
        usedModels: ["claude-haiku-5-5", "claude-opus-5-6"],
      },
      expected: ["claude-opus-5-6"],
    },
    {
      case: "nothing when only other families ran",
      launch: {
        requestedModel: "opus",
        model: "claude-opus-5-6",
        usedModels: ["claude-haiku-5-5"],
      },
      expected: [],
    },
    {
      case: "the initial model of the family when the used models are unknown",
      launch: {
        requestedModel: "opus",
        model: "claude-opus-5-6",
        usedModels: null,
      },
      expected: ["claude-opus-5-6"],
    },
    {
      case: "the initial model of the family when the used models are empty",
      launch: {
        requestedModel: "opus",
        model: "claude-opus-5-6",
        usedModels: [],
      },
      expected: ["claude-opus-5-6"],
    },
    {
      case: "nothing when the initial model is of another family",
      launch: {
        requestedModel: "opus",
        model: "claude-sonnet-5-6",
        usedModels: null,
      },
      expected: [],
    },
    {
      case: "nothing when no model is known",
      launch: { requestedModel: "opus", model: null, usedModels: null },
      expected: [],
    },
    {
      case: "nothing for an alias that is not in the list",
      launch: {
        requestedModel: "retired",
        model: "claude-retired-1",
        usedModels: ["claude-retired-1"],
      },
      expected: [],
    },
    {
      case: "the initial model when no alias was requested",
      launch: {
        requestedModel: null,
        model: "claude-opus-5-6",
        usedModels: ["claude-haiku-5-5", "claude-opus-5-6"],
      },
      expected: ["claude-opus-5-6"],
    },
    {
      case: "nothing when no alias was requested and the initial model was not called",
      launch: {
        requestedModel: null,
        model: "claude-opsu-5-6",
        usedModels: ["claude-sonnet-5-6"],
      },
      expected: [],
    },
    {
      case: "the initial model when no alias was requested and the used models are unknown",
      launch: {
        requestedModel: null,
        model: "claude-opus-5-6",
        usedModels: null,
      },
      expected: ["claude-opus-5-6"],
    },
    {
      case: "the initial model when no alias was requested and the used models are empty",
      launch: {
        requestedModel: null,
        model: "claude-opus-5-6",
        usedModels: [],
      },
      expected: ["claude-opus-5-6"],
    },
    {
      case: "nothing when no alias was requested and the initial model is unknown",
      launch: {
        requestedModel: null,
        model: null,
        usedModels: ["claude-haiku-5-5"],
      },
      expected: [],
    },
  ])("returns $case", ({ launch: models, expected }) => {
    expect(instructedModelsOf(models)).toEqual(expected);
  });
});

describe("modelsOfLaunches", () => {
  function withModels(
    model: string | null,
    usedModels: readonly string[] | null,
  ): RunLaunch {
    return { ...launch(null), model, usedModels };
  }

  test("returns the models that were called, in the order the launches ran", () => {
    expect(
      modelsOfLaunches([
        withModels("claude-sonnet-5-5", ["claude-sonnet-5-5"]),
        withModels("claude-haiku-5-5", ["claude-haiku-5-5"]),
      ]),
    ).toEqual(["claude-sonnet-5-5", "claude-haiku-5-5"]);
  });

  test("falls back to the model of system/init when the models called are not known", () => {
    expect(modelsOfLaunches([withModels("claude-sonnet-5-5", null)])).toEqual([
      "claude-sonnet-5-5",
    ]);
  });

  test("falls back to the model of system/init when the list of the models called is empty", () => {
    expect(modelsOfLaunches([withModels("claude-sonnet-5-5", [])])).toEqual([
      "claude-sonnet-5-5",
    ]);
  });

  test("returns a model once and leaves out a launch that knows none", () => {
    expect(
      modelsOfLaunches([
        withModels("claude-sonnet-5-5", ["claude-sonnet-5-5"]),
        withModels(null, null),
        withModels("claude-sonnet-5-5", null),
      ]),
    ).toEqual(["claude-sonnet-5-5"]);
  });

  test("keeps at most the limit of names for a run", () => {
    const launches = Array.from({ length: MAX_MODEL_NAMES + 10 }, (_, index) =>
      withModels(`claude-model-${index}`, null),
    );

    expect(modelsOfLaunches(launches)).toHaveLength(MAX_MODEL_NAMES);
  });

  test("returns nothing for a run without launches", () => {
    expect(modelsOfLaunches([])).toEqual([]);
  });
});

describe("hasModelMismatch", () => {
  test("is true when a launch is known to have run on another family", () => {
    expect(
      hasModelMismatch([
        {
          ...launch(null),
          requestedModel: "haiku",
          usedModels: ["claude-sonnet-5-5"],
        },
      ]),
    ).toBe(true);
  });

  test("is false when the mismatch of the only launch is not known", () => {
    expect(
      hasModelMismatch([{ ...launch(null), requestedModel: "haiku" }]),
    ).toBe(false);
  });
});

describe("effortsOfLaunches", () => {
  // 集計は、effort の名前だけで作る。null の並びは、集計のない起動である。
  function withEfforts(
    requestedEffort: string | null,
    efforts: readonly (string | null)[] | null,
  ): RunLaunch {
    return {
      ...launch(null),
      telemetryKey: "launch-key",
      requestedEffort,
      callTotals:
        efforts?.map((effort) => ({
          model: "claude-opus-5-6",
          effort,
          requests: 1,
          failures: 0,
          costMicros: 1,
        })) ?? null,
    };
  }

  test("returns nothing for a run without launches", () => {
    expect(effortsOfLaunches([], true)).toEqual([]);
  });

  test("returns each pair once, in the order the launches ran", () => {
    expect(
      effortsOfLaunches(
        [
          withEfforts("high", ["high"]),
          withEfforts("high", ["medium", "high"]),
          withEfforts(null, ["medium"]),
        ],
        false,
      ),
    ).toEqual([
      { requested: "high", actual: "high", pending: false },
      { requested: "high", actual: "medium", pending: false },
      { requested: null, actual: "medium", pending: false },
    ]);
  });

  test("leaves out the calls without an effort when others of the launch have one", () => {
    expect(
      effortsOfLaunches([withEfforts(null, [null, "medium"])], false),
    ).toEqual([{ requested: null, actual: "medium", pending: false }]);
  });

  test.each<[string, readonly (string | null)[] | null, boolean, boolean]>([
    ["waits for a launch without totals in a running run", null, true, true],
    ["waits for nothing in a run that is not running", null, false, false],
    ["waits for nothing when no record came", [], true, false],
    ["waits for nothing when no call had an effort", [null], true, false],
  ])("%s", (_name, efforts, running, pending) => {
    expect(effortsOfLaunches([withEfforts("high", efforts)], running)).toEqual([
      { requested: "high", actual: null, pending },
    ]);
  });

  test("waits for nothing when the launch has no key to link its calls to, even in a running run", () => {
    const keyless = { ...withEfforts("high", null), telemetryKey: null };

    expect(effortsOfLaunches([keyless], true)).toEqual([
      { requested: "high", actual: null, pending: false },
    ]);
  });

  test("drops the unknown values of a request whose actual value is known, and of no other", () => {
    expect(
      effortsOfLaunches(
        [
          withEfforts("high", []),
          withEfforts("high", ["high"]),
          withEfforts("high", null),
          withEfforts(null, null),
        ],
        true,
      ),
    ).toEqual([
      { requested: "high", actual: "high", pending: false },
      { requested: null, actual: null, pending: true },
    ]);
  });

  test("keeps at most the limit of pairs for a run", () => {
    const launches = Array.from({ length: MAX_LAUNCH_EFFORTS + 1 }, (_, i) =>
      withEfforts(null, [`effort-${i}`]),
    );

    expect(effortsOfLaunches(launches, false)).toHaveLength(MAX_LAUNCH_EFFORTS);
  });
});
