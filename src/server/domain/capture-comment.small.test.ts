import { describe, expect, test } from "bun:test";

import {
  captureCommentBody,
  captureCommentMarker,
  captureScreensText,
} from "@/server/domain/capture-comment";
import { isFactoryPost } from "@/server/domain/github-comment";

const SHA = "1234567890".repeat(4);
const SCREENS = [
  { name: "設定", wide: true, narrow: true },
  { name: "空の一覧", wide: false, narrow: true },
];
const INPUT = { runId: "run-1", sha: SHA, screens: "SCREENS", video: true };

describe("captureScreensText", () => {
  test("points to the file of every image under the name of its screen", () => {
    expect(captureScreensText(SCREENS, true)).toBe(
      [
        "**画面1: `設定`**",
        "広い幅",
        "![画面1の広い幅](1-wide.png)",
        "狭い幅",
        "![画面1の狭い幅](1-narrow.png)",
        "**画面2: `空の一覧`**",
        "狭い幅",
        "![画面2の狭い幅](2-narrow.png)",
      ].join("\n\n"),
    );
  });

  test("leaves out the names when they must not be written", () => {
    const text = captureScreensText(SCREENS, false);

    expect(text).toContain("**画面1**");
    expect(text).not.toContain("設定");
  });

  test("keeps the numbers of the files when a screen has no image", () => {
    const text = captureScreensText(
      [
        { name: "設定", wide: false, narrow: false },
        { name: "一覧", wide: true, narrow: false },
      ],
      true,
    );

    expect(text).toBe(
      "**画面2: `一覧`**\n\n広い幅\n\n![画面2の広い幅](2-wide.png)",
    );
  });

  // 名前はエージェントが書いた文なので、宛先、参照、HTML として読ませない。
  test.each([
    ["@acme/team #12", "**画面1: `@acme/team #12`**"],
    ["a`b](x)", "**画面1: ``a`b](x)``**"],
    ["<!-- afktory -->", "**画面1: 表示できない名前**"],
  ])("does not let the name %p act as Markdown", (name, title) => {
    expect(
      captureScreensText([{ name, wide: true, narrow: false }], true),
    ).toStartWith(`${title}\n`);
  });
});

describe("captureCommentBody", () => {
  test("is a post of the factory, so that it is not taken as a request", () => {
    expect(
      isFactoryPost({ authorIsViewer: true, body: captureCommentBody(INPUT) }),
    ).toBe(true);
  });

  test("has the marker of the run and the commit", () => {
    expect(captureCommentBody(INPUT)).toContain(
      captureCommentMarker("run-1", SHA),
    );
  });

  test.each([
    ["SCREENS", true, "1234567 の変えた画面と、操作の録画です。"],
    ["SCREENS", false, "1234567 の変えた画面です。"],
    ["", true, "1234567 の操作の録画です。"],
  ])("tells what %p with the video %p shows", (screens, video, line) => {
    const paragraphs = captureCommentBody({ ...INPUT, screens, video }).split(
      "\n\n",
    );

    expect(paragraphs.slice(1)).toEqual([
      line,
      ...(screens === "" ? [] : [screens]),
      "<sub>afktory による自動の投稿です</sub>",
    ]);
  });
});
