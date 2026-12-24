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
  /** 箱の中の文字。`--foreground` と同じ。 */
  readonly text: string;
  /** 線の上の文字。箱より控えめにする。`--muted-foreground` と同じ。 */
  readonly label: string;
  /** 箱の地。`--card` と同じ。 */
  readonly fill: string;
  /** 箱をまとめる枠と、レーンの地。箱と地の間の濃さにして、中の箱が見えるようにする。 */
  readonly group: string;
  /** 箱と枠の輪郭。`--border` は、図の線としては薄すぎるので、濃くする。 */
  readonly outline: string;
  /** 矢印と、つなぐ線。地との比が 3:1 を超える、いちばん控えめな濃さにする。 */
  readonly line: string;
  /** 箱の影。地と箱が同じ白になる、明るい配色だけに付ける。 */
  readonly shadow: string;
};

/**
 * 明るい配色と暗い配色の、図の色。
 *
 * トークンと同じ色であることと、線の濃さは、`render-diagram.medium.test.ts` が確かめる。
 */
export const DIAGRAM_PALETTES = {
  light: {
    background: "#ffffff",
    text: "#0a0a0a",
    label: "#6f6f6f",
    fill: "#ffffff",
    group: "#fafafa",
    outline: "#d4d4d4",
    line: "#8f8f8f",
    shadow: "drop-shadow(0 1px 2px rgb(0 0 0 / 0.07))",
  },
  dark: {
    background: "#0a0a0a",
    text: "#fafafa",
    label: "#a1a1a1",
    fill: "#171717",
    group: "#101010",
    outline: "#404040",
    line: "#737373",
    shadow: "none",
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

// Mermaid のテーマ(`redux`)に重ねる、色と形の値。名前を挙げない値は、テーマのものになる。
// 形は、矢じりを小さく、線を細くして、箱の中の文字を目立たせる。
function themeVariables(palette: Palette) {
  const { background, text, label, fill, group, outline, line, shadow } =
    palette;
  return {
    background,
    fontFamily: FONT_FAMILY,
    fontSize: FONT_SIZE,
    fontWeight: 500,
    strokeWidth: 1,
    clusterStrokeWidth: 1,
    radius: 8,
    diamondRadius: 4,
    dropShadow: shadow,
    arrowheadGap: 3,
    arrowheadLength: 6,
    arrowheadWidth: 6.5,
    nodePaddingX: 16,
    nodePaddingY: 8,
    stadiumPaddingX: 32,
    stadiumPaddingY: 16,
    mainBkg: fill,
    nodeBorder: outline,
    nodeTextColor: text,
    textColor: text,
    titleColor: label,
    lineColor: line,
    arrowheadColor: line,
    edgeLabelBackground: background,
    clusterBkg: group,
    clusterBorder: outline,
    frameBorder: outline,
    noteBkgColor: group,
    noteBorderColor: outline,
    noteTextColor: text,
    rowOdd: fill,
    rowEven: group,
    actorTextColor: text,
    actorLineColor: outline,
    actorGlyphBand: 0,
    actorFooterPadding: 0,
    signalColor: line,
    signalTextColor: text,
    labelBoxBorderColor: outline,
    labelTextColor: label,
    loopTextColor: label,
    activationBkgColor: group,
    activationBorderColor: outline,
  };
}

// 図の種類ごとの、箱と線の間。Mermaid の既定は広く、箱が3つの図でも、詳細の画面の本文(幅504px)からあふれるので、詰める。
// 短い言葉の箱は、幅を揃える(`minNodeWidth`)。縦に並ぶ箱の端が揃い、流れを追いやすくなるため。
// まとめる枠の題は、線と重ならない場所を、Mermaid に選ばせる(`groupTitlePosition`)。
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
    nodeSpacing: 32,
    rankSpacing: 32,
    diagramPadding: 4,
    minNodeWidth: 56,
    wrappingWidth: 240,
  },
  state: { nodeSpacing: 32, rankSpacing: 32, minNodeWidth: 56 },
  er: {
    nodeSpacing: 40,
    rankSpacing: 48,
    entityPadding: 10,
    diagramPadding: 4,
  },
  class: { nodeSpacing: 32, rankSpacing: 36, padding: 10 },
} as const;

// Mermaid の変数では変えられない見た目。13 は、`themeCSS` を受け付けないので、描いた SVG の根の直後に足す。
// - 字の滑らかさは、画面の本文と同じにする(src/client/index.css の `antialiased`)。画像の中には、ページの指定が届かないため
// - `[ ]` の箱とまとめる枠は、どのテーマでも角ばるので、丸める
// - 線の上の文字と枠は、線と同じ濃さで目立ちすぎるので、弱める。図の文が決めた色(変数でない値)は、そのまま残す
function finishingStyle({ label, outline }: Palette): string {
  return [
    "svg{-webkit-font-smoothing:antialiased}",
    ".node>rect:only-of-type:not([rx]):not(.outer-path){rx:8px}",
    ".cluster>rect:only-of-type,.note{rx:8px}",
    `.edgeLabel>rect[stroke^="var("]{stroke:${outline}}`,
    `.edgeLabel>text[fill^="var("]{fill:${label}}`,
    ".actor-line,.messageLine0,.messageLine1,.loopLine{stroke-width:1px}",
  ].join("");
}

// 図の文が、自分で色を決めているか。シーケンス図の `rect` と `box`、`style` と `classDef` と `linkStyle` の色、C4 の図の `UpdateElementStyle` と `UpdateRelStyle`、四象限の図の点の `color` である。
// Mermaid は、これらの語の大文字と小文字を区別しない。
// 広めに見分ける。色のない `box` や、箱の文字を取り違えても、暗い配色で明るい図が出るだけで、読めなくはならない。
const OWN_COLOURS =
  /(?:^|[;\n])[ \t]*(?:rect|box)\s|\b(?:style|classDef|linkStyle)\s[^;\n]*(?:fill|stroke|color)\s*:|\bUpdate(?:Element|Rel)Style[ \t]*\(|\][^;\n\]]*\bcolor\s*:/i;

// SVG の根の直後に、CSS を足す。
function styled(svg: string, css: string): string {
  return svg.replace(">", () => `><style>${css}</style>`);
}

// 明るい配色の図に、明るい地を敷く。
function onLightGround(svg: string): string {
  return styled(svg, `svg{background:${DIAGRAM_PALETTES.light.background}}`);
}

/**
 * 図を描く設定を作る。
 *
 * @param theme 画面の配色。
 * @returns Mermaid に渡す設定。
 */
export function diagramConfig(theme: "light" | "dark") {
  return {
    securityLevel: "strict",
    secure: LOCKED_KEYS,
    theme: theme === "light" ? "redux" : "redux-dark",
    themeVariables: themeVariables(DIAGRAM_PALETTES[theme]),
    fontFamily: FONT_FAMILY,
    groupTitlePosition: "auto",
    ...SPACING,
  } as const;
}

async function drawIn(
  theme: "light" | "dark",
  source: string,
  availableWidth: number,
) {
  const drawn = await mermaid.render("diagram", source, {
    availableWidth,
    config: diagramConfig(theme),
  });
  return {
    ...drawn,
    svg: styled(drawn.svg, finishingStyle(DIAGRAM_PALETTES[theme])),
  };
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
  const light = await drawIn("light", source, availableWidth);
  const dark = OWN_COLOURS.test(source)
    ? onLightGround(light.svg)
    : (await drawIn("dark", source, availableWidth)).svg;
  return {
    light: light.svg,
    dark,
    width: Math.ceil(light.width),
    height: Math.ceil(light.height),
  };
}
