import { describe, expect, test } from "bun:test";

import {
  DIAGRAM_PALETTES,
  renderDiagram,
} from "@/client/diagram/render-diagram";

const WIDTH = 504;
const FLOW = "flowchart LR\n  A[準備] --> B[設計] --> C[実装] --> D[検証]";

describe("renderDiagram", () => {
  test.each([
    ["flowchart", "flowchart LR\n  A[準備] --> B[実装]", "準備"],
    ["sequence", "sequenceDiagram\n  画面->>サーバー: 頼む", "頼む"],
    ["er", 'erDiagram\n  ITEM ||--o{ RUN : "持つ"', "持つ"],
    ["state", "stateDiagram-v2\n  [*] --> 待ち", "待ち"],
    ["class", "classDiagram\n  Order --> Item", "Order"],
  ])("draws the text of the diagram (%s)", async (_case, source, text) => {
    expect((await renderDiagram(source, WIDTH)).light).toContain(text);
  });

  test.each(["light", "dark"] as const)(
    "draws with the colours of the theme (%s)",
    async (theme) => {
      const drawing = await renderDiagram(FLOW, WIDTH);

      const { fill, text } = DIAGRAM_PALETTES[theme];
      expect([
        drawing[theme].includes(fill),
        drawing[theme].includes(text),
      ]).toEqual([true, true]);
    },
  );

  test("returns the size of the drawing in whole pixels", async () => {
    const { light, width, height } = await renderDiagram(FLOW, WIDTH);

    const [, , boxWidth, boxHeight] =
      /viewBox="([^"]+)"/.exec(light)?.[1]?.split(" ").map(Number) ?? [];
    expect([width, height]).toEqual([
      Math.ceil(boxWidth ?? 0),
      Math.ceil(boxHeight ?? 0),
    ]);
  });

  test("turns a sideways flow downwards when the place is narrow", async () => {
    const { width, height } = await renderDiagram(FLOW, 200);

    expect(width).toBeLessThan(height);
  });

  test("keeps a sequence of three within the width of the detail page, after the allowed shrink", async () => {
    const { width } = await renderDiagram(
      "sequenceDiagram\n  履歴の画面->>サーバー: 期間を渡して書き出しを頼む\n  サーバー->>注文の表: 期間の注文を少しずつ読む",
      WIDTH,
    );

    expect(width * 0.85).toBeLessThanOrEqual(WIDTH);
  });

  test.each([
    [
      "a directive",
      `%%{init: {"theme":"forest","themeVariables":{"mainBkg":"#ff0000"}}}%%\n${FLOW}`,
    ],
    [
      "front matter",
      `---\nconfig:\n  theme: forest\n  themeVariables:\n    mainBkg: "#ff0000"\n---\n${FLOW}`,
    ],
  ])("does not let the text change the colours (%s)", async (_case, source) => {
    expect(await renderDiagram(source, WIDTH)).toEqual(
      await renderDiagram(FLOW, WIDTH),
    );
  });

  test("drops a link that runs a script", async () => {
    const { light } = await renderDiagram(
      'flowchart LR\n  A --> B\n  click A "javascript:alert(1)"',
      WIDTH,
    );

    expect(light).not.toContain("javascript:");
  });

  test.each([
    ["a broken text", "flowchart LR\n  A -->"],
    ["an unknown kind", "hello"],
  ])("rejects a text that it cannot draw (%s)", async (_case, source) => {
    expect(
      await renderDiagram(source, WIDTH).then(
        () => "drawn",
        () => "rejected",
      ),
    ).toBe("rejected");
  });
});
