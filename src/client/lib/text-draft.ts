/** 文字の欄の文字と、欄が最後に合わせた loader の値。 */
export type TextDraft = { readonly text: string; readonly basis: string };

/**
 * 読み直しで値が変わったときに、欄を合わせる。
 *
 * 欄の文字が前の値のままなら、人が触っていないとみなして、新しい値に合わせる。打ちかけの文字を、読み直しで消さないため。
 *
 * @param draft 今の欄。
 * @param loaded loader が読んだ値。
 * @returns 合わせた欄。`basis` は、いつも `loaded` にする。
 */
export function followLoadedText(draft: TextDraft, loaded: string): TextDraft {
  return {
    text: draft.text === draft.basis ? loaded : draft.text,
    basis: loaded,
  };
}

/**
 * 値を保存して読み直した後に、欄の文字を、保存した値にする。
 *
 * サーバーは、前後の空白を除くなど、値を整えて保存することがある。欄にも、整えた後の値を出すため。
 * 保存を待つ間に打ち直していれば、打った文字を残す。
 *
 * @param draft 読み直した後の欄。`basis` は、保存した値である。
 * @param sent 保存に送った文字。
 * @returns 合わせた欄。
 */
export function settleSavedText(draft: TextDraft, sent: string): TextDraft {
  return draft.text === sent ? { ...draft, text: draft.basis } : draft;
}
