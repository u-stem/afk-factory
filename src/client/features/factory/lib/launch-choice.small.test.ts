import { describe, expect, test } from "bun:test";

import {
  adoptsLoaded,
  applyChanges,
  BASE_NOTE,
  choiceChanges,
  EFFORT_CHOICES,
  EFFORT_LINE,
  EFFORT_OPTIONS,
  type LaunchChoices,
  launchChoicesOf,
  MODEL_CHOICES,
  MODEL_ROWS,
  modelOptions,
  recentEffortsNote,
  selectName,
  selectValue,
  shownRows,
  showsStaleEfforts,
  UNSET_VALUE,
} from "@/client/features/factory/lib/launch-choice";
import {
  AGENT_EFFORTS,
  AGENT_MODEL_ALIASES,
} from "@/server/domain/agent-model";

const NOTHING: LaunchChoices = {
  agentModel: null,
  planModel: null,
  reviewModel: null,
  textModel: null,
  readinessModel: null,
  agentEffort: null,
};

const BASE = MODEL_ROWS[0];
const REVIEW = MODEL_ROWS[2];
const READINESS = MODEL_ROWS[4];

describe("the choices of the screen", () => {
  test("list the models of the server in its order", () => {
    expect(MODEL_CHOICES.map((choice) => choice.value)).toEqual([
      ...AGENT_MODEL_ALIASES,
    ]);
  });

  test("list the efforts of the server in its order", () => {
    expect(EFFORT_CHOICES.map((choice) => choice.value)).toEqual([
      ...AGENT_EFFORTS,
    ]);
  });

  test("name the models as the product does", () => {
    expect(MODEL_CHOICES.map((choice) => choice.label)).toEqual([
      "Fable",
      "Opus",
      "Sonnet",
      "Haiku",
    ]);
  });

  test("name the efforts as Claude Code does", () => {
    expect(EFFORT_CHOICES.map((choice) => choice.label)).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
  });
});

describe("MODEL_ROWS", () => {
  test("lists the base first and the four works after it", () => {
    expect(MODEL_ROWS.map((row) => row.label)).toEqual([
      "基本",
      "要件と設計",
      "レビュー",
      "PR の本文と回答",
      "不足を確かめる",
    ]);
  });

  test("gives only the base no override", () => {
    expect(MODEL_ROWS.map((row) => row.override)).toEqual([
      false,
      true,
      true,
      true,
      true,
    ]);
  });

  test("saves each row in its own setting", () => {
    expect(MODEL_ROWS.map((row) => row.key)).toEqual([
      "agentModel",
      "planModel",
      "reviewModel",
      "textModel",
      "readinessModel",
    ]);
  });
});

describe("modelOptions", () => {
  test("starts the base with 指定しない", () => {
    expect(modelOptions(false)[0]).toEqual({
      value: UNSET_VALUE,
      label: "指定しない",
    });
  });

  test("starts an override with 基本と同じ", () => {
    expect(modelOptions(true)[0]).toEqual({
      value: UNSET_VALUE,
      label: "基本と同じ",
    });
  });

  test("follows the unset option with the models", () => {
    expect(
      modelOptions(true)
        .slice(1)
        .map((option) => option.value),
    ).toEqual([...AGENT_MODEL_ALIASES]);
  });
});

describe("EFFORT_OPTIONS", () => {
  test("starts with 指定しない", () => {
    expect(EFFORT_OPTIONS[0]).toEqual({
      value: UNSET_VALUE,
      label: "指定しない",
    });
  });

  test("follows it with the efforts", () => {
    expect(EFFORT_OPTIONS.slice(1).map((option) => option.value)).toEqual([
      ...AGENT_EFFORTS,
    ]);
  });
});

describe("selectName", () => {
  test("names the model of the base", () => {
    expect(selectName(BASE)).toBe("基本のモデル");
  });

  test("names the model of a work", () => {
    expect(selectName(REVIEW)).toBe("レビューのモデル");
  });

  test("names the effort for every work", () => {
    expect(selectName(EFFORT_LINE)).toBe("すべての作業の effort");
  });

  test("saves the effort in its own setting", () => {
    expect(EFFORT_LINE.key).toBe("agentEffort");
  });

  test("names the model of the check before registering with the launch", () => {
    expect(selectName(READINESS)).toBe("不足を確かめる起動のモデル");
  });
});

describe("selectValue", () => {
  test("is the unset word for a setting that is not chosen", () => {
    expect(selectValue(NOTHING, "planModel")).toBe(UNSET_VALUE);
  });

  test("is the alias for a chosen model", () => {
    expect(selectValue({ ...NOTHING, agentModel: "opus" }, "agentModel")).toBe(
      "opus",
    );
  });

  test("is the word for a chosen effort", () => {
    expect(
      selectValue({ ...NOTHING, agentEffort: "high" }, "agentEffort"),
    ).toBe("high");
  });
});

