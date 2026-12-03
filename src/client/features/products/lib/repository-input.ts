import type { RepositoryCandidate } from "@/client/features/products/api/products-api";
import { repositoryAddedMessage } from "@/client/features/products/lib/product-messages";
import { addedRepositoryName } from "@/client/features/products/lib/repository-name";

/**
 * リポジトリの入力欄の下に出す、例の文を作る。
 *
 * owner がなければ、`owner/name` と URL の例に、gh で確かめてから登録することを添える。
 * owner があれば、名前だけの例を先頭に足し、名前だけのときに探す owner を添える。
 * owner が1つならその名前を、2つ以上なら数を出す。
 *
 * @param owners 登録した owner の名前。
 * @returns 例の文。
 */
export function repositoryInputHint(owners: readonly string[]): string {
  const [first] = owners;
  if (first === undefined) {
    return "例: acme/blog-web、https://github.com/acme/blog-web。読めるかどうかを gh で確かめてから登録します。";
  }
  const scope =
    owners.length === 1
      ? `名前だけなら ${first} から探します。`
      : `名前だけなら、登録した ${owners.length} 件の owner から探します。`;
  return `例: blog-web、acme/blog-web、https://github.com/acme/blog-web。${scope}`;
}

/**
 * リポジトリの入力欄の、空のときの文を作る。
 *
 * @param owners 登録した owner の名前。
 * @returns owner があれば名前だけの形も含めた文、なければ `owner/name` と URL の文。
 */
export function repositoryInputPlaceholder(owners: readonly string[]): string {
  // 名前だけの形を足すと長くなるので、「GitHub の」を省く。スマホの幅で、欄に収まらず切れるため。
  return owners.length === 0
    ? "owner/name または GitHub の URL"
    : "名前、owner/name、または URL";
}

/**
 * 登録の候補がフォークなら、そのことを示す添え書きを返す。
 *
 * @param candidate 候補。`parent` はフォークの元の正式な `owner/name`。
 * @returns 「<元> のフォーク」。元が分からなければ「フォーク」。フォークでなければ undefined。
 */
export function candidateForkNote(candidate: {
  readonly isFork: boolean;
  readonly parent: string | null;
}): string | undefined {
  if (!candidate.isFork) return undefined;
  return candidate.parent === null
    ? "フォーク"
    : `${candidate.parent} のフォーク`;
}

/**
 * 入力欄の下に、今出す登録の候補を決める。
 *
 * 候補は、最後の結果が失敗で、入力がその候補を返した文と同じ間だけ出す。
 * 違う入力の下に出すと、前の入力の候補を押して、別の名前を登録してしまうため。
 * 保存を待つ間に入力を変えたときも同じで、答えが届いても、今の入力と違えば出さない。
 * 同じ文に打ち戻したときは、その文への答えとしてまだ正しいので、また出す。
 *
 * @param lastResult 最後の登録の結果。`submitted` は、その結果を返した送った文。まだ結果がなければ undefined。
 * @param value 今の入力。
 * @returns 出す候補。出さないときは空。
 */
export function visibleCandidates(
  lastResult:
    | { readonly kind: "added" }
    | {
        readonly kind: "failed";
        readonly submitted: string;
        readonly candidates: readonly RepositoryCandidate[];
      }
    | undefined,
  value: string,
): readonly RepositoryCandidate[] {
  if (lastResult?.kind !== "failed" || lastResult.submitted !== value) {
    return [];
  }
  return lastResult.candidates;
}

/**
 * 登録の結果について、読み上げる文を決める。読み上げるのは、画面に出ているものだけにする。
 *
 * 成功なら、登録したことを、読み直した一覧の正式な表記で知らせる(`addedRepositoryName`)。
 * 失敗なら、その文を読む。ただし、候補を持つ失敗で、今の入力では候補を出さないとき(`visibleCandidates`)は、何も読まない。
 * 保存を待つ間に入力を変えると、答えが届いても候補は出ない。そこで「選んでください」と読むと、ない候補を選ばせてしまうため。
 *
 * @param lastResult 最後の登録の結果。`submitted` は、その結果を返した送った文。
 * @param value 今の入力。
 * @param repositories 今の一覧。
 * @returns 読み上げる文。読まないときは空の文字列。
 */
export function repositoryAnnouncement(
  lastResult:
    | {
        readonly kind: "added";
        readonly id: string;
        readonly submitted: string;
      }
    | {
        readonly kind: "failed";
        readonly submitted: string;
        readonly text: string;
        readonly candidates: readonly RepositoryCandidate[];
      },
  value: string,
  repositories: readonly { readonly id: string; readonly fullName: string }[],
): string {
  if (lastResult.kind === "added") {
    return repositoryAddedMessage(
      addedRepositoryName(lastResult.id, lastResult.submitted, repositories),
    );
  }
  const stale =
    lastResult.candidates.length > 0 &&
    visibleCandidates(lastResult, value).length === 0;
  return stale ? "" : lastResult.text;
}
