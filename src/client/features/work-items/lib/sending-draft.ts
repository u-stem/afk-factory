import type { AddFormValues } from "@/client/features/work-items/lib/add-form";
import { serializeDraft } from "@/client/features/work-items/lib/draft";
import type { DraftRead } from "@/client/lib/draft";

/** 結果の分からない追加の下書きを戻したときに、下端の行に出す文。ほかのウィンドウがまだ送っている途中のこともあるので、どちらにも合う文にする。 */
export const UNCONFIRMED_ADD_TEXT =
  "前の追加の結果が分かりません。追加中か追加済みのことがあるので、少し待ってから一覧を確認してください。";

/** 送信の印の置き場。どちらの関数も投げない。 */
export type SentDraftStore = {
  /** 置いた印を読む。 */
  readonly read: () => DraftRead<string>;
  /** 印を書く。null なら消す。書けなくても、追加は続ける。 */
  readonly write: (sent: string | null) => void;
};

/**
 * 戻した下書きが、結果を受けずに閉じた追加のものかを決める。今の下書きと合わない古い印は、ここで消す。
 *
 * 合う印は残す。戻した下書きを整えて書き直したら、呼ぶ側が印もそろえる。伝えた後に、入力を変えるか、追加か破棄をしたときに、呼ぶ側が消す。
 *
 * @param store 印の置き場。
 * @param draft 保存から読んだ下書き。読めないときは、古い印かが分からないので、印に触れない。
 * @returns 結果が分からないことを伝えるなら true。
 */
export function restoreUnconfirmed(
  store: SentDraftStore,
  draft: DraftRead<AddFormValues>,
): boolean {
  if (draft.kind === "unavailable") return false;
  const sent = store.read();
  if (sent.kind !== "draft") return false;
  if (draft.kind === "draft" && serializeDraft(draft.values) === sent.values) {
    return true;
  }
  store.write(null);
  return false;
}

/**
 * 送信の印を書いてから送り、結果を受けたら消す。結果を受けずに閉じたときだけ、印が残る。
 *
 * ページを離れると、ブラウザが送信を打ち切り、失敗として返すことがある。サーバーに届いていたかは分からないので、印を残す。
 * 離れるページでは次のタスクが動かないので、失敗のときは、1タスク待ってから印を消す。`pagehide` は、失敗より後に届くことがあり、見分けに使えない。
 * 認証が切れて 401 で断られたときは、`send` が終わらないので(`createApiFetch`)、追加されていなくても印が残る。
 * 成功したら、印より先に下書きを消す。間で閉じられても、追加済みの入力が、知らせなしで戻らないようにするため。
 *
 * @param store 印の置き場。undefined なら、印も下書きも扱わず、送るだけにする。
 * @param draft 今の下書きを `serializeDraft` で文字列にしたもの。null なら、下書きも残らないので、印を書かない。送っている間に下書きが変わったら、呼ぶ側が印もそろえる。
 * @param eraseDraft 下書きを消す関数。
 * @param send 送る関数。
 * @returns `send` の結果。
 */
export async function sendMarked<T extends { readonly ok: boolean }>({
  store,
  draft,
  eraseDraft,
  send,
}: {
  store: SentDraftStore | undefined;
  draft: string | null;
  eraseDraft: () => void;
  send: () => Promise<T>;
}): Promise<T> {
  if (store === undefined) return send();
  store.write(draft);
  const result = await send();
  if (result.ok) eraseDraft();
  else await new Promise((resolve) => setTimeout(resolve, 0));
  store.write(null);
  return result;
}
