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
import { FlowList } from "@/client/features/work-items/components/flow-list";
import { KindPicker } from "@/client/features/work-items/components/kind-picker";
import { ProductSelect } from "@/client/features/work-items/components/product-select";
import { RecordingField } from "@/client/features/work-items/components/recording-field";
import { RepositorySelect } from "@/client/features/work-items/components/repository-select";
import { StartAfterField } from "@/client/features/work-items/components/start-after-field";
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
import { showsPatternField } from "@/client/features/work-items/lib/work-item-pattern";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import {
  repositoriesOf,
  showsRepositoryField,
} from "@/client/features/work-items/lib/work-item-repository";
import { isComposing } from "@/client/lib/keyboard";
import type { TextPart } from "@/client/lib/text-parts";
import { cn } from "@/client/lib/utils";
import type { FlowPattern } from "@/shared/flow-pattern";
import {
  FACTORY_CHOICE_PENDING_TEXT,
  FIELD_LABELS,
  FLOW_FIELD_LABEL,
} from "@/shared/work-item-labels";

// 広い幅の2つの欄。左は書く幅を保ち、右は種別の選択欄が折り返さずに収まる幅にする。
// 種別の選択欄の幅は、ボタン5つ(60 + 74 + 60 + 88 + 60 = 342px)に、隙間 2px の4つ(8px)と、内側の余白 2px の両側(4px)を足した 354px。
// 右の欄は 24rem(384px)で、30px の余裕がある。字体が替わって文字が少し広がっても、折り返さない。
// 欄の間は、詳細の画面の本文と右の欄の間(`Page` の `gap-x-10`)と揃える。
// 行は、タイトル、説明(残りの高さ)、説明の下(エラー、画像、確かめの結果、録画、開始日時)の3つ。
const TWO_PANE =
  "lg:grid-cols-[minmax(0,1fr)_24rem] lg:grid-rows-[auto_1fr_auto] lg:gap-x-10";
const TITLE_AREA = "lg:col-start-1 lg:row-start-1";
// 右の欄の最初の欄が持つ上の隙間(pt-6)を、負の余白で打ち消す。
const SIDE_AREA = "lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:-mt-6";
const DESCRIPTION_AREA =
  "lg:col-start-1 lg:row-start-2 lg:flex lg:min-h-0 lg:flex-col";
const BELOW_DESCRIPTION_AREA = "lg:col-start-1 lg:row-start-3";

