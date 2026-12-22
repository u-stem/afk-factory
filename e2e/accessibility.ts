/**
 * 開いた画面を axe-core で調べる。
 *
 * 失敗にするのは、影響が `serious` と `critical` の違反だけである。
 * 見た目の決まりとして受け入れた違反は、`ACCEPTED` に理由を添えて並べる。
 */

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { z } from "zod";

/** 受け入れた違反。規則の ID と、違反の中身の形で絞る。 */
type Accepted = {
  readonly rule: string;
  /** axe が違反の根拠にした値(`CheckResult.data`)が、この形に合うものだけを見逃す。省くと、規則のすべてを見逃す。 */
  readonly data?: z.ZodType;
};

const ACCEPTED: readonly Accepted[] = [
  // ライトの、薄い地(--muted など)の上の弱い文字(--muted-foreground)は、4.27 から 4.34 で、4.5 にわずかに届かない。
  // 件数のバッジと ⌘K の打鍵の表示などである。地と文字の色は、shadcn/ui の無彩色の組のまま使う。
  // ほかの色の文字と、これより薄い組は、見逃さない。
  {
    rule: "color-contrast",
    data: z.object({
      fgColor: z.literal("#737373"),
      contrastRatio: z.number().min(4.25),
    }),
  },
  // 横に流れるコードの枠と差分は、対応するブラウザ(Chrome)が、自分で Tab で止まり、矢印のキーで流せる。
  // axe は、この動きを知らない。
  { rule: "scrollable-region-focusable" },
];

// 影響の大きい違反。ほかは数えない。
const BLOCKING = new Set(["serious", "critical"]);

/**
 * 開いている画面の、影響の大きい違反を集める。
 *
 * 現れる動きが終わるのを待ってから調べる。
 *
 * @param page 調べるページ。描き終えてから呼ぶ。
 * @returns 違反した要素ごとの1行。規則の ID、要素の CSS セレクター、何が足りないかを持つ。違反がなければ空。
 */
export async function findViolations(page: Page): Promise<string[]> {
  // 色は、現れる動き(不透明度)の途中だと薄く読める。終わる動きが、すべて終わるのを待つ。回り続ける動きは、待たない。
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.effect?.getTiming().iterations !==
            Number.POSITIVE_INFINITY,
        )
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
  // 既定のやり方は、調べるたびに、結果をまとめるための空のページを開く。このアプリに別のオリジンの枠はないので、ページの中でまとめる。
  const { violations } = await new AxeBuilder({ page })
    .setLegacyMode()
    .options({ resultTypes: ["violations"] })
    .analyze();
  return violations
    .filter((violation) => BLOCKING.has(violation.impact ?? ""))
    .flatMap((violation) =>
      violation.nodes
        .filter(
          (node) =>
            !isAccepted(
              violation.id,
              node.any.map((check): unknown => check.data),
            ),
        )
        .map(
          (node) =>
            `${violation.id}: ${node.target.join(" ")} (${node.failureSummary?.replaceAll("\n", " ") ?? ""})`,
        ),
    );
}

// 違反した要素が、受け入れた違反に当てはまるか。
function isAccepted(rule: string, data: readonly unknown[]): boolean {
  return ACCEPTED.some(
    (entry) =>
      entry.rule === rule &&
      (entry.data === undefined ||
        data.some((value) => entry.data?.safeParse(value).success)),
  );
}
