import type { AddedNotice } from "@/client/features/work-items/hooks/use-add-work-item-form";

/** 追加と編集のダイアログの、入力のほかの状態と操作。パソコンの下端の行と、スマホの上の帯が、同じものを受ける。 */
export type WorkItemDialogControls = {
  readonly save: {
    /** 保存のボタンの名前。 */
    readonly label: string;
    readonly saving: boolean;
    readonly pending: boolean;
  };
  readonly discard: {
    readonly visible: boolean;
    readonly onDiscard: () => void;
  };
  /** 「続けて追加」。置かないダイアログでは undefined。 */
  readonly keepAdding:
    | {
        readonly checked: boolean;
        readonly onChange: (checked: boolean) => void;
      }
    | undefined;
  /** 説明のテンプレートの見出しを、後から入れられるか。 */
  readonly offersTemplate: boolean;
  /** 「続けて追加」で足したことの知らせ。 */
  readonly notice: AddedNotice | undefined;
  /** 欄に結べないエラー。 */
  readonly formError: string | undefined;
  /** 保存に失敗した回数。 */
  readonly failures: number;
};
