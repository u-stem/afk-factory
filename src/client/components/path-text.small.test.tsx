import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { PathText } from "@/client/components/path-text";

describe("PathText", () => {
  test("allows a line break after a slash", () => {
    const html = renderToStaticMarkup(<PathText text="src/a/b" />);

    expect(html).toContain("<wbr/>");
  });

  test("keeps the word after a hyphen with the hyphen", () => {
    const html = renderToStaticMarkup(<PathText text="--frozen-lockfile" />);

    expect(html).toContain("keep-with-previous");
  });

  test("keeps the text as it was written", () => {
    const html = renderToStaticMarkup(<PathText text="src/a-b" />);

    expect(html.replaceAll(/<[^>]*>/g, "")).toBe("src/a-b");
  });
});
