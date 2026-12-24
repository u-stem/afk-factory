import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { DiagramView } from "@/client/components/diagram-view";
import type { DiagramDrawing } from "@/client/lib/diagram-message";

const DRAWING: DiagramDrawing = {
  light: '<svg id="light">"&#</svg>',
  dark: '<svg id="dark"></svg>',
  width: 400,
  height: 200,
};

function render(
  drawing: DiagramDrawing | null | undefined,
  waiting = false,
): string {
  return renderToStaticMarkup(
    <DiagramView
      drawing={drawing}
      source="A --> B"
      waiting={waiting}
      fallback={<code>A --&gt; B</code>}
    />,
  );
}

describe("DiagramView", () => {
  test("shows the drawings as images, never as elements of the page", () => {
    expect(render(DRAWING)).not.toContain("<svg");
  });

  test.each([
    ["light", "dark:hidden"],
    ["dark", "hidden dark:block"],
  ] as const)("shows the drawing of the theme (%s)", (theme, className) => {
    const image = render(DRAWING)
      .split("<img")
      .find((part) => part.includes(encodeURIComponent(DRAWING[theme])));

    expect(image).toContain(className);
  });

  test("names the image as a diagram", () => {
    expect(render(DRAWING)).toContain('alt="図"');
  });

  test("shrinks a drawing only as far as its text can be read", () => {
    expect(render(DRAWING)).toContain("max-width:max(100%, 340px)");
  });

  // いつも付けると、あふれていないときも、端に薄い線が漏れて見える。
  test("shows the shadow of the edges only while the box overflows", () => {
    expect(render(DRAWING)).toMatch(
      /class="[^"]*(?<!\S)\[&amp;\[role=region\]\]:scroll-shadow-x/,
    );
  });

  test("tells the text of the diagram to a screen reader", () => {
    expect(render(DRAWING)).toContain('<pre class="sr-only">A --&gt; B</pre>');
  });

  test("shows the written text when the diagram cannot be drawn", () => {
    expect(render(null)).toBe("<code>A --&gt; B</code>");
  });

  test("shows nothing at the start of the wait", () => {
    expect(render(undefined)).not.toContain("図を描いています");
  });

  test("tells that it is drawing when the wait goes on", () => {
    expect(render(undefined, true)).toContain("図を描いています");
  });
});
