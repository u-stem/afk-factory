import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import { FlowList } from "@/client/features/work-items/components/flow-list";
import type { FlowPattern } from "@/shared/flow-pattern";

function render(
  value: FlowPattern | null,
  options: {
    readonly invalid?: boolean;
    readonly describedBy?: string;
    readonly kind?: WorkItemKind;
  } = {},
): string {
  return renderToStaticMarkup(
    <FlowList
      ref={() => {}}
      kind={options.kind ?? "feature"}
      value={value}
      onChange={() => {}}
      labelledBy="label"
      describedBy={options.describedBy}
      invalid={options.invalid ?? false}
    />,
  );
}

// チェックボックス(role="checkbox" のボタン)の開きタグを、順に取り出す。
function checkboxTagsOf(html: string): readonly string[] {
  return html.match(/<button\b[^>]*role="checkbox"[^>]*>/g) ?? [];
}

function checkedOf(html: string): readonly string[] {
  return checkboxTagsOf(html).map(
    (tag) => /aria-checked="([^"]*)"/.exec(tag)?.[1] ?? "",
  );
}

// 行(li)の中身を、順に取り出す。行の中に行はない。
function rowsOf(html: string): readonly string[] {
  return [...html.matchAll(/<li\b[^>]*>(.*?)<\/li>/g)].map(
    (match) => match[1] ?? "",
  );
}

function textOf(fragment: string): string {
  return fragment.replace(/<[^>]*>/g, "");
}

describe("FlowList", () => {
  test("groups the list under the label of the field", () => {
    expect(render(null)).toMatch(
      /<div\b[^>]*role="group"[^>]*aria-labelledby="label"/,
    );
  });

  test("describes the group by what the caller passes", () => {
    expect(render(null, { describedBy: "flow error" })).toContain(
      'aria-describedby="flow error"',
    );
  });

  test("lists the flow as an ordered list", () => {
    expect(render(null)).toContain("<ol");
  });

  test("keeps the list semantics that WebKit drops for a list without markers", () => {
    expect(render(null)).toContain('<ol role="list"');
  });

  test("has one row for each stage, with the two choices in their places", () => {
    expect(rowsOf(render(null)).map(textOf)).toEqual([
      "準備",
      "要件を決める",
      "設計を書く",
      "実装",
      "検証",
      "PR",
      "人の確認",
      "マージ後の CI",
    ]);
  });

  test("keeps the same rows whatever is chosen so that the height does not change", () => {
    expect(
      rowsOf(render("requirements_design_first")).map((row) =>
        textOf(row).replace("人の承認", ""),
      ),
    ).toEqual(rowsOf(render(null)).map(textOf));
  });

  test("puts each box in the row of its own", () => {
    expect(
      rowsOf(render(null)).filter((row) => row.includes('role="checkbox"')),
    ).toHaveLength(2);
  });

  test("puts the requirements first and the design second", () => {
    expect(
      [...render(null).matchAll(/<label\b[^>]*>(.*?)<\/label>/g)].map(
        (match) => match[1],
      ),
    ).toEqual(["要件を決める", "設計を書く"]);
  });

  test("leaves both boxes unchecked for the default pattern", () => {
    expect(checkedOf(render(null))).toEqual(["false", "false"]);
  });

  test.each<[FlowPattern, readonly string[]]>([
    ["requirements_first", ["true", "false"]],
    ["design_first", ["false", "true"]],
    ["requirements_design_first", ["true", "true"]],
    ["implementation", ["false", "false"]],
  ])("checks the boxes of the pattern %s", (pattern, checked) => {
    expect(checkedOf(render(pattern))).toEqual(checked);
  });

  test("gives each box a label of its own that points at it", () => {
    const html = render(null);
    const ids = checkboxTagsOf(html).map(
      (tag) => /\sid="([^"]*)"/.exec(tag)?.[1],
    );
    const targets = [...html.matchAll(/<label\b[^>]*for="([^"]*)"/g)].map(
      (match) => match[1],
    );

    expect(targets).toEqual(ids);
  });

  test("lets the label take the whole row", () => {
    expect(render(null)).toContain("after:absolute after:inset-0");
  });

  test("marks the boxes invalid when the field has an error", () => {
    expect(
      checkboxTagsOf(render(null, { invalid: true })).every((tag) =>
        tag.includes('aria-invalid="true"'),
      ),
    ).toBe(true);
  });

  test("marks no box invalid when the field has no error", () => {
    expect(
      checkboxTagsOf(render(null)).some((tag) => /\saria-invalid="/.test(tag)),
    ).toBe(false);
  });
});

