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
  // 色と形の変数(`themeVariables`)の名前の間違いには、Mermaid が警告を出さないので、ここでは見つからない。
  test.each([
    ["light", "flowchart-v2"],
    ["light", "er"],
    ["light", "pie"],
    ["dark", "flowchart-v2"],
    ["dark", "er"],
    ["dark", "pie"],
  ] as const)(
    "has only settings that Mermaid knows (%s, %s)",
    async (theme, type) => {
      const { warnings } = await mermaid.render("diagram", FLOW, {
        config: diagramConfig(theme, type),
      });

      expect(warnings).toEqual([]);
    },
  );
});

// 描いた SVG の、文字の色を集める。`var(--_x)` は、根の style が決める値まで、たどる。
function textColours(svg: string): string[] {
  const root = /<svg[^>]*style="([^"]*)"/.exec(svg)?.[1] ?? "";
  const own = new Map(
    Array.from(root.matchAll(/(--_\w+):([^;]+)/g), ([, name, value]) => [
      name,
      value ?? "",
    ]),
  );
  const resolve = (value: string): string => {
    const name = /var\((--_\w+)\)/.exec(value)?.[1];
    if (name !== undefined) return resolve(own.get(name) ?? "");
    return /#[0-9a-f]{6}/i.exec(value)?.[0] ?? value;
  };
  return Array.from(svg.matchAll(/<text[^>]*\sfill="([^"]+)"/g), ([, fill]) =>
    resolve(fill ?? ""),
  );
}

describe("the kinds that keep the colours of Mermaid", () => {
  // 枠線の色を文字に使う種類がある。整える色を渡すと、文字が地に溶ける。
  test.each([
    ["mindmap", "mindmap\n  root((中心))\n    左"],
    ["timeline", "timeline\n  2024 : 始める"],
    ["git graph", "gitGraph\n  commit\n  branch dev\n  commit"],
  ])(
    "never write a text in the colour of an outline (%s)",
    async (_case, source) => {
      const { light, dark } = await renderDiagram(source, WIDTH);

      expect([
        textColours(light).includes(DIAGRAM_PALETTES.light.outline),
        textColours(dark).includes(DIAGRAM_PALETTES.dark.outline),
        light.includes(DIAGRAM_PALETTES.light.outline),
      ]).toEqual([false, false, false]);
    },
  );

  // 色で項目を見分ける図。整える色を渡すと、どれも灰色に近くなり、見分けがつかない。
  test.each(["light", "dark"] as const)(
    "tell the parts of a pie by hues, not by greys (%s)",
    async (theme) => {
      const drawing = await renderDiagram(
        'pie\n  "A" : 40\n  "B" : 35\n  "C" : 25',
        WIDTH,
      );

      const vivid = Array.from(
        drawing[theme].matchAll(/#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/gi),
        ([hex, ...channels]) => {
          const values = channels.map((channel) =>
            Number.parseInt(channel, 16),
          );
          return Math.max(...values) - Math.min(...values) > 60 ? hex : null;
        },
      ).filter((hex) => hex !== null);
      expect(new Set(vivid).size).toBeGreaterThanOrEqual(3);
    },
  );
});

describe("the kinds that take the greys of the page", () => {
  test.each([
    ["flowchart", "flowchart LR\n  A --> B"],
    ["flowchart with another engine", "flowchart-elk LR\n  A --> B"],
    ["swimlane", "swimlane TB\n  subgraph a [A]\n    x[x]\n  end"],
    ["sequence", "sequenceDiagram\n  A->>B: x"],
    ["er", "erDiagram\n  A ||--o{ B : x"],
    ["state", "stateDiagram-v2\n  [*] --> a"],
    ["class", "classDiagram\n  A --> B"],
    ["block", 'block-beta\n  a["A"]'],
  ])(
    "draw their boxes with the outline of the palette (%s)",
    async (_case, source) => {
      expect((await renderDiagram(source, WIDTH)).dark).toContain(
        DIAGRAM_PALETTES.dark.outline,
      );
    },
  );
});

describe("the hues that tell the boxes apart", () => {
  const huesIn = (svg: string, theme: "light" | "dark") =>
    DIAGRAM_PALETTES[theme].hues.filter(
      ({ outline, fill }) => svg.includes(outline) && svg.includes(fill),
    ).length;

  test.each([
    ["er", "light", "erDiagram\n  A ||--o{ B : x"],
    ["er", "dark", "erDiagram\n  A ||--o{ B : x"],
    ["sequence", "light", "sequenceDiagram\n  A->>B: x"],
    ["sequence", "dark", "sequenceDiagram\n  A->>B: x"],
  ] as const)(
    "give each box its own hue (%s, %s)",
    async (_case, theme, source) => {
      const drawing = await renderDiagram(source, WIDTH);

      expect(huesIn(drawing[theme], theme)).toBe(2);
    },
  );

  test.each([
    ["flowchart", "flowchart LR\n  A --> B"],
    ["state", "stateDiagram-v2\n  a --> b"],
    ["class", "classDiagram\n  A --> B"],
    ["block", 'block-beta\n  a["A"] b["B"]'],
    // 色の一覧を渡すと、色を使わないテーマでも、レーンの地に色が付く。
    [
      "swimlane",
      "swimlane TB\n  subgraph a [A]\n    x[x]\n  end\n  subgraph b [B]\n    y[y]\n  end\n  x --> y",
    ],
  ])("leave the other kinds grey (%s)", async (_case, source) => {
    const { light, dark } = await renderDiagram(source, WIDTH);

    expect([huesIn(light, "light"), huesIn(dark, "dark")]).toEqual([0, 0]);
  });
});

// 待つ所の規則が、実際に色を付ける要素と、その色を集める。
// Bun の HTMLRewriter は `:is()` を読めないので、形ごとの規則に分けて当てる。
function paintedAsWaiting(svg: string): string[] {
  const painted: string[] = [];
  const rewriter = new HTMLRewriter();
  for (const [, shapes = "", condition, paint] of svg.matchAll(
    /\.node\.waiting>:is\(([^)]*)\)([^{]*)\{([^}]*)\}/g,
  )) {
    for (const shape of shapes.split(",")) {
      rewriter.on(`.node.waiting>${shape}${condition}`, {
        element: ({ tagName }) => {
          painted.push(`${tagName} ${paint}`);
        },
      });
    }
  }
  rewriter.transform(svg);
  return painted.toSorted();
}

