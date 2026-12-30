import { z } from "zod";

import {
  type AddFormValues,
  createEmptyForm,
  DEFAULT_KIND,
  isBlankForm,
  settleProductOnOpen,
} from "@/client/features/work-items/lib/add-form";
import { toCauseChoice } from "@/client/features/work-items/lib/work-item-cause";
import { type DraftRead, parseStored } from "@/client/lib/draft";
import { isFlowPattern } from "@/shared/flow-pattern";
import { isWorkItemKind } from "@/shared/work-item-labels";

// 知らないキーを持つ下書きは、読めないものとして捨てる。空の入力から始まり、マウント時の下書きの書き込みで、そのキーも消える。
// 入力の項目が変わった後に、古い形の下書きの値を、半端に戻さないため。
const draftSchema = z.strictObject({
  title: z.string(),
  // 後で種別が減っても、ほかの入力は残す。
  // catch は無い値も受けてしまうので、キーが無い下書きを通さないために transform を使う。
  kind: z
    .string()
    .transform((kind) => (isWorkItemKind(kind) ? kind : DEFAULT_KIND)),
  description: z.string(),
  // 選んだときだけ持つ。キーのない下書き(プロダクトを足す前のものも含む)は、選んでいないとして読む。
  productId: z.string().nullable().optional(),
  // プロダクトと同じく、選んだときだけ持つ。キーのない下書き(リポジトリを足す前のものも含む)は、選んでいないとして読む。
  repository: z.string().nullable().optional(),
  // 選んだときだけ持つ。キーのない下書き(原因のタスクを足す前のものも含む)は、選んでいないとして読む。
  causedBy: z
    .strictObject({ id: z.string(), number: z.int(), title: z.string() })
    .nullable()
    .optional(),
  // 選んだときだけ持つ。キーのない下書き(パターンを足す前のものも含む)は、選んでいないとして読む。
  // 知らないパターンは、選んでいないとして読む。後でパターンが減っても、ほかの入力は残すため。
  pattern: z.string().optional(),
  // 「ファクトリーに任せる」の状態。キーのない下書き(この欄を足す前のものも含む)は、パターンを選んでいなければ入っているとして読む。
  factoryChooses: z.boolean().optional(),
  // 付けたときだけ持つ。キーのない下書き(開始日時を足す前のものも含む)は、付けていないとして読む。
  startAfter: z.string().optional(),
  // 入れたときだけ持つ。キーのない下書き(録画の欄を足す前のものも含む)は、切として読む。
  recording: z.boolean().optional(),
  // 入れたときだけ持つ。キーのない下書きは、切として読む。
  docker: z.boolean().optional(),
  // 初期設定の初めのタイトルのまま、人が手を入れていないとき真。偽のときは持たない。
  titlePrefilled: z.boolean().optional(),
});

/**
 * 保存した下書きを、ダイアログの入力に戻す。
 *
 * @param saved localStorage から読んだ値。保存がなければ null。
 * @returns 入力。読めない値なら undefined。
 */
export function parseDraft(saved: string | null): AddFormValues | undefined {
  const draft = parseStored(saved, draftSchema);
  if (draft === undefined) return undefined;
  const pattern =
    draft.pattern !== undefined && isFlowPattern(draft.pattern)
      ? draft.pattern
      : null;
  return {
    ...draft,
    productId: draft.productId,
    repository: draft.repository,
    causedBy: draft.causedBy ?? null,
    pattern,
    factoryChooses: draft.factoryChooses ?? choosesByDefault(pattern),
    startAfter: draft.startAfter ?? "",
    recording: draft.recording === true,
    docker: draft.docker === true,
    titlePrefilled: draft.titlePrefilled === true,
  };
}

// 下書きに「ファクトリーに任せる」の状態がないときの読み方。パターンを選んだ下書きは、人の選びとして残す。
function choosesByDefault(pattern: AddFormValues["pattern"]): boolean {
  return pattern === null;
}

/**
 * ダイアログの入力を、保存する文字列にする。
 *
 * プロダクトとリポジトリと原因のタスクとパターンと開始日時と「録画を残す」と「Docker を使う」は、選んだときだけ保存する。「ファクトリーに任せる」は、キーがないときの読み方と違うときだけ保存する。タイトルが初めの文のままなら、そのことも保存する。
 *
 * @param values ダイアログの入力。
 * @returns 保存する文字列。何も書いていなければ null で、保存を消すことを表す。プロダクトかリポジトリか原因のタスクだけを選んだ入力も、何も書いていないとみなす。
 */
