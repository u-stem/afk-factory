import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { FailureSurgeNotice } from "@/client/features/stats/components/failure-surge-notice";

// 時刻は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
const html = renderToStaticMarkup(
  <FailureSurgeNotice
    startedAt={new Date(2026, 11, 24, 15, 4).toISOString()}
    now={new Date(2026, 11, 25, 9, 0)}
  />,
);
// 文は、途中で改行させない部分ごとの要素に分かれる。
const text = html.replaceAll(/<[^>]*>/g, "");

describe("FailureSurgeNotice", () => {
  test("says that the errors surge and since when", () => {
    expect(text).toBe(
      "内部エラーが急に増えています12月24日 15:04 から増えています。",
    );
  });

  test("does not lead to the screen that is already open", () => {
    expect(text).not.toContain("統計");
  });
});
