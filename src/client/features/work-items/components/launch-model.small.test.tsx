import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { LaunchModel } from "@/client/features/work-items/components/launch-model";

// 描いた HTML から、タグを除いた文字を取り出す。
function textOf(effort: string | null): string {
  return renderToStaticMarkup(
    <LaunchModel model={{ name: "claude-opus-5-6", effort }} />,
  ).replace(/<[^>]*>/g, "");
}

describe("LaunchModel", () => {
  test("writes the model and the effort", () => {
    expect(textOf("medium")).toBe("claude-opus-5-6\u00a0· effort medium");
  });

  test("writes only the model when the effort is not known", () => {
    expect(textOf(null)).toBe("claude-opus-5-6");
  });
});
