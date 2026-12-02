import { createSharedDialog } from "@/client/hooks/use-shared-dialog";

/**
 * プロダクトを追加するダイアログの開閉を扱う。どこから呼んでも同じ状態を共有する。
 *
 * コマンドパレットなど、離れた部品が同じ開閉の状態を見るよう、モジュールで1つだけ持つ。
 *
 * @returns `createSharedDialog` が作るフックの値。`focusRequests` が増えたら、ダイアログは名前の欄へフォーカスを移す。
 */
export const useAddProductDialog = createSharedDialog();
