import { describe, expect, test } from "bun:test";

import {
  AGENT_EFFORTS,
  AGENT_MODEL_ALIASES,
  type AgentModelAlias,
  isAgentEffort,
  isAgentModelAlias,
  isModelOfAlias,
} from "@/server/domain/agent-model";

describe("isAgentModelAlias", () => {
  test.each(AGENT_MODEL_ALIASES)("accepts %s", (alias) => {
    expect(isAgentModelAlias(alias)).toBe(true);
  });

  test("rejects a full name", () => {
    expect(isAgentModelAlias("claude-sonnet-5-5")).toBe(false);
  });
});

describe("isAgentEffort", () => {
  test.each(AGENT_EFFORTS)("accepts %s", (effort) => {
    expect(isAgentEffort(effort)).toBe(true);
  });

  test("rejects an unknown word", () => {
    expect(isAgentEffort("ultra")).toBe(false);
  });
});

describe("isModelOfAlias", () => {
  test.each<[string, AgentModelAlias, boolean]>([
    ["claude-haiku-5-5", "haiku", true],
    ["claude-3-5-haiku-20241022", "haiku", true],
    ["claude-sonnet-5-5", "sonnet", true],
    ["claude-opus-4-1", "opus", true],
    ["claude-fable-1", "fable", true],
    ["claude-haiku", "haiku", true],
    ["claude-sonnet-5-5", "haiku", false],
    ["claude-haiku-5-5", "sonnet", false],
    ["haiku", "haiku", false],
    ["claude-haikufoo-1", "haiku", false],
  ])("compares %s with %s", (name, alias, expected) => {
    expect(isModelOfAlias(name, alias)).toBe(expected);
  });
});
