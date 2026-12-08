import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { BulletItem, BulletList } from "@/client/components/bullet-list";

describe("BulletList", () => {
  test("spaces the items of a top-level list widely", () => {
    const html = renderToStaticMarkup(
      <BulletList>
        <BulletItem>a</BulletItem>
      </BulletList>,
    );

    expect(html).toContain("space-y-1.5");
  });

  test("packs the items of a nested list tighter", () => {
    const html = renderToStaticMarkup(
      <BulletList nested>
        <BulletItem>a</BulletItem>
      </BulletList>,
    );

    expect(html).toContain("mt-1 space-y-1");
  });
});
