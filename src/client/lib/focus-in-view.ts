/**
 * もう見えている欄へフォーカスを移すときの指定。画面を流さない。
 *
 * 画面に留めた面(ダイアログ、アシスタント)の欄へ移すときに使う。
 * 指定しないと、iPhone の Safari は、留めた面の欄を見せようとして、後ろの画面を流す。面を閉じると、見ていた位置が変わっている。
 */
export const IN_VIEW: FocusOptions = { preventScroll: true };
