import { type ReactNode, useId } from "react";

import { FieldError, SaveButton } from "@/client/components/form-feedback";
import { Input } from "@/client/components/ui/input";
import type { useSavedTextField } from "@/client/hooks/use-saved-text-field";
import { isComposing } from "@/client/lib/keyboard";

/**
 * Issue のラベルの接頭辞の欄と「保存」。接頭辞の後ろに、固定の末尾(`-agent`)を付けて見せる。
 *
 * 欄と「保存」の形と振る舞いは、設定の画面の数の欄にそろえる(`useSavedTextField`)。Enter で保存する。変換中の Enter では保存しない。
 * 成功しても、トーストは出さない。
 * 固定の末尾は、欄の右に、欄と地の違う箱でつなげて見せる。入力できないものだと、見た目で分かるため(Vercel などの、末尾が決まった欄と同じ形)。
 * 末尾は、欄の名前の一部として読ませる(`aria-labelledby`)。ここでは読み上げから外し、二度読ませない。
 * `labelId` は、欄を名付ける要素(行の名前か、節の見出し)の ID。
 * `placeholder` は、欄が空のときに出す文字。プロダクトの欄が、ファクトリーの接頭辞に合わせることを見せるために使う。
 * `describedBy` は、欄の説明として読ませる要素の ID。
 * `children` は、エラーの下に置く。保存を止めない知らせ(ラベルを分け合うプロダクト)を置く。
 */
export function IssueLabelField({
  field,
  labelId,
  suffix,
  placeholder,
  describedBy,
  children,
}: {
  field: ReturnType<typeof useSavedTextField<{ readonly ok: false }>>;
  labelId: string;
  suffix: string;
  placeholder?: string;
  describedBy?: string | undefined;
  children?: ReactNode;
}) {
  const suffixId = useId();
  const errorId = useId();
  const formErrorId = useId();
  const invalid = field.errors.fields.value !== undefined;
  const described = [invalid ? errorId : undefined, describedBy]
    .filter((id) => id !== undefined)
    .join(" ");

  return (
    <form
      noValidate
      className="min-w-0"
      onSubmit={(event) => {
        event.preventDefault();
        void field.save();
      }}
    >
      {/* 接頭辞は短いので、欄と「保存」を読みやすい幅に収め、「保存」を欄のすぐ横に置く。狭い幅では、幅いっぱいに使う。 */}
      {/* エラーと知らせも同じ幅に収め、欄の左端に揃える。 */}
      <div className="max-w-md">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1">
            {/* 焦点の輪が、右の箱に隠れないよう、欄を前に出す。 */}
            <Input
              ref={field.inputRef}
              aria-labelledby={`${labelId} ${suffixId}`}
              value={field.text}
              placeholder={placeholder}
              onChange={(event) => field.setText(event.target.value)}
              onKeyDown={(event) => {
                // 変換を確定する Enter で、フォームを送らない。
                if (event.key === "Enter" && isComposing(event.nativeEvent)) {
                  event.preventDefault();
                }
              }}
              aria-invalid={invalid || undefined}
              aria-describedby={described === "" ? undefined : described}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="done"
              className="relative min-w-0 flex-1 rounded-r-none focus-visible:z-10"
            />
            <span
              id={suffixId}
              aria-hidden="true"
              className="inline-flex h-9 shrink-0 items-center rounded-r-md border border-l-0 border-input bg-muted px-3 text-sm text-muted-foreground"
            >
              {suffix}
            </span>
          </div>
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
        {children}
        {/* 保存の結果を読み上げる。key を替えて、同じ文が続いても知らせ直す。 */}
        <p aria-live="polite" className="sr-only">
          <span key={field.announcement?.key}>{field.announcement?.text}</span>
        </p>
      </div>
    </form>
  );
}
