import { describe, expect, test } from "bun:test";

import {
  defaultPatternOf as serverDefaultPatternOf,
  FLOW_PATTERNS as SERVER_FLOW_PATTERNS,
  isFlowPattern as serverIsFlowPattern,
  patternChoicesOf as serverPatternChoicesOf,
  patternOf as serverPatternOf,
  STAGE_PARTS as SERVER_STAGE_PARTS,
} from "@/server/domain/flow-pattern";
import { WORK_ITEM_KINDS as SERVER_WORK_ITEM_KINDS } from "@/server/domain/work-item";
import {
  defaultPatternOf,
  FLOW_PATTERN_GATES,
  FLOW_PATTERN_STAGES,
  isFlowPattern,
  patternChoicesOf,
  patternOf,
  STAGE_PARTS,
} from "@/shared/flow-pattern";

describe("STAGE_PARTS", () => {
  test("is the same as the stage parts of the server", () => {
    expect(STAGE_PARTS).toEqual(SERVER_STAGE_PARTS);
  });
});

describe("FLOW_PATTERN_STAGES", () => {
  test("is the same as the stages of the patterns of the server", () => {
    const shared: Readonly<Record<string, readonly string[]>> =
      FLOW_PATTERN_STAGES;
    const server: Readonly<Record<string, readonly string[]>> =
      Object.fromEntries(
        Object.entries(SERVER_FLOW_PATTERNS).map(([pattern, definition]) => [
          pattern,
          definition.stages,
        ]),
      );

    expect(shared).toEqual(server);
  });
});

describe("FLOW_PATTERN_GATES", () => {
  test("is the same as the parts that the gates of the server follow", () => {
    const shared: Readonly<Record<string, readonly string[]>> =
      FLOW_PATTERN_GATES;
    const server: Readonly<Record<string, readonly string[]>> =
      Object.fromEntries(
        Object.entries(SERVER_FLOW_PATTERNS).map(([pattern, definition]) => [
          pattern,
          definition.gates.map((gate) => gate.after),
        ]),
      );

    expect(shared).toEqual(server);
  });

  test.each(Object.entries(FLOW_PATTERN_GATES))(
    "follows only parts that the stages of the pattern %s have",
    (pattern, gated) => {
      const stages: Readonly<Record<string, readonly string[]>> =
        FLOW_PATTERN_STAGES;
      const parts = stages[pattern] ?? [];

      expect(gated.filter((part) => !parts.includes(part))).toEqual([]);
    },
  );
});

describe("defaultPatternOf", () => {
  test.each(SERVER_WORK_ITEM_KINDS)(
    "gives the kind %s the same pattern as the server",
    (kind) => {
      expect(defaultPatternOf(kind)).toBe(serverDefaultPatternOf(kind));
    },
  );
});

describe("patternChoicesOf", () => {
  test.each(SERVER_WORK_ITEM_KINDS)(
    "gives the kind %s the same choices as the server",
    (kind) => {
      expect(patternChoicesOf(kind)).toEqual(serverPatternChoicesOf(kind));
    },
  );
});

describe("patternOf", () => {
  test.each(SERVER_WORK_ITEM_KINDS)(
    "gives an item of the kind %s without a chosen pattern the same pattern as the server",
    (kind) => {
      expect(patternOf({ kind, pattern: null })).toBe(
        serverPatternOf({ kind }),
      );
    },
  );

  test("gives an item the pattern that a person chose", () => {
    expect(patternOf({ kind: "feature", pattern: "design_first" })).toBe(
      "design_first",
    );
  });
});

describe("isFlowPattern", () => {
  test.each(["implementation", "design_first", "setup", "toString", ""])(
    "answers like the server for %p",
    (value) => {
      expect(isFlowPattern(value)).toBe(serverIsFlowPattern(value));
    },
  );
});
