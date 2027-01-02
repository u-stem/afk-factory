import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { ScopeSelects } from "@/client/features/stats/components/scope-selects";
import {
  productOptions,
  repositoryOptions,
} from "@/client/features/stats/lib/stats-scope";

function render(
  repositories: readonly string[],
  chosen: { readonly product?: string; readonly repository?: string } = {},
): string {
  return renderToStaticMarkup(
    <ScopeSelects
      products={productOptions([], chosen.product)}
      repositories={repositoryOptions([], repositories, chosen.repository)}
      product={chosen.product}
      repository={chosen.repository}
      onChangeProduct={() => undefined}
      onChangeRepository={() => undefined}
    />,
  );
}

describe("ScopeSelects", () => {
  test("names the controls and shows what is chosen", () => {
    const html = render(["a/b"], { product: "none", repository: "a/b" });
    expect(
      [...html.matchAll(/aria-label="([^"]*)"/g)].map((found) => found[1]),
    ).toEqual(["プロダクト", "リポジトリ"]);
    expect(html.replaceAll(/<[^>]*>/g, "")).toBe("未定a/b");
  });

  test("leaves out a control that has nothing to offer", () => {
    expect(render(["a/b"])).not.toContain('aria-label="プロダクト"');
  });

  test("is empty when neither has anything to offer", () => {
    expect(render([])).toBe("");
  });
});
