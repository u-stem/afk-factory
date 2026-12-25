import { useId } from "react";

import { FieldError, SaveButton } from "@/client/components/form-feedback";
import { Input } from "@/client/components/ui/input";
import {
  type ProductDetail,
  renameProduct,
} from "@/client/features/products/api/products-api";
import { nameSaveFailureMessages } from "@/client/features/products/lib/product-errors";
import { useFocusOnOpenRequest } from "@/client/hooks/use-focus-on-open-request";
import { useSavedTextField } from "@/client/hooks/use-saved-text-field";
import { ANY_ARRIVAL } from "@/client/lib/arrival-focus";
import { isComposing } from "@/client/lib/keyboard";

/**
 * プロダクトの設定の画面の「名前」の節。名前の欄と「保存」を置く。
 *
 * 欄と「保存」の形と振る舞いは、設定の画面(`/settings`)の数の欄にそろえる(`useSavedTextField`)。
 * Enter で保存する。変換中の Enter では保存しない。成功しても、トーストは出さない。
 * 保存して読み直したら、見出し、サイドバー、タブの題が、新しい名前になってから知らせる。
 * 「戻る」に覚えたこのプロダクトの画面の名前は、アプリの枠が付け直す(`useRetitleProductScreens`)。
 * `focusOnArrival` なら、画面に着いたときに、名前の欄がフォーカスを受ける(⌘K の「名前を変更」で移ってきたとき)。
 * `focusRequests` が増えたら、コマンドパレットが閉じて、欄が読み上げに戻った後に、名前の欄へフォーカスを移す(この画面で ⌘K の「名前を変更」を選んだとき)。
 */
export function ProductNameSection({
  product,
  focusOnArrival,
  focusRequests,
}: {
  product: ProductDetail;
  focusOnArrival: boolean;
  focusRequests: number;
}) {
  const headingId = useId();
  const errorId = useId();
  const formErrorId = useId();
  const field = useSavedTextField({
    loaded: product.name,
    save: (name) => renameProduct(product.id, { name }),
    failureMessages: nameSaveFailureMessages,
  });
  useFocusOnOpenRequest(
    focusRequests,
    () => field.inputRef.current,
    field.focusInput,
  );
  const invalid = field.errors.fields.value !== undefined;

  return (
    <section aria-labelledby={headingId} className="mt-9">
      {/* 節の見出しは、控えめな名前と区切り線にする。 */}
      <h2
        id={headingId}
        className="mb-1 text-[13px] font-semibold text-muted-foreground"
      >
        名前
      </h2>
      <form
        noValidate
        className="border-t border-border pt-6"
        onSubmit={(event) => {
          event.preventDefault();
          void field.save();
        }}
      >
        {/* 名前は短いので、欄と「保存」を読みやすい幅に収め、「保存」を欄のすぐ横に置く。狭い幅では、幅いっぱいに使う。 */}
        {/* エラーも同じ幅に収め、欄の左端に揃える。 */}
        <div className="max-w-md">
          <div className="flex items-center gap-2">
            {/* 節の見出しで欄を名付ける。 */}
            <Input
              ref={field.inputRef}
              aria-labelledby={headingId}
              value={field.text}
              onChange={(event) => field.setText(event.target.value)}
              onKeyDown={(event) => {
                // 変換を確定する Enter で、フォームを送らない。
                if (event.key === "Enter" && isComposing(event.nativeEvent)) {
                  event.preventDefault();
                }
              }}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? errorId : undefined}
              data-arrival-focus={focusOnArrival ? ANY_ARRIVAL : undefined}
              autoComplete="off"
              enterKeyHint="done"
              className="min-w-0 flex-1"
            />
            <SaveButton
              label="保存"
              saving={field.saving}
              pending={field.pending}
              saved={field.saved}
              showShortcut={false}
              quiet={!field.dirty}
            />
          </div>
          <FieldError id={errorId} message={field.errors.fields.value} />
          {/* 欄に結べないエラー(通信の失敗)も、欄の下に出す。保存の操作(「保存」)が、欄の横にあるため。 */}
          <FieldError id={formErrorId} message={field.errors.form} />
          {/* 保存の結果を読み上げる。key を替えて、同じ文が続いても知らせ直す。 */}
          <p aria-live="polite" className="sr-only">
            <span key={field.announcement?.key}>
              {field.announcement?.text}
            </span>
          </p>
        </div>
      </form>
    </section>
  );
}
