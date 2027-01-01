import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { WrappedText } from "@/client/components/wrapped-text";

describe("WrappedText", () => {
  test("lets a sentence break anywhere", () => {
    expect(
      renderToStaticMarkup(<WrappedText text="停止はありません。" />),
    ).toBe('<span class="wrap-anywhere">停止はありません。</span>');
  });

  test("keeps a number with the word that counts", () => {
    expect(renderToStaticMarkup(<WrappedText text="指摘は2件" />)).toContain(
      '<span class="whitespace-nowrap">2件</span>',
    );
  });

  test("keeps a path whole", () => {
    expect(
      renderToStaticMarkup(<WrappedText text="docs/ui/products.md を直す" />),
    ).toContain('doc<span class="whitespace-nowrap">s/ui/p</span>');
  });

  test("lets a path break after its slashes when asked to", () => {
    expect(
      renderToStaticMarkup(
        <WrappedText text="docs/ui/products.md を直す" breakPaths />,
      ),
    ).toContain('doc<span class="whitespace-nowrap">s/</span><wbr/>');
  });
});
