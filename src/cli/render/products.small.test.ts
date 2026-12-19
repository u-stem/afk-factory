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

  test("puts the id of a product under the repositories on a terminal", () => {
    const products = [
      product({
        id: "id-1",
        name: "ストア",
        repositories: ["acme/web", "acme/api"],
      }),
      product({ id: "id-2", name: "Blog", repositories: [] }),
    ];

    expect(renderProducts(toSafe(products), { ...PLAIN, width: 80 })).toEqual([
      "ストア  acme/web, acme/api",
      "        id-1",
      "Blog",
      "        id-2",
    ]);
  });

  test("wraps the repositories between the names, and never cuts a name", () => {
    const products = [
      product({
        id: "id-1",
        name: "ストア",
        repositories: ["acme/store-web", "acme/store-api", "acme/store-docs"],
      }),
    ];

    expect(renderProducts(toSafe(products), { ...PLAIN, width: 40 })).toEqual([
      "ストア  acme/store-web, acme/store-api,",
      "        acme/store-docs",
      "        id-1",
    ]);
  });

  test("does not cut an id that is wider than the room", () => {
    const products = [
      product({
        id: "01a23a03-3ee2-7035-a513-b1b5edca1526",
        name: "ストア",
        repositories: ["acme/web"],
      }),
    ];

    const lines = renderProducts(toSafe(products), { ...PLAIN, width: 30 });

    expect(lines.at(-1)).toBe("        01a23a03-3ee2-7035-a513-b1b5edca1526");
  });

  test("dims the id and makes the name bold when colors are on", () => {
    const products = [
      product({ id: "id-1", name: "ストア", repositories: [] }),
    ];

    expect(
      renderProducts(toSafe(products), {
        ...PLAIN,
        style: createStyle(true),
        width: 80,
      }),
    ).toEqual(["\u001b[1mストア\u001b[22m", "        \u001b[2mid-1\u001b[22m"]);
  });

  test("says that there are no products", () => {
    expect(renderProducts([], PLAIN)).toEqual(["プロダクトはまだありません。"]);
  });
});

describe("productsNotice", () => {
  test("says that the products are added on the screen when there are none", () => {
    expect(productsNotice([])).toBe(
      "プロダクトとリポジトリの登録は画面の設定でします。",
    );
  });

  test("says nothing when there are products", () => {
    expect(productsNotice(toSafe([product()]))).toBeUndefined();
  });
});
