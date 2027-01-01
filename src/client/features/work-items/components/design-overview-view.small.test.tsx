import { describe, expect, test } from "bun:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DesignOverviewContent } from "@/client/features/work-items/components/design-overview-view";
import type { DesignOverviewView } from "@/client/features/work-items/lib/design-overview";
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

  test("shows the figure under the words of what changes", () => {
    const figure = {
      kind: "flow",
      title: "After a failure",
      omits: false,
      trunk: [{ text: "It fails", by: "app", added: false }],
      branches: [],
    } as const;

    expect(
      textOf(html({ change: { text: "It changes", figure: { ...figure } } })),
    ).toContain("変わるものIt changesAfter a failureIt fails");
  });

  test("leaves out the headings of what the design does not tell", () => {
    expect(textOf(html({ reason: null }))).toBe(
      "It retries by itself変わるものNow it stops. After this it retries承認した後に、あなたがすること1.PR を確認して、マージする",
    );
  });
});