describe("shownRows", () => {
  test("shows only the base while the base model is not chosen", () => {
    expect(shownRows(NOTHING).map((row) => row.label)).toEqual(["基本"]);
  });

  test("shows the four works after the base once the base model is chosen", () => {
    expect(
      shownRows({ ...NOTHING, agentModel: "opus" }).map((row) => row.label),
    ).toEqual([
      "基本",
      "要件と設計",
      "レビュー",
      "PR の本文と回答",
      "不足を確かめる",
    ]);
  });

  test("does not look at the effort", () => {
    expect(shownRows({ ...NOTHING, agentEffort: "high" })).toHaveLength(1);
  });
});

describe("BASE_NOTE", () => {
  test("says what the base covers", () => {
    expect(BASE_NOTE).toBe(
      "基本は、実装、直し、調査と、ここで選んでいない作業に使います。",
    );
  });
});

describe("choiceChanges", () => {
  test("changes only the chosen setting", () => {
    expect(choiceChanges("agentModel", "opus")).toEqual({
      agentModel: "opus",
    });
  });

  test("sends null for the unset word", () => {
    expect(choiceChanges("agentEffort", "unset")).toEqual({
      agentEffort: null,
    });
  });

  test("changes the effort alone", () => {
    expect(choiceChanges("agentEffort", "max")).toEqual({
      agentEffort: "max",
    });
  });

  test("changes an override alone", () => {
    expect(choiceChanges("textModel", "haiku")).toEqual({
      textModel: "haiku",
    });
  });

  test("sends null for every override together with the unset base model", () => {
    expect(choiceChanges("agentModel", "unset")).toEqual({
      agentModel: null,
      planModel: null,
      reviewModel: null,
      textModel: null,
      readinessModel: null,
    });
  });

  test("leaves the effort out when the base model is unset", () => {
    expect(choiceChanges("agentModel", "unset")).not.toHaveProperty(
      "agentEffort",
    );
  });

  test("changes the base alone when it is moved to another model", () => {
    expect(choiceChanges("agentModel", "haiku")).toEqual({
      agentModel: "haiku",
    });
  });

  test("is undefined for a word that is not a model", () => {
    expect(choiceChanges("agentModel", "high")).toBeUndefined();
  });

  test("is undefined for a word that is not an effort", () => {
    expect(choiceChanges("agentEffort", "opus")).toBeUndefined();
  });
});

describe("recentEffortsNote", () => {
  const RECENT = [
    { model: "claude-opus-5-6", effort: "medium" },
    { model: "claude-sonnet-5-6", effort: "high" },
  ];

  test("lists the effort of each model while no effort is chosen", () => {
    expect(recentEffortsNote(NOTHING, RECENT)).toBe(
      "最近の実行で使われた effort: claude-opus-5-6 は medium、claude-sonnet-5-6 は high",
    );
  });

  test("is not shown while an effort is chosen", () => {
    expect(
      recentEffortsNote({ ...NOTHING, agentEffort: "high" }, RECENT),
    ).toBeUndefined();
  });

  test.each([
    ["there is no record", []],
    ["the efforts could not be read", null],
  ])("is not shown when %s", (_case, recent) => {
    expect(recentEffortsNote(NOTHING, recent)).toBeUndefined();
  });
});

describe("showsStaleEfforts", () => {
  const RECENT = [{ model: "claude-opus-5-6", effort: "medium" }];

  test("is true when the last efforts stand in for a failed read", () => {
    expect(showsStaleEfforts({ value: RECENT, stale: true })).toBe(true);
  });

  test("is false once the efforts are read again", () => {
    expect(showsStaleEfforts({ value: RECENT, stale: false })).toBe(false);
  });

  test.each([
    ["the last read had no record", { value: [], stale: true }],
    ["nothing has been read yet", { value: null, stale: false }],
  ])("is false when %s", (_case, loaded) => {
    expect(showsStaleEfforts(loaded)).toBe(false);
  });
});

describe("adoptsLoaded", () => {
  const OPUS: LaunchChoices = { ...NOTHING, agentModel: "opus" };

  test("adopts a loader value that changed while nothing is being saved", () => {
    expect(adoptsLoaded(NOTHING, OPUS, 0)).toBe(true);
  });

  test("does not adopt a changed loader value while a save is in flight", () => {
    expect(adoptsLoaded(NOTHING, OPUS, 1)).toBe(false);
  });

  test("does not adopt a loader value that did not change", () => {
    expect(adoptsLoaded(OPUS, { ...OPUS }, 0)).toBe(false);
  });
});

describe("applyChanges", () => {
  test("puts the changes over the choices", () => {
    expect(
      applyChanges({ ...NOTHING, agentModel: "opus" }, { agentModel: null }),
    ).toEqual(NOTHING);
  });
});

describe("launchChoicesOf", () => {
  test("keeps the six choices and nothing else of the settings", () => {
    const settings = { ...NOTHING, agentModel: "opus", autoRun: true } as const;

    expect(launchChoicesOf(settings)).toEqual({
      ...NOTHING,
      agentModel: "opus",
    });
  });
});
