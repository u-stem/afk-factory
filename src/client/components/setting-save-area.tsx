import type { ReactNode } from "react";

import {
  BelowFieldReveal,
  SaveButton,
} from "@/client/components/form-feedback";
import { SETTING_ROW_BELOW } from "@/client/components/setting-row";
import { Button } from "@/client/components/ui/button";

/** 行の欄の、保存の様子。行のフォームのフック(`useSavedTextField` など)が返す。 */
type SettingSaveForm = {
  /** 欄の値が、保存した値と違うか。 */
  readonly dirty: boolean;
  readonly saving: boolean;
  /** 保存が少し続いたか。 */
  readonly pending: boolean;
  /** 保存できたことを、少しの間だけ示すか。 */
  readonly saved: boolean;
  /** 欄を、保存した値に戻す関数。 */
  readonly cancel: () => void;
  /** 読み上げる最後の結果。`key` を替えると、同じ文でも知らせ直す。 */
  readonly announcement:
    { readonly key: number; readonly text: string } | undefined;
};

/**
 * 設定の行の、欄の下に置くもの。欄の値を変えた間だけ「取り消す」と「保存」を出す。行のフォームの中に置く。
 *
 * いつも出さないのは、欄が多いページで「保存」が並び、変えた行が埋もれるためである。
 * 保存できたら、「保存」にチェックの印を少しの間だけ出してから畳む。「取り消す」は先に消す。保存したことを取り消すように見えるため。
 * 広い箱では、短いもの(`beside`)を「取り消す」と「保存」の左に並べる。段を増やさないため。
 *
 * @param titleId 行の名前の ID。同じ名前のボタンを、読み上げで見分けられるよう、ボタンの説明にする。
 * @param form 行の欄の、保存の様子。
 * @param beside 「取り消す」と「保存」の左に並べるもの。欄のエラー(`FieldError`)と、「既定に戻す」。
 *   ボタンが出ると幅が狭まるので、折り返しが変わる長い文は、`children` に渡す。
 * @param children 行の幅いっぱいに置くもの(知らせの文)。
 */
export function SettingSaveArea({
  titleId,
  form,
  beside,
  children,
}: {
  titleId: string;
  form: SettingSaveForm;
  beside: ReactNode;
  children?: ReactNode;
}) {
  const { dirty, saving, pending, saved, cancel, announcement } = form;
  const unsaved = dirty || saving;
  return (
    <div className={SETTING_ROW_BELOW}>
      <div className="@xl:grid @xl:grid-cols-[minmax(0,1fr)_auto] @xl:items-center @xl:gap-x-6">
        <div className="min-w-0">{beside}</div>
        <BelowFieldReveal show={unsaved || saved}>
          <div className="flex justify-end gap-2 pt-2.5">
            {unsaved && (
              <Button
                type="button"
                variant="outline"
                aria-describedby={titleId}
                onClick={cancel}
              >
                取り消す
              </Button>
            )}
            <SaveButton
              label="保存"
              saving={saving}
              pending={pending}
              saved={saved}
              showShortcut={false}
              describedBy={titleId}
            />
          </div>
        </BelowFieldReveal>
      </div>
      {children}
      <p aria-live="polite" className="sr-only">
        <span key={announcement?.key}>{announcement?.text}</span>
      </p>
    </div>
  );
}