describe("a kind that cannot choose", () => {
  const html = render(null, {
    kind: "investigation",
    describedBy: "flow-error",
    invalid: true,
  });

  test("keeps the group so that the focus and the error can reach it", () => {
    expect(html).toMatch(
      /<div\b[^>]*role="group"[^>]*aria-labelledby="label"[^>]*aria-describedby="flow-error"/,
    );
  });

  test("lets the script move the focus to the group", () => {
    expect(html).toContain('tabindex="-1"');
  });

  test("draws no list", () => {
    expect(html).not.toContain("<ol");
  });

  test("draws no box", () => {
    expect(html).not.toContain('role="checkbox"');
  });
});

describe("a kind that can choose", () => {
  test("leaves the group out of the tab order and the focus script", () => {
    expect(/^<div\b[^>]*>/.exec(render(null))?.[0]).not.toContain("tabindex");
  });
});

describe("the rows that are skipped", () => {
  test("mutes the name of a box that is not checked", () => {
    expect(render(null)).toMatch(
      /<label\b[^>]*text-muted-foreground[^>]*>要件を決める/,
    );
  });

  test("does not mute the name of a box that is checked", () => {
    expect(render("requirements_first")).not.toMatch(
      /<label\b[^>]*text-muted-foreground[^>]*>要件を決める/,
    );
  });

  test("shows no approval for the pattern without a document", () => {
    expect(render(null)).not.toContain("人の承認");
  });

  test("shows the approval only after the box that is checked", () => {
    expect(
      rowsOf(render("design_first")).map((row) => row.includes("人の承認")),
    ).toEqual([false, false, true, false, false, false, false, false]);
  });

  test("shows an approval after each box when both are checked", () => {
    expect(render("requirements_design_first").match(/人の承認/g)).toHaveLength(
      2,
    );
  });
});

describe("the arrow and the approval", () => {
  test("puts an arrow before the approval", () => {
    expect(render("design_first")).toMatch(
      /lucide-arrow-right[^>]*>(?:<[^>]*>)*<\/svg>人の承認/,
    );
  });

  test("puts no mark before the confirmation, so that the names share one edge", () => {
    expect(
      rowsOf(render(null)).find((row) => row.includes("人の確認")),
    ).toMatch(/>人の確認<\/span>$/);
  });

  test("uses no icon but the arrow and the check", () => {
    expect(
      (
        render("requirements_design_first").match(/lucide-[a-z-]+/g) ?? []
      ).every(
        (name) => name === "lucide-arrow-right" || name === "lucide-check",
      ),
    ).toBe(true);
  });

  test("keeps the icons out of the reading order", () => {
    expect(
      (render("requirements_design_first").match(/<svg\b[^>]*>/g) ?? []).every(
        (tag) => tag.includes('aria-hidden="true"'),
      ),
    ).toBe(true);
  });

  test("ties the approval to the box as its description", () => {
    const html = render("design_first");
    const describedBy = /<button\b[^>]*aria-describedby="([^"]*)"/.exec(
      html,
    )?.[1];

    expect(html).toContain(`<span id="${describedBy}"`);
  });

  test("gives a box that is not checked no description", () => {
    expect(
      checkboxTagsOf(render(null)).some((tag) =>
        tag.includes("aria-describedby"),
      ),
    ).toBe(false);
  });

  test("leaves no status region, since the list itself says the flow", () => {
    expect(render("design_first")).not.toContain('role="status"');
  });
});

