import { describe, expect, test } from "bun:test";

import {
  imageFailuresText,
  imageLoadFailedText,
  imageName,
} from "@/client/features/work-items/lib/work-item-images";

test("imageName counts from one", () => {
  expect(imageName(0)).toBe("画像1");
});

describe("imageFailuresText", () => {
  test("says nothing when every image was taken in", () => {
    expect(imageFailuresText([])).toBeUndefined();
  });

  test("adds up the images and lists the reasons in a fixed order", () => {
    expect(
      imageFailuresText([
        { reason: "not_attachment", count: 2 },
        { reason: "too_large", count: 1 },
      ]),
    ).toBe(
      "取り込めなかった画像: 3枚（大きすぎる1、GitHub に添付された画像でない2）",
    );
  });

  test("says that the rendering was not read, not that GitHub shows no image", () => {
    expect(imageFailuresText([{ reason: "not_rendered", count: 1 }])).toBe(
      "取り込めなかった画像: 1枚（GitHub が描いた本文を読めなかった1）",
    );
  });
});

describe("imageLoadFailedText", () => {
  test("names the image that cannot be read", () => {
    expect(imageLoadFailedText("画像2")).toBe("画像2を読み込めませんでした");
  });
});
