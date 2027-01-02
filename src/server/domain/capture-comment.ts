import { APP_NAME } from "@/server/domain/app-name";
import { FACTORY_POST_MARKER } from "@/server/domain/github-comment";
import { safeSpan } from "@/server/domain/markdown-code";
import {
  type CapturedScreen,
  SCREENSHOT_WIDTHS,
  screenshotFileName,
  type ScreenshotWidth,
} from "@/server/domain/screenshots";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

/** PR に貼る、操作の録画のファイルの名前。GitHub は、拡張子で動画と見分ける。 */
export const CAPTURE_VIDEO_NAME = "recording.webm";

const WIDTH_TEXTS = {
  wide: "広い幅",
  narrow: "狭い幅",
} as const satisfies Record<ScreenshotWidth, string>;

const FOOTER = `<sub>${APP_NAME} による自動の投稿です</sub>`;

/**
 * 動作確認の結果のコメントに書く、見えない印。同じ実行が、同じコミットの結果を、二重に貼らないために使う。
 *
 * @param runId 録ったか撮った実行の ID。
 * @param sha PR に push したコミット。
 */
export function captureCommentMarker(runId: string, sha: string): string {
  return `<!-- ${APP_NAME}-captures:${runId}:${sha} -->`;
}

/**
 * 撮った画面を、見出しと画像への参照にする。画像は、コメントと一緒に渡すファイルの名前で指す。
 *
 * 画面の名前は、エージェントが書いた、信頼しない文なので、コードの範囲に入れる。画像の代わりの文には、使わない。
 *
 * @param screens 撮った画面。並びは、画像の番号の順。
 * @param named 画面の名前を書くか。書かなければ、番号だけにする。
 * @returns Markdown。画像のある画面がなければ空。
 */
export function captureScreensText(
  screens: readonly CapturedScreen[],
  named: boolean,
): string {
  return screens
    .flatMap((screen, index) => {
      const number = index + 1;
      const images = SCREENSHOT_WIDTHS.filter((width) => screen[width]).map(
        (width) =>
          `${WIDTH_TEXTS[width]}\n\n![画面${number}の${WIDTH_TEXTS[width]}](${screenshotFileName(number, width)})`,
      );
      if (images.length === 0) return [];
      const title = named
        ? `画面${number}: ${safeSpan(screen.name, "表示できない名前")}`
        : `画面${number}`;
      return [`**${title}**`, ...images];
    })
    .join("\n\n");
}

/**
 * 動作確認の結果のコメントの全文を作る。1行目は、いつも `FACTORY_POST_MARKER` である。
 *
 * この印がないと、ログインしているユーザーの名前で書いたコメントを、ファクトリーが修正依頼として受け取る。
 * 録画は、本文では指さない。投稿する道具が末尾に足すので、録画だけを送れなくても、壊れた参照が残らない。
 *
 * @param input `runId` は実行の ID、`sha` は push したコミット、`screens` は `captureScreensText` の文、`video` は録画も貼るか。
 */
export function captureCommentBody(input: {
  readonly runId: string;
  readonly sha: string;
  readonly screens: string;
  readonly video: boolean;
}): string {
  const subjects = [
    ...(input.screens === "" ? [] : ["変えた画面"]),
    ...(input.video ? ["操作の録画"] : []),
  ];
  return [
    `${FACTORY_POST_MARKER}\n${captureCommentMarker(input.runId, input.sha)}\n**動作確認の結果**`,
    `${input.sha.slice(0, SHORT_SHA_LENGTH)} の${subjects.join("と、")}です。`,
    ...(input.screens === "" ? [] : [input.screens]),
    FOOTER,
  ].join("\n\n");
}
