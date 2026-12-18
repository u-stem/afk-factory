import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import {
  DISCLOSED_LIST_LABEL,
  DisclosedList,
  DisclosedListView,
} from "@/client/features/work-items/components/disclosed-list";

function view(open: boolean): string {
  return renderToStaticMarkup(
    <DisclosedListView
      lead={<span>42件</span>}
      open={open}
      bodyId="paths-1"
      onToggle={() => {}}
    >
      <ul>
        <li>src/a.ts</li>
      </ul>
    </DisclosedListView>,
  );
}

describe("DisclosedListView", () => {
  test("puts the lead before the button", () => {
    expect(view(false)).toContain("<span>42件</span><button");
  });

  test("names the button by what it opens", () => {
    expect(view(false)).toContain(`${DISCLOSED_LIST_LABEL}</button>`);
  });

  test("tells a reader that the list is closed", () => {
    expect(view(false)).toContain('aria-expanded="false"');
  });

  test("points the button at the element that holds the list", () => {
    expect(view(false)).toContain('aria-controls="paths-1"');
  });

  test("keeps the element that the button points at while closed", () => {
    expect(view(false)).toContain('<div id="paths-1">');
  });

  test("leaves the list out while closed", () => {
    expect(view(false)).not.toContain("src/a.ts");
  });

  test("tells a reader that the list is open", () => {
    expect(view(true)).toContain('aria-expanded="true"');
  });

  test("shows the list while open", () => {
    expect(view(true)).toContain("src/a.ts");
  });
});

describe("DisclosedList", () => {
  test("starts closed", () => {
    const html = renderToStaticMarkup(
      <DisclosedList lead={<span>3件</span>}>
        <p>src/a.ts</p>
      </DisclosedList>,
    );

    expect([
      html.includes('aria-expanded="false"'),
      html.includes("src/a.ts"),
    ]).toEqual([true, false]);
  });
});
