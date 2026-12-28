import {
  BoxIcon,
  CalendarClockIcon,
  FolderGit2Icon,
  ImageIcon,
  Link2Icon,
  type LucideIcon,
  VideoIcon,
  WorkflowIcon,
} from "lucide-react";
import { type ReactNode, type Ref, useRef } from "react";

import { FieldError } from "@/client/components/form-feedback";
import { ProductMark } from "@/client/components/product-mark";
import { ImageFileInput } from "@/client/features/work-items/components/attached-images-field";
import { KindIcon } from "@/client/features/work-items/components/kind-status-label";
import type { AttachedImages } from "@/client/features/work-items/hooks/use-attached-images";
import type { FormElements } from "@/client/features/work-items/hooks/use-form-elements";
import {
  type ComposerChip,
  composerChipsOf,
  type ComposerField,
} from "@/client/features/work-items/lib/composer-chips";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import { shownFieldsOf } from "@/client/features/work-items/lib/shown-fields";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { cn } from "@/client/lib/utils";

// 見た目の高さは 38px で、押せる範囲は、上下へ 3px ずつ広げる(44px)。
const CHIP =
  "relative inline-flex h-9.5 max-w-60 shrink-0 items-center gap-1.5 rounded-full border border-border px-3.5 text-label whitespace-nowrap tabular-nums outline-none before:absolute before:-inset-y-1 before:inset-x-0 focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive";

const ICONS = {
  productId: BoxIcon,
  repository: FolderGit2Icon,
  causedBy: Link2Icon,
  pattern: WorkflowIcon,
  images: ImageIcon,
  recording: VideoIcon,
  startAfter: CalendarClockIcon,
} as const satisfies Record<Exclude<ComposerField, "kind">, LucideIcon>;

// エラーのときにフォーカスを移す要素として、札を登録する名前(`FormElements`)。
const ELEMENT_KEYS = {
  productId: "product",
  repository: "repository",
  kind: "kind",
  causedBy: "causedBy",
  pattern: "pattern",
  recording: "recording",
  startAfter: "startAfter",
} as const satisfies Record<
  Exclude<ComposerField, "images">,
  keyof FormElements
>;

function ChipIcon({
  field,
  inputs,
}: {
  field: ComposerField;
  inputs: WorkItemInputs;
}) {
  if (field === "kind") {
    return <KindIcon kind={inputs.values.kind} className="size-4" />;
  }
  const product = inputs.products.find(({ id }) => id === inputs.productId);
  if (field === "productId" && product !== undefined) {
    return <ProductMark name={product.name} place="select" />;
  }
  const Icon = ICONS[field];
  return <Icon aria-hidden="true" className="size-4 shrink-0" />;
}

/**
 * スマホの入力の画面の、下端の行。キーボードのすぐ上に、題と説明のほかの欄を、札にして1行に並べる。
 *
 * 札を押すと、下から面が出て、そこで選ぶ(`ComposerSheet`)。画像だけは、すぐにファイルを選ぶ。
 * 入りきらない札は、横へ流す。端で切れた札が、続きのあることを伝える。
 * 札の欄のエラーは、並びの上に出し、その札へフォーカスを移す。
 *
 * @param attached 付けている画像。画像を付けられない画面(編集)では undefined。
 * @param onPress 札を押したときに呼ぶ。
 * @param errorId 欄のエラーの文の ID を作る関数。
 * @param children 並びの上に置く、知らせとエラー。
 */
export function ComposerChips({
  inputs,
  attached,
  onPress,
  errorId,
  children,
}: {
  inputs: WorkItemInputs;
  attached: AttachedImages | undefined;
  onPress: (field: ComposerField) => void;
  errorId: (field: ErrorField) => string;
  children: ReactNode;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const { values, errors, elements, session } = inputs;
  const chips = composerChipsOf({
    shown: shownFieldsOf({
      kind: values.kind,
      productId: inputs.productId,
      products: inputs.products,
      needsRepositoryChoice: inputs.needsRepositoryChoice ?? false,
      patternLocked: inputs.patternLocked ?? false,
      showsRecording: inputs.showsRecording,
      startAfterLocked: inputs.startAfterLocked ?? false,
      errors,
    }),
    values,
    factoryChooses: inputs.factoryChoice?.checked ?? false,
    product: inputs.products.find(({ id }) => id === inputs.productId),
    repository: inputs.repository,
    imageCount: attached?.images.length,
    now: new Date(),
  });

  // 画像の札は、ref のまま渡す。関数で登録すると、描き直しの間に外れ、画像を外した後のフォーカスの移し先がなくなる。
  const refOf = (field: ComposerField): Ref<HTMLButtonElement> | undefined =>
    field === "images"
      ? attached?.buttonRef
      : (button) => {
          elements[ELEMENT_KEYS[field]] = button;
        };
  const press = (field: ComposerField, button: HTMLButtonElement) => {
    // iOS は、押したボタンへフォーカスを移さない。どこにもなければ、面を閉じたときの戻り先がないので、札へ移しておく。
    if (document.activeElement === document.body) button.focus();
    if (field === "images") fileInput.current?.click();
    else onPress(field);
  };
  const renderChip = ({ field, text, name, chosen }: ComposerChip) => {
    const content = (
      <>
        <ChipIcon field={field} inputs={inputs} />
        <span className="truncate">{text}</span>
      </>
    );
    // 変えられない種別は、押せる見た目にしない。
    if (field === "kind" && inputs.kindChoices === null) {
      return (
        <span className={cn(CHIP, "border-transparent px-1")}>{content}</span>
      );
    }
    const failed = field !== "images" && errors.fields[field] !== undefined;
    return (
      <button
        ref={refOf(field)}
        type="button"
        aria-label={name}
        aria-haspopup={field === "images" ? undefined : "dialog"}
        aria-invalid={failed || undefined}
        aria-describedby={failed ? errorId(field) : undefined}
        onClick={(event) => press(field, event.currentTarget)}
        className={cn(
          CHIP,
          "active:bg-accent",
          !chosen && "text-muted-foreground",
        )}
      >
        {content}
      </button>
    );
  };

  return (
    <div className="border-t border-border">
      <div className="px-5 text-sm">
        {children}
        {chips.map(
          ({ field }) =>
            field !== "images" && (
              <FieldError
                key={`${field}-${session}`}
                id={errorId(field)}
                message={errors.fields[field]}
              />
            ),
        )}
      </div>
      <ul
        role="list"
        aria-label="タスクの項目"
        className="flex gap-2 overflow-x-auto overscroll-x-contain px-4 py-2.5 [scrollbar-width:none]"
      >
        {chips.map((chip) => (
          <li key={chip.field} className="flex shrink-0">
            {renderChip(chip)}
          </li>
        ))}
      </ul>
      {attached !== undefined && (
        <ImageFileInput inputRef={fileInput} attached={attached} />
      )}
    </div>
  );
}
