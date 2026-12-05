/** 名前の欄の文字と、欄が最後に合わせた loader の名前。 */
export type NameDraft = { readonly text: string; readonly basis: string };

/**
 * 読み直しで名前が変わったときに、名前の欄を合わせる。
 *
 * 欄の文字が前の名前のままなら、人が触っていないとみなして、新しい名前に合わせる。打ちかけの名前を、読み直しで消さないため。
 *
 * @param draft 今の欄。
 * @param loaded loader が読んだ名前。
 * @returns 合わせた欄。`basis` は、いつも `loaded` にする。
 */
export function followLoadedName(draft: NameDraft, loaded: string): NameDraft {
  return {
    text: draft.text === draft.basis ? loaded : draft.text,
    basis: loaded,
  };
}

/**
 * 名前を保存して読み直した後に、欄の文字を、保存した名前にする。
 *
 * サーバーは、前後の空白を除くなど、名前を整えて保存する。欄にも、整えた後の名前を出すため。
 * 保存を待つ間に打ち直していれば、打った文字を残す。
 *
 * @param draft 読み直した後の欄。`basis` は、保存した名前である。
 * @param sent 保存に送った文字。
 * @returns 合わせた欄。
 */
export function settleSavedName(draft: NameDraft, sent: string): NameDraft {
  return draft.text === sent ? { ...draft, text: draft.basis } : draft;
}
