import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { DisclosureBody } from "@/client/components/disclosure";

function body(show: boolean): string {
  return renderToStaticMarkup(
    <DisclosureBody bodyId="body-1" show={show}>
      <p>中身</p>
    </DisclosureBody>,
  );
}

describe("DisclosureBody", () => {
  test("keeps the element that the button points at while closed", () => {
    expect(body(false)).toBe('<div id="body-1"></div>');
  });

  test("shows its content while open", () => {
    expect(body(true)).toContain("<p>中身</p>");
  });
});