/**
 * タスクの入力の欄の組。タイトル、プロダクト、リポジトリ、種別、原因のタスク、流れ(パターン)、説明、録画、開始日時と、それぞれの下のエラーを並べる。
 * 選べる種別は、リポジトリで決まる。原因のプロダクトとリポジトリを、結果の種別とその理由の文より上に置く。
 * 広い幅(`lg` 以上)では、2つの欄に分ける。左にタイトルと説明と録画と開始日時、右にそれ以外の欄を置く。
 * 並びの順(Tab の順、エラーのある最初の欄へ移す順)は、どの幅でも、上の順のままにする。欄の置き場は、格子の置き場(`col-start`、`row-start`)で決め、並べ替えない。
 * 種別が、説明の欄を使う前に決まっている必要があるため。選べる種別はリポジトリで決まり、説明の初めの文は、種別で替わる。
 * 説明の欄がないとき(`questionLockedNote` があるとき)は、左の欄が空になるので、使う側が `twoPane` を false にして、狭い幅と同じ1列にする。
 * 原因のタスクは、種別が不具合のときだけ、種別の下に出す。出入りは、プロダクトの欄と同じく、高さごと動かす。
 * 流れの欄は、右の欄の最後に置く。下の行が、ファクトリーだけで進む段階の情報なので、低い画面で下にはみ出すのは、入力の欄でなく、その行になる。
 * 録画と開始日時は、付けない人が多いので、最後に置く。右の欄に足すと、低い画面で流れの一覧がはみ出すので、残りの高さを使う説明の下に置く。
 * プロダクトは、生きているプロダクトがあるとき、またはプロダクトの欄にエラーがあるときだけ出す。
 * リポジトリは、選んだプロダクトのリポジトリが2つ以上のとき、またはリポジトリの欄にエラーがあるときだけ出す。
 * 原因のタスクは、不具合の種別を選んでいるとき、または原因のタスクの欄にエラーがあるときだけ出す。
 * 録画は、使う側が決めた条件(`showsRecording`)に当たるときだけ出す。録画の欄にエラーがあるときに出すことも、その条件が決める。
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
  emptied = 0,
  twoPane,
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
  factoryChoice,
  onCausedByChange,
  causedByOwnerId,
  onDescriptionChange,
  previewOf,
  afterDescription,
  showsRecording,
  onRecordingChange,
  startAfterLocked = false,
  onStartAfterChange,
}: {
  values: WorkItemFormValues;
  errors: FormErrors;
  elements: FormElements;
  tabs: DescriptionTabs;
  session: number;
  /** 開いたまま、入力を空に戻した回数。開始日時の欄を、付けるボタンだけに戻すのに使う。 */
  emptied?: number;
  /**
   * 広い幅で、2つの欄に分けるか。枠(`FormDialog` の `wide`)と同じ値を渡す。
   * 開いている間に変わると、枠と欄の並びが跳ぶので、使う側が、開き方ごとに値を固定する。
   */
  twoPane: boolean;
  products: readonly ProductOption[];
  productId: string | null;
  onProductChange: (productId: string | null) => void;
  repository: string | null;
  onRepositoryChange: (repository: string | null) => void;
  /** 保存したタスクが、選んだリポジトリを外されて、使うリポジトリが決まらないか。リポジトリが1つのプロダクトでも、欄を出す。 */
  needsRepositoryChoice?: boolean;
  /** プロダクトとリポジトリを、タスクの今の状態では変えられないときの理由。あれば2つの欄を押せない見た目にし、理由を下に添える。 */
  placementLockedNote?: string | undefined;
  /**
   * タイトルと説明を、タスクの今の状態では変えられないときの理由。
   * あれば、タイトルを読むだけの欄にして、理由を下に添える。説明の欄は出さない。
   */
  questionLockedNote?: string | undefined;
  /** 種別の選択欄に並べる種別。null なら、選べない値として出す(編集の初期設定のタスク)。 */
  kindChoices: readonly KindChoice[] | null;
  /** 種別を絞っている理由の文。あれば、選択欄の下に1文だけ出し、選択欄と結ぶ。 */
  kindNote?: readonly TextPart[] | undefined;
  onTitleChange: (title: string) => void;
  onKindChange: (kind: string) => void;
  /** パターンを、タスクの今の状態では変えられないか。変えられなければ、欄を出さない。 */
  patternLocked?: boolean;
  /** パターンを選んだときに呼ぶ。 */
  onPatternChange: (pattern: FlowPattern) => void;
  /**
   * 「ファクトリーに任せる」の状態と、入れ替えたときに呼ぶ関数。流れの欄に置く。置かないタスク(着手した後のタスクなど)は省く。
   * `pending` は、ファクトリーがまだ選んでいないか。真の間、チェックボックスの下に、短い添え書きを出す。
   */
  factoryChoice?:
    | {
        readonly checked: boolean;
        readonly onChange: (checked: boolean) => void;
        readonly pending: boolean;
      }
    | undefined;
  /** 原因のタスクを選んだときに呼ぶ。「なし」を選んだときは null を渡す。 */
  onCausedByChange: (cause: CauseChoice | null) => void;
  /** 編集しているタスクの ID。原因の候補から除く。追加のときは undefined。 */
  causedByOwnerId?: string | undefined;
  onDescriptionChange: (description: string) => void;
  /** 説明のプレビューに出す文を、入力から作る関数。なければ、入力をそのまま出す。 */
  previewOf?: ((description: string) => string) | undefined;
  /** 説明の欄の下に置くもの(画像の欄と、足す前の確かめの結果)。欄のエラーの下で、同じ箱の中に置く。何も描かないときは、場所を取らないこと。 */
  afterDescription?: ReactNode;
  /** 「録画を残す」の欄を出すか。出さない間も、`values.recording` は変えない。 */
  showsRecording: boolean;
  /** 「録画を残す」を入れ替えたときに呼ぶ。 */
  onRecordingChange: (recording: boolean) => void;
  /** 開始日時を、タスクの今の状態では変えられないか。変えられなければ、欄を出さない。 */
  startAfterLocked?: boolean;
  /** 開始日時を変えたときに呼ぶ。消したときは、空の文字列を渡す。 */
  onStartAfterChange: (startAfter: string) => void;
}) {
  const id = useId();
  const ids = {
    title: `${id}-title`,
    kindLabel: `${id}-kind`,
    kindNote: `${id}-kind-note`,
    patternLabel: `${id}-pattern`,
    product: `${id}-product`,
    repository: `${id}-repository`,
    placementNote: `${id}-placement-note`,
    questionNote: `${id}-question-note`,
    causedBy: `${id}-caused-by`,
    description: `${id}-description`,
    recording: `${id}-recording`,
    startAfter: `${id}-start-after`,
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
  const showsCause =
    showsCauseField(values.kind) || errors.fields.causedBy !== undefined;

  const recordingField = (
    <RecordingField
      key={`recording-${session}`}
      id={ids.recording}
      show={showsRecording}
      checked={values.recording}
      onChange={onRecordingChange}
      elementRef={(element) => {
        elements.recording = element;
      }}
      error={errors.fields.recording}
      errorId={ids.error("recording")}
    />
  );
  // 変えられなくなった後に断られたときも、エラーの文が行き場をなくさないよう、欄を出す。
  const startAfterField = (!startAfterLocked ||
    errors.fields.startAfter !== undefined) && (
    <StartAfterField
      key={`start-after-${session}-${emptied}`}
      id={ids.startAfter}
      value={values.startAfter}
      onChange={onStartAfterChange}
      elementRef={(element) => {
        elements.startAfter = element;
      }}
      error={errors.fields.startAfter}
      errorId={ids.error("startAfter")}
    />
  );

  // 広い幅の格子。左の列(タイトル、説明、説明の下)と、右の列(右の欄をまとめた1つの箱)に分ける。
  // 右の箱は、3つの行にまたがる。行が足りなければ、説明の行(1fr)が伸びる。

  return (
    // 選択欄(プロダクト、リポジトリ)が、2つの欄の右の列でだけ幅いっぱいに広がるよう、印を付ける。
    <div
      className={cn("group/fields grid", twoPane && TWO_PANE)}
      data-two-pane={twoPane || undefined}
    >
      <div className={cn(twoPane && TITLE_AREA)}>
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
      </div>

      {/* 右の欄。プロダクトから流れまでを、この1つの箱に入れ、並びの順を保つ。 */}
      {/* 狭い幅では、各欄が持つ上の隙間(pt-6)で、タイトルの下に続く。広い幅では、最初の欄の上の隙間を打ち消し、タイトルの上端と揃える。 */}
      <div className={cn(twoPane && SIDE_AREA)}>
        {/* プロダクトの欄は、高さごと出し入れする。 */}
        {/* 欄の間の隙間は、箱が高さ 0 でも残るので、隙間は動く箱の中に持たせる(下の pt-6)。 */}
        {/* 兄弟の FieldError と key が重ならないよう、前に "product-" を付ける。 */}
        {/* エラーでも出すのは、最後のプロダクトが別のタブで消されたときに、文の行き場をなくさないため。 */}
        <BelowFieldReveal key={`product-${session}`} show={showsProduct}>
          {/* 上の欄との隙間は、動く箱の中に持たせる。 */}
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

        {/* 種別の欄は、いつも出る。上の隙間は、この箱が持つ。 */}
        <div className="pt-6">
          <div className="grid gap-2">
            <span
              id={ids.kindLabel}
              className="text-sm leading-none font-medium"
            >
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
          {/* 原因のタスクは、種別が不具合のときだけ、種別の欄と同じ箱の中で出し入れする。隙間の扱いはプロダクトの欄と同じ。 */}
          {/* 兄弟の FieldError と key が重ならないよう、前に "cause-" を付ける。 */}
          <BelowFieldReveal key={`cause-${session}`} show={showsCause}>
            <div className="pt-6">
              <div className="grid gap-2">
                <Label htmlFor={ids.causedBy}>
                  {FIELD_LABELS.causedBy}
                  <span className="font-normal text-muted-foreground">
                    任意
                  </span>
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
          {/* パターンは、選べる種別のときだけ、種別の欄と同じ箱の中で出し入れする。隙間の扱いはプロダクトの欄と同じ。 */}
          {/* 兄弟の FieldError と key が重ならないよう、前に "pattern-" を付ける。 */}
          <BelowFieldReveal key={`pattern-${session}`} show={showsPattern}>
            <div className="pt-6">
              <div className="grid gap-2">
                <span
                  id={ids.patternLabel}
                  className="text-sm leading-none font-medium"
                >
                  {FLOW_FIELD_LABEL}
                </span>
                <FlowList
                  ref={(group) => {
                    elements.pattern = group;
                  }}
                  kind={values.kind}
                  value={values.pattern}
                  onChange={onPatternChange}
                  factoryChoice={
                    factoryChoice === undefined
                      ? undefined
                      : {
                          checked: factoryChoice.checked,
                          onChange: factoryChoice.onChange,
                          note: factoryChoice.pending
                            ? FACTORY_CHOICE_PENDING_TEXT
                            : undefined,
                        }
                  }
                  labelledBy={ids.patternLabel}
                  describedBy={describedBy("pattern")}
                  invalid={errors.fields.pattern !== undefined}
                />
              </div>
              <FieldError
                key={session}
                id={ids.error("pattern")}
                message={errors.fields.pattern}
              />
            </div>
          </BelowFieldReveal>
        </div>
      </div>

      {!questionLocked && (
        <>
          {/* 説明の欄は、広い幅で、左の列の残りの高さを使う。上の隙間は、この箱が持つ。 */}
          <div className={cn("pt-6", DESCRIPTION_AREA)}>
            <DescriptionField
              tabs={tabs}
              session={session}
              id={ids.description}
              label={
                <Label htmlFor={ids.description}>
                  {FIELD_LABELS.description}
                  <span className="font-normal text-muted-foreground">
                    任意
                  </span>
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
          </div>
          {/* エラーと確かめの結果は、入力欄の行の外に置く。出ると、入力欄が下限の高さまで縮み、足りなければ本文がスクロールする。 */}
          <div className={BELOW_DESCRIPTION_AREA}>
            <FieldError
              key={session}
              id={ids.error("description")}
              message={errors.fields.description}
            />
            {afterDescription}
            {recordingField}
            {startAfterField}
          </div>
        </>
      )}
      {/* 説明の欄がないタスクは、1列なので、最後に続ける。 */}
      {questionLocked && (
        <div>
          {recordingField}
          {startAfterField}
        </div>
      )}
    </div>
  );
}
