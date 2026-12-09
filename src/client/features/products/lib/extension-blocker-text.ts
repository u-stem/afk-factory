import type { ProductDetail } from "@/client/features/products/api/products-api";
import { REPOSITORY_RECHECK_TEXT } from "@/client/features/products/lib/repository-blocker-text";
import { plain, quotedLabel, type TextPart } from "@/client/lib/text-parts";
import { START_BLOCKER_LABELS } from "@/shared/run-labels";

type Blocker = NonNullable<NonNullable<ProductDetail["extension"]>["blocker"]>;

const RECHECK = quotedLabel(REPOSITORY_RECHECK_TEXT);

/**
 * 拡張リポジトリの行の帯の見出し。何が悪いかを言う。
 *
 * 作業項目の側の、着手できない理由の文と同じものである(`START_BLOCKER_LABELS`)。項目と行が、同じ原因を違う言葉で言わないため。
 *
 * @param blocker 拡張リポジトリを結んだプロダクトの作業項目のすべてを着手できなくしている理由。
 */
export function extensionBlockerTitle(blocker: Blocker): string {
  return START_BLOCKER_LABELS[
    blocker.kind === "unavailable"
      ? "extension_unavailable"
      : "extension_invalid"
  ];
}

/**
 * 拡張リポジトリの行の帯の、次にすることの案内。
 *
 * どの文も、案内の通りに直して、「再確認」を押し直せば通る。
 *
 * @param blocker 拡張リポジトリを結んだプロダクトの作業項目のすべてを着手できなくしている理由。
 */
export function extensionBlockerGuidance(
  blocker: Blocker,
): readonly TextPart[] {
  return blocker.kind === "unavailable"
    ? [
        plain(
          "拡張リポジトリが消えていないか、gh のログインで見えるかを確かめてから、",
        ),
        RECHECK,
        plain("を押してください。"),
      ]
    : [
        plain(
          "拡張リポジトリの、上のファイルを直して、既定のブランチに入れてから、",
        ),
        RECHECK,
        plain("を押してください。"),
      ];
}

/**
 * 「再確認」ボタンの名前。画面に何行も並びうるので、拡張リポジトリの名前を含める。
 *
 * @param fullName 拡張リポジトリの `owner/name`。
 */
export function extensionRecheckLabel(fullName: string): string {
  return `${fullName} の拡張リポジトリを再確認`;
}
