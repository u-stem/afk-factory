import { type ReactNode, useId } from "react";

import {
  BelowFieldReveal,
  FieldError,
  FieldHint,
  FieldNote,
} from "@/client/components/form-feedback";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { CausePicker } from "@/client/features/work-items/components/cause-picker";
import { DescriptionField } from "@/client/features/work-items/components/description-field";
import { KindPicker } from "@/client/features/work-items/components/kind-picker";
import { PatternFlow } from "@/client/features/work-items/components/pattern-flow";
import { PatternPicker } from "@/client/features/work-items/components/pattern-picker";
import { ProductSelect } from "@/client/features/work-items/components/product-select";
import { RepositorySelect } from "@/client/features/work-items/components/repository-select";
import type { DescriptionTabs } from "@/client/features/work-items/hooks/use-description-tabs";
import type { FormElements } from "@/client/features/work-items/hooks/use-form-elements";
import type {
  ErrorField,
  FormErrors,
} from "@/client/features/work-items/lib/form-errors";
import { isPlainEnter } from "@/client/features/work-items/lib/keyboard";
import type { KindChoice } from "@/client/features/work-items/lib/kind-availability";
import {
  type CauseChoice,
  showsCauseField,
} from "@/client/features/work-items/lib/work-item-cause";
import type { WorkItemFormValues } from "@/client/features/work-items/lib/work-item-form";
import {
  shownPatternOf,
  showsPatternField,
} from "@/client/features/work-items/lib/work-item-pattern";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import {
  repositoriesOf,
  showsRepositoryField,
} from "@/client/features/work-items/lib/work-item-repository";
import { isComposing } from "@/client/lib/keyboard";
import type { TextPart } from "@/client/lib/text-parts";
import type { FlowPattern } from "@/shared/flow-pattern";
import { FIELD_LABELS } from "@/shared/work-item-labels";

