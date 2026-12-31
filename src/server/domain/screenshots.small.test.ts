import { describe, expect, test } from "bun:test";

import {
  isScreenshotReason,
  isUsableScreenshot,
  screenNamesOf,
  SCREENSHOT_LIMITS,
  screenshotFileName,
  screenshotFilesOf,
  screenshotResultOf,
} from "@/server/domain/screenshots";
import { pngOf } from "@/server/domain/screenshots.test-support";

const MIB = 1024 * 1024;

describe("SCREENSHOT_LIMITS", () => {
  test("keeps all the images of a run under the limit of a recording", () => {
    const { screens, imageBytes, capMs } = SCREENSHOT_LIMITS;

    expect([screens * 2 * imageBytes, capMs]).toEqual([48 * MIB, 180_000]);
  });
});

describe("screenNamesOf", () => {
  test("folds each name into one line and cuts it at 40 characters", () => {
    expect(screenNamesOf([" 設定\n の画面 ", "あ".repeat(40)])).toEqual([
      "設定 の画面",
      "あ".repeat(40),
    ]);
    expect(screenNamesOf(["あ".repeat(41)])?.[0]?.length).toBe(40);
  });

  test.each([
    ["one screen", ["a"], true],
    ["six screens", ["1", "2", "3", "4", "5", "6"], true],
    ["no screen", [], false],
    ["seven screens", ["1", "2", "3", "4", "5", "6", "7"], false],
    ["a blank name", ["a", " \n"], false],
    ["the same name twice", ["a", "b", "a"], false],
    ["names that are the same in one line", ["a b", "a\nb"], false],
  ])("judges %s", (_case, names, usable) => {
    expect(screenNamesOf(names) !== undefined).toBe(usable);
  });
});

describe("screenshotFilesOf", () => {
  test("numbers the images from 1 in the order of the screens", () => {
    expect([
      screenshotFileName(1, "wide"),
      ...screenshotFilesOf([
        { name: "a", wide: false, narrow: true },
        { name: "b", wide: true, narrow: true },
      ]),
    ]).toEqual(["1-wide.png", "1-narrow.png", "2-wide.png", "2-narrow.png"]);
  });
});

describe("screenshotResultOf", () => {
  const ALL = [{ name: "a", wide: true, narrow: true }];
  const SOME = [...ALL, { name: "b", wide: true, narrow: false }];
  const NONE = [{ name: "a", wide: false, narrow: false }];

  test.each([
    ["every image", undefined, ALL, "captured", null],
    ["some images", undefined, SOME, "partial", "missing_images"],
    ["no image", undefined, NONE, "not_captured", "no_images"],
    ["no list", undefined, undefined, "not_captured", "no_list"],
    ["a failure with every image", "timed_out", ALL, "partial", "timed_out"],
    ["a failure with some images", "timed_out", SOME, "partial", "timed_out"],
    [
      "a failure without images",
      "timed_out",
      NONE,
      "not_captured",
      "timed_out",
    ],
    [
      "a failure without the list",
      "command_failed",
      undefined,
      "not_captured",
      "command_failed",
    ],
  ] as const)("judges %s", (_case, failed, screens, outcome, reason) => {
    expect<unknown>(screenshotResultOf(failed, screens)).toEqual({
      outcome,
      reason,
      screens: outcome === "not_captured" ? null : screens,
    });
  });
});

describe("isUsableScreenshot", () => {
  const png = pngOf(1280, 800);
  const changed = (offset: number) => {
    const copy = pngOf(1280, 800);
    copy[offset] = 1;
    return copy;
  };

  test.each([
    ["a whole image", png, true],
    ["the smallest side", pngOf(1, 1), true],
    ["the longest side", pngOf(16_384, 16_384), true],
    ["an image of 4 MiB", pngOf(1, 1, 4 * MIB), true],
    ["an image over 4 MiB", pngOf(1, 1, 4 * MIB + 1), false],
    ["an image that is too wide", pngOf(16_385, 1), false],
    ["an image that is too high", pngOf(1, 16_385), false],
    ["an image without a width", pngOf(0, 1), false],
    ["an image without a height", pngOf(1, 0), false],
    ["an image that was cut", png.subarray(0, -1), false],
    ["the start of an image only", png.subarray(0, 33), false],
    ["nothing", new Uint8Array(), false],
    ["another signature", changed(0), false],
    ["another first chunk", changed(12), false],
    ["a view into a longer buffer", withMargin(png), true],
  ])("judges %s", (_case, data, usable) => {
    expect(isUsableScreenshot(data)).toBe(usable);
  });
});

// 前後に余分なバイトがあるバッファの、途中を指す見方。
function withMargin(data: Uint8Array): Uint8Array {
  const buffer = new Uint8Array(data.byteLength + 20);
  buffer.set(data, 10);
  return buffer.subarray(10, 10 + data.byteLength);
}

describe("isScreenshotReason", () => {
  test.each([
    ["not_restored", true],
    ["other", false],
    [null, false],
  ])("judges %p", (value, known) => {
    expect(isScreenshotReason(value)).toBe(known);
  });
});
