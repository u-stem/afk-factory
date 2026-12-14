import { describe, expect, test } from "bun:test";

import {
  defaultPatternOf as serverDefaultPatternOf,
  FLOW_PATTERNS as SERVER_FLOW_PATTERNS,
  STAGE_PARTS as SERVER_STAGE_PARTS,
} from "@/server/domain/flow-pattern";
import { WORK_ITEM_KINDS as SERVER_WORK_ITEM_KINDS } from "@/server/domain/work-item";
import {
  defaultPatternOf,
  FLOW_PATTERN_STAGES,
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

describe("defaultPatternOf", () => {
  test.each(SERVER_WORK_ITEM_KINDS)(
    "gives the kind %s the same pattern as the server",
    (kind) => {
      expect(defaultPatternOf(kind)).toBe(serverDefaultPatternOf(kind));
    },
  );
});