export function serializeDraft(values: AddFormValues): string | null {
  if (isBlankForm(values)) return null;
  return JSON.stringify({
    title: values.title,
    kind: values.kind,
    description: values.description,
    ...(values.productId === undefined ? {} : { productId: values.productId }),
    ...(values.repository === undefined
      ? {}
      : { repository: values.repository }),
    // 一覧の行を、そのまま選んだ値にすることがある。下書きの形(番号とタイトルだけ)にそろえて書く。
    ...(values.causedBy === null
      ? {}
      : { causedBy: toCauseChoice(values.causedBy) }),
    ...(values.pattern === null ? {} : { pattern: values.pattern }),
    ...(values.factoryChooses === choosesByDefault(values.pattern)
      ? {}
      : { factoryChooses: values.factoryChooses }),
    ...(values.startAfter === "" ? {} : { startAfter: values.startAfter }),
    ...(values.recording ? { recording: true } : {}),
    ...(values.docker ? { docker: true } : {}),
    ...(values.titlePrefilled ? { titlePrefilled: true } : {}),
  });
}

/**
 * ダイアログを開いたときに、画面に出す入力を決める。
 *
 * 別のタブで下書きが書かれたり消されたりした変化を、開いたときに取り込むために使う。
 *
 * @param read 開いたときに保存から読んだ結果。
 * @param current 今の入力。
 * @returns 出す入力。変える必要がなければ `current` そのもの。
 */
export function resolveOnOpen(
  read: DraftRead<AddFormValues>,
  current: AddFormValues,
): AddFormValues {
  switch (read.kind) {
    case "draft":
      return serializeDraft(current) === serializeDraft(read.values)
        ? current
        : read.values;
    case "none":
      return isBlankForm(current) ? current : createEmptyForm();
    case "unavailable":
      return current;
  }
}

/**
 * 前の開き方で始めた追加が成功したとき、開き直した後の開き方をどうするか。
 *
 * `adopt` は、続けて追加の成功と同じく、入力を空に戻して知らせる。`clearDraft` は、下書きだけを消す。`keep` は何もしない。
 */
type EarlierAddOutcome = "adopt" | "clearDraft" | "keep";

/**
 * 前の開き方で始めた追加が成功したとき、開き直した後の開き方の入力と下書きをどうするかを決める。
 *
 * 開き直すと、追加の途中の入力が下書きから戻る。それが出たままだと、もう一度追加して二重になる。
 * 開き直した後に手を入れた入力は、その開き方のものなので変えない。
 * 比べ方は `resolveOnOpen` と同じく、下書きにしたときの文字列で比べる。
 * プロダクトは、どれも開いたときと同じく整えてから比べる(`settleProductOnOpen`)。
 * 画像は下書きに入らないので、付けている画像の並びを、別に比べる。画像を足すか外していれば、手を入れた入力とみなす。
 * 選んだプロダクトが消えていると、送るのは初期値で、開き直した入力からは選択が外れる。整えずに比べると、追加した入力のままでも違うとみなし、二重に追加できてしまうため。
 *
 * @param state.open 開き直した後の開き方が、いま開いているか。
 * @param state.current 開き直した後の開き方の、今の入力。
 * @param state.stored 保存から読んだ下書き。
 * @param state.submitted 追加した入力。
 * @param state.currentImages 今付けている画像。並びは、付けた順。
 * @param state.submittedImages 追加した画像。同じ画像は、`currentImages` と同じオブジェクトであること。
 * @param state.discardsImages 閉じると画像を捨てるダイアログか。真なら、今の画像が0枚のとき、捨てただけとみなし、画像を比べない。
 * @param state.aliveProductIds 生きているプロダクトの ID。
 * @returns 開いていて、入力が追加した入力のままなら `adopt`。
 *   そうでなく、下書きが追加した入力のままなら `clearDraft`。どちらでもなければ `keep`。
 */
export function judgeEarlierAdd(state: {
  open: boolean;
  current: AddFormValues;
  stored: DraftRead<AddFormValues>;
  submitted: AddFormValues;
  currentImages: readonly unknown[];
  submittedImages: readonly unknown[];
  discardsImages: boolean;
  aliveProductIds: ReadonlySet<string>;
}): EarlierAddOutcome {
  const { currentImages, submittedImages } = state;
  const onlyDiscarded = state.discardsImages && currentImages.length === 0;
  if (
    !onlyDiscarded &&
    (currentImages.length !== submittedImages.length ||
      currentImages.some((image, index) => image !== submittedImages[index]))
  ) {
    return "keep";
  }
  const settled = (values: AddFormValues) =>
    serializeDraft(
      settleProductOnOpen(values, state.aliveProductIds, currentImages.length),
    );
  const submitted = settled(state.submitted);
  if (state.open && settled(state.current) === submitted) {
    return "adopt";
  }
  if (
    state.stored.kind === "draft" &&
    settled(state.stored.values) === submitted
  ) {
    return "clearDraft";
  }
  return "keep";
}
