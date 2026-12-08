import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { CommandBlock } from "@/client/components/command-block";

describe("CommandBlock", () => {
  test("keeps leading and repeated spaces as they were written", () => {
    const html = renderToStaticMarkup(<CommandBlock run="  bun   test" />);

    expect(html).toContain("whitespace-pre-wrap");
  });

  test("still breaks a word that is longer than the line", () => {
    const html = renderToStaticMarkup(<CommandBlock run="bun test" />);

    expect(html).toContain("wrap-anywhere");
  });

  test("shows the spaces in the text", () => {
    const html = renderToStaticMarkup(<CommandBlock run="  bun   test" />);

    expect(html).toContain(">  bun   test<");
  });
});
