import type {
  RecheckFailure,
  RepositorySummary,
} from "@/client/features/products/api/products-api";
import { describeRepositoryError } from "@/client/features/products/lib/product-errors";
import { connectionFailureMessage } from "@/client/lib/form-errors";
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

// 使えない理由ごとの、直し方の文。押すボタンの前に置く。
const ACCESS_FIX_LEADS = {
  not_found:
    "リポジトリが消えていないか、gh のログインで見えるかを確かめてから、",
  owner_outside:
    "gh のログインを、リポジトリの owner か、owner の組織のメンバーのユーザーにしてから、",
  no_push:
    "gh のログインのユーザーに、書き込みの権限（Write 以上）を付けてから、",
  archived: "アーカイブを解いてから、",
} as const satisfies Record<
  Extract<Blocker, { kind: "access" }>["reason"],
  string
>;

/** 使えない理由の帯の、操作のボタンの文。 */
export const REPOSITORY_RECHECK_TEXT = "確かめ直す";

const RECHECK = quotedLabel(REPOSITORY_RECHECK_TEXT);

/**
 * 設定のファイルの形が正しくないときの、直し方の案内。
 *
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
 * リポジトリを使えないときは、直し方を理由ごとに1つの文にする。どの文も、案内の通りに直して、「確かめ直す」を押し直せば通る。
 *
 * @param blocker リポジトリを使う作業項目のすべてを着手できなくしている理由。
 */
export function repositoryBlockerGuidance(
  blocker: Blocker,
): readonly TextPart[] {
  return blocker.kind === "access"
    ? [
        plain(ACCESS_FIX_LEADS[blocker.reason]),
        RECHECK,
        plain("を押してください。"),
      ]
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
 * 今年でなければ年を添える(`formatDateTime`)。表示する場所の時間帯で書く。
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

/**
 * 「確かめ直す」が確かめ直せなかった理由を、その表示の下に出す文にする。
 *
 * gh の失敗は、リポジトリの欄のエラーと同じ文(`gh-failure-text.ts` の種類ごとの文)にする。ログインとトークンの問題には、直し方を添える。
 * プロダクトかリポジトリがないこと(`not_found`)は受けない。文を出さずに、画面を読み直すため。
 *
 * @param failure 確かめ直しの API の失敗。
 * @returns 日本語の文。
 */
export function recheckFailureMessage(
  failure: Exclude<RecheckFailure, { readonly reason: "not_found" }>,
): string {
  return failure.reason === "gh"
    ? describeRepositoryError({ field: "repository", code: failure.code })
    : connectionFailureMessage(failure.reason);
}
