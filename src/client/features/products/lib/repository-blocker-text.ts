import type { RepositorySummary } from "@/client/features/products/api/products-api";
import { accessGuidance } from "@/client/features/products/lib/preparation-text";
import { githubUrl } from "@/client/lib/github-repository";
import {
  code,
  plain,
  quotedLabel,
  type TextPart,
} from "@/client/lib/text-parts";
import { formatDateTime } from "@/shared/date-format";
import { START_BLOCKER_LABELS } from "@/shared/run-labels";

type Blocker = NonNullable<RepositorySummary["blocker"]>;

/** 使えない理由の帯の、操作のボタンの文。 */
export const REPOSITORY_RECHECK_TEXT = "確かめ直す";

const RECHECK = quotedLabel(REPOSITORY_RECHECK_TEXT);

/**
 * 設定のファイルの形が正しくないときの、直し方の案内。
 *
 * 壊れているファイルには案を作らない(人が書いたものを上書きしないため)ので、「作り直す」は案内しない。
 * 直すのは、リポジトリの側である。
 */
export const CONFIG_FIX_GUIDANCE: readonly TextPart[] = [
  plain("リポジトリの "),
  code(".afk-factory/config.json"),
  plain(" を直して、既定のブランチに入れてから、"),
  RECHECK,
  plain("を押してください。"),
];

/**
 * 使えない理由の帯の見出し。何が悪いかを言う。
 *
 * 作業項目の側の、着手できない理由の文と同じものである(`START_BLOCKER_LABELS`)。項目と行が、同じ原因を違う言葉で言わないため。
 *
 * @param blocker リポジトリを使う作業項目のすべてを着手できなくしている理由。
 */
export function repositoryBlockerTitle(blocker: Blocker): string {
  return START_BLOCKER_LABELS[
    blocker.kind === "access" ? blocker.reason : blocker.kind
  ];
}

/**
 * 使えない理由の帯の、次にすることの案内。
 *
 * リポジトリを使えないときは、案作りと PR の作成が失敗したときと同じ、理由ごとの文を使う(`accessGuidance`)。
 *
 * @param blocker リポジトリを使う作業項目のすべてを着手できなくしている理由。
 */
export function repositoryBlockerGuidance(
  blocker: Blocker,
): readonly TextPart[] {
  return blocker.kind === "access"
    ? accessGuidance(blocker.reason, RECHECK)
    : CONFIG_FIX_GUIDANCE;
}

/**
 * 「確かめ直す」ボタンの名前。画面に何行も並ぶので、リポジトリの名前を含める。
 *
 * @param fullName リポジトリの `owner/name`。
 * @param kind 使えない理由の種類。何を確かめ直すかを言う。
 */
export function repositoryRecheckLabel(
  fullName: string,
  kind: Blocker["kind"],
): string {
  return kind === "access"
    ? `${fullName} のリポジトリを確かめ直す`
    : `${fullName} の設定のファイルを確かめ直す`;
}

/**
 * 使えない結果を、GitHub で確かめた時刻の文(`12月5日 9:05 に確かめました`)。
 *
 * 結果は使い回さないので、古いことがある。今のことと取り違えないよう、帯に控えめに添える。
 * 日時の書き方は、CI の受け入れの時刻と同じである(`formatDateTime`)。今年でなければ年を添える。表示する場所の時間帯で書く。
 *
 * @param checkedAt 確かめた時刻(ISO 8601)。
 * @param now 今の時刻。年を添えるかを決める。
 */
export function repositoryCheckedAtText(checkedAt: string, now: Date): string {
  return `${formatDateTime(new Date(checkedAt), now)} に確かめました`;
}

/**
 * 既定のブランチの設定のファイルを、GitHub で開く URL。直す場所へ移るために使う。
 *
 * @param fullName リポジトリの `owner/name`。
 */
export function configFileUrl(fullName: string): string {
  return `${githubUrl(fullName)}/blob/HEAD/.afk-factory/config.json`;
}
