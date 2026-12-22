import { describe, expect, test } from "bun:test";

import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import {
  type FlowRow,
  flowRowsOf,
  flowRowViewOf,
} from "@/client/features/work-items/lib/flow-rows";
import {
  flowStepsOf,
  GATE_LABEL,
} from "@/client/features/work-items/lib/flow-steps";
import { showsPatternField } from "@/client/features/work-items/lib/work-item-pattern";
import {
  documentChoiceOf,
  type FlowPattern,
  patternChoicesOf,
} from "@/shared/flow-pattern";
import {
  GATE_DOCUMENT_NAMES,
  type GateDocument,
} from "@/shared/gate-document-text";
import { WORK_ITEM_KINDS } from "@/shared/work-item-labels";

// 欄を持つ種別と、その種別が選べるパターンの組。
const SELECTABLE = WORK_ITEM_KINDS.filter(showsPatternField).flatMap((kind) =>
  patternChoicesOf(kind).map((pattern): [WorkItemKind, FlowPattern] => [
    kind,
    pattern,
  ]),
);

describe("flowRowsOf", () => {
  test("has one row for each stage, with the approval joined to the stage it follows", () => {
    expect(
      flowRowsOf("feature").map((row) => [row.label, row.approval]),
    ).toEqual([
      ["準備", false],
      ["要件", true],
      ["設計", true],
      ["実装", false],
      ["検証", false],
      ["PR", false],
      ["人の確認", false],
      ["マージ後の CI", false],
    ]);
  });

  test("ties the optional rows to the documents in the order of the boxes", () => {
    expect(
      flowRowsOf("feature")
        .map((row) => row.document)
        .filter((document) => document !== null),
    ).toEqual([...GATE_DOCUMENT_NAMES]);
  });

  test("gives every row its own id", () => {
    const ids = flowRowsOf("feature").map((row) => row.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  test("has no rows for a kind that cannot choose", () => {
    expect(flowRowsOf("investigation")).toEqual([]);
  });
});

// 種別が機能の流れから、文書の行を取り出す。
function rowOf(document: GateDocument): FlowRow {
  const row = flowRowsOf("feature").find((item) => item.document === document);
  if (row === undefined) throw new Error(`No row for ${document}`);
  return row;
}

describe("flowRowViewOf", () => {
  test("skips the row of a document that is not chosen", () => {
    expect(
      flowRowViewOf(rowOf("requirements"), {
        requirements: false,
        design: true,
      }).skipped,
    ).toBe(true);
  });

  test("hides the approval of a skipped row", () => {
    expect(
      flowRowViewOf(rowOf("requirements"), {
        requirements: false,
        design: true,
      }).approval,
    ).toBe(false);
  });

  test("keeps the row of a document that is chosen", () => {
    expect(
      flowRowViewOf(rowOf("requirements"), {
        requirements: true,
        design: false,
      }).skipped,
    ).toBe(false);
  });

  test("shows the approval of a row whose document is chosen", () => {
    expect(
      flowRowViewOf(rowOf("design"), { requirements: false, design: true })
        .approval,
    ).toBe(true);
  });

  test("never skips a row that is not tied to a document", () => {
    expect(
      flowRowViewOf(
        {
          id: "x",
          label: "実装",
          approval: false,
          document: null,
        },
        { requirements: false, design: false },
      ).skipped,
    ).toBe(false);
  });
});

describe("flowRowViewOf with the gates combined", () => {
  const BOTH = { requirements: true, design: true };

  test("shows no approval after the requirements", () => {
    expect(flowRowViewOf(rowOf("requirements"), BOTH, true).approval).toBe(
      false,
    );
  });

  test("shows a conditional approval after the design", () => {
    expect(flowRowViewOf(rowOf("design"), BOTH, true)).toEqual({
      skipped: false,
      approval: true,
      conditional: true,
    });
  });

  test("keeps the approvals certain without the combination", () => {
    expect(flowRowViewOf(rowOf("design"), BOTH).conditional).toBe(false);
  });
});

// 欄が出す流れ(固定の行と、選びで入れ替わる行)が、選べるパターンすべての流れと同じになる。
// 固定の行と入れ替わる行だけでは描けないパターンを足すと、ここが落ちる。
describe("the rows of the field", () => {
  test.each(SELECTABLE)(
    "make the flow of the pattern, for the kind %s and the pattern %s",
    (kind, pattern) => {
      const choice = documentChoiceOf(pattern);
      const shown = flowRowsOf(kind).flatMap((row) => {
        const view = flowRowViewOf(row, choice);
        return view.skipped
          ? []
          : [row.label, ...(view.approval ? [GATE_LABEL] : [])];
      });

      expect(shown).toEqual(
        flowStepsOf(kind, pattern).map((step) => step.label),
      );
    },
  );
});
