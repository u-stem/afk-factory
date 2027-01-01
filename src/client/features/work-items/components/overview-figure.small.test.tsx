import { describe, expect, test } from "bun:test";

import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { OverviewFigure } from "@/client/features/work-items/components/overview-figure";
import type { DesignFigureView } from "@/client/features/work-items/lib/design-overview";

const html = (figure: ComponentProps<typeof OverviewFigure>["figure"]) =>
  renderToStaticMarkup(<OverviewFigure figure={figure} />);

const textOf = (markup: string) => markup.replaceAll(/<[^>]*>/g, "");

const FLOW: DesignFigureView = {
  kind: "flow",
  title: "After a failure",
  omits: false,
  trunk: [
    { text: "It fails", by: "app", added: false },
    { text: "It tries again", by: "app", added: true },
  ],
  branches: [{ when: "It fails twice", action: "Tell the person" }],
};

const TABLE: DesignFigureView = {
  kind: "table",
  title: "The cases",
  omits: false,
  head: ["Case", "Result"],
  rows: [
    { cells: ["Empty", "Nothing"], added: false },
    { cells: ["Full", "Go on"], added: true },
  ],
};

describe("OverviewFigure", () => {
  test("marks the new steps of a flow, for readers of the screen as well", () => {
    expect(textOf(html(FLOW))).toContain(
      "After a failureIt fails+追加It tries againIt fails twiceTell the person",
    );
  });

  test("marks no step when all of them are new, and says so in the title", () => {
    const trunk = [{ text: "It tries again", by: "app", added: true }] as const;

    expect(
      textOf(html({ ...FLOW, trunk: [...trunk], branches: [] })),
    ).toContain("After a failure（すべて、新しく入る動きです）It tries again");
  });

  test("tells which step of a flow the reader takes", () => {
    const trunk = [
      { text: "Press the button", by: "you", added: false },
    ] as const;

    expect(textOf(html({ ...FLOW, trunk: [...trunk] }))).toContain(
      "あなたPress the button",
    );
  });

  test("marks a new step that the reader takes", () => {
    const trunk = [
      { text: "It fails", by: "app", added: false },
      { text: "Press the button", by: "you", added: true },
    ] as const;

    expect(textOf(html({ ...FLOW, trunk: [...trunk] }))).toContain(
      "It failsあなた+追加Press the button",
    );
  });

  test("keeps the text of a sample line whole for screen readers", () => {
    expect(
      html({
        kind: "sample",
        title: "What it prints",
        omits: false,
        lines: [
          { text: "件数  2", added: true },
          { text: "total 5", added: false },
        ],
      }),
    ).toContain('<span class="sr-only select-none">件数  2</span>');
  });

  test("marks no line of a sample when none of them is new", () => {
    const lines = [{ text: "total 5", added: false }];

    expect(
      textOf(html({ kind: "sample", title: "Now", omits: false, lines })),
    ).not.toContain("追加");
  });

  test("tells how each file changes, and that there are more", () => {
    expect(
      textOf(
        html({
          kind: "files",
          title: "The files",
          omits: true,
          items: [
            { path: "LICENSE", change: "added", note: "The terms" },
            { path: "README.md", change: "changed", note: "A line" },
            { path: "NOTICE", change: "removed", note: "Not needed" },
          ],
        }),
      ),
    ).toContain(
      "The files+ 追加LICENSEThe terms変更README.mdA line削除NOTICENot neededほかに変わるファイルは、下の全文にあります。",
    );
  });

  test("marks the new rows of a table, and names the column of a cell on a narrow screen", () => {
    expect(textOf(html(TABLE))).toContain(
      "The casesCaseResultEmptyResultNothing+追加FullResultGo on",
    );
  });

  test("tells that a figure holds only the main cases", () => {
    expect(textOf(html({ ...TABLE, omits: true }))).toContain(
      "主な場合だけです。ほかは、下の全文にあります。",
    );
  });

  test("marks no step of a flow that does not tell what is new", () => {
    const trunk = [{ text: "It fails", by: "app" }] as const;

    expect(textOf(html({ ...FLOW, trunk: [...trunk], branches: [] }))).toBe(
      "After a failureIt fails",
    );
  });

  test("marks no row of a table that does not tell what is new", () => {
    expect(
      html({ ...TABLE, rows: [{ cells: ["Empty", "Nothing"] }] }),
    ).not.toMatch(/追加|bg-tone-main-fill/);
  });
});
