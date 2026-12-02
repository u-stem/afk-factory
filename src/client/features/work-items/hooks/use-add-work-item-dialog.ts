import { createSharedDialog } from "@/client/hooks/use-shared-dialog";

/**
 * 作業項目を追加するダイアログの開閉を扱う。どこから呼んでも同じ状態を共有する。
 *
 * 一覧のボタンとコマンドパレットが同じ開閉の状態を見るよう、モジュールで1つだけ持つ。
 *
 * @returns `createSharedDialog` が作るフックの値。`focusRequests` が増えたら、ダイアログはタイトルへフォーカスを移す。
 */
export const useAddWorkItemDialog = createSharedDialog();
