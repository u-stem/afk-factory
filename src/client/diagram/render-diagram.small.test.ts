import { describe, expect, test } from "bun:test";

import mermaid from "mermaid";

import {
  DIAGRAM_PALETTES,
  diagramConfig,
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

  test.each([
    [
      "a coloured part of a sequence",
      "sequenceDiagram\n  rect rgb(240,248,255)\n  A->>B: x\n  end",
    ],
    [
      "a coloured group of a sequence",
      "sequenceDiagram\n  box rgb(255,255,224) G\n  participant A\n  end\n  A->>A: x",
    ],
    ["a styled node", "flowchart LR\n  A --> B\n  style A color:#333"],
    ["a class", "flowchart LR\n  A:::x --> B\n  classDef x fill:#fee"],
    [
      "capital letters",
      "sequenceDiagram\n  Rect rgb(240,248,255)\n  A->>B: x\n  end",
    ],
    [
      "a styled element of a C4 diagram",
      'C4Context\n  Person(a, "A")\n  UpdateElementStyle(a, $bgColor="#fff3b0")',
    ],
    [
      "a coloured point of a quadrant chart",
      "quadrantChart\n  A: [0.3, 0.6] color: #ffff00",
    ],
    ["a styled line", "flowchart LR\n  A --> B; linkStyle 0 stroke:#f00"],
  ])(
    "puts a drawing with its own colours on a light ground in the dark theme (%s)",
    async (_case, source) => {
      const { light, dark } = await renderDiagram(source, WIDTH);

      const ground = "<style>svg{background:#ffffff}</style>";
      expect([dark.includes(ground), dark.replace(ground, "")]).toEqual([
        true,
        light,
      ]);
    },
  );

  test("keeps the dark colours when a class sets no colour", async () => {
    const { dark } = await renderDiagram(
      "flowchart LR\n  A:::x --> B\n  classDef x stroke-dasharray:4 4",
      WIDTH,
    );

    expect(dark).toContain(DIAGRAM_PALETTES.dark.fill);
  });

  test.each(["light", "dark"] as const)(
    "smooths the text like the page (%s)",
    async (theme) => {
      expect((await renderDiagram(FLOW, WIDTH))[theme]).toContain(
        "-webkit-font-smoothing:antialiased",
      );
    },
  );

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

describe("diagramConfig", () => {
  // 名前を間違えた設定と、Mermaid が消した設定は、誤りにならず、黙って既定の見た目に戻る。
  test.each(["light", "dark"] as const)(
    "has only settings that Mermaid knows (%s)",
    async (theme) => {
      const { warnings } = await mermaid.render("diagram", FLOW, {
        config: diagramConfig(theme),
      });

      expect(warnings).toEqual([]);
    },
  );
});

describe("the look of a box", () => {
  test("is round for the plain box, which Mermaid draws with sharp corners", async () => {
    const { light } = await renderDiagram("flowchart LR\n  A[a]", WIDTH);

    expect(light).toContain(
      ".node>rect:only-of-type:not([rx]):not(.outer-path){rx:8px}",
    );
  });

  test("lets the author keep the colour of a line label", async () => {
    const { light } = await renderDiagram(
      "flowchart LR\n  A -->|x| B\n  linkStyle 0 color:#ff0000",
      WIDTH,
    );

    expect(light).toMatch(/<text[^>]*fill="#ff0000"/);
  });
});
