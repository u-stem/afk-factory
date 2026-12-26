import { describe, expect, test } from "bun:test";

import {
  imageFailuresText,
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
});
