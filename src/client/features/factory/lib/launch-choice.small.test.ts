import { describe, expect, test } from "bun:test";

import {
  adoptsLoaded,
  applyChanges,
  baseNoteOf,
  choiceChanges,
  EFFORT_CHOICES,
  EFFORT_ROWS,
  effortOptions,
  type LaunchChoices,
  launchChoicesOf,
  MODEL_CHOICES,
  MODEL_ROWS,
  modelNoteOf,
  modelOptions,
  selectName,
  selectValue,
  shownRows,
  UNSET_VALUE,
} from "@/client/features/factory/lib/launch-choice";
import {
  AGENT_EFFORTS,
  AGENT_MODEL_ALIASES,
} from "@/server/domain/agent-model";
import { CODEX_MODELS } from "@/server/domain/codex-model";

const NOTHING: LaunchChoices = {
  agentModel: null,
  planModel: null,
  reviewModel: null,
  textModel: null,
  readinessModel: null,
  agentEffort: null,
  reviewEffort: null,
};

const BASE = MODEL_ROWS[0];
const REVIEW = MODEL_ROWS[2];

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
      "進め方の判断",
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
  const TEXT = MODEL_ROWS[3];
  const valuesOf = (
    row: Parameters<typeof modelOptions>[0],
    base: LaunchChoices["agentModel"],
  ) =>
    modelOptions(row, base)
      .slice(1)
      .map(({ value }) => value);

  test("starts the base with 指定しない", () => {
    expect(modelOptions(BASE, null)[0]).toEqual({
      value: UNSET_VALUE,
      label: "指定しない",
    });
  });

  test("starts an override with 基本と同じ", () => {
    expect(modelOptions(REVIEW, "opus")[0]).toEqual({
      value: UNSET_VALUE,
      label: "基本と同じ",
    });
  });

  test.each(MODEL_ROWS.filter((row) => row.key !== "textModel"))(
    "offers every model that the server accepts for $label",
    (row) => {
      expect(valuesOf(row, "opus")).toEqual([
        ...AGENT_MODEL_ALIASES,
        ...CODEX_MODELS,
      ]);
    },
  );

  // 実装のセッションを続ける起動で、セッションは、始めた CLI でしか続けられない。
  test.each([
    ["claude", "opus", AGENT_MODEL_ALIASES],
    ["codex", "gpt-6.2-sol", CODEX_MODELS],
  ] as const)(
    "offers only the models of %s for the text when it runs the base",
    (_cli, base, models) => {
      expect(valuesOf(TEXT, base)).toEqual([...models]);
    },
  );

  test("names the models of codex with their version", () => {
    expect(
      modelOptions(REVIEW, "opus")
        .slice(1 + AGENT_MODEL_ALIASES.length)
        .map(({ label }) => label),
    ).toEqual(["GPT-6.3 Astra", "GPT-6.2 Sol", "GPT-6 Luna"]);
  });
});

describe("modelNoteOf", () => {
  const CHOICES = { ...NOTHING, agentModel: "opus" } as const;
  const RUNS = "Codex で動かします。";
  const READS = "PR のレビューは、コードを動かさずに読むだけになります。";
  const LOGIN =
    "Codex のログインを確認できるまで、新しい作業は始まりません。状態は、このページの「アカウント」に出ます。";

  test.each([
    ["the review", "reviewModel", `${RUNS}${READS}`],
    ["the plan", "planModel", RUNS],
    ["the judgement", "readinessModel", RUNS],
  ] as const)("explains codex for %s", (_work, key, note) => {
    expect(modelNoteOf({ ...CHOICES, [key]: "gpt-6-luna" }, key, false)).toBe(
      note,
    );
  });

  test("adds nothing to a model of claude", () => {
    expect(
      modelNoteOf({ ...CHOICES, reviewModel: "haiku" }, "reviewModel", false),
    ).toBeUndefined();
  });

  test("tells that the review only reads when it follows a base of codex", () => {
    expect(
      modelNoteOf(
        { ...NOTHING, agentModel: "gpt-6.2-sol" },
        "reviewModel",
        false,
      ),
    ).toBe(READS);
  });

  test.each([
    ["the first row with codex", "planModel", `${RUNS}${LOGIN}`],
    ["no later row", "reviewModel", `${RUNS}${READS}`],
  ] as const)("asks for the login at %s", (_row, key, note) => {
    expect(
      modelNoteOf(
        {
          ...CHOICES,
          planModel: "gpt-6.2-sol",
          reviewModel: "gpt-6-luna",
        },
        key,
        true,
      ),
    ).toBe(note);
  });
});

describe("effortOptions", () => {
  test.each([
    [false, "指定しない"],
    [true, "基本と同じ"],
  ])("starts with the unset word (override: %s)", (override, label) => {
    expect(effortOptions(override)[0]).toEqual({ value: UNSET_VALUE, label });
  });

  test("follows it with the efforts", () => {
    expect(
      effortOptions(true)
        .slice(1)
        .map((option) => option.value),
    ).toEqual([...AGENT_EFFORTS]);
  });
});

