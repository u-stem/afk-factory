import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import type { ChoosableKinds } from "@/client/features/work-items/lib/kind-availability";
import type { WorkItemFormValues } from "@/client/features/work-items/lib/work-item-form";
import { patternOfKind } from "@/client/features/work-items/lib/work-item-pattern";
import { isChoosable } from "@/client/features/work-items/lib/work-item-product";
import type { Destination } from "@/client/lib/audit-item-destination";
import { type QuotedMessage, quotedText } from "@/client/lib/quoted-message";
import {
  descriptionTemplate,
  isBlankDescription,
} from "@/shared/description-template";
import type { FlowPattern } from "@/shared/flow-pattern";
import { workItemRef } from "@/shared/work-item-ref";

/** 種別の既定。 */
export const DEFAULT_KIND: WorkItemKind = "feature";

/**
 * 追加のダイアログの入力。
 *
 * `productId` は、undefined なら利用者がプロダクトを選んでいないこと。保存するときは初期値(`initialProductId`)を使う。
 * string と null(未定)は、利用者が選んだ値。
 * `repository` も同じく、undefined なら選んでいないこと。プロダクトを変えると、選んでいない状態に戻る。
 * 保存するときは、`resolveRepositoryChoice` で決めた値を使う。
 * `titlePrefilled` は、タイトルが初期設定の初めの文(`setupTitle`)で、人が手を入れていないこと。
 * 人が書き換えると偽になる。真の間は、何も書いていないものとして扱い(`isBlankForm`)、種別や
 * リポジトリが替わったときに、一緒に替える(`changeKind`、`reconcileKind`)。
 */
export type AddFormValues = WorkItemFormValues & {
  readonly productId: string | null | undefined;
  readonly repository: string | null | undefined;
  readonly titlePrefilled: boolean;
};

/**
 * 空の入力を作る。種別は `DEFAULT_KIND` にし、説明はその種別のテンプレートから始める。
 * プロダクトとリポジトリは選んでいない状態にし、「ファクトリーに任せる」は入れておく。
 *
 * @returns 空の入力。テンプレートのままの説明は、何も書いていないものとして扱う(`isBlankForm`)。
 */
export function createEmptyForm(): AddFormValues {
  return {
    title: "",
    kind: DEFAULT_KIND,
    description: descriptionTemplate(DEFAULT_KIND),
    causedBy: null,
    pattern: null,
    factoryChooses: true,
    startAfter: "",
    recording: false,
    productId: undefined,
    repository: undefined,
    titlePrefilled: false,
  };
}

/**
 * 追加の API に送る、パターンの欄を返す。
 *
 * 「ファクトリーに任せる」が入っている間は、欄を送らない。null を送ると、人が既定のパターンを選んだことになり、ファクトリーが選ばないため。
 * 切れていれば、選びを送る。既定のパターンは null で送る。選べない種別の入力は、選びが残っていても null を送る。
 *
 * @param values 今の入力。
 * @returns 本文に足す欄。任せるときは空。
 */
export function patternToSend(
  values: Pick<AddFormValues, "kind" | "pattern" | "factoryChooses">,
): { readonly pattern?: FlowPattern | null } {
  return values.factoryChooses
    ? {}
    : { pattern: patternOfKind(values.kind, values.pattern) };
}

/** 改善案から足すときに、初めに選ぶ種別。ファクトリーを直す仕事は、改善にあたる。 */
const SEEDED_KIND: WorkItemKind = "chore";

/**
 * 用意した入力(改善案の下書き)から、入力を作る。
 *
 * 種別は、選べるなら「改善」にする。選べなければ、通常の既定(`DEFAULT_KIND`)にして、その先は、通常のダイアログと同じように、選べる種別へ整える(`reconcileKind`)。
 * プロダクトとリポジトリは、行き先があればそれを選び、なければ選んでいない状態にする。どちらも人が選び直せる。
 *
 * @param seed 用意した、タイトルと説明。
 * @param choosable いま選べる種別。行き先があるときは、そのリポジトリで選べる種別を渡す。
 * @param destination 使える設定の行き先(`liveDestination`)。なければ undefined。
 * @returns 入力。
 */
export function createSeededForm(
  seed: { readonly title: string; readonly description: string },
  choosable: ChoosableKinds,
  destination?: Destination,
): AddFormValues {
  return {
    ...createEmptyForm(),
    title: seed.title,
    description: seed.description,
    kind: choosable.includes(SEEDED_KIND) ? SEEDED_KIND : DEFAULT_KIND,
    productId: destination?.productId,
    repository: destination?.repository,
  };
}

