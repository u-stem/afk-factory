import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { DesignRefutationContent } from "@/client/features/work-items/components/design-refutation-view";
import type { DesignRefutationView } from "@/shared/design-refutation-text";
import { REFUTATION_SAMPLE } from "@/shared/design-refutation.test-support";

const [MUST, NITS] = REFUTATION_SAMPLE.objections;
if (MUST === undefined || NITS === undefined) throw new Error("no sample");

const EMPTY: DesignRefutationView = {
  ...REFUTATION_SAMPLE,
  objections: [],
  dropped: [],
};

function html(refutation: DesignRefutationView | null, open = false): string {
  return renderToStaticMarkup(
    <DesignRefutationContent
      refutation={refutation}
      disclosure={{
        isOpen: () => open,
        toggleOf: () => () => {},
        bodyIdOf: (key) => `body-${key}`,
      }}
    />,
  );
}

const textOf = (markup: string) => markup.replaceAll(/<[^>]*>/g, "");

describe("DesignRefutationContent", () => {
  test.each<[string, DesignRefutationView | null, string]>([
    ["no record", null, "反証記録なし"],
    ["no objection", EMPTY, "反証反論はありませんでした"],
    [
      "a failure",
      { ...EMPTY, outcome: "failed", reason: "budget_cap" },
      "反証行えませんでした（設計の反証の金額の上限に達したため）設定の「上限」の「工程ごとの上限」で変えられます。",
    ],
  ])(
    "says the result of %s in a line that opens nothing",
    (_name, refutation, text) => {
      const markup = html(refutation);

      expect([textOf(markup), markup.includes("<button")]).toEqual([
        text,
        false,
      ]);
    },
  );

  test("shows the MUST that is left in full while the others are closed", () => {
    expect(textOf(html(REFUTATION_SAMPLE))).toMatch(
      /反論2件（直した1件、直さなかった1件）.*MUST.*方針.*直さないと回答.*1\. MARK-must-title.*MARK-must-body.*証拠.*src\/MARK-list\.ts:12、受け入れ条件 3.*直さない理由.*MARK-must-reason.*ほかの反論1件、受け取らなかった反論1件$/s,
    );
  });

  test("shows the others and the refused ones when they are open", () => {
    expect(textOf(html(REFUTATION_SAMPLE, true))).toMatch(
      /ほかの反論1件.*NITS.*テスト.*直したと回答.*2\. MARK-nits-title.*守る条件 2.*直した内容.*MARK-nits-reason.*受け取らなかった反論.*IMO MARK-dropped-title（証拠の場所か番号が見つからないため）/s,
    );
  });

  test("drops the backticks around a name in the titles of the objections and the refused ones", () => {
    const title = "Call `read` once";
    const markup = html(
      {
        ...REFUTATION_SAMPLE,
        objections: [{ ...MUST, title }],
        dropped: REFUTATION_SAMPLE.dropped.map((one) => ({ ...one, title })),
      },
      true,
    );

    expect(textOf(markup)).toMatch(
      /1\. Call read once.*受け取らなかった反論.*Call read once（/s,
    );
  });

  test("opens the objections from the line of the result when no MUST is left", () => {
    const markup = html({ ...EMPTY, objections: [NITS] });

    expect([
      textOf(markup),
      markup.includes('aria-controls="body-refutation"'),
    ]).toEqual(["反証反論1件（直した1件）", true]);
  });

  test.each<[string, Partial<DesignRefutationView>, boolean, boolean]>([
    ["only objections", { objections: [NITS] }, true, false],
    ["only refused ones", { dropped: REFUTATION_SAMPLE.dropped }, false, true],
  ])(
    "shows no empty list when it opens %s",
    (_name, part, objections, dropped) => {
      const text = textOf(html({ ...EMPTY, ...part }, true));

      expect([
        text.includes("MARK-nits-title"),
        text.includes("MARK-dropped-title"),
      ]).toEqual([objections, dropped]);
    },
  );

  test("opens nothing when the MUST that are left are all", () => {
    expect(html({ ...EMPTY, objections: [MUST] })).not.toContain("<button");
  });

  test("shows a MUST that got no answer without a reason", () => {
    const text = textOf(
      html({
        ...EMPTY,
        objections: [{ ...MUST, answer: null }],
        answerStop: "no_answer",
      }),
    );

    expect([text.includes("回答なし"), text.includes("直さない理由")]).toEqual([
      true,
      false,
    ]);
  });
});
