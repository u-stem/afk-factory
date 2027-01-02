import { describe, expect, test } from "bun:test";

import type { AgentModelAlias } from "@/server/domain/agent-model";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import {
  choosesCodex,
  launchChoiceOf,
  type LaunchPurpose,
} from "@/server/domain/launch-purpose";

const PURPOSES: readonly LaunchPurpose[] = [
  "build",
  "plan",
  "review",
  "text",
  "readiness",
];

describe("choosesCodex", () => {
  test.each([
    ["a codex model for one purpose", "gpt-6-luna", true],
    ["claude models alone", "haiku", false],
    ["no model for the purpose", null, false],
  ] as const)("answers for %s", (_, reviewModel, expected) => {
    const settings = { ...DEFAULT_FACTORY_SETTINGS, reviewModel };

    expect(choosesCodex(settings)).toBe(expected);
  });
});

describe("launchChoiceOf", () => {
  test.each(PURPOSES)(
    "returns nothing for %s when no choice is made",
    (purpose) => {
      expect(launchChoiceOf(DEFAULT_FACTORY_SETTINGS, purpose)).toEqual({
        model: null,
        effort: null,
      });
    },
  );

  test.each(PURPOSES)("returns the base choice for %s", (purpose) => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentModel: "opus",
      agentEffort: "high",
    } as const;

    expect(launchChoiceOf(settings, purpose)).toEqual({
      model: "opus",
      effort: "high",
    });
  });

  test.each<[LaunchPurpose, AgentModelAlias]>([
    ["plan", "haiku"],
    ["review", "sonnet"],
    ["text", "fable"],
    ["readiness", "haiku"],
  ])("returns the override of the model for %s", (purpose, model) => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentModel: "opus",
      planModel: "haiku",
      reviewModel: "sonnet",
      textModel: "fable",
      readinessModel: "haiku",
    } as const;

    expect(launchChoiceOf(settings, purpose).model).toBe(model);
  });

  test("gives the effort of the review to the review alone", () => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentEffort: "low",
      reviewEffort: "xhigh",
    } as const;

    expect(
      PURPOSES.map((purpose) => launchChoiceOf(settings, purpose).effort),
    ).toEqual(["low", "low", "xhigh", "low", "low"]);
  });

  // モデルと違い、基本を決めなくても選べる。レビューの起動は、ほかの目的の起動とセッションを分けるので、続けた起動の間で値が変わらないため。
  test("gives the effort of the review when the base has none", () => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      reviewEffort: "xhigh",
    } as const;

    expect([
      launchChoiceOf(settings, "review").effort,
      launchChoiceOf(settings, "build").effort,
    ]).toEqual(["xhigh", null]);
  });

  test("keeps the base model for build whatever the overrides are", () => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentModel: "opus",
      planModel: "haiku",
      reviewModel: "haiku",
      textModel: "haiku",
      readinessModel: "haiku",
    } as const;

    expect(launchChoiceOf(settings, "build").model).toBe("opus");
  });

  test("takes the model from the override and the effort from the base", () => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentModel: "opus",
      agentEffort: "high",
      reviewModel: "haiku",
    } as const;

    expect(launchChoiceOf(settings, "review")).toEqual({
      model: "haiku",
      effort: "high",
    });
  });
});