/**
 * 用意した入力(監査の指摘)から、入力を作る。
 *
 * 種別は、選べるなら「不具合」にする。選べなければ、通常の既定(`DEFAULT_KIND`)にして、その先は、通常のダイアログと同じように、選べる種別へ整える(`reconcileKind`)。
 * プロダクトとリポジトリは、監査のタスクと同じにし、原因のタスクは、監査した PR を作ったタスクにする。どれも人が選び直せる。
 *
 * @param seed 用意した、タイトルと説明と、原因のタスクと、監査のタスクのプロダクトとリポジトリ。
 * @param choosable 監査のタスクのリポジトリで選べる種別。
 * @returns 入力。
 */
export function createDefectForm(
  seed: {
    readonly title: string;
    readonly description: string;
    readonly cause: AddFormValues["causedBy"];
    readonly productId: string | null;
    readonly repository: string | null;
  },
  choosable: ChoosableKinds,
): AddFormValues {
  return {
    ...createEmptyForm(),
    title: seed.title,
    description: seed.description,
    kind: choosable.includes("bug") ? "bug" : DEFAULT_KIND,
    causedBy: seed.cause,
    productId: seed.productId,
    repository: seed.repository,
  };
}

/**
 * 監査の指摘から開いたダイアログの、見出しの下の説明。
 *
 * 説明の引用は、監査のエージェントが書いた文である。読んでから足すことを、ここで伝える。
 *
 * @param auditNumber 指摘を挙げた監査のタスクの番号。
 */
export function findingSeedDescription(auditNumber: number): string {
  return `監査 ${workItemRef(auditNumber)} の指摘をもとにしています。引用は監査のエージェントが書いた文なので、読んでから追加してください。`;
}

/**
 * 改善案から開いたダイアログの、見出しの下の説明。
 *
 * 説明の引用は、監査のエージェントが書いた文である。読んでから足すことを、ここで伝える。
 *
 * @param auditProposal 結ぶ改善案の番号。
 */
export function seededDescription(auditProposal: number): string {
  return `改善案 #${auditProposal} をもとにしています。引用は監査のエージェントが書いた文なので、読んでから追加してください。`;
}

/**
 * まだ何も書いていないかを判定する。種別、パターン、「ファクトリーに任せる」、プロダクト、リポジトリ、原因のタスクは見ない。
 * 説明は、テンプレートのままでも、空とみなす(`isBlankDescription`)。
 * タイトルも、初めの文のまま手を入れていなければ、空とみなす。
 * 開始日時と「録画を残す」は、付けていれば、書いたものとみなす。気づかないまま、次に開いたときのタスクに付かないよう、「破棄」を出すため。
 *
 * @param values 調べる入力。
 */
export function isBlankForm(values: AddFormValues): boolean {
  return (
    (values.title === "" || values.titlePrefilled) &&
    values.startAfter === "" &&
    !values.recording &&
    isBlankDescription(values.description)
  );
}

/**
 * 画像も含めて、まだ何も入れていないかを判定する。「破棄」を出すかと、開き直したときに選びを残すかに使う。
 *
 * 画像は下書きに入らないので、下書きに保存するかの判定(`isBlankForm`)には含めない。
 *
 * @param values 調べる入力。
 * @param imageCount 付けている画像の枚数。
 */
export function isBlankAdd(values: AddFormValues, imageCount: number): boolean {
  return isBlankForm(values) && imageCount === 0;
}

/**
 * 初期設定のタスクのタイトルの初めの文。
 *
 * @param repository 設定のファイルを足すリポジトリの `owner/name`。
 */
export function setupTitle(repository: string): string {
  return `${repository} の初期設定`;
}

/**
 * 種別を変える。説明がまだ空なら(テンプレートのままか、空)、新しい種別のテンプレートに替える。
 * 何か書いていれば、説明には触れない。
 *
 * @param values 今の入力。
 * @param kind 新しい種別。
 * @returns 変えた入力。種別が同じなら `values` そのもの。選び直しで、消した説明にテンプレートを戻さないため。
 */
export function withKind(
  values: AddFormValues,
  kind: WorkItemKind,
): AddFormValues {
  if (kind === values.kind) return values;
  return isBlankDescription(values.description)
    ? { ...values, kind, description: descriptionTemplate(kind) }
    : { ...values, kind };
}

