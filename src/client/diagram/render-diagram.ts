import mermaid, { type MermaidConfig } from "mermaid";

import type { DiagramDrawing } from "@/client/lib/diagram-message";

// 図の字体。画面の字体(src/client/styles/globals.css の `--font-sans`)のうち、絵文字の前までと同じ並びにする。
// 図は `<img>` の中に描くので、ページの CSS の字体と変数は届かない。
const FONT_FAMILY = `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Noto Sans", "Yu Gothic UI", Meiryo, Arial, sans-serif`;
const FONT_SIZE = "13px";

/** 枠の色と、その中に敷く淡い地の色の組。 */
type Tint = { readonly outline: string; readonly fill: string };

/** 図の色。`waiting` と `hues` のほかは、画面のトークンと同じ見え方の、不透明な灰色である。 */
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
  /** 人を待つ所(`WAITING_CLASS`)の箱。 */
  readonly waiting: Tint;
  /** 表と登場人物を見分ける色(`HUED_TYPES`)。並び順に使い、足りなければ先頭に戻る。隣どうしの色相を離す。 */
  readonly hues: readonly Tint[];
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
    waiting: { outline: "#e0a94a", fill: "#fff8ea" },
    hues: [
      { outline: "#8fb0e8", fill: "#f5f8fe" },
      { outline: "#e3b273", fill: "#fef9f2" },
      { outline: "#7cc4b4", fill: "#f3fbf9" },
      { outline: "#b9a2e6", fill: "#f9f7fe" },
      { outline: "#e59fb0", fill: "#fef6f8" },
      { outline: "#a3c37c", fill: "#f8fbf3" },
    ],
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
    waiting: { outline: "#a87a2c", fill: "#2a2112" },
    hues: [
      { outline: "#47659b", fill: "#151b26" },
      { outline: "#8a6536", fill: "#231c13" },
      { outline: "#38796b", fill: "#13211e" },
      { outline: "#6d589c", fill: "#1d1928" },
      { outline: "#8f5162", fill: "#25171b" },
      { outline: "#5f7a3d", fill: "#1a2013" },
    ],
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

// 見た目を整える図の種類(`mermaid.detectType` の名前)。箱と線でできた図だけである。
// ほかの種類(マインドマップ、年表、円グラフなど)は、枠線の色を文字に使うなど、同じ変数を別の所に使う。
// 同じ値を渡すと、文字が読めなくなる。色で項目を見分ける図も多いので、Mermaid の既定のテーマの色を、そのまま使う。
// 種類を足すときは、明るい配色と暗い配色で描いて、目で見る。
const REFINED_TYPES: ReadonlySet<string> = new Set([
  "flowchart-v2",
  "flowchart-elk",
  "swimlane",
  "sequence",
  "er",
  "stateDiagram",
  "classDiagram",
  "block",
]);

// 整える種類のうち、表と登場人物を色で見分ける図。名前は箱の中に書いてあるので、色が見えなくても読める。
const HUED_TYPES: ReadonlySet<string> = new Set(["er", "sequence"]);

// 人を待つ所の箱に付けるクラスの名前。図の文が `:::waiting` と書く。
// 色を図の文(`classDef`)に書くと、暗い配色でも明るい図になる(`OWN_COLOURS`)ので、名前だけを書かせて、色はここで決める。
const WAITING_CLASS = "waiting";

// 箱の形を描く要素。まとまり(`g`)は含めない。中の文字が、色を継いで読めなくなるため。
const SHAPES = ":is(rect,circle,ellipse,polygon,path)";

// 整える種類の図の、色と形。Mermaid のテーマ(`redux`)に重ねる。名前を挙げない値は、テーマのものになる。
// 形は、矢じりを小さく、線を細くして、箱の中の文字を目立たせる。
function refinedVariables(palette: Palette) {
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
    actorTextColor: text,
    actorLineColor: outline,
    actorGlyphBand: 0,
    actorFooterPadding: 0,
    signalColor: line,
    signalTextColor: text,
    sequenceNumberColor: background,
    labelBoxBorderColor: outline,
    labelTextColor: label,
    loopTextColor: label,
  };
}

