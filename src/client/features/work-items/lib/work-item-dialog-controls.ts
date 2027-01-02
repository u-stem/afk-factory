import type {
  AddedNotice,
  useAddWorkItemForm,
} from "@/client/features/work-items/hooks/use-add-work-item-form";
import { UNCONFIRMED_ADD_TEXT } from "@/client/features/work-items/lib/sending-draft";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { factoryChoicePending } from "@/client/features/work-items/lib/work-item-pattern";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import {
  finishDescription,
  usesTemplate,
  withTemplate,
} from "@/shared/description-template";

/** 追加と編集のダイアログの、入力のほかの状態と操作。下端の行(`WorkItemDialogFooter`)と、スマホの上の帯(`ComposerActions`)が、同じものを受ける。 */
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
  /** 説明に、テンプレートの見出しを入れる関数。もう入っているときと、入れない画面(編集)では undefined。 */
  readonly insertHeadings: (() => void) | undefined;
  /** 開いたまま足したことの知らせ。 */
  readonly notice: AddedNotice | undefined;
  /** 欄に結べないエラー。追加では、前の追加の結果が分からないことも、ここで伝える。 */
  readonly formError: string | undefined;
  /** 保存に失敗した回数。 */
  readonly failures: number;
};

type AddForm = ReturnType<typeof useAddWorkItemForm>;

/**
 * 追加のフォームから、入力のほかの状態と操作を組み立てる。追加のダイアログと、入力だけの画面が使う。
 *
 * @param form 追加のフォーム。
 * @param keepAdding 「続けて追加」の状態。
 * @param onDiscard 「破棄」を押したときに呼ぶ。
 * @returns 下端の行と、スマホの上の帯に渡すもの。
 */
export function addControls(
  form: Pick<
    AddForm,
    | "saving"
    | "pending"
    | "blank"
    | "values"
    | "setDescription"
    | "notice"
    | "errors"
    | "unconfirmed"
    | "failures"
  >,
  keepAdding: WorkItemDialogControls["keepAdding"],
  onDiscard: () => void,
): WorkItemDialogControls {
  const { values, errors } = form;
  return {
    save: { label: "追加", saving: form.saving, pending: form.pending },
    discard: { visible: !form.blank, onDiscard },
    keepAdding,
    insertHeadings: usesTemplate(values.description)
      ? undefined
      : () =>
          form.setDescription(withTemplate(values.kind, values.description)),
    notice: form.notice,
    formError:
      errors.form ?? (form.unconfirmed ? UNCONFIRMED_ADD_TEXT : undefined),
    failures: form.failures,
  };
}

/**
 * 追加のフォームから、欄に渡すものを組み立てる。追加のダイアログと、入力だけの画面が使う。
 *
 * @param form 追加のフォーム。
 * @param products 生きているプロダクトの一覧。プロダクトの選択肢に使う。
 * @returns 欄の値と、それを変える関数。
 */
export function addInputs(
  form: Omit<AddForm, "attached">,
  products: readonly ProductOption[],
): WorkItemInputs {
  const { values } = form;
  return {
    values,
    errors: form.errors,
    elements: form.elements,
    session: form.session,
    products,
    productId: form.productId,
    onProductChange: form.setProduct,
    repository: form.repository,
    onRepositoryChange: form.setRepository,
    kindChoices: form.kindChoices,
    kindNote: form.kindNote,
    onTitleChange: form.setTitle,
    onKindChange: form.setKind,
    onPatternChange: form.setPattern,
    factoryChoice: form.showsFactoryChoice
      ? {
          checked: values.factoryChooses,
          onChange: form.setFactoryChooses,
          pending: factoryChoicePending(values.factoryChooses, null),
        }
      : undefined,
    dockerChoice:
      values.kind === "setup"
        ? { checked: values.docker, onChange: form.setDocker }
        : undefined,
    onCausedByChange: form.setCausedBy,
    onDescriptionChange: form.setDescription,
    showsRecording: form.showsRecording,
    onRecordingChange: form.setRecording,
    onStartAfterChange: form.setStartAfter,
    // プレビューには、保存される説明を出す。見出しを入れただけなら、空の表示になる。
    previewOf: finishDescription,
  };
}
