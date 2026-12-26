import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { ExternalLink } from "@/client/components/external-link";

const HREF = "https://github.com/acme/web/pull/7";

describe("ExternalLink", () => {
  test("shows the arrow all the time by default", () => {
    expect(
      renderToStaticMarkup(<ExternalLink href={HREF}>#7</ExternalLink>),
    ).not.toContain("opacity-0");
  });

  test("hides a quiet arrow until the link is pointed at or focused", () => {
    expect(
      renderToStaticMarkup(
        <ExternalLink href={HREF} quietArrow>
          #7
        </ExternalLink>,
      ),
    ).toMatch(
      /opacity-0.*group-hover\/external:opacity-100.*group-focus-visible\/external:opacity-100/,
    );
  });

  test("tells a screen reader about the new tab even with a quiet arrow", () => {
    expect(
      renderToStaticMarkup(
        <ExternalLink href={HREF} quietArrow>
          #7
        </ExternalLink>,
      ),
    ).toContain("(新しいタブで開く)");
  });
});
