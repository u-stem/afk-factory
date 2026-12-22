import { describe, expect, test } from "bun:test";

import {
  combinesGates as serverCombinesGates,
  defaultPatternOf as serverDefaultPatternOf,
  documentsOf as serverDocumentsOf,
  FLOW_PATTERNS as SERVER_FLOW_PATTERNS,
  isFlowPattern as serverIsFlowPattern,
  patternChoicesOf as serverPatternChoicesOf,
  patternOf as serverPatternOf,
  STAGE_PARTS as SERVER_STAGE_PARTS,
} from "@/server/domain/flow-pattern";
import {
  flowOf,
  WORK_ITEM_KINDS as SERVER_WORK_ITEM_KINDS,
} from "@/server/domain/work-item";
import type { WorkItemKind } from "@/shared/api-types";
import {
  combinesGates,
  defaultPatternOf,
  type DocumentChoice,
  documentChoiceOf,
  documentsOf,
  FLOW_PATTERN_AFTER_RUN,
  FLOW_PATTERN_GATES,
  FLOW_PATTERN_STAGES,
  type FlowPattern,
  isFlowPattern,
  patternChoicesOf,
  patternForChoice,
  patternOf,
  STAGE_PARTS,
} from "@/shared/flow-pattern";
import { GATE_DOCUMENT_NAMES } from "@/shared/gate-document-text";

describe("combinesGates", () => {
  test.each(["human", "factory", null] as const)(
    "answers as the server does for the chooser %s",
    (chooser) => {
      const patterns = Object.keys(FLOW_PATTERN_STAGES).filter(isFlowPattern);

      expect(
        patterns.map((pattern) => combinesGates(pattern, chooser)),
      ).toEqual(
        patterns.map((pattern) => serverCombinesGates(pattern, chooser)),
      );
    },
  );
});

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

describe("FLOW_PATTERN_AFTER_RUN", () => {
  test("has the steps after the run for the patterns of the implementation flow only", () => {
    const implementationPatterns = new Set(
      SERVER_WORK_ITEM_KINDS.filter(
        (kind) => flowOf(kind) === "implementation",
      ).flatMap((kind) => serverPatternChoicesOf(kind)),
    );
    const withSteps = Object.entries(FLOW_PATTERN_AFTER_RUN)
      .filter(([, steps]) => steps.length > 0)
      .map(([pattern]) => pattern);

    expect(new Set(withSteps)).toEqual(implementationPatterns);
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

describe("documentsOf", () => {
  test.each(Object.keys(FLOW_PATTERN_STAGES).filter(isFlowPattern))(
    "gives the pattern %s the same documents as the server",
    (pattern) => {
      expect(documentsOf(pattern)).toEqual(serverDocumentsOf(pattern));
    },
  );
});

describe("documentChoiceOf", () => {
  test.each<[FlowPattern, DocumentChoice]>([
    ["implementation", { requirements: false, design: false }],
    ["requirements_first", { requirements: true, design: false }],
    ["design_first", { requirements: false, design: true }],
    ["requirements_design_first", { requirements: true, design: true }],
  ])("gives the pattern %s the choice %p", (pattern, choice) => {
    expect(documentChoiceOf(pattern)).toEqual(choice);
  });
});

// 「流れ」のチェックボックスの組み合わせを、すべて作る。
const COMBINATIONS: readonly DocumentChoice[] = Array.from(
  { length: 2 ** GATE_DOCUMENT_NAMES.length },
  (_, bits) => ({
    requirements: (bits & 1) !== 0,
    design: (bits & 2) !== 0,
  }),
);

describe("patternForChoice", () => {
  test.each(
    SERVER_WORK_ITEM_KINDS.filter((kind) => patternChoicesOf(kind).length > 1),
  )(
    "answers a pattern for every combination of the boxes of the kind %s",
    (kind) => {
      expect(
        COMBINATIONS.filter(
          (choice) => patternForChoice(kind, choice) === undefined,
        ),
      ).toEqual([]);
    },
  );

  // 選べるパターンが、組み合わせに1対1で結べなくなったら(書く文書が同じパターンや、チェックボックスで言い表せないパターンを足したとき)、
  // 画面が黙ってパターンを隠さないよう、ここで落とす。
  test.each(
    SERVER_WORK_ITEM_KINDS.filter(
      (kind) => patternChoicesOf(kind).length > 1,
    ).flatMap((kind) =>
      patternChoicesOf(kind).map(
        (pattern): [string, WorkItemKind, FlowPattern] => [
          `${kind}/${pattern}`,
          kind,
          pattern,
        ],
      ),
    ),
  )(
    "reaches the selectable pattern %s by exactly one combination",
    (_name, kind, pattern) => {
      expect(
        COMBINATIONS.filter(
          (choice) => patternForChoice(kind, choice) === pattern,
        ),
      ).toHaveLength(1);
    },
  );

  test("reaches the pattern that writes the documents of the combination", () => {
    expect(
      patternForChoice("feature", { requirements: true, design: true }),
    ).toBe("requirements_design_first");
  });

  test("answers nothing for a kind that has one pattern and the boxes it does not match", () => {
    expect(
      patternForChoice("setup", { requirements: true, design: false }),
    ).toBeUndefined();
  });

  test("answers the only pattern of a kind for the combination that writes nothing", () => {
    expect(
      patternForChoice("setup", { requirements: false, design: false }),
    ).toBe("setup");
  });
});