/**
 * 人が選んだ種別に変える。説明とタイトルも、新しい種別に合わせる。
 *
 * 説明は `withKind` と同じく、まだ空なら新しい種別のテンプレートに替える。
 * 初期設定に変えるとき、タイトルが空で、リポジトリが決まっていれば、初めの文を入れる。人が書いたタイトルは残す。
 * 初期設定から変えるとき、タイトルが初めの文のまま(`titlePrefilled`)なら、空に戻す。
 *
 * @param values 今の入力。
 * @param kind 新しい種別。
 * @param repository 実際に使うリポジトリの `owner/name`。決まらなければ null。
 * @returns 変えた入力。種別が同じなら `values` そのもの。
 */
export function changeKind(
  values: AddFormValues,
  kind: WorkItemKind,
  repository: string | null,
): AddFormValues {
  if (kind === values.kind) return values;
  const next = withKind(values, kind);
  if (kind === "setup") {
    return repository !== null && next.title === ""
      ? { ...next, title: setupTitle(repository), titlePrefilled: true }
      : next;
  }
  return next.titlePrefilled
    ? { ...next, title: "", titlePrefilled: false }
    : next;
}

/**
 * リポジトリの選択や状態が替わった後の入力を整える。
 *
 * 選んでいる種別が選べなくなっていたら、選べる種別の先頭に替える(`changeKind`)。
 * 初期設定のまま、リポジトリだけが替わったときは、初めの文のままのタイトルを、新しいリポジトリの名前に合わせる。
 * 人が書き換えたタイトルは替えない。
 *
 * @param values 今の入力。
 * @param placement 今の、実際に使うリポジトリと、選べる種別。
 * @returns 整えた入力。替える必要がなければ `values` そのもの。
 */
export function reconcileKind(
  values: AddFormValues,
  placement: {
    readonly repository: string | null;
    readonly choosable: ChoosableKinds;
  },
): AddFormValues {
  const kind = placement.choosable.includes(values.kind)
    ? values.kind
    : placement.choosable[0];
  const next = changeKind(values, kind, placement.repository);
  if (
    next.kind !== "setup" ||
    !next.titlePrefilled ||
    placement.repository === null
  ) {
    return next;
  }
  const title = setupTitle(placement.repository);
  return title === next.title ? next : { ...next, title };
}

/**
 * ダイアログを開いたときに、プロダクトとリポジトリの選択を整える。
 *
 * 消えたプロダクトの選択は、選んでいない状態に戻す。
 * 何も書いていない入力の選択も戻す。プロダクトだけを選んだ入力は空として扱い、開くたびに初期値を引き直すため。
 * プロダクトの選択を戻すときは、リポジトリの選択も戻す。リポジトリは、選んでいたプロダクトのものであるため。
 *
 * @param values 開いたときの入力。
 * @param aliveProductIds 生きているプロダクトの ID。
 * @param imageCount 付けている画像の枚数。画像だけを付けた入力は、空として扱わない。
 * @returns 整えた入力。変える必要がなければ `values` そのもの。
 */
export function settleProductOnOpen(
  values: AddFormValues,
  aliveProductIds: ReadonlySet<string>,
  imageCount: number,
): AddFormValues {
  const { productId, repository } = values;
  if (productId === undefined && repository === undefined) return values;
  if (
    !isBlankAdd(values, imageCount) &&
    (productId === undefined || isChoosable(productId, aliveProductIds))
  ) {
    return values;
  }
  return { ...values, productId: undefined, repository: undefined };
}

/**
 * 追加できたことを伝えるトーストの文(`「<タイトル>」を追加しました`)。
 *
 * タイトルと後ろの文を分けて返す。長いタイトルでも、トーストがタイトルだけを切り、「追加しました」を残せるようにするため。
 * ダイアログの知らせの文(`addedMessage`)も、ここから作る。2つの言い回しがずれないようにするため。
 *
 * @param title 追加したタスクのタイトル。前後の空白は呼び出し側で落とす。
 * @returns 括弧に入れるタイトルと、括弧の後ろの文。
 */
export function addedToastMessage(title: string): QuotedMessage {
  return { quoted: title, after: "を追加しました" };
}

/**
 * 追加できたことを伝える文。ダイアログの知らせが使う。
 *
 * @param title 追加したタスクのタイトル。前後の空白は呼び出し側で落とす。
 */
export function addedMessage(title: string): string {
  return quotedText(addedToastMessage(title));
}
