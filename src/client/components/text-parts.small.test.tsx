import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { TextParts } from "@/client/components/text-parts";
import {
  code,
  codeAfterBreak,
  plain,
  quotedLabel,
  tight,
} from "@/client/lib/text-parts";

function render(parts: Parameters<typeof TextParts>[0]["parts"]) {
  return renderToStaticMarkup(<TextParts parts={parts} />);
}

describe("TextParts", () => {
  test("puts a name in code style", () => {
    expect(render([code("config.json")])).toContain("<code");
  });

  test("allows a break before a name that asks for one", () => {
    expect(render([plain("の"), codeAfterBreak("key")])).toContain(
      "<wbr/><code",
    );
  });

  test("allows no break before an ordinary name", () => {
    expect(render([plain("の"), code("key")])).not.toContain("<wbr/><code");
  });

  test("keeps the name of an operation whole", () => {
    expect(render([quotedLabel("承認…")])).toContain(
      '<span class="whitespace-nowrap">「承認…」</span>',
    );
  });

  test("tightens a bracket next to a name", () => {
    expect(render([code("API_KEY"), tight("（")])).toContain("halt");
  });

  test("allows a break before an opening bracket that follows a name", () => {
    expect(render([code("API_KEY"), plain("（任意）")])).toContain(
      "<wbr/><span",
    );
  });

  test("does not break before a bracket that follows a sentence", () => {
    expect(render([plain("値"), plain("（任意）")])).not.toContain("<wbr/>");
  });

  test("does not break before an ordinary word that follows a name", () => {
    expect(render([code("API_KEY"), plain("を足す")])).not.toContain(
      "<wbr/><span",
    );
  });

  test("keeps the name of an operation after a sentence whole", () => {
    expect(
      render([code("a"), plain("を押して"), quotedLabel("承認")]),
    ).toContain(
      '</span></span><span class="whitespace-nowrap">「承認」</span>',
    );
  });
});
