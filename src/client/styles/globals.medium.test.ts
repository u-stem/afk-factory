import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { ACCENT_IDS } from "@/client/lib/accent";

type Oklch = readonly [lightness: number, chroma: number, hue: number];
type Rule = { selectors: string[]; declarations: ReadonlyMap<string, string> };

const MODES = ["light", "dark"] as const;
const RAW_SUFFIXES = ["", "-foreground", "-text", "-ring"] as const;

const css = await Bun.file(join(import.meta.dir, "globals.css")).text();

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

// OKLCH を線形 sRGB に直し、WCAG 2 の相対輝度を求める(Björn Ottosson の変換式)。
function luminance([lightness, chroma, hue]: Oklch): number {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const red = clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const green = clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const blue = clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: Oklch, second: Oklch): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort(
    (x, y) => y - x,
  );
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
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

      test("keeps the focus ring visible on the background", () => {
        expect(
          contrast(color("-ring"), surface("--background")),
        ).toBeGreaterThanOrEqual(3);
      });
    });
  }
}

test("uses the default accent when no attribute is set", () => {
  const blue = findRule((rule) =>
    rule.selectors.includes('[data-accent="blue"]'),
  );
  expect(blue.selectors).toContain(":root");
});
