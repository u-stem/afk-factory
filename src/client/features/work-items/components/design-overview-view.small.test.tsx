import { describe, expect, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DesignOverviewContent } from "@/client/features/work-items/components/design-overview-view";
import type {
  DesignFigureView,
  DesignOverviewView,
} from "@/client/features/work-items/lib/design-overview";
import { PLAIN_OVERVIEW } from "@/shared/design-overview.test-support";

type Slots = {
  readonly mockup?: ReactNode;
  readonly objections?: ReactNode;
  readonly questions?: ReactNode;
  readonly split?: ReactNode;
  readonly fullText?: ReactNode;
};

const html = (changed: Partial<DesignOverviewView>, slots: Slots = {}) =>
  renderToStaticMarkup(
    <DesignOverviewContent
      overview={{ ...PLAIN_OVERVIEW, ...changed }}
      mockup={slots.mockup}
      objections={slots.objections}
      questions={slots.questions}
      split={slots.split}
      fullText={slots.fullText}
    />,
  );

const textOf = (markup: string) => markup.replaceAll(/<[^>]*>/g, "");

const figureHtml = (figure: DesignFigureView) =>
  html({ change: { text: "It changes", figure } });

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

describe("DesignOverviewContent", () => {
  test("shows everything in the order in which a person reads to decide", () => {
    const text = textOf(
      html(
        {
          irreversible: ["The notes are gone"],
          cautions: ["It costs 1 dollar"],
          rollback: "It cannot be read",
          yourTurn: [{ at: "after_merge", text: "Turn it on" }],
          notDoing: ["It does not order"],
          alternatives: [{ option: "Tell every time", reason: "Too many" }],
        },
        {
          mockup: "[mockup]",
          objections: "[objections]",
          questions: "[questions]",
          split: "[split]",
          fullText: "[full text]",
        },
      ),
    );

    expect(text).toBe(
      [
        "It retries by itself",
        "It stops at night",
        "取り返しがつかないことThe notes are gone",
        "変わるものNow it stops. After this it retries[mockup]",
        "知っておくことIt costs 1 dollarIt cannot be read",
        "[objections][questions][split]",
        "承認した後に、あなたがすること1.サブタスクごとに、PR を確認してマージする2.Turn it on",
        "やらないことIt does not order",
        "採らなかった案Tell every timeToo many",
        "[full text]",
      ].join(""),
    );
  });

  test("leaves out the headings of what the design does not tell", () => {
    expect(textOf(html({ reason: null }))).toBe(
      "It retries by itself変わるものNow it stops. After this it retries承認した後に、あなたがすること1.PR を確認して、マージする",
    );
  });
});

describe("the figure of what changes", () => {
  test("marks the new steps of a flow, for readers of the screen as well", () => {
    expect(textOf(figureHtml(FLOW))).toContain(
      "After a failureIt fails+追加It tries againIt fails twiceTell the person",
    );
  });

  test("marks no step when all of them are new, and says so in the title", () => {
    const trunk = [{ text: "It tries again", by: "app", added: true }] as const;

    expect(
      textOf(figureHtml({ ...FLOW, trunk: [...trunk], branches: [] })),
    ).toContain("After a failure（すべて、新しく入る動きです）It tries again");
  });

  test("tells which step of a flow the reader takes", () => {
    const trunk = [
      { text: "Press the button", by: "you", added: false },
    ] as const;

    expect(textOf(figureHtml({ ...FLOW, trunk: [...trunk] }))).toContain(
      "あなたPress the button",
    );
  });

  test("marks a new step that the reader takes", () => {
    const trunk = [
      { text: "It fails", by: "app", added: false },
      { text: "Press the button", by: "you", added: true },
    ] as const;

    expect(textOf(figureHtml({ ...FLOW, trunk: [...trunk] }))).toContain(
      "It failsあなた+追加Press the button",
    );
  });

  test("keeps the text of a sample line whole for screen readers", () => {
    expect(
      figureHtml({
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
      textOf(figureHtml({ kind: "sample", title: "Now", omits: false, lines })),
    ).not.toContain("追加");
  });

  test("tells how each file changes, and that there are more", () => {
    expect(
      textOf(
        figureHtml({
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
    expect(textOf(figureHtml(TABLE))).toContain(
      "The casesCaseResultEmptyResultNothing+追加FullResultGo on",
    );
  });

  test("tells that a figure holds only the main cases", () => {
    expect(textOf(figureHtml({ ...TABLE, omits: true }))).toContain(
      "主な場合だけです。ほかは、下の全文にあります。",
    );
  });
});
