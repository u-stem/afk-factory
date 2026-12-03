import { AnimatePresence, m } from "motion/react";
import { useId } from "react";

import { FieldError } from "@/client/components/form-feedback";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { DescriptionField } from "@/client/features/work-items/components/description-field";
import { KindPicker } from "@/client/features/work-items/components/kind-picker";
import { ProductSelect } from "@/client/features/work-items/components/product-select";
import type { DescriptionTabs } from "@/client/features/work-items/hooks/use-description-tabs";
import type { FormElements } from "@/client/features/work-items/hooks/use-form-elements";
import type {
  ErrorField,
  FormErrors,
} from "@/client/features/work-items/lib/form-errors";
import { isPlainEnter } from "@/client/features/work-items/lib/keyboard";
import type { WorkItemFormValues } from "@/client/features/work-items/lib/work-item-form";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { isComposing } from "@/client/lib/keyboard";
import { HEIGHT_REVEAL } from "@/client/lib/motion";

/**
 * 作業項目の入力の欄の組。タイトル、種別、プロダクト、説明と、それぞれの下のエラーを並べる。
 * プロダクトは、生きているプロダクトがあるとき、またはプロダクトの欄にエラーがあるときだけ出す。
 * 開いている間に出入りするときは、エラーの文と同じく高さごと動かす。
 *
 * 追加と編集のダイアログが、枠の本文に置く。
 * 欄の要素は、描画のたびに `elements` へ登録する。フォーカスを移す先にするため。
 * エラーと種別、プロダクトの欄の出入りは、開き方(`session`)ごとに作り直す。閉じる動きの途中に開き直したとき、
 * 前の開き方の状態(エラーの文、選んでいた種別の地、プロダクトの欄の有無)から、動いて戻るのを見せないため。
 * 説明は、入力欄を残したまま、動く部分だけを作り直す(`DescriptionField`)。
 * タイトルは作り直さない。開き直したときにフォーカスを置く欄で、作り直すとフォーカスが外れるため。
 */
export function WorkItemFields({
  values,
  errors,
  elements,
  tabs,
  session,
  products,
  productId,
  onProductChange,
  onTitleChange,
  onKindChange,
  onDescriptionChange,
}: {
  values: WorkItemFormValues;
  errors: FormErrors;
  elements: FormElements;
  tabs: DescriptionTabs;
  session: number;
  products: readonly ProductOption[];
  productId: string | null;
  onProductChange: (productId: string | null) => void;
  onTitleChange: (title: string) => void;
  onKindChange: (kind: string) => void;
  onDescriptionChange: (description: string) => void;
}) {
  const id = useId();
  const ids = {
    title: `${id}-title`,
    kindLabel: `${id}-kind`,
    product: `${id}-product`,
    description: `${id}-description`,
    error: (field: ErrorField) => `${id}-${field}-error`,
  };
  const describedBy = (field: ErrorField) =>
    errors.fields[field] === undefined ? undefined : ids.error(field);

  return (
    <>
      <div>
        <div className="grid gap-2">
          <Label htmlFor={ids.title}>タイトル</Label>
          <Input
            id={ids.title}
            ref={(input) => {
              elements.title = input;
            }}
            value={values.title}
            onChange={(event) => onTitleChange(event.target.value)}
            onKeyDown={(event) => {
              const native = event.nativeEvent;
              if (event.key !== "Enter" || isComposing(native)) return;
              // Enter で保存しない(フォームの暗黙の送信を止める)。説明の欄へ移る。
              event.preventDefault();
              if (!isPlainEnter(native)) return;
              if (tabs.tab === "write") elements.description?.focus();
              else tabs.showTab("write");
            }}
            aria-invalid={errors.fields.title !== undefined || undefined}
            aria-describedby={describedBy("title")}
            enterKeyHint="next"
            autoComplete="off"
            placeholder="例: パスワードを再設定できるようにする"
          />
        </div>
        <FieldError
          key={session}
          id={ids.error("title")}
          message={errors.fields.title}
        />
      </div>

      <div>
        <div className="grid gap-2">
          <span id={ids.kindLabel} className="text-sm leading-none font-medium">
            種別
          </span>
          <KindPicker
            key={session}
            ref={(group) => {
              elements.kind = group;
            }}
            value={values.kind}
            onChange={onKindChange}
            labelledBy={ids.kindLabel}
            errorId={describedBy("kind")}
          />
        </div>
        <FieldError
          key={session}
          id={ids.error("kind")}
          message={errors.fields.kind}
        />
        {/* プロダクトの欄は、種別と同じ箱の中で出し入れする。 */}
        {/* 枠の本文の欄の間の隙間(FormDialog の gap-6)は、箱が高さ 0 でも残り、箱を外した瞬間に詰まるため。 */}
        {/* 兄弟の FieldError と key が重ならないよう、前に "product-" を付ける。 */}
        <AnimatePresence key={`product-${session}`} initial={false}>
          {/* エラーでも出すのは、最後のプロダクトが別のタブで消されたときに、文の行き場をなくさないため。 */}
          {(products.length > 0 || errors.fields.productId !== undefined) && (
            // 動いている間だけ、はみ出しを隠す。止まった後も隠すと、選択欄のフォーカスの輪が箱の端で切れるため。
            <m.div
              initial={{ height: 0, opacity: 0, overflow: "hidden" }}
              animate={{
                height: "auto",
                opacity: 1,
                transitionEnd: { overflow: "visible" },
              }}
              exit={{ height: 0, opacity: 0, overflow: "hidden" }}
              transition={HEIGHT_REVEAL}
            >
              {/* 種別との隙間は、動く箱の中に持たせる。ほかの欄の間(FormDialog の gap-6)と揃える。 */}
              <div className="pt-6">
                <div className="grid gap-2">
                  <Label htmlFor={ids.product}>プロダクト</Label>
                  <ProductSelect
                    ref={(trigger) => {
                      elements.product = trigger;
                    }}
                    id={ids.product}
                    products={products}
                    value={productId}
                    onChange={onProductChange}
                    errorId={describedBy("productId")}
                  />
                </div>
                <FieldError
                  key={session}
                  id={ids.error("productId")}
                  message={errors.fields.productId}
                />
              </div>
            </m.div>
          )}
        </AnimatePresence>
      </div>

      <div>
        <DescriptionField
          tabs={tabs}
          session={session}
          id={ids.description}
          label={
            <Label htmlFor={ids.description}>
              説明
              <span className="font-normal text-muted-foreground">任意</span>
            </Label>
          }
          value={values.description}
          onChange={onDescriptionChange}
          textareaRef={(textarea) => {
            elements.description = textarea;
          }}
          invalid={errors.fields.description !== undefined}
          describedBy={describedBy("description")}
          placeholder="背景、やってほしいこと、完了の条件など。Markdown で書けます。"
        />
        <FieldError
          key={session}
          id={ids.error("description")}
          message={errors.fields.description}
        />
      </div>
    </>
  );
}
