import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { WorkItemReadiness } from "@/client/features/work-items/api/work-items-api";
import { ReadinessBody } from "@/client/features/work-items/components/readiness-body";
import type { ReadinessView } from "@/client/features/work-items/lib/readiness-check";

// 描いた HTML から、タグを除いた文字だけを取り出す。
function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, "");
}

type Shown = Exclude<ReadinessView, { phase: "idle" }>;

// 添える1行は、渡された文をそのまま出す。入れ替える動きと、変えたあとの文は、ここでは持たない。
function render(view: Shown): string {
  return renderToStaticMarkup(
    <ReadinessBody
      view={view}
      renderMeta={(basis) => (basis === undefined ? null : <p>{basis}</p>)}
    />,
  );
}

function done(readiness: WorkItemReadiness): Shown {
  return { phase: "done", readiness, key: "k" };
}

const MISSING: WorkItemReadiness = {
  items: [
    { kind: "product", blocker: "no_product" },
    { kind: "description", text: "完了の条件を書いてください" },
  ],
  agent: "judged",
  ready: false,
};

describe("ReadinessBody", () => {
  test("says that the check can take a while", () => {
    expect(textOf(render({ phase: "checking" }))).toContain(
      "確かめています。1 分ほどかかることがあります。",
    );
  });

  test("says that another check is running", () => {
    expect(textOf(render({ phase: "busy" }))).toContain(
      "ほかの確かめが動いています。",
    );
  });

  test("words a ready result as a likelihood", () => {
    expect(
      textOf(render(done({ items: [], agent: "judged", ready: true }))),
    ).toContain("質問なしで進められそうです。");
  });

  test("says what the judgement is based on for a ready result", () => {
    expect(
      textOf(render(done({ items: [], agent: "judged", ready: true }))),
    ).toContain("タイトルと説明の文だけで判断しています。");
  });

  test("lists what is missing under a heading", () => {
    expect(textOf(render(done(MISSING)))).toContain("足りないもの");
  });

  test("shows the item that the factory decided with the text of the start blocker", () => {
    expect(textOf(render(done(MISSING)))).toContain(
      "プロダクトを選んでください",
    );
  });

  test("shows the item that the agent wrote and marks it as the agent's", () => {
    const text = textOf(render(done(MISSING)));

    expect(text).toMatch(
      /エージェントがタイトルと説明の文だけから書いたもので、ファクトリーは確かめていません。.*完了の条件を書いてください/,
    );
  });

  test("puts what the factory decided before what the agent wrote", () => {
    const text = textOf(render(done(MISSING)));

    expect(text.indexOf("プロダクトを選んでください")).toBeLessThan(
      text.indexOf("完了の条件を書いてください"),
    );
  });

  test("does not mark the list when the agent wrote nothing", () => {
    const readiness: WorkItemReadiness = {
      items: [{ kind: "product", blocker: "no_product" }],
      agent: "judged",
      ready: false,
    };

    expect(textOf(render(done(readiness)))).not.toContain("エージェントが");
  });

  test("lists what the agent wrote even when the factory decided nothing", () => {
    const readiness: WorkItemReadiness = {
      items: [{ kind: "description", text: "完了の条件を書いてください" }],
      agent: "judged",
      ready: false,
    };

    expect(textOf(render(done(readiness)))).toContain(
      "完了の条件を書いてください",
    );
  });

  test("shows the text of the agent as text, not as markup", () => {
    const readiness: WorkItemReadiness = {
      items: [
        {
          kind: "description",
          text: "<img src=x onerror=alert(1)> [a](http://a.example)",
        },
      ],
      agent: "judged",
      ready: false,
    };

    const html = render(done(readiness));

    expect([html.includes("<img"), html.includes("<a ")]).toEqual([
      false,
      false,
    ]);
  });

  test("gives the reason when the agent gave no judgement, without a heading when nothing is listed", () => {
    const text = textOf(
      render(done({ items: [], agent: "not_logged_in", ready: false })),
    );

    expect([
      text.includes("Claude にログインしていないので"),
      text.includes("足りないもの"),
    ]).toEqual([true, false]);
  });

  test("lists what the factory decided above the reason when the agent gave no judgement", () => {
    const text = textOf(
      render(
        done({
          items: [{ kind: "repository", blocker: "no_repository" }],
          agent: "timed_out",
          ready: false,
        }),
      ),
    );

    expect(text.indexOf("プロダクトにリポジトリがありません")).toBeLessThan(
      text.indexOf("時間内に判断が返らなかったので"),
    );
  });

  test("does not style the reason as an error", () => {
    expect(
      render(done({ items: [], agent: "failed", ready: false })),
    ).not.toContain("text-destructive");
  });

  test("hands the basis to the meta line for a ready result", () => {
    expect(
      textOf(render(done({ items: [], agent: "judged", ready: true }))),
    ).toContain("タイトルと説明の文だけで判断しています。");
  });

  test("hands no basis to the meta line for a missing result, which says it in the group of the agent", () => {
    expect(textOf(render(done(MISSING)))).not.toContain(
      "タイトルと説明の文だけで判断しています。",
    );
  });

  test("says what the agent read only above the items that the agent wrote", () => {
    const text = textOf(render(done(MISSING)));

    expect(text.indexOf("プロダクトを選んでください")).toBeLessThan(
      text.indexOf("タイトルと説明の文だけから書いた"),
    );
  });

  test("hands no basis to the meta line for a result without a judgement", () => {
    expect(
      textOf(render(done({ items: [], agent: "failed", ready: false }))),
    ).not.toContain("タイトルと説明の文だけで判断");
  });

  test.each([
    ["a ready result", { items: [], agent: "judged", ready: true } as const],
    ["a missing result", MISSING],
    [
      "a result without a judgement",
      { items: [], agent: "failed", ready: false } as const,
    ],
  ])(
    "ends %s with the line of the mark of a changed input",
    (_case, readiness) => {
      const html = renderToStaticMarkup(
        <ReadinessBody view={done(readiness)} renderMeta={() => <p>MARK</p>} />,
      );

      expect(textOf(html).endsWith("MARK")).toBe(true);
    },
  );

  test.each([
    [
      "a ready result",
      { items: [], agent: "judged", ready: true } as const,
      "tight",
    ],
    ["a missing result", MISSING, "loose"],
    [
      "a result without a judgement",
      { items: [], agent: "failed", ready: false } as const,
      "loose",
    ],
  ])("asks for a %s line with a %s gap above it", (_case, readiness, gap) => {
    const html = renderToStaticMarkup(
      <ReadinessBody
        view={done(readiness)}
        renderMeta={(_basis, asked) => <p>GAP-{asked}</p>}
      />,
    );

    expect(textOf(html)).toContain(`GAP-${gap}`);
  });
});