describe("selectName", () => {
  test("names the model of the base", () => {
    expect(selectName(BASE)).toBe("基本のモデル");
  });

  test("names the model of a work", () => {
    expect(selectName(REVIEW)).toBe("レビューのモデル");
  });

  test("names the effort of the base and of the review", () => {
    expect(EFFORT_ROWS.map(selectName)).toEqual([
      "基本の effort",
      "レビューの effort",
    ]);
  });

  test("saves each effort in its own setting", () => {
    expect(EFFORT_ROWS.map(({ key }) => key)).toEqual([
      "agentEffort",
      "reviewEffort",
    ]);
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
      "進め方の判断",
    ]);
  });

  test("does not look at the effort", () => {
    expect(shownRows({ ...NOTHING, agentEffort: "high" })).toHaveLength(1);
  });
});

describe("baseNoteOf", () => {
  const BASE_USE =
    "基本は、実装、直し、調査と、ここで選んでいない作業に使います。";

  test("says nothing when no base model is chosen", () => {
    expect(baseNoteOf(NOTHING, false)).toBeUndefined();
  });

  test.each([
    ["opus", BASE_USE],
    [
      "gpt-6.2-sol",
      `${BASE_USE}Codex で動かします。初期設定と、Docker を使う作業は、まだできません。コマンドの囲いを求めない設定か、skill などの拡張があるリポジトリの作業も、同じです。`,
    ],
  ] as const)("tells what the base is for (%s)", (agentModel, note) => {
    expect(baseNoteOf({ ...NOTHING, agentModel }, false)).toBe(note);
  });
});

describe("choiceChanges", () => {
  const CHOSEN = { ...NOTHING, agentModel: "opus" } as const;

  test("takes a codex model for the review", () => {
    expect(choiceChanges(CHOSEN, "reviewModel", "gpt-6-luna")).toEqual({
      reviewModel: "gpt-6-luna",
    });
  });

  test("takes no model of codex for the text beside a base of claude", () => {
    expect(choiceChanges(CHOSEN, "textModel", "gpt-6-luna")).toBeUndefined();
  });

  test.each([
    ["gives up", "gpt-6.2-sol", { agentModel: "gpt-6.2-sol", textModel: null }],
    ["keeps", "haiku", { agentModel: "haiku" }],
  ] as const)(
    "%s the model of the text when the base moves to %s",
    (_case, base, changes) => {
      expect(
        choiceChanges({ ...CHOSEN, textModel: "sonnet" }, "agentModel", base),
      ).toEqual(changes);
    },
  );

  test("changes only the chosen setting", () => {
    expect(choiceChanges(CHOSEN, "agentModel", "opus")).toEqual({
      agentModel: "opus",
    });
  });

  test("sends null for the unset word", () => {
    expect(choiceChanges(CHOSEN, "agentEffort", "unset")).toEqual({
      agentEffort: null,
    });
  });

  test("changes the effort alone", () => {
    expect(choiceChanges(CHOSEN, "agentEffort", "max")).toEqual({
      agentEffort: "max",
    });
  });

  // 基本のモデルと違い、基本の effort を空にしても、レビューの値は残せる。
  test("keeps the effort of the review when the base is unset", () => {
    expect(choiceChanges(CHOSEN, "agentEffort", "unset")).not.toHaveProperty(
      "reviewEffort",
    );
  });

  test("changes the effort of the review alone", () => {
    expect(choiceChanges(CHOSEN, "reviewEffort", "xhigh")).toEqual({
      reviewEffort: "xhigh",
    });
  });

  test("changes an override alone", () => {
    expect(choiceChanges(CHOSEN, "textModel", "haiku")).toEqual({
      textModel: "haiku",
    });
  });

  test("sends null for every override together with the unset base model", () => {
    expect(choiceChanges(CHOSEN, "agentModel", "unset")).toEqual({
      agentModel: null,
      planModel: null,
      reviewModel: null,
      textModel: null,
      readinessModel: null,
    });
  });

  test("leaves the effort out when the base model is unset", () => {
    expect(choiceChanges(CHOSEN, "agentModel", "unset")).not.toHaveProperty(
      "agentEffort",
    );
  });

  test("changes the base alone when it is moved to another model", () => {
    expect(choiceChanges(CHOSEN, "agentModel", "haiku")).toEqual({
      agentModel: "haiku",
    });
  });

  test("is undefined for a word that is not a model", () => {
    expect(choiceChanges(CHOSEN, "agentModel", "high")).toBeUndefined();
  });

  test("is undefined for a word that is not an effort", () => {
    expect(choiceChanges(CHOSEN, "agentEffort", "opus")).toBeUndefined();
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