// 図の種類ごとの、箱と線の間。Mermaid の既定は広く、箱が3つの図でも、詳細の画面の本文(窓の幅が1280px で約560px)からあふれるので、詰める。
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
  // 縦の間は、両端の印(「0件か多数」は箱から34px)と、線の上の名前(高さ約24px)が重ならない広さにする。
  er: {
    nodeSpacing: 40,
    rankSpacing: 72,
    entityPadding: 10,
    diagramPadding: 4,
  },
  class: { nodeSpacing: 32, rankSpacing: 36, padding: 10 },
} as const;

// Mermaid の変数では変えられない見た目。13 は、`themeCSS` を受け付けないので、描いた SVG の根の直後に足す。
// - `[ ]` の箱とまとめる枠は、どのテーマでも角ばるので、丸める
// - 線の上の文字と枠は、線と同じ濃さで目立ちすぎるので、弱める
// - 人を待つ所の箱は、色を付ける
//
// 図の文が決めた色(変数でない値)は、どれもそのまま残す。
function finishingStyle({ label, outline, waiting }: Palette): string {
  return [
    ".node>rect:only-of-type:not([rx]):not(.outer-path):not(.fork-join){rx:8px}",
    ".cluster>rect:only-of-type,.note{rx:8px}",
    `.edgeLabel>rect[stroke^="var("]{stroke:${outline}}`,
    `.edgeLabel>text[fill^="var("]{fill:${label}}`,
    `.node.${WAITING_CLASS}>${SHAPES}[fill^="var("]{fill:${waiting.fill}}`,
    `.node.${WAITING_CLASS}>${SHAPES}[stroke^="var("]{stroke:${waiting.outline}}`,
    ".actor-line,.messageLine0,.messageLine1,.loopLine{stroke-width:1px}",
  ].join("");
}

// 画面の本文と同じ字の滑らかさ(src/client/index.css の `antialiased`)。画像の中には、ページの指定が届かないため、図の種類によらず足す。
const SMOOTHING = "svg{-webkit-font-smoothing:antialiased}";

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

// 整える種類の図の、テーマと変数。色で見分ける種類だけ、色を順に使うテーマ(`-color`)にして、色の一覧を渡す。
// 一覧は、色を使わないテーマでも、レーンの地に付く。ほかの種類には渡さない。
function refinedLook(
  theme: "light" | "dark",
  type: string,
): Pick<MermaidConfig, "theme" | "themeVariables"> {
  const palette = DIAGRAM_PALETTES[theme];
  const variables = refinedVariables(palette);
  if (!HUED_TYPES.has(type)) {
    return {
      theme: theme === "light" ? "redux" : "redux-dark",
      themeVariables: variables,
    };
  }
  return {
    theme: theme === "light" ? "redux-color" : "redux-dark-color",
    themeVariables: {
      ...variables,
      borderColorArray: palette.hues.map((hue) => hue.outline),
      bkgColorArray: palette.hues.map((hue) => hue.fill),
    },
  };
}

/**
 * 図を描く設定を作る。
 *
 * @param theme 画面の配色。
 * @param type 図の種類(`mermaid.detectType` の名前)。
 * @returns Mermaid に渡す設定。
 */
export function diagramConfig(
  theme: "light" | "dark",
  type: string,
): MermaidConfig {
  return {
    securityLevel: "strict",
    secure: LOCKED_KEYS,
    ...(REFINED_TYPES.has(type)
      ? refinedLook(theme, type)
      : {
          theme: theme === "light" ? "default" : "dark",
          themeVariables: { fontFamily: FONT_FAMILY, fontSize: FONT_SIZE },
        }),
    fontFamily: FONT_FAMILY,
    groupTitlePosition: "auto",
    ...SPACING,
  };
}

async function drawIn(
  theme: "light" | "dark",
  source: string,
  availableWidth: number,
) {
  const type = mermaid.detectType(source);
  const drawn = await mermaid.render("diagram", source, {
    availableWidth,
    config: diagramConfig(theme, type),
  });
  const finishing = REFINED_TYPES.has(type)
    ? finishingStyle(DIAGRAM_PALETTES[theme])
    : "";
  return { ...drawn, svg: styled(drawn.svg, `${SMOOTHING}${finishing}`) };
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
