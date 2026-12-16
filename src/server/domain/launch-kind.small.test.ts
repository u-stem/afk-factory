import { describe, expect, test } from "bun:test";

import type { AgentEffort, AgentModelAlias } from "@/server/domain/agent-model";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { launchChoiceOf, type LaunchKind } from "@/server/domain/launch-kind";

const KINDS: readonly LaunchKind[] = ["work", "read", "answer", "readiness"];

describe("launchChoiceOf", () => {
  test.each(KINDS)("returns nothing for %s when no choice is made", (kind) => {
    expect(launchChoiceOf(DEFAULT_FACTORY_SETTINGS, kind)).toEqual({
      model: null,
      effort: null,
    });
  });

  test.each(KINDS)("returns the base choice for %s", (kind) => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentModel: "opus",
      agentEffort: "high",
    } as const;

    expect(launchChoiceOf(settings, kind)).toEqual({
      model: "opus",
      effort: "high",
    });
  });

  test.each<[LaunchKind, AgentModelAlias]>([
    ["read", "haiku"],
    ["answer", "sonnet"],
    ["readiness", "fable"],
  ])("returns the override of the model for %s", (kind, model) => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentModel: "opus",
      readModel: "haiku",
      answerModel: "sonnet",
      readinessModel: "fable",
    } as const;

    expect(launchChoiceOf(settings, kind).model).toBe(model);
  });

  test.each<[LaunchKind, AgentEffort]>([
    ["read", "low"],
    ["answer", "medium"],
    ["readiness", "max"],
  ])("returns the override of the effort for %s", (kind, effort) => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentEffort: "high",
      readEffort: "low",
      answerEffort: "medium",
      readinessEffort: "max",
    } as const;

    expect(launchChoiceOf(settings, kind).effort).toBe(effort);
  });

  test("keeps the base model for work whatever the overrides are", () => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentModel: "opus",
      readModel: "haiku",
      answerModel: "haiku",
      readinessModel: "haiku",
    } as const;

    expect(launchChoiceOf(settings, "work").model).toBe("opus");
  });

  test("takes the model and the effort separately", () => {
    const settings = {
      ...DEFAULT_FACTORY_SETTINGS,
      agentModel: "opus",
      agentEffort: "high",
      readEffort: "low",
    } as const;

    expect(launchChoiceOf(settings, "read")).toEqual({
      model: "opus",
      effort: "low",
    });
  });
});
