import { describe, expect, test } from "bun:test";

import { assetsOutdated, assetUrls } from "@/client/lib/served-assets";

function element(attributes: Record<string, string>) {
  return { getAttribute: (name: string) => attributes[name] ?? null };
}

function rootOf(...elements: ReturnType<typeof element>[]) {
  return { querySelectorAll: () => elements };
}

describe("assetUrls", () => {
  test("collects scripts and stylesheets in order", () => {
    const root = rootOf(
      element({ src: "/chunk-b.js" }),
      element({ href: "/chunk-a.css" }),
    );
    expect(assetUrls(root)).toEqual(["/chunk-a.css", "/chunk-b.js"]);
  });

  test("leaves out the URLs of other sites", () => {
    const root = rootOf(
      element({ src: "https://example.com/x.js" }),
      element({ src: "//example.com/y.js" }),
      element({ src: "chrome-extension://abc/z.js" }),
      element({ src: "/chunk-a.js" }),
    );
    expect(assetUrls(root)).toEqual(["/chunk-a.js"]);
  });

  test("leaves out an element without a URL", () => {
    expect(assetUrls(rootOf(element({})))).toEqual([]);
  });

  test("lists a URL once", () => {
    const root = rootOf(
      element({ src: "/chunk-a.js" }),
      element({ src: "/chunk-a.js" }),
    );
    expect(assetUrls(root)).toEqual(["/chunk-a.js"]);
  });

  test("asks for scripts and stylesheets", () => {
    const seen: string[] = [];
    assetUrls({
      querySelectorAll: (selectors) => {
        seen.push(selectors);
        return [];
      },
    });
    expect(seen.join()).toMatch(/script\[src\].*stylesheet/);
  });
});

describe("assetsOutdated", () => {
  test.each([
    ["the same URLs", ["/a.js", "/b.css"], ["/a.js", "/b.css"], false],
    ["another URL", ["/a.js", "/b.css"], ["/c.js", "/b.css"], true],
    ["an added URL", ["/a.js"], ["/a.js", "/b.css"], true],
    ["no comparison at the start", null, ["/a.js"], false],
    ["nothing served", ["/a.js"], null, false],
    ["no URL at the start", [], ["/a.js"], false],
    ["no URL served", ["/a.js"], [], false],
  ])("decides for %s", (_case, loaded, served, expected) => {
    expect(assetsOutdated(loaded, served)).toBe(expected);
  });
});
