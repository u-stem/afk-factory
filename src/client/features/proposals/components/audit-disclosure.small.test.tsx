import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  DisclosureBody,
  DisclosureButton,
} from "@/client/features/proposals/components/audit-disclosure";

function button(open: boolean): string {
  return renderToStaticMarkup(
    <DisclosureButton
      label="根拠"
      open={open}
      bodyId="body-1"
      onToggle={() => undefined}
    />,
  );
}

function body(show: boolean): string {
  return renderToStaticMarkup(
    <DisclosureBody bodyId="body-1" show={show}>
      <p>中身</p>
    </DisclosureBody>,
  );
}

describe("DisclosureButton", () => {
  test("is named by its label", () => {
    expect(button(false)).toContain("根拠</button>");
  });

  test("says that it is closed", () => {
    expect(button(false)).toContain('aria-expanded="false"');
  });

  test("says that it is open", () => {
    expect(button(true)).toContain('aria-expanded="true"');
  });

  test("points at the body it opens", () => {
    expect(button(false)).toContain('aria-controls="body-1"');
  });

  test("hides the arrow from assistive technology", () => {
    expect(button(false)).toContain('aria-hidden="true"');
  });
});

describe("DisclosureBody", () => {
  test("keeps the element that the button points at while closed", () => {
    expect(body(false)).toBe('<div id="body-1"></div>');
  });

  test("shows its content while open", () => {
    expect(body(true)).toContain("<p>中身</p>");
  });
});
