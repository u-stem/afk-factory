import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { Phrases } from "@/client/components/phrases";

const render = (text: string) => renderToStaticMarkup(<Phrases text={text} />);

describe("Phrases", () => {
  test("lets a line break only between the phrases", () => {
    expect(render("停止はありません。").match(/<wbr\/>/g)?.length).toBe(1);
  });

  test("stops the browser from breaking anywhere else", () => {
    expect(render("停止はありません。")).toContain("[word-break:keep-all]");
  });

  test("puts no break mark before a phrase that starts with a space", () => {
    expect(render("CLI が `RangeError` で終わる")).not.toMatch(
      /<wbr\/><span class="wrap-anywhere"> /,
    );
  });
});
