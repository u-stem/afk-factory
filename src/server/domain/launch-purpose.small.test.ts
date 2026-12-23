import { describe, expect, test } from "bun:test";

import type { AgentModelAlias } from "@/server/domain/agent-model";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import {
  launchChoiceOf,
  type LaunchPurpose,
} from "@/server/domain/launch-purpose";

const PURPOSES: readonly LaunchPurpose[] = [
  "build",
  "plan",
  "review",
  "text",
  "readiness",
  "assistant",
];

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

  test.each(PURPOSES)("passes the one effort to %s", (purpose) => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentEffort: "high",
      reviewModel: "haiku",
    } as const;

    expect(launchChoiceOf(settings, purpose).effort).toBe("high");
  });

  test.each<LaunchPurpose>(["build", "assistant"])(
    "keeps the base model for %s whatever the overrides are",
    (purpose) => {
      const settings = {
        ...DEFAULT_FACTORY_SETTINGS,
        agentModel: "opus",
        planModel: "haiku",
        reviewModel: "haiku",
        textModel: "haiku",
        readinessModel: "haiku",
      } as const;

      expect(launchChoiceOf(settings, purpose).model).toBe("opus");
    },
  );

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
