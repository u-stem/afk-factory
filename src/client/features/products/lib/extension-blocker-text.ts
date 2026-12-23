import type { ProductDetail } from "@/client/features/products/api/products-api";
import { REPOSITORY_RECHECK_TEXT } from "@/client/features/products/lib/repository-blocker-text";
import { plain, quotedLabel, type TextPart } from "@/client/lib/text-parts";
import { START_BLOCKER_LABELS } from "@/shared/run-labels";

type Blocker = NonNullable<NonNullable<ProductDetail["extension"]>["blocker"]>;

const RECHECK = quotedLabel(REPOSITORY_RECHECK_TEXT);

type Unavailable = Extract<Blocker, { kind: "unavailable" }>["cause"];

// 使ってはいけない理由と、取り込めない理由ごとの、見出しと、案内の文。`sync` の見出しは、作業項目の側の文と同じである。
// 持ち主が変わったか、権限を失ったか、アーカイブされたときは、GitHub 側で戻すか、結び直すかを選ばせる。
const UNAVAILABLE: Readonly<
  Record<Unavailable, { title: string; before: string; after: string }>
> = {
  sync: {
    title: START_BLOCKER_LABELS.extension_unavailable,
    before:
      "拡張リポジトリが消えていないか、gh のログインで見えるかを確かめてから、",
    after: "を押してください。",
  },
  empty: {
    title: "拡張リポジトリにコミットがありません",
    before:
      "拡張リポジトリに最初のコミットを足して、既定のブランチに入れてから、",
    after: "を押してください。",
  },
  not_found: {
    title: "拡張リポジトリが見つかりません",
    before: "消されたか、gh のログインで見えなくなっています。戻して",
    after: "を押すか、別のリポジトリに結び直してください。",
  },
  owner_outside: {
    title: "拡張リポジトリの持ち主が変わりました",
    before: "持ち主があなたでも所属する組織でもなくなりました。戻して",
    after: "を押すか、別のリポジトリに結び直してください。",
  },
  no_push: {
    title: "拡張リポジトリに push する権限がありません",
    before: "push できる権限を戻して",
    after: "を押すか、別のリポジトリに結び直してください。",
  },
  archived: {
    title: "拡張リポジトリがアーカイブされています",
    before: "アーカイブを解いて",
    after: "を押すか、別のリポジトリに結び直してください。",
  },
};

/**
 * 拡張リポジトリの行の帯の見出し。何が悪いかを言う。
 *
 * 取り込めない理由が分からないとき(`sync`)と、中身が正しくないときは、作業項目の側の、着手できない理由の文と同じものである(`START_BLOCKER_LABELS`)。
 * 項目と行が、同じ原因を違う言葉で言わないため。GitHub が使ってはいけないと答えたときは、項目は `extension_denied` の1つの文で言い、コミットがないときは `extension_unavailable` の文で言う。どちらも、詳しい理由は、行だけが言う。
 *
 * @param blocker 拡張リポジトリを結んだプロダクトの作業項目のすべてを着手できなくしている理由。
 */
export function extensionBlockerTitle(blocker: Blocker): string {
  return blocker.kind === "unavailable"
    ? UNAVAILABLE[blocker.cause].title
    : START_BLOCKER_LABELS.extension_invalid;
}

/**
 * 拡張リポジトリの行の帯の、次にすることの案内。
 *
 * どの文も、案内の通りに直して、「再確認」を押し直せば通る。
 * GitHub が使ってはいけないと答えたときは、別のリポジトリに結び直す道も言う。
 *
 * @param blocker 拡張リポジトリを結んだプロダクトの作業項目のすべてを着手できなくしている理由。
 */
export function extensionBlockerGuidance(
  blocker: Blocker,
): readonly TextPart[] {
  if (blocker.kind === "unavailable") {
    const { before, after } = UNAVAILABLE[blocker.cause];
    return [plain(before), RECHECK, plain(after)];
  }
  return [
    plain("拡張リポジトリの上のファイルを直して、既定のブランチに入れてから、"),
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
