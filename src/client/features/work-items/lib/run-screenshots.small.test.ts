import { describe, expect, test } from "bun:test";

import {
  type CapturedScreenshots,
  comparedMockupLabel,
  firstScreenshot,
  missingImagesText,
  notCapturedText,
  parseScreenshotWidth,
  screenshotLabel,
  type ScreenshotReason,
} from "@/client/features/work-items/lib/run-screenshots";

const BOTH = { name: "タスクの詳細", wide: true, narrow: true };
const WIDE_ONLY = { name: "タスクの一覧", wide: true, narrow: false };
const NARROW_ONLY = { name: "設定", wide: false, narrow: true };
const NEITHER = { name: "統計", wide: false, narrow: false };

function partial(
  reason: ScreenshotReason,
  screens: CapturedScreenshots["screens"],
): CapturedScreenshots {
  return {
    headSha: "a".repeat(40),
    mockupApproved: true,
    mockupOfParent: false,
    outcome: "partial",
    reason,
    screens,
  };
}

// 理由の値ごとの、画像が1枚もないときの文と、一部だけのときの2文目。
const REASON_CASES: readonly [ScreenshotReason, string, string][] = [
  [
    "no_script",
    "撮る画面の台本がなかったため画面を撮影していません。",
    "撮る画面の台本がなかったためです。",
  ],
  [
    "command_failed",
    "撮影のコマンドが失敗したため画面の画像を残せませんでした。",
    "撮影のコマンドが失敗したためです。",
  ],
  [
    "timed_out",
    "撮影のコマンドが時間内に終わらなかったため画面の画像を残せませんでした。",
    "撮影のコマンドが時間内に終わらなかったためです。",
  ],
  [
    "time_short",
    "実行の時間が足りなかったため画面の画像を残せませんでした。",
    "実行の時間が足りなかったためです。",
  ],
  [
    "not_restored",
    "録画の後に作業のフォルダを元に戻せなかったため画面を撮影していません。",
    "録画の後に作業のフォルダを元に戻せなかったためです。",
  ],
  [
    "no_list",
    "撮った画面の一覧を読めなかったため画面の画像を残せませんでした。",
    "撮った画面の一覧を読めなかったためです。",
  ],
  [
    "no_images",
    "画像のファイルを用意できなかったため画面の画像を残せませんでした。",
    "画像のファイルを用意できなかったためです。",
  ],
  [
    "missing_images",
    "画像のファイルがないか使えなかったため画面の画像を残せませんでした。",
    "画像のファイルがないか使えなかったためです。",
  ],
  [
    "unreadable_record",
    "撮影の記録を読めなかったため画面の画像を表示できません。",
    "撮影の記録を読めなかったためです。",
  ],
];

describe("notCapturedText", () => {
  test.each(REASON_CASES)(
    "tells the reason in one fixed sentence (%s)",
    (reason, expected) => {
      expect(notCapturedText(reason)).toBe(expected);
    },
  );
});

describe("missingImagesText", () => {
  test("says nothing when every image was captured", () => {
    expect(
      missingImagesText({
        headSha: "a".repeat(40),
        mockupApproved: true,
        mockupOfParent: false,
        outcome: "captured",
        reason: null,
        screens: [BOTH],
      }),
    ).toBeUndefined();
  });

  test.each(REASON_CASES)(
    "counts the missing images and tells the reason (%s)",
    (reason, _whole, expected) => {
      expect(missingImagesText(partial(reason, [BOTH, WIDE_ONLY]))).toBe(
        `4枚のうち1枚を撮れませんでした。${expected}`,
      );
    },
  );

  test("counts both widths of a screen without any image", () => {
    expect(
      missingImagesText(
        partial("missing_images", [WIDE_ONLY, NARROW_ONLY, NEITHER]),
      ),
    ).toStartWith("6枚のうち4枚を撮れませんでした。");
  });

  test("does not count zero images when the command stopped after every listed image", () => {
    expect(missingImagesText(partial("timed_out", [BOTH]))).toBe(
      "撮影のコマンドが時間内に終わらなかったため足りない画面があるかもしれません。",
    );
  });
});

describe("the names of the compared images", () => {
  test("call the mockup approved only when a person approved it", () => {
    expect([comparedMockupLabel(true), comparedMockupLabel(false)]).toEqual([
      "承認したモックアップ",
      "モックアップ（人は未承認）",
    ]);
  });

  test("tell the screen and the width of an image", () => {
    expect([
      screenshotLabel("タスクの詳細", "wide"),
      screenshotLabel("タスクの詳細", "narrow"),
    ]).toEqual(["タスクの詳細（広い幅）", "タスクの詳細（狭い幅）"]);
  });
});

describe("firstScreenshot", () => {
  test.each([
    ["the wide one of the first screen", [BOTH, BOTH], 0, "wide"],
    ["the narrow one without a wide one", [NARROW_ONLY, BOTH], 0, "narrow"],
    ["a later screen", [NEITHER, WIDE_ONLY], 1, "wide"],
    ["the first place when there is no image", [NEITHER], 0, "wide"],
  ] as const)("picks %s", (_case, screens, screen, width) => {
    expect(firstScreenshot(screens)).toEqual({ screen, width });
  });
});

describe("parseScreenshotWidth", () => {
  test("reads only the widths of the choices", () => {
    expect(
      ["wide", "narrow", "tall", ""].map((value) =>
        parseScreenshotWidth(value),
      ),
    ).toEqual(["wide", "narrow", undefined, undefined]);
  });
});
