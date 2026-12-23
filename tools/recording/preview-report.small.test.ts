import { describe, expect, test } from "bun:test";

import { formatPreviewReport } from "@tools/preview/preview-args";

import {
  isOutsidePreview,
  readPreviewReport,
  sceneUrl,
} from "./preview-report";

const URL_TEXT = "http://127.0.0.1:41730";
const PATHS = [
  { template: "/auto", path: "/auto" },
  { template: "/items/:review/runs", path: "/items/0190-item/runs" },
];

// 見本の道具が出す文を、そのまま読ませる。文の形が変われば、ここで落ちる。
function outputFor(url: string): string {
  return [...formatPreviewReport(`${url}/`, PATHS), "Ready in 2.0 s.", ""].join(
    "\n",
  );
}

describe("readPreviewReport", () => {
  test("reads the URL and the scene paths that the preview prints", () => {
    expect(readPreviewReport(outputFor(URL_TEXT))).toEqual({
      url: URL_TEXT,
      paths: new Map(PATHS.map(({ template, path }) => [template, path])),
    });
  });

  test("gives nothing until the preview is ready", () => {
    const [first = ""] = outputFor(URL_TEXT).split("Ready in");

    expect(readPreviewReport(first)).toBeUndefined();
  });

  test("throws when the URL is missing", () => {
    expect(() => readPreviewReport("Ready in 2.0 s.\n")).toThrow(
      "did not print its URL",
    );
  });

  test.each([23500, 23509])("refuses the port %d of the real factory", (port) =>
    expect(() =>
      readPreviewReport(outputFor(`http://127.0.0.1:${port}`)),
    ).toThrow("real factory"),
  );
});

describe("sceneUrl", () => {
  const scenes = {
    url: URL_TEXT,
    paths: new Map([
      ["/items/:review/runs", "/items/0190-item/runs"],
      ["/stats?period=7d", "/stats?period=seven"],
    ]),
  };

  test.each([
    ["/items/:review/runs", `${URL_TEXT}/items/0190-item/runs`],
    ["/items/:review/runs?a=/:b", `${URL_TEXT}/items/0190-item/runs?a=/:b`],
    ["/items/:review/runs#end", `${URL_TEXT}/items/0190-item/runs#end`],
    ["/stats?period=7d", `${URL_TEXT}/stats?period=seven`],
    ["/done?period=7d", `${URL_TEXT}/done?period=7d`],
    ["/done?next=/:a", `${URL_TEXT}/done?next=/:a`],
  ])("opens %s", (path, url) => {
    expect(sceneUrl(scenes, path)).toBe(url);
  });

  test.each([["/items/:gone"], ["/items/:gone?a=1"]])(
    "throws for %s, which the preview does not have",
    (path) => {
      expect(() => sceneUrl(scenes, path)).toThrow(
        "The preview has no scene /items/:gone",
      );
    },
  );
});

describe("isOutsidePreview", () => {
  test.each([
    [`${URL_TEXT}/api/factory`, false],
    ["ws://127.0.0.1:41730/_bun/hmr", false],
    ["data:text/plain,a", false],
    ["about:blank", false],
    ["http://127.0.0.1:23500/", true],
    ["http://localhost:41730/", true],
    ["ws://127.0.0.1:23500/", true],
    ["https://github.com/", true],
  ])("%s: %p", (target, outside) => {
    expect(isOutsidePreview(new URL(target), URL_TEXT)).toBe(outside);
  });
});
