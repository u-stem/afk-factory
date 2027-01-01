import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { RunPicker } from "@/client/features/work-items/components/run-picker";

const RUNS = [
  {
    id: "run-2",
    attempt: 2,
    result: "succeeded",
    pauseReason: null,
    inputRequest: null,
    requirementsRedone: false,
    designRedone: false,
  },
  {
    id: "run-1",
    attempt: 1,
    result: "failed",
    pauseReason: null,
    inputRequest: null,
    requirementsRedone: false,
    designRedone: false,
  },
] as const;

function render(): string {
  return renderToStaticMarkup(
    <RunPicker runs={RUNS} value="run-2" onSelect={() => {}} />,
  );
}

// 開きタグを、`data-slot` の値で見つけて返す。
function openTagOf(html: string, tag: string, slot: string): string {
  const pattern = new RegExp(`<${tag}\\b[^>]*data-slot="${slot}"[^>]*>`);
  return pattern.exec(html)?.[0] ?? "";
}

// 開きタグから、属性の値を取り出す。
function attributeOf(openTag: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(openTag)?.[1];
}

// 描いた時点では、値の要素は空である。選んだ回の文字は、ブラウザで Radix が差し込む。
describe("RunPicker", () => {
  test("names the trigger by the value element that holds the visible text", () => {
    const html = render();
    const trigger = openTagOf(html, "button", "select-trigger");
    const value = openTagOf(html, "span", "select-value");
    expect(attributeOf(trigger, "aria-labelledby")).toBe(
      attributeOf(value, "id"),
    );
  });

  test("gives the value element an id, so that the name can point to it", () => {
    const value = openTagOf(render(), "span", "select-value");
    expect(attributeOf(value, "id")).toBeDefined();
  });

  test("sets no aria-label, which would replace the visible text in the name", () => {
    const trigger = openTagOf(render(), "button", "select-trigger");
    expect(attributeOf(trigger, "aria-label")).toBeUndefined();
  });

  test("puts no visible label before the trigger", () => {
    expect(render().startsWith("<button")).toBe(true);
  });
});
