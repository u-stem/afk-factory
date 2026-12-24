import mermaid from "mermaid";

import type { DiagramDrawing } from "@/client/lib/diagram-message";

// 図の字体。画面の字体(src/client/styles/globals.css の `--font-sans`)のうち、絵文字の前までと同じ並びにする。
// 図は `<img>` の中に描くので、ページの CSS の字体と変数は届かない。
const FONT_FAMILY = `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Noto Sans", "Yu Gothic UI", Meiryo, Arial, sans-serif`;
const FONT_SIZE = "13px";

/** 図の色。どれも、画面のトークンと同じ見え方の、不透明な灰色である。 */
type Palette = {
  /** 図の地と、線の上の文字の地。`--background` と同じ。 */
  readonly background: string;
  /** 文字。`--foreground` と同じ。 */
  readonly text: string;
  /** 箱の地。`--muted` と同じ。 */
  readonly fill: string;
  /** 箱をまとめる枠の地。箱と地の間の濃さにして、中の箱が見えるようにする。 */
  readonly group: string;
  /** 箱の輪郭。`--border` は、図の線としては薄すぎるので、濃くする。 */
  readonly outline: string;
  /** 矢印と、つなぐ線。`--muted-foreground` と同じ。 */
  readonly line: string;
};

/**
 * 明るい配色と暗い配色の、図の色。
 *
 * トークンと同じ色であることは、`render-diagram.medium.test.ts` が確かめる。
 */
export const DIAGRAM_PALETTES = {
  light: {
    background: "#ffffff",
    text: "#0a0a0a",
    fill: "#f5f5f5",
    group: "#fafafa",
    outline: "#a3a3a3",
    line: "#6f6f6f",
  },
  dark: {
    background: "#0a0a0a",
    text: "#fafafa",
    fill: "#262626",
    group: "#171717",
    outline: "#6f6f6f",
    line: "#a1a1a1",
  },
} as const satisfies Record<"light" | "dark", Palette>;

// 図の文が、文の中の設定(`%%{init}%%` と frontmatter)で変えられない項目。
// 色と字体を変えられると、暗い配色で読めない図になる。箱や線ごとの色(`style` など)は設定ではないので、ここでは止まらない(`OWN_COLOURS`)。ほかの項目は、Mermaid の既定が守る(`securityLevel` など)。
const LOCKED_KEYS = [
  "secure",
  "securityLevel",
  "startOnLoad",
  "maxTextSize",
  "maxEdges",
  "theme",
  "themeVariables",
  "themeCSS",
  "fontFamily",
  "fontSize",
  "look",
];

// Mermaid の色の名前に、図の色を割り当てる。名前を挙げない色は、Mermaid が、ここの色から決める。
function themeVariables(palette: Palette) {
  const { background, text, fill, group, outline, line } = palette;
  return {
    background,
    fontFamily: FONT_FAMILY,
    fontSize: FONT_SIZE,
    mainBkg: fill,
    primaryColor: fill,
    primaryBorderColor: outline,
    primaryTextColor: text,
    secondaryColor: group,
    tertiaryColor: group,
    nodeBorder: outline,
    nodeTextColor: text,
    textColor: text,
    titleColor: text,
    lineColor: line,
    signalColor: line,
    clusterBkg: group,
    clusterBorder: outline,
    edgeLabelBackground: background,
    noteBkgColor: background,
    noteBorderColor: outline,
    noteTextColor: text,
    rowOdd: background,
    rowEven: group,
    dropShadow: "none",
  };
}