describe("the choice to leave it to the factory", () => {
  function renderWithChoice(
    checked: boolean,
    value: FlowPattern | null = null,
    extra: { readonly note?: string } = {},
  ): string {
    return renderToStaticMarkup(
      <FlowList
        ref={() => {}}
        kind="feature"
        value={value}
        onChange={() => {}}
        factoryChoice={{ checked, onChange: () => {}, ...extra }}
        labelledBy="label"
        describedBy={undefined}
        invalid={false}
      />,
    );
  }

  test("puts the choice before the two boxes of the documents", () => {
    expect(
      [...renderWithChoice(true).matchAll(/<label\b[^>]*>(.*?)<\/label>/g)].map(
        (match) => match[1],
      ),
    ).toEqual(["ファクトリーに任せる", "要件を決める", "設計を書く"]);
  });

  test("draws the choice as a checkbox", () => {
    expect(checkboxTagsOf(renderWithChoice(true))).toHaveLength(3);
  });

  test("checks the choice while the factory chooses", () => {
    expect(checkedOf(renderWithChoice(true))[0]).toBe("true");
  });

  test("leaves the choice unchecked once a human chooses", () => {
    expect(checkedOf(renderWithChoice(false))[0]).toBe("false");
  });

  test("keeps the boxes of the documents on the pattern that the caller passes", () => {
    expect(checkedOf(renderWithChoice(true, "requirements_first"))).toEqual([
      "true",
      "true",
      "false",
    ]);
  });

  test("gives the choice a label that points at it", () => {
    const html = renderWithChoice(true);
    const id = /\sid="([^"]*)"/.exec(checkboxTagsOf(html)[0] ?? "")?.[1];

    expect(/<label\b[^>]*for="([^"]*)"/.exec(html)?.[1]).toBe(id);
  });

  test("writes the note on the same row as the name, after it", () => {
    expect(
      textOf(renderWithChoice(true, null, { note: "着手の前に選びます" })),
    ).toContain("ファクトリーに任せる着手の前に選びます");
  });

  test("keeps the note out of the list so that the rows do not move", () => {
    expect(
      textOf(
        renderWithChoice(true, null, { note: "着手の前に選びます" }).split(
          "<ol",
        )[0] ?? "",
      ),
    ).toContain("着手の前に選びます");
  });

  test("writes the note in a muted colour", () => {
    expect(
      renderWithChoice(true, null, { note: "着手の前に選びます" }),
    ).toMatch(
      /-note"[^>]*text-muted-foreground|text-muted-foreground[^>]*-note"/,
    );
  });

  test("describes the choice by the note", () => {
    const html = renderWithChoice(true, null, { note: "着手の前に選びます" });
    const noteId = /<span[^>]*\sid="([^"]*-note)"/.exec(html)?.[1];

    expect(checkboxTagsOf(html)[0]).toContain(`aria-describedby="${noteId}"`);
  });

  test("describes the choice by nothing when there is no note", () => {
    expect(checkboxTagsOf(renderWithChoice(true))[0]).not.toContain(
      "aria-describedby",
    );
  });

  test("draws no choice for a caller that passes none", () => {
    expect(checkboxTagsOf(render(null))).toHaveLength(2);
  });

  test("keeps the rows of the flow as they are", () => {
    expect(rowsOf(renderWithChoice(true)).map(textOf)).toEqual(
      rowsOf(render(null)).map(textOf),
    );
  });

  test("shows one conditional approval, after the design, for both documents chosen by the factory", () => {
    const text = textOf(renderWithChoice(true, "requirements_design_first"));

    expect(text.match(/(必要なら)?人の承認/g)).toEqual(["必要なら人の承認"]);
  });

  test("shows both approvals once a human takes over the same pattern", () => {
    const text = textOf(renderWithChoice(false, "requirements_design_first"));

    expect(text.match(/(必要なら)?人の承認/g)).toEqual([
      "人の承認",
      "人の承認",
    ]);
  });
});
