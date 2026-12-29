import type {
  RepositoryCandidate,
  RepositoryCandidateList,
} from "@/client/features/products/api/products-api";
import {
  extensionBoundMessage,
  repositoryAddedMessage,
} from "@/client/features/products/lib/product-messages";
import { formatMinutes } from "@/shared/duration";

/**
 * 候補の一覧を読む状態。
 *
 * `loaded` の `refreshing` は「再読み込み」で読んでいる途中か、`refreshFailure` は最後の読み直しが失敗した文。
 */
export type CandidateState =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "loaded";
      readonly list: RepositoryCandidateList;
      readonly refreshing: boolean;
      readonly refreshFailure: string | undefined;
    };

/**
 * 候補の使い道。`work` は作業するリポジトリの登録、`extension` は拡張リポジトリを結ぶこと。
 *
 * サーバーの候補の問い合わせ(`for`)の値と同じ。使い道ごとに、もう一方に使われているリポジトリがサーバーで除かれる。
 */
export type PickerPurpose = "work" | "extension";

// 候補がすべて使い済みのときの、使い道ごとの文。
const ALL_TAKEN_TEXTS: Record<PickerPurpose, string> = {
  work: "push できるリポジトリはすべて登録済みです。",
  extension: "ほかに設定できるリポジトリはありません。",
};

/** 一覧の中に出すもの。 */
export type PickerView =
  | { readonly kind: "loading" }
  | { readonly kind: "message"; readonly text: string }
  | { readonly kind: "items"; readonly items: readonly RepositoryCandidate[] };

/** このプロダクトに登録済みのリポジトリ。ID を持つ前に登録した行は、`githubId` が null。 */
type Registered = {
  readonly fullName: string;
  readonly githubId: string | null;
};

/**
 * 候補から、このプロダクトに登録済みのものを除き、打った文字で絞る。
 *
 * 登録済みは、同じ ID で見分ける。ID のない行は、大文字と小文字を区別せずに、名前で見分ける。
 * ほかのプロダクトに登録したものは残す。絞り込みは、`owner/name` の部分一致で、大文字と小文字を区別しない。
 *
 * @param candidates サーバーが返した候補。名前の順。
 * @param registered このプロダクトのリポジトリ。
 * @param query 欄に打った文字。前後の空白は除く。
 * @returns 残った候補。順は変えない。
 */
export function pickableRepositories(
  candidates: readonly RepositoryCandidate[],
  registered: readonly Registered[],
  query: string,
): RepositoryCandidate[] {
  const ids = new Set(registered.map((row) => row.githubId));
  const names = new Set(
    registered
      .filter((row) => row.githubId === null)
      .map((row) => row.fullName.toLowerCase()),
  );
  const needle = query.trim().toLowerCase();
  return candidates.filter((candidate) => {
    const name = candidate.fullName.toLowerCase();
    return (
      !ids.has(candidate.githubId) && !names.has(name) && name.includes(needle)
    );
  });
}

/**
 * 候補の行に出すために、`owner/name` を owner の部分と名前に分ける。owner は薄く、名前は濃く出す。
 *
 * @param fullName 正式な `owner/name`。
 * @returns `/` までを含む owner の部分と、名前。
 */
export function fullNameParts(fullName: string): {
  readonly owner: string;
  readonly name: string;
} {
  const slash = fullName.indexOf("/") + 1;
  return { owner: fullName.slice(0, slash), name: fullName.slice(slash) };
}

/**
 * 一覧の下の端に出す、最後に読んだ時刻の文を作る。
 *
 * @param fetchedAt サーバーが gh で読んだ時刻(ISO 8601)。
 * @param nowMs 今の時刻(エポックからのミリ秒)。
 * @returns 1分に満たなければ「今読みました」、ほかは「2時間5分前に読みました」のように、経った時間を `formatMinutes` で書いた文。
 */
export function readAtText(fetchedAt: string, nowMs: number): string {
  const elapsedMs = nowMs - Date.parse(fetchedAt);
  return elapsedMs < 60_000
    ? "今読みました"
    : `${formatMinutes(elapsedMs)}前に読みました`;
}

/**
 * 一覧の中に出すものを決める。
 *
 * @param state 候補の一覧を読む状態。
 * @param registered このプロダクトのリポジトリ。
 * @param query 欄に打った文字。
 * @param purpose 候補の使い道。
 * @returns 読んでいる間の仮の表示、理由の文、候補のどれか。
 *   候補が1つもないときと、すべてこのプロダクトで使い済みのときは、文を分ける。
 */
