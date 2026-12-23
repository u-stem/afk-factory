import { describe, expect, test } from "bun:test";

import { ADDABLE_KINDS as SERVER_ADDABLE_KINDS } from "@/server/domain/work-item";
import type { FlowPattern } from "@/shared/flow-pattern";
import {
  ADDABLE_KINDS,
  ATTRIBUTE_LABELS,
  FIELD_LABELS,
  FLOW_FIELD_LABEL,
  isWorkItemKind,
  KIND_LABELS,
  PRE_IMPLEMENTATION_LABELS,
  preImplementationText,
  STATUS_LABELS,
  WORK_ITEM_KINDS,
} from "@/shared/work-item-labels";

describe("isWorkItemKind", () => {
  test.each(["feature", "bug", "chore", "setup", "investigation", "review"])(
    "accepts a kind (%s)",
    (value) => {
      expect(isWorkItemKind(value)).toBe(true);
    },
  );

  test.each([
    ["unknown value", "task"],
    ["inherited property", "toString"],
  ])("rejects other values (%s)", (_case, value) => {
    expect(isWorkItemKind(value)).toBe(false);
  });
});

describe("KIND_LABELS", () => {
  test("calls the setup kind 初期設定", () => {
    expect(KIND_LABELS.setup).toBe("初期設定");
  });

  test("calls the investigation kind 調査", () => {
    expect(KIND_LABELS.investigation).toBe("調査");
  });
});

describe("STATUS_LABELS", () => {
  test("calls the todo status 着手待ち", () => {
    expect(STATUS_LABELS.todo).toBe("着手待ち");
  });

  test("calls the awaiting input status 入力待ち", () => {
    expect(STATUS_LABELS.awaiting_input).toBe("入力待ち");
  });
});

describe("WORK_ITEM_KINDS", () => {
  test("lists the kinds with feature first", () => {
    expect(WORK_ITEM_KINDS).toEqual([
      "feature",
      "bug",
      "chore",
      "setup",
      "investigation",
      "review",
    ]);
  });
});

describe("ADDABLE_KINDS", () => {
  test("lists the kinds without the review", () => {
    expect(ADDABLE_KINDS).toEqual([
      "feature",
      "bug",
      "chore",
      "setup",
      "investigation",
    ]);
  });

  // 画面と `afkctl` は、サーバーの値を import できない(層の向き)。値が食い違えば、ここで見つける。
  test("is the same as the kinds that the server accepts", () => {
    expect(ADDABLE_KINDS).toEqual([...SERVER_ADDABLE_KINDS]);
  });
});

describe("preImplementationText", () => {
  test.each<[FlowPattern, string]>([
    ["implementation", "なし"],
    ["requirements_first", "要件"],
    ["design_first", "設計"],
    ["requirements_design_first", "要件、設計"],
  ])("names what the pattern %s writes as %s", (pattern, text) => {
    expect(preImplementationText(pattern)).toBe(text);
  });
});

describe("PRE_IMPLEMENTATION_LABELS", () => {
  test("names the box of the requirements and the box of the design", () => {
    expect(PRE_IMPLEMENTATION_LABELS).toEqual({
      requirements: "要件を決める",
      design: "設計を書く",
    });
  });
});

describe("the labels of the pattern", () => {
  test("names the field of the dialogs after the whole flow", () => {
    expect(FLOW_FIELD_LABEL).toBe("流れ");
  });

  test("keeps the words of the errors of afkctl for the chosen documents", () => {
    expect(FIELD_LABELS.pattern).toBe("実装の前に");
  });

  test("keeps the words of the attribute for the chosen documents", () => {
    expect(ATTRIBUTE_LABELS.pattern).toBe("実装の前に");
  });
});
