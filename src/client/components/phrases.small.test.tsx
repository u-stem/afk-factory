import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { Phrases } from "@/client/components/phrases";

describe("Phrases", () => {
  test("lets a path break after its slashes when asked to", () => {
    const html = renderToStaticMarkup(
      <Phrases text="docs/ui/products.md を直す" breakPaths />,
    );

    expect(html).toContain(
      'doc<span class="whitespace-nowrap">s/</span><wbr/>',
    );
  });

  test("keeps a path whole when not asked to break it", () => {
    const html = renderToStaticMarkup(
      <Phrases text="docs/ui/products.md を直す" />,
    );

    expect(html).toContain('doc<span class="whitespace-nowrap">s/ui/p</span>');
  });

  test("keeps a leading space with the character before the phrase", () => {
    const html = renderToStaticMarkup(
      <Phrases text=" です。確かめる" edges={{ before: "x" }} />,
    );

    expect(html).toContain(
      '<span class="whitespace-nowrap keep-with-previous"> で</span>',
    );
  });

  test("puts no break mark before a phrase that starts with a space", () => {
    const html = renderToStaticMarkup(
      <Phrases text="`afkctl` が `RangeError` で終わる" />,
    );

    expect(html).not.toContain("<wbr/> ");
  });

  test("keeps a trailing space with the character after the phrase", () => {
    const html = renderToStaticMarkup(
      <Phrases text="確かめる。わかる " edges={{ after: "x" }} />,
    );

    expect(html).toContain('<span class="whitespace-nowrap">る </span>');
  });
});