/**
 * 作業項目の入力の欄の組。タイトル、プロダクト、リポジトリ、種別、原因の項目、説明と、それぞれの下のエラーを並べる。
 * 選べる種別は、リポジトリで決まる。原因のプロダクトとリポジトリを、結果の種別とその理由の文より上に置く。
 * 原因の項目は、種別が不具合のときだけ、種別の下に出す。出入りは、プロダクトの欄と同じく、高さごと動かす。
 * プロダクトは、生きているプロダクトがあるとき、またはプロダクトの欄にエラーがあるときだけ出す。
 * リポジトリは、選んだプロダクトのリポジトリが2つ以上のとき、またはリポジトリの欄にエラーがあるときだけ出す。
 * 原因の項目は、不具合の種別を選んでいるとき、または原因の項目の欄にエラーがあるときだけ出す。
 * 開いている間に出入りするときは、エラーの文と同じく高さごと動かす。
 *
 * 追加と編集のダイアログが、枠の本文に置く。
 * 欄の要素は、描画のたびに `elements` へ登録する。フォーカスを移す先にするため。
 * エラーと種別、プロダクトとリポジトリの欄の出入りは、開き方(`session`)ごとに作り直す。閉じる動きの途中に開き直したとき、
 * 前の開き方の状態(エラーの文、選んでいた種別の地、プロダクトとリポジトリの欄の有無)から、動いて戻るのを見せないため。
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
  repository,
  onRepositoryChange,
  needsRepositoryChoice = false,
  placementLockedNote,
  questionLockedNote,
  kindChoices,
  kindNote,
  onTitleChange,
  onKindChange,
  patternLocked = false,
  onPatternChange,
  onCausedByChange,
  causedByOwnerId,
  onDescriptionChange,
  previewOf,
  afterDescription,
}: {
  values: WorkItemFormValues;
  errors: FormErrors;
  elements: FormElements;
  tabs: DescriptionTabs;
  session: number;
  products: readonly ProductOption[];
  productId: string | null;
  onProductChange: (productId: string | null) => void;
  repository: string | null;
  onRepositoryChange: (repository: string | null) => void;
  /** 保存した項目が、選んだリポジトリを外されて、使うリポジトリが決まらないか。リポジトリが1つのプロダクトでも、欄を出す。 */
  needsRepositoryChoice?: boolean;
  /** プロダクトとリポジトリを、項目の今の状態では変えられないときの理由。あれば2つの欄を押せない見た目にし、理由を下に添える。 */
  placementLockedNote?: string | undefined;
  /**
   * タイトルと説明を、項目の今の状態では変えられないときの理由。
   * あれば、タイトルを読むだけの欄にして、理由を下に添える。説明の欄は出さない。
   */
  questionLockedNote?: string | undefined;
  /** 種別の選択欄に並べる種別。null なら、選べない値として出す(編集の初期設定の項目)。 */
  kindChoices: readonly KindChoice[] | null;
  /** 種別を絞っている理由の文。あれば、選択欄の下に1文だけ出し、選択欄と結ぶ。 */
  kindNote?: readonly TextPart[] | undefined;
  onTitleChange: (title: string) => void;
  onKindChange: (kind: string) => void;
  /** パターンを、項目の今の状態では変えられないか。変えられなければ、欄を出さない。 */
  patternLocked?: boolean;
  /** パターンを選んだときに呼ぶ。 */
  onPatternChange: (pattern: FlowPattern) => void;
  /** 原因の項目を選んだときに呼ぶ。「なし」を選んだときは null を渡す。 */
  onCausedByChange: (cause: CauseChoice | null) => void;
  /** 編集している項目の ID。原因の候補から除く。追加のときは undefined。 */
  causedByOwnerId?: string | undefined;
  onDescriptionChange: (description: string) => void;
  /** 説明のプレビューに出す文を、入力から作る関数。なければ、入力をそのまま出す。 */
  previewOf?: ((description: string) => string) | undefined;
  /** 説明の欄の下に置くもの(足す前の確かめの結果)。欄のエラーの下で、同じ箱の中に置く。何も描かないときは、場所を取らないこと。 */
  afterDescription?: ReactNode;
}) {
  const id = useId();
  const ids = {
    title: `${id}-title`,
    kindLabel: `${id}-kind`,
    kindNote: `${id}-kind-note`,
    patternLabel: `${id}-pattern`,
    patternFlow: `${id}-pattern-flow`,
    product: `${id}-product`,
    repository: `${id}-repository`,
    placementNote: `${id}-placement-note`,
    questionNote: `${id}-question-note`,
    causedBy: `${id}-caused-by`,
    description: `${id}-description`,
    error: (field: ErrorField) => `${id}-${field}-error`,
  };
  const describedBy = (field: ErrorField) =>
    errors.fields[field] === undefined ? undefined : ids.error(field);
  // 種別の選択欄は、絞っている理由とエラーの文の両方と結ぶ。
  const kindDescribedBy =
    [kindNote === undefined ? undefined : ids.kindNote, describedBy("kind")]
      .filter((value) => value !== undefined)
      .join(" ") || undefined;
  const showsProduct =
    products.length > 0 || errors.fields.productId !== undefined;
  // 理由は、プロダクトの欄があるときだけ添える。2つの欄のどちらかにエラーが出ている間も添えない。エラーの文が同じことを伝えるため。
  const placementLocked = placementLockedNote !== undefined;
  const placementNote =
    placementLocked &&
    showsProduct &&
    errors.fields.productId === undefined &&
    errors.fields.repository === undefined
      ? placementLockedNote
      : undefined;
  const placementNoteId =
    placementNote === undefined ? undefined : ids.placementNote;
  const questionLocked = questionLockedNote !== undefined;
  // パターンは、選べるパターンが2つ以上の種別(機能、不具合、改善)で、変えられる間だけ出す。
  // エラーの文が行き場をなくさないよう、欄にエラーがあるときは、種別によらず出す。
  const showsPattern =
    (showsPatternField(values.kind) && !patternLocked) ||
    errors.fields.pattern !== undefined;
  // 流れは、選べるパターンが2つ以上の種別にだけ出す。描くかと、選ぶ欄の説明に結ぶかは、この1つの値で決める。
  const showsFlow = showsPatternField(values.kind);
  // パターンの欄は、流れを選ぶ欄の説明として結ぶ。エラーの文とは、両方を結ぶ。
  const patternDescribedBy =
    [showsFlow ? ids.patternFlow : undefined, describedBy("pattern")]
      .filter((value) => value !== undefined)
      .join(" ") || undefined;
  const showsCause =
    showsCauseField(values.kind) || errors.fields.causedBy !== undefined;

  return (
    <>
      <div>
        <div className="grid gap-2">
          <Label htmlFor={ids.title}>{FIELD_LABELS.title}</Label>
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
              // 説明の欄がないときは、移る先がない。
              if (questionLocked || !isPlainEnter(native)) return;
              if (tabs.tab === "write") elements.description?.focus();
              else tabs.showTab("write");
            }}
            readOnly={questionLocked}
            aria-invalid={errors.fields.title !== undefined || undefined}
            aria-describedby={
              questionLocked ? ids.questionNote : describedBy("title")
            }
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
        {/* 変えられない理由は、タイトルの下に添える。説明の欄は出さない。 */}
        <FieldHint
          key={`question-${session}`}
          id={ids.questionNote}
          message={questionLockedNote}
        />
        {/* プロダクトの欄は、タイトルと同じ箱の中で出し入れする。 */}
        {/* 枠の本文の欄の間の隙間(FormDialog の gap-6)は、箱が高さ 0 でも残り、箱を外した瞬間に詰まるため。 */}
        {/* 兄弟の FieldError と key が重ならないよう、前に "product-" を付ける。 */}
        {/* エラーでも出すのは、最後のプロダクトが別のタブで消されたときに、文の行き場をなくさないため。 */}
        <BelowFieldReveal key={`product-${session}`} show={showsProduct}>
          {/* タイトルとの隙間は、動く箱の中に持たせる。ほかの欄の間(FormDialog の gap-6)と揃える。 */}
          <div className="pt-6">
            <div className="grid gap-2">
              <Label htmlFor={ids.product}>{FIELD_LABELS.productId}</Label>
              <ProductSelect
                ref={(trigger) => {
                  elements.product = trigger;
                }}
                id={ids.product}
                products={products}
                value={productId}
                onChange={onProductChange}
                errorId={describedBy("productId")}
                locked={placementLocked}
                noteId={placementNoteId}
              />
            </div>
            <FieldError
              key={session}
              id={ids.error("productId")}
              message={errors.fields.productId}
            />
          </div>
        </BelowFieldReveal>
        {/* リポジトリの欄も、同じ箱の中で、プロダクトの欄の下に出し入れする。隙間の扱いはプロダクトの欄と同じ。 */}
        {/* エラーでも出すのは、選んだリポジトリが外されて1つだけになったときに、文の行き場をなくさないため。 */}
        <BelowFieldReveal
          key={`repository-${session}`}
          show={
            showsRepositoryField(productId, products, needsRepositoryChoice) ||
            errors.fields.repository !== undefined
          }
        >
          <div className="pt-6">
            <div className="grid gap-2">
              <Label htmlFor={ids.repository}>{FIELD_LABELS.repository}</Label>
              <RepositorySelect
                ref={(trigger) => {
                  elements.repository = trigger;
                }}
                id={ids.repository}
                repositories={repositoriesOf(productId, products)}
                value={repository}
                onChange={onRepositoryChange}
                errorId={describedBy("repository")}
                locked={placementLocked}
                noteId={placementNoteId}
              />
            </div>
            <FieldError
              key={session}
              id={ids.error("repository")}
              message={errors.fields.repository}
            />
          </div>
        </BelowFieldReveal>
        {/* 変えられない理由は、プロダクトとリポジトリの欄の下に1つだけ添える。 */}
        <FieldHint
          key={`placement-${session}`}
          id={ids.placementNote}
          message={placementNote}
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
            describedBy={kindDescribedBy}
            invalid={errors.fields.kind !== undefined}
            choices={kindChoices}
          />
        </div>
        {/* 絞っている理由。読み上げでは、選択欄の説明として伝わる。 */}
        <FieldNote
          key={`kind-note-${session}`}
          id={ids.kindNote}
          parts={kindNote}
        />
        <FieldError
          key={session}
          id={ids.error("kind")}
          message={errors.fields.kind}
        />
        {/* パターンは、選べる種別のときだけ、種別の欄と同じ箱の中で出し入れする。隙間の扱いはプロダクトの欄と同じ。 */}
        {/* 兄弟の FieldError と key が重ならないよう、前に "pattern-" を付ける。 */}
        <BelowFieldReveal key={`pattern-${session}`} show={showsPattern}>
          <div className="pt-6">
            <div className="grid gap-2">
              <span
                id={ids.patternLabel}
                className="text-sm leading-none font-medium"
              >
                {FIELD_LABELS.pattern}
              </span>
              <PatternPicker
                ref={(group) => {
                  elements.pattern = group;
                }}
                kind={values.kind}
                value={values.pattern}
                onChange={onPatternChange}
                labelledBy={ids.patternLabel}
                describedBy={patternDescribedBy}
                invalid={errors.fields.pattern !== undefined}
              />
              {showsFlow && (
                <PatternFlow
                  kind={values.kind}
                  pattern={shownPatternOf(values.kind, values.pattern)}
                  id={ids.patternFlow}
                />
              )}
            </div>
            <FieldError
              key={session}
              id={ids.error("pattern")}
              message={errors.fields.pattern}
            />
          </div>
        </BelowFieldReveal>
        {/* 原因の項目は、種別が不具合のときだけ、種別の欄と同じ箱の中で出し入れする。隙間の扱いはプロダクトの欄と同じ。 */}
        {/* 兄弟の FieldError と key が重ならないよう、前に "cause-" を付ける。 */}
        <BelowFieldReveal key={`cause-${session}`} show={showsCause}>
          <div className="pt-6">
            <div className="grid gap-2">
              <Label htmlFor={ids.causedBy}>
                {FIELD_LABELS.causedBy}
                <span className="font-normal text-muted-foreground">任意</span>
              </Label>
              <CausePicker
                ref={(trigger) => {
                  elements.causedBy = trigger;
                }}
                id={ids.causedBy}
                value={values.causedBy}
                onChange={onCausedByChange}
                selfId={causedByOwnerId}
                errorId={describedBy("causedBy")}
              />
            </div>
            <FieldError
              key={session}
              id={ids.error("causedBy")}
              message={errors.fields.causedBy}
            />
          </div>
        </BelowFieldReveal>
      </div>

      {!questionLocked && (
        <div>
          <DescriptionField
            tabs={tabs}
            session={session}
            id={ids.description}
            label={
              <Label htmlFor={ids.description}>
                {FIELD_LABELS.description}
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
            previewOf={previewOf}
          />
          <FieldError
            key={session}
            id={ids.error("description")}
            message={errors.fields.description}
          />
          {afterDescription}
        </div>
      )}
    </>
  );
}
