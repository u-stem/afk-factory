import { describe, expect, test } from "bun:test";

import {
  type FlowFigure,
  readFigure,
  type TableFigure,
  tidyFlow,
  tidyTable,
} from "@/server/domain/overview-figure";

const FLOW: FlowFigure = {
  kind: "flow",
  title: "After a failure",
  omits: false,
  trunk: [{ text: "It fails", by: "app" }],
  branches: [{ when: "Network", action: "Try again" }],
};

const TABLE: TableFigure = {
  kind: "table",
  title: "The cases",
  omits: false,
  head: ["Case", "Result"],
  rows: [{ cells: ["Full", "Go on"] }],
};

describe("tidyFlow", () => {
  test("keeps a flow whose texts are all filled", () => {
    expect(tidyFlow(FLOW)).toEqual(FLOW);
  });

  test("reads nothing from a flow without a step", () => {
    expect(
      tidyFlow({ ...FLOW, trunk: [{ text: " ", by: "app" }] }),
    ).toBeUndefined();
  });

  test("is marked as a part when a step is dropped", () => {
    expect(
      tidyFlow({ ...FLOW, trunk: [...FLOW.trunk, { text: " ", by: "app" }] }),
    ).toEqual({ ...FLOW, omits: true });
  });

  test("leaves out a branch without a case or an action, and says that it is a part", () => {
    expect(
      tidyFlow({
        ...FLOW,
        branches: [
          { when: " ", action: "Stop" },
          { when: "Empty", action: " " },
          ...FLOW.branches,
        ],
      }),
    ).toEqual({ ...FLOW, omits: true });
  });
});

describe("tidyTable", () => {
  test("keeps a table whose texts are all filled", () => {
    expect(tidyTable(TABLE)).toEqual(TABLE);
  });

  test.each<[string, Partial<TableFigure>]>([
    ["without a row that fits its head", { rows: [{ cells: ["Empty"] }] }],
    ["with a blank head", { head: ["Case", " "] }],
  ])("reads nothing from a table %s", (_name, changed) => {
    expect(tidyTable({ ...TABLE, ...changed })).toBeUndefined();
  });

  test("leaves out a row with an empty cell, and says that it is a part", () => {
    expect(
      tidyTable({ ...TABLE, rows: [{ cells: ["Empty", " "] }, ...TABLE.rows] }),
    ).toEqual({ ...TABLE, omits: true });
  });
});

describe("readFigure", () => {
  const same = (figure: FlowFigure) => figure;

  test("writes the title in one line", () => {
    expect(readFigure({ ...FLOW, title: "After\na failure" }, same)).toEqual(
      FLOW,
    );
  });

  test.each([undefined, null, { ...FLOW, title: " " }])(
    "reads nothing from %p",
    (figure) => {
      expect(readFigure(figure, same)).toBeNull();
    },
  );

  test("reads nothing when the content is empty", () => {
    expect(readFigure(FLOW, () => undefined)).toBeNull();
  });
});
