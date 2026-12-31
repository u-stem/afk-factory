import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { ACCENT_IDS } from "@/client/lib/accent";
import { cn } from "@/client/lib/utils";

type Oklch = readonly [lightness: number, chroma: number, hue: number];
type Rgb = readonly [red: number, green: number, blue: number];
type Rule = { selectors: string[]; declarations: ReadonlyMap<string, string> };

const MODES = ["light", "dark"] as const;
const RAW_SUFFIXES = ["", "-foreground", "-text", "-ring"] as const;

const css = await Bun.file(join(import.meta.dir, "globals.css")).text();
const indexCss = await Bun.file(
  join(import.meta.dir, "..", "index.css"),
).text();

// 入れ子のない規則だけを取り出す。@theme や @layer の外側の括弧は、セレクタに含めない。
function parseRules(source: string): Rule[] {
  const withoutComments = source.replaceAll(/\/\*[\s\S]*?\*\//g, "");
  return Array.from(
    withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g),
    (rule) => ({
      selectors: (rule[1] ?? "").split(",").map((selector) => selector.trim()),
      declarations: new Map(
        Array.from(
          (rule[2] ?? "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g),
          (declaration) => [
            declaration[1] ?? "",
            (declaration[2] ?? "").trim(),
          ],
        ),
      ),
    }),
  );
}

const rules = parseRules(css);

function findRule(matches: (rule: Rule) => boolean): Rule {
  const rule = rules.find(matches);
  if (rule === undefined) throw new Error("No matching rule in globals.css");
  return rule;
}

function parseOklch(value: string | undefined): Oklch {
  const match = /^oklch\(([\d.]+)(%?) ([\d.]+) ([\d.]+|none)\)$/.exec(
    value ?? "",
  );
  if (match === null) throw new Error(`Not an oklch color: ${value}`);
  const lightness = Number(match[1]) / (match[2] === "%" ? 100 : 1);
  const hue = match[4] === "none" ? 0 : Number(match[4]);
  return [lightness, Number(match[3]), hue];
}

// OKLCH を線形 sRGB に直す(Björn Ottosson の変換式)。
function linearRgb([lightness, chroma, hue]: Oklch): Rgb {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const red = clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const green = clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const blue = clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return [red, green, blue];
}

// WCAG 2 の相対輝度。
function luminance([red, green, blue]: Rgb): number {
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function rgbContrast(first: Rgb, second: Rgb): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort(
    (x, y) => y - x,
  );
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

function contrast(first: Oklch, second: Oklch): number {
  return rgbContrast(linearRgb(first), linearRgb(second));
}

// 線形 sRGB と、ガンマを掛けた sRGB の間の変換(sRGB の規格の式)。
const encode = (value: number) =>
  value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
const decode = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

// 半透明の色を、地の上に重ねた色。ブラウザと同じく、ガンマを掛けた sRGB で混ぜる。
function composite(color: Oklch, alpha: number, base: Oklch): Rgb {
  const top = linearRgb(color);
  const bottom = linearRgb(base);
  const mix = (index: 0 | 1 | 2) =>
    decode(alpha * encode(top[index]) + (1 - alpha) * encode(bottom[index]));
  return [mix(0), mix(1), mix(2)];
}

// 選んだ文字の地(index.css の ::selection)に混ぜる、アクセント色の割合。
function selectionAlpha(): number {
  const match =
    /::selection\s*\{[^}]*background-color:\s*color-mix\(in oklab, var\(--primary\) (\d+)%, transparent\)/.exec(
      indexCss,
    );
  if (match === null) throw new Error("No ::selection rule in index.css");
  return Number(match[1]) / 100;
}

// 線形 sRGB を OKLab に直す(Björn Ottosson の変換式)。
function oklab([red, green, blue]: Rgb): Rgb {
  const l = Math.cbrt(
    0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue,
  );
  const m = Math.cbrt(
    0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue,
  );
  const s = Math.cbrt(
    0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue,
  );
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

// 2つの地が見分けられるかの目安。OKLab の距離で、0.04 以上を見分けられるとみなす。
const DISTINCT = 0.04;

function distance(first: Rgb, second: Rgb): number {
  const [l1, a1, b1] = oklab(first);
  const [l2, a2, b2] = oklab(second);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

const surfaces = {
  light: findRule(
    (rule) =>
      rule.selectors.includes(":root") && rule.declarations.has("--background"),
  ),
  dark: findRule(
    (rule) =>
      rule.selectors.includes(".dark") && rule.declarations.has("--background"),
  ),
};

for (const id of ACCENT_IDS) {
  for (const mode of MODES) {
    describe(`${id} accent in ${mode} mode`, () => {
      const raw = findRule((rule) =>
        rule.selectors.includes(`[data-accent="${id}"]`),
      );
      const color = (suffix: string) =>
        parseOklch(raw.declarations.get(`--primary-${mode}${suffix}`));
      const surface = (name: string) =>
        parseOklch(surfaces[mode].declarations.get(name));

      test("defines every raw token", () => {
        expect(
          RAW_SUFFIXES.every((suffix) =>
            raw.declarations.has(`--primary-${mode}${suffix}`),
          ),
        ).toBe(true);
      });

      test("keeps button text readable", () => {
        expect(
          contrast(color(""), color("-foreground")),
        ).toBeGreaterThanOrEqual(4.5);
      });

      test("keeps text readable on the background", () => {
        expect(
          contrast(color("-text"), surface("--background")),
        ).toBeGreaterThanOrEqual(4.5);
      });

      test("keeps text readable on the sidebar", () => {
        expect(
          contrast(color("-text"), surface("--sidebar")),
        ).toBeGreaterThanOrEqual(4.5);
      });

      test("keeps selected text readable on the background", () => {
        const highlight = composite(
          color(""),
          selectionAlpha(),
          surface("--background"),
        );

        expect(
          rgbContrast(linearRgb(surface("--foreground")), highlight),
        ).toBeGreaterThanOrEqual(4.5);
      });

      test("keeps the focus ring visible on the background", () => {
        expect(
          contrast(color("-ring"), surface("--background")),
        ).toBeGreaterThanOrEqual(3);
      });

      test.each(["--diff-add", "--diff-delete"])(
        "tells the selection apart from the diff background (%s)",
        (name) => {
          const highlight = composite(
            color(""),
            selectionAlpha(),
            surface("--background"),
          );

          expect(
            distance(highlight, linearRgb(surface(name))),
          ).toBeGreaterThanOrEqual(DISTINCT);
        },
      );
    });
  }
}

const DIFF_SURFACES = [
  "--diff-add",
  "--diff-delete",
  "--diff-add-word",
  "--diff-delete-word",
] as const;
const SYNTAX_COLORS = [
  "--syntax-key",
  "--syntax-string",
  "--syntax-literal",
  "--syntax-comment",
] as const;

for (const mode of MODES) {
  describe(`diff colors in ${mode} mode`, () => {
    const surface = (name: string) =>
      parseOklch(surfaces[mode].declarations.get(name));

    test.each(DIFF_SURFACES)(
      "keeps the text readable on the diff background (%s)",
      (name) => {
        expect(
          contrast(surface("--foreground"), surface(name)),
        ).toBeGreaterThanOrEqual(4.5);
      },
    );

    test.each(
      SYNTAX_COLORS.flatMap((text) =>
        // 広げた行(ハンクの外)の地は --muted である(diff-view.css の --diff-expand-content--)。
        // Markdown の囲みコードの地も --muted である(markdown-body.tsx の --tw-prose-pre-bg)。
        ["--background", "--muted", ...DIFF_SURFACES].map((ground) => [
          `${text} on ${ground}`,
          text,
          ground,
        ]),
      ),
    )("keeps the syntax colors readable (%s)", (_case, text, ground) => {
      expect(contrast(surface(text), surface(ground))).toBeGreaterThanOrEqual(
        4.5,
      );
    });

    test.each(["--background", "--muted", "--diff-add", "--diff-delete"])(
      "keeps the line numbers readable (%s)",
      (ground) => {
        expect(
          contrast(surface("--diff-line-number"), surface(ground)),
        ).toBeGreaterThanOrEqual(4.5);
      },
    );

    // Markdown の diff の囲みコードは、追加と削除の行に、変わった語の地を重ねる(syntax.css)。
    // 行の地(--diff-add など)は、薄すぎて --muted と見分けにくい。
    test.each(["--diff-add-word", "--diff-delete-word"])(
      "tells the diff backgrounds apart from the code block background (%s)",
      (name) => {
        expect(
          distance(linearRgb(surface(name)), linearRgb(surface("--muted"))),
        ).toBeGreaterThanOrEqual(DISTINCT);
      },
    );

    test.each([
      ["added and plain", "--diff-add", "--background"],
      ["deleted and plain", "--diff-delete", "--background"],
      ["added and deleted", "--diff-add", "--diff-delete"],
      ["added word and line", "--diff-add-word", "--diff-add"],
      ["deleted word and line", "--diff-delete-word", "--diff-delete"],
      ["added and deleted words", "--diff-add-word", "--diff-delete-word"],
    ])("tells the diff backgrounds apart (%s)", (_case, first, second) => {
      expect(
        distance(linearRgb(surface(first)), linearRgb(surface(second))),
      ).toBeGreaterThanOrEqual(DISTINCT);
    });
  });
}

// 控えめな文字。地の上のほか、薄い地(件数のバッジ、打鍵の表示、選んでいない切り替え)の上にも置く。
for (const mode of MODES) {
  describe(`muted text in ${mode} mode`, () => {
    const surface = (name: string) =>
      parseOklch(surfaces[mode].declarations.get(name));

    test.each([
      "--background",
      "--muted",
      "--accent",
      "--secondary",
      "--sidebar",
    ])("keeps the muted text readable (%s)", (ground) => {
      expect(
        contrast(surface("--muted-foreground"), surface(ground)),
      ).toBeGreaterThanOrEqual(4.5);
    });

    // 文の中のコードの地は、文字の色を 5% 重ねた色である(bg-foreground/5)。
    test("keeps the muted text readable on the inline code background", () => {
      expect(
        rgbContrast(
          linearRgb(surface("--muted-foreground")),
          composite(surface("--foreground"), 0.05, surface("--background")),
        ),
      ).toBeGreaterThanOrEqual(4.5);
    });
  });
}

// スイッチの切の溝と、その上のつまみ。つまみは、ライトでは背景の色、ダークでは文字の色である(ui/switch.tsx)。
for (const mode of MODES) {
  describe(`switch track in ${mode} mode`, () => {
    const surface = (name: string) =>
      parseOklch(surfaces[mode].declarations.get(name));
    const thumb = mode === "light" ? "--background" : "--foreground";

    test.each(["--background", "--sidebar"])(
      "keeps the off track visible on the surface (%s)",
      (ground) => {
        expect(
          contrast(surface("--switch-off"), surface(ground)),
        ).toBeGreaterThanOrEqual(3);
      },
    );

    test("keeps the thumb visible on the off track", () => {
      expect(
        contrast(surface(thumb), surface("--switch-off")),
      ).toBeGreaterThanOrEqual(3);
    });
  });
}

test("uses the default accent when no attribute is set", () => {
  const blue = findRule((rule) =>
    rule.selectors.includes('[data-accent="blue"]'),
  );
  expect(blue.selectors).toContain(":root");
});

// 名前を付けた文字の大きさ。@theme で足したものだけで、Tailwind の名前は含まない。
const TEXT_SIZES = Array.from(
  css
    .match(/@theme \{(?<sizes>[^}]*)\}/)
    ?.groups?.["sizes"]?.matchAll(/--(text-[\w-]+):/g) ?? [],
  ([, name]) => name ?? "",
);

describe("text sizes", () => {
  test("have names of their own", () => {
    expect(TEXT_SIZES).toContain("text-note");
  });

  test.each(TEXT_SIZES)("%s stays beside a color", (size) => {
    expect(cn(size, "text-foreground")).toBe(`${size} text-foreground`);
  });

  test.each(TEXT_SIZES)("%s takes the place of another size", (size) => {
    expect(cn("text-sm", size)).toBe(size);
  });
});

describe.each(MODES)("the colours of an overview in %s mode", (mode) => {
  const surface = (name: string) =>
    parseOklch(surfaces[mode].declarations.get(name));

  test.each(["main", "good", "person", "caution"])(
    "keeps the text of the tone %s readable on its fill",
    (tone) => {
      expect(
        contrast(surface(`--tone-${tone}`), surface(`--tone-${tone}-fill`)),
      ).toBeGreaterThanOrEqual(4.5);
    },
  );

  test("keeps the text of the change readable on the fill of the main tone", () => {
    expect(
      contrast(surface("--foreground"), surface("--tone-main-fill")),
    ).toBeGreaterThanOrEqual(4.5);
  });
});