// 図の種類ごとの、箱と線の間。Mermaid の既定は広く、箱が3つの図でも、詳細の画面の本文(幅504px)からあふれるので、詰める。
// シーケンス図の下の端の、同じ名前の繰り返し(`mirrorActors`)は、長い図のためのものなので出さない。
const SPACING = {
  sequence: {
    actorMargin: 24,
    width: 110,
    height: 40,
    messageMargin: 28,
    diagramMarginX: 4,
    diagramMarginY: 4,
    mirrorActors: false,
  },
  flowchart: {
    nodeSpacing: 28,
    rankSpacing: 32,
    padding: 10,
    diagramPadding: 4,
    minNodeWidth: 0,
  },
  state: { nodeSpacing: 28, rankSpacing: 32, padding: 10, minNodeWidth: 0 },
  er: {
    nodeSpacing: 40,
    rankSpacing: 48,
    entityPadding: 10,
    diagramPadding: 4,
  },
  class: { nodeSpacing: 28, rankSpacing: 36, padding: 10 },
} as const;

// 画面の本文と同じ字の滑らかさにする(src/client/index.css の `antialiased`)。画像の中には、ページの指定が届かないため。
// Mermaid の設定(`themeCSS`)では、この指定が落ちるので、描いた SVG の根の直後に足す。
const SMOOTHING = "<style>svg{-webkit-font-smoothing:antialiased}</style>";

function smoothed(svg: string): string {
  return svg.replace(">", () => `>${SMOOTHING}`);
}

// 図の文が、自分で色を決めているか。シーケンス図の `rect` と `box`、`style` と `classDef` と `linkStyle` の色、C4 の図の `UpdateElementStyle` と `UpdateRelStyle`、四象限の図の点の `color` である。
// Mermaid は、これらの語の大文字と小文字を区別しない。
// 広めに見分ける。色のない `box` や、箱の文字を取り違えても、暗い配色で明るい図が出るだけで、読めなくはならない。
const OWN_COLOURS =
  /(?:^|[;\n])[ \t]*(?:rect|box)\s|\b(?:style|classDef|linkStyle)\s[^;\n]*(?:fill|stroke|color)\s*:|\bUpdate(?:Element|Rel)Style[ \t]*\(|\][^;\n\]]*\bcolor\s*:/i;

// 明るい配色の図に、明るい地を敷く。
function onLightGround(svg: string): string {
  return svg.replace(
    ">",
    () =>
      `><style>svg{background:${DIAGRAM_PALETTES.light.background}}</style>`,
  );
}

async function drawIn(
  palette: Palette,
  source: string,
  availableWidth: number,
) {
  return mermaid.render("diagram", source, {
    availableWidth,
    config: {
      securityLevel: "strict",
      secure: LOCKED_KEYS,
      theme: "base",
      themeVariables: themeVariables(palette),
      fontFamily: FONT_FAMILY,
      ...SPACING,
    },
  });
}

/**
 * Mermaid の文を、明るい配色と暗い配色の SVG にする。
 *
 * 2つの配色を先に描いておく。テーマを替えたときに、描き直しを待たずに、画面と同じ1フレームで替えるためである。
 * DOM を使わないので、Web Worker の中で動く。
 *
 * 文が自分で色を決めている図は、暗い配色でも、明るい配色の図を、明るい地に載せて出す。
 * 書いた人は、明るい地で読める色を選ぶことが多く、暗い配色の白い字を重ねると、読めなくなるため。
 *
 * @param source Mermaid の文。エージェントが書いた、信頼しない文のことがある。
 * @param availableWidth 図を置く場所の幅(px)。狭ければ、Mermaid が間を詰めるか、横に流れる図を縦に組み替える。
 * @returns 2つの SVG と、図の大きさ。
 * @throws 文の誤りか、知らない種類の図で、描けないとき。
 */
export async function renderDiagram(
  source: string,
  availableWidth: number,
): Promise<DiagramDrawing> {
  const light = await drawIn(DIAGRAM_PALETTES.light, source, availableWidth);
  const dark = OWN_COLOURS.test(source)
    ? onLightGround(light.svg)
    : (await drawIn(DIAGRAM_PALETTES.dark, source, availableWidth)).svg;
  return {
    light: smoothed(light.svg),
    dark: smoothed(dark),
    width: Math.ceil(light.width),
    height: Math.ceil(light.height),
  };
}
