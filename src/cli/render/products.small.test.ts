import { describe, expect, test } from "bun:test";

import type { RenderEnv } from "@/cli/context";
import { NOW, product, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import { productsNotice, renderProducts } from "@/cli/render/products";

const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: NOW,
  timeZone: TIME_ZONE,
};

describe("renderProducts", () => {
  test("lists the name, the repositories and the id", () => {
    const products = [
      product({
        id: "id-1",
        name: "ストア",
        repositories: ["acme/web", "acme/api"],
      }),
      product({ id: "id-2", name: "Blog", repositories: [] }),
    ];

    expect(renderProducts(toSafe(products), PLAIN)).toEqual([
      "ストア  acme/web, acme/api  id-1",
      "Blog                        id-2",
    ]);
  });

  test("cuts the repositories to the width of the terminal", () => {
    const products = [
      product({
        id: "id-1",
        name: "ストア",
        repositories: ["acme/store-web", "acme/store-api", "acme/store-docs"],
      }),
    ];

    const [line] = renderProducts(toSafe(products), { ...PLAIN, width: 40 });

    expect(line).toBe("ストア  acme/store-web, acme/stor…  id-1");
  });

  test("says that there are no products", () => {
    expect(renderProducts([], PLAIN)).toEqual(["プロダクトはまだありません。"]);
  });
});

describe("productsNotice", () => {
  test("says that the products are added on the screen when there are none", () => {
    expect(productsNotice([])).toBe(
      "プロダクトとリポジトリの登録は、画面の設定でします。",
    );
  });

  test("says nothing when there are products", () => {
    expect(productsNotice(toSafe([product()]))).toBeUndefined();
  });
});