describe("the places that wait for a person", () => {
  test.each([
    ["flowchart", "light", "flowchart LR\n  A[a]:::waiting --> B[b]"],
    ["flowchart", "dark", "flowchart LR\n  A[a]:::waiting --> B[b]"],
    ["block", "light", 'block-beta\n  a["A"] b["B"]\n  class a waiting'],
  ] as const)(
    "colour only the shape of the box (%s, %s)",
    async (_case, theme, source) => {
      const drawing = await renderDiagram(source, WIDTH);

      const { fill, outline } = DIAGRAM_PALETTES[theme].waiting;
      expect(paintedAsWaiting(drawing[theme])).toEqual([
        `rect fill:${fill}`,
        `rect stroke:${outline}`,
      ]);
    },
  );

  // 表の行は、まとまり(`g`)の中にある。まとまりに色を付けると、行の文字まで同じ色になり、消える。
  test.each([
    ["a table", "erDiagram\n  A:::waiting {\n    int id\n  }"],
    [
      "a box with its own colours",
      "flowchart LR\n  A[a]:::waiting --> B[b]\n  classDef waiting fill:#ff0000,stroke:#00ff00",
    ],
  ])("leave the colours that are already there (%s)", async (_case, source) => {
    const { light } = await renderDiagram(source, WIDTH);

    expect([
      light.includes('class="node default waiting"'),
      paintedAsWaiting(light),
    ]).toEqual([true, []]);
  });
});

describe("the marks at the ends of an er line", () => {
  // 線の上の名前の枠が、「0件か多数」の丸に重なると、件数を読み取れない。
  test("stay clear of the name on the line", async () => {
    const { light } = await renderDiagram("erDiagram\n  A }o--o{ B : x", WIDTH);

    const numbers = (pattern: RegExp) =>
      Array.from(light.matchAll(pattern), (match) =>
        match.slice(1).map(Number),
      );
    const labels = numbers(
      /class="edgeLabel"[^>]*><rect[^>]* y="([\d.]+)"[^>]* height="([\d.]+)"/g,
    );
    const [[top = 0, height = 0] = []] = labels;
    const gaps = numbers(/<circle[^>]* cy="([\d.]+)" r="([\d.]+)"/g).map(
      ([centre = 0, radius = 0]) =>
        Math.max(top - (centre + radius), centre - radius - (top + height)),
    );
    expect([labels.length, ...gaps.map((gap) => gap > 0)]).toEqual([
      1,
      true,
      true,
    ]);
  });
});

describe("the look of a box-and-line diagram", () => {
  const css = async (source: string) =>
    /<style>([^<]*)<\/style>/.exec(
      (await renderDiagram(source, WIDTH)).light,
    )?.[1];

  test("rounds the plain box, which Mermaid draws with sharp corners", async () => {
    expect(await css("flowchart LR\n  A[a]")).toContain(
      ".node>rect:only-of-type:not([rx]):not(.outer-path):not(.fork-join){rx:8px}",
    );
  });

  // 書いた人の色は、属性に値のまま入る。変数の色だけを弱め、値の色には触らない。
  test("weakens the label of a line only when the author gave it no colour", async () => {
    const source = "flowchart LR\n  A -->|x| B\n  linkStyle 0 color:#ff0000";
    const { light } = await renderDiagram(source, WIDTH);

    const { label, outline } = DIAGRAM_PALETTES.light;
    expect([
      /<text[^>]*fill="#ff0000"/.test(light),
      light.includes(`.edgeLabel>text[fill^="var("]{fill:${label}}`),
      light.includes(`.edgeLabel>rect[stroke^="var("]{stroke:${outline}}`),
    ]).toEqual([true, true, true]);
  });
});
