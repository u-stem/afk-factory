import {
  BoxIcon,
  CalendarClockIcon,
  ContainerIcon,
  FolderGit2Icon,
  ImageIcon,
  Link2Icon,
  type LucideIcon,
  VideoIcon,
  WorkflowIcon,
} from "lucide-react";
import { type ComponentProps, useCallback } from "react";

import { FieldError } from "@/client/components/form-feedback";
import { ProductMark } from "@/client/components/product-mark";
import { KindIcon } from "@/client/features/work-items/components/kind-status-label";
import { CHIP_ELEMENTS } from "@/client/features/work-items/hooks/use-form-elements";
import {
  type ComposerChip,
  composerChipsOf,
  type ComposerField,
} from "@/client/features/work-items/lib/composer-chips";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import { shownFieldsOf } from "@/client/features/work-items/lib/shown-fields";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { cn } from "@/client/lib/utils";

// スマホでは、見た目の高さは 38px で、押せる範囲は、上下へ 3px ずつ広げる(44px)。
const CHIP =
  "relative inline-flex h-8 max-w-60 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-note whitespace-nowrap tabular-nums outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive max-md:h-9.5 max-md:px-3.5 max-md:before:absolute max-md:before:-inset-y-1 max-md:before:inset-x-0";

const ICONS = {
  productId: BoxIcon,
  repository: FolderGit2Icon,
  causedBy: Link2Icon,
  pattern: WorkflowIcon,
  images: ImageIcon,
  startAfter: CalendarClockIcon,
  recording: VideoIcon,
  docker: ContainerIcon,
} as const satisfies Record<Exclude<ComposerField, "kind">, LucideIcon>;

const ICON_SIZE = "size-3.5 shrink-0 max-md:size-4";

function ChipIcon({
  field,
  inputs,
}: {
  field: ComposerField;
  inputs: WorkItemInputs;
}) {
  if (field === "kind") {
    return <KindIcon kind={inputs.values.kind} className={ICON_SIZE} />;
  }
  const product = inputs.products.find(({ id }) => id === inputs.productId);
  if (field === "productId" && product !== undefined) {
    return <ProductMark name={product.name} place="select" />;
  }
  const Icon = ICONS[field];
  return <Icon aria-hidden="true" className={ICON_SIZE} />;
}

/**
 * 今の入力から、並べる札を作る。
 *
 * @param inputs 入力の値と、欄を出す条件。
 * @param imageCount 付けている画像の枚数。画像の札を出さない画面では undefined。
 */
export function chipsOf(
  inputs: WorkItemInputs,
  imageCount: number | undefined,
): readonly ComposerChip[] {
  const { values, errors } = inputs;
  return composerChipsOf({
    shown: shownFieldsOf({
      kind: values.kind,
      productId: inputs.productId,
      products: inputs.products,
      needsRepositoryChoice: inputs.needsRepositoryChoice ?? false,
      patternLocked: inputs.patternLocked ?? false,
      showsRecording: inputs.showsRecording,
      showsDocker: inputs.dockerChoice !== undefined,
      startAfterLocked: inputs.startAfterLocked ?? false,
      errors,
    }),
    values,
    factoryChooses: inputs.factoryChoice?.checked ?? false,
    docker: inputs.dockerChoice?.checked ?? false,
    product: inputs.products.find(({ id }) => id === inputs.productId),
    repository: inputs.repository,
    imageCount,
    now: new Date(),
  });
}

/**
 * 欄を1つ選ぶ札。押すと、スマホでは下から面が、ほかの幅では隣にメニューか面が開く。
 *
 * 選んでいない欄は、欄の名前を、控えめな色で出す。
 * 変えられない種別は、押せる見た目にしない。
 * 画像のほかの欄は、エラーのときにフォーカスを移す先として、自分を登録する。
 *
 * @param chip 札に出すもの。
 * @param errorId 欄のエラーの文の ID を作る関数。
 */
export function FieldChip({
  chip: { field, text, name, chosen },
  inputs,
  errorId,
  ref,
  className,
  ...props
}: ComponentProps<"button"> & {
  chip: ComposerChip;
  inputs: WorkItemInputs;
  errorId: (field: ErrorField) => string;
}) {
  const { elements } = inputs;
  // 描き直すたびに外れて付き直すと、その間、フォーカスの移し先がなくなる。同じ関数のまま渡す。
  const register = useCallback(
    (button: HTMLButtonElement | null) => {
      if (field !== "images") elements[CHIP_ELEMENTS[field]] = button;
      if (typeof ref === "function") ref(button);
      else if (ref) ref.current = button;
    },
    [elements, field, ref],
  );
  const content = (
    <>
      <ChipIcon field={field} inputs={inputs} />
      <span className="truncate">{text}</span>
    </>
  );
  if (field === "kind" && inputs.kindChoices === null) {
    return (
      <span className={cn(CHIP, "border-transparent px-1 max-md:px-1")}>
        {content}
      </span>
    );
  }
  const errored =
    field !== "images" && inputs.errors.fields[field] !== undefined
      ? errorId(field)
      : undefined;
  return (
    <button
      type="button"
      aria-label={name}
      aria-invalid={errored !== undefined || undefined}
      aria-describedby={errored}
      className={cn(
        CHIP,
        "transition-colors hover:bg-accent active:bg-accent data-[state=open]:bg-accent",
        !chosen && "text-muted-foreground",
        className,
      )}
      {...props}
      ref={register}
    >
      {content}
    </button>
  );
}

/**
 * 札の欄のエラー。札の並びの上に出す。
 *
 * @param chips 並べている札。
 * @param errorId 欄のエラーの文の ID を作る関数。
 */
export function ChipErrors({
  chips,
  inputs: { errors, session },
  errorId,
}: {
  chips: readonly ComposerChip[];
  inputs: WorkItemInputs;
  errorId: (field: ErrorField) => string;
}) {
  return chips.map(
    ({ field }) =>
      field !== "images" && (
        <FieldError
          key={`${field}-${session}`}
          id={errorId(field)}
          message={errors.fields[field]}
        />
      ),
  );
}
