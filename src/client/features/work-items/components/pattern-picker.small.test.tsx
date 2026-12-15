import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { PatternPicker } from "@/client/features/work-items/components/pattern-picker";
import type { FlowPattern } from "@/shared/flow-pattern";

function render(
  value: FlowPattern | null,
  options: { readonly invalid?: boolean; readonly describedBy?: string } = {},
): string {
  return renderToStaticMarkup(
    <PatternPicker
      ref={() => {}}
      kind="feature"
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

describe("PatternPicker", () => {
  test("groups the boxes under the label of the field", () => {
    expect(render(null)).toMatch(
      /<div\b[^>]*role="group"[^>]*aria-labelledby="label"/,
    );
  });

  test("describes the group by what the caller passes", () => {
    expect(render(null, { describedBy: "flow error" })).toContain(
      'aria-describedby="flow error"',
    );
  });

  test("puts the requirements first and the design second", () => {
    const html = render(null);

    expect(
      [...html.matchAll(/<label\b[^>]*>(.*?)<\/label>/g)].map(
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

  test("keeps a box and its name together when the row wraps", () => {
    expect(render(null)).toContain("whitespace-nowrap");
  });
});
