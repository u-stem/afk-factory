import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { CommandText } from "@/client/features/products/components/scheduled-check-command";

function render(text: string): string {
  return renderToStaticMarkup(<CommandText text={text} labelledBy="label" />);
}

describe("CommandText", () => {
  test("shows characters that cannot be seen as their code points", () => {
    const html = render("bun\u{200b} audit \u{202e}x");

    expect(html).not.toMatch(/[\u{200b}\u{202e}]/u);
    expect(html).toMatch(
      /bun<span [^>]*><span class="sr-only">見えない文字 <\/span>U\+200B<\/span> audit /,
    );
    expect(html).toMatch(/U\+202E<\/span>x/);
  });

  test("does not mark a code point that the command spells out", () => {
    expect(render("echo U+202E")).toContain(">echo U+202E<");
  });

  test("keeps the characters in the order they run in", () => {
    // 右から左へ書く文字は、印がなくても、隣の記号や数字の並びを変える。
    expect(render("rm \u{5d0} 1")).toContain(
      '<bdo dir="ltr">rm \u{5d0} 1</bdo>',
    );
  });
});
