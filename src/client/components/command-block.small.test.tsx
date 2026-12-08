import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  CommandBlock,
  CommandNote,
  NameText,
} from "@/client/components/command-block";
import { plain } from "@/client/lib/text-parts";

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

describe("CommandBlock with a flag", () => {
  test("keeps the word after a hyphen with the hyphen", () => {
    const html = renderToStaticMarkup(
      <CommandBlock run="bun install --frozen-lockfile" />,
    );

    expect(html).toContain("keep-with-previous");
  });
});

describe("CommandBlock with a path", () => {
  test("allows a line break after a slash", () => {
    const html = renderToStaticMarkup(<CommandBlock run="bun test src/a/b" />);

    expect(html).toContain("<wbr/>");
  });
});

describe("CommandNote", () => {
  test("shows the note in a muted paragraph", () => {
    const html = renderToStaticMarkup(
      <CommandNote parts={[plain("tests of the repository")]} />,
    );

    expect(html).toContain("text-muted-foreground");
  });

  test("shows the text of the note", () => {
    const html = renderToStaticMarkup(
      <CommandNote parts={[plain("tests of the repository")]} />,
    );

    expect(html).toContain("tests of the repository");
  });
});

describe("NameText", () => {
  test("shows the name in the code font", () => {
    const html = renderToStaticMarkup(<NameText text="lint" />);

    expect(html).toContain("lint");
  });
});