export function pickerView(
  state: CandidateState,
  registered: readonly Registered[],
  query: string,
  purpose: PickerPurpose,
): PickerView {
  if (state.kind === "loading") return { kind: "loading" };
  if (state.kind === "failed") return { kind: "message", text: state.message };
  if (state.list.items.length === 0) {
    return { kind: "message", text: "push できるリポジトリがありません。" };
  }
  if (pickableRepositories(state.list.items, registered, "").length === 0) {
    return { kind: "message", text: ALL_TAKEN_TEXTS[purpose] };
  }
  const items = pickableRepositories(state.list.items, registered, query);
  return items.length === 0
    ? { kind: "message", text: "一致するリポジトリはありません。" }
    : { kind: "items", items };
}

/**
 * 一覧を読み始めたときの状態を作る。
 *
 * 前に読んだ一覧があれば、開き直しでも消さずに出したままにする。読み終えたら一度に入れ替える。
 * 覚えた一覧をサーバーがすぐ返すときに、読んでいる間の表示が一瞬だけ出ないようにするため。
 *
 * @param state 今の状態。
 * @param refresh 「再読み込み」で読むか。
 * @returns 読み直しなら、今の一覧を残して読んでいる印を付けた状態。開き直しで一覧があれば、今の状態のまま。
 *   一覧がなければ、読んでいる間の状態。
 */
export function startLoading(
  state: CandidateState,
  refresh: boolean,
): CandidateState {
  if (state.kind !== "loaded") return { kind: "loading" };
  return refresh
    ? { ...state, refreshing: true, refreshFailure: undefined }
    : state;
}

/**
 * 一覧を読めなかったときの状態を作る。
 *
 * @param state 今の状態。
 * @param message 読めなかった理由の文。
 * @returns 一覧を出していれば、それを残して理由を添えた状態。ほかは、一覧の代わりに理由を出す状態。
 */
export function failLoading(
  state: CandidateState,
  message: string,
): CandidateState {
  return state.kind === "loaded"
    ? { ...state, refreshing: false, refreshFailure: message }
    : { kind: "failed", message };
}

/**
 * 一覧の箱を、まだ出さずにおくかを返す。
 *
 * 一覧がなく読んでいる間は、待ちが少し続くまで(`usePendingDelay`)、箱ごと出さない。
 * 速く読めたときに、空の箱や読んでいる間の表示が一瞬だけ出るのを防ぐため。
 *
 * @param view 一覧の中に出すもの(`pickerView`)。
 * @param waitedLong 読み始めてから、待ちの表示を出す時間がたったか。
 */
export function hidesPicker(view: PickerView, waitedLong: boolean): boolean {
  return view.kind === "loading" && !waitedLong;
}

/**
 * 登録したことの読み上げの文を作る。正式な表記は、読み直した一覧から引く。
 *
 * @param id 登録の API が返したリポジトリの ID。
 * @param repositories 今の一覧。
 * @returns 一覧にあれば `<owner/name> を追加しました。`。別のタブで外されるなどして、なければ名前を省いた文。
 */
export function addedAnnouncement(
  id: string,
  repositories: readonly { readonly id: string; readonly fullName: string }[],
): string {
  const fullName = repositories.find((row) => row.id === id)?.fullName;
  return fullName === undefined
    ? "リポジトリを追加しました。"
    : repositoryAddedMessage(fullName);
}

/**
 * 拡張リポジトリを結んだことの読み上げの文を作る。正式な表記は、読み直したプロダクトから引く。
 *
 * @param githubId 結ぶ API に送ったリポジトリの ID。
 * @param extension 読み直したプロダクトの拡張リポジトリ。結んでいなければ null。
 * @returns 送った ID のものを結んでいれば `<owner/name> を拡張リポジトリに設定しました。`。別のタブで替えられるなどして、違えば名前を省いた文。
 */
export function extensionBoundAnnouncement(
  githubId: string,
  extension: { readonly fullName: string; readonly githubId: string } | null,
): string {
  return extension?.githubId === githubId
    ? extensionBoundMessage(extension.fullName)
    : "拡張リポジトリを設定しました。";
}
