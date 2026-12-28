import { z } from "zod";

import type {
  UpdateWorkItemBody,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { startAfterToSend } from "@/client/features/work-items/lib/start-after-input";
import {
  sameCause,
  showsCauseField,
  toCauseChoice,
} from "@/client/features/work-items/lib/work-item-cause";
import type { WorkItemFormValues } from "@/client/features/work-items/lib/work-item-form";
import { patternChoiceOf } from "@/client/features/work-items/lib/work-item-pattern";
import {
  isChoosable,
  type ProductOption,
} from "@/client/features/work-items/lib/work-item-product";
import {
  issueRepositoryIn,
  resolveRepositoryChoice,
} from "@/client/features/work-items/lib/work-item-repository";
import { parseStored } from "@/client/lib/draft";
import { type FlowPattern, isFlowPattern } from "@/shared/flow-pattern";
import { takesStartAfter } from "@/shared/start-after-text";
import { isWorkItemKind } from "@/shared/work-item-labels";

/**
 * 編集のダイアログの入力。プロダクトは、いつも値を持つ(null は未定)。
 *
 * `repository` も、いつも値を持つ(null は未定)。保存した値は、タスクが実際に使うリポジトリである。
 * プロダクトを変えると、未定に戻る。保存するときは、`resolveRepositoryChoice` で決めた値を使う。
 * `causedBy` も、いつも値を持つ(null は結んでいない)。保存した値は、詳細の `cause` である。
 * `factoryChooses` の保存した値は、人が選んでいないタスクで入る(`factoryChoosesPattern`)。
 * 欄を出さないタスクは、いつも false である。入っている間、保存は `pattern` を送らない(`updateBody`)。
 */
export type EditFormValues = WorkItemFormValues & {
  readonly productId: string | null;
  readonly repository: string | null;
};

/**
 * 編集の下書きを置く localStorage のキー。タスクごとに分ける。
 *
 * @param id タスクの ID。
 * @returns localStorage のキー。
 */
export function editDraftKey(id: string): string {
  return `work-item-edit-draft:${id}`;
}

/**
 * 保存した編集の下書きを、入力に戻す。
 *
 * 知らないキーを持つ下書きは、読めないものとして捨てる。入力の項目が変わった後に、古い形を半端に戻さないため。
 * 知らない種別は、保存した種別に戻す。後で種別が減っても、ほかの入力は残すため。
 * プロダクトのキーがない下書きは、プロダクトに手を付けていないものとして、保存したプロダクトで読む(`serializeEditDraft`)。
 * リポジトリも同じく、キーがなければ保存したリポジトリで読む。原因のタスクとパターンと「ファクトリーに任せる」と開始日時と「録画を残す」も同じである。
 * 知らないパターンは、保存したパターンに戻す。
 *
 * @param saved localStorage から読んだ値。保存がなければ null。
 * @param savedValues タスクの保存した値。種別、プロダクト、リポジトリ、原因のタスクを補うのに使う。
 * @returns 入力。読めない値なら undefined。
 */
export function parseEditDraft(
  saved: string | null,
  savedValues: EditFormValues,
): EditFormValues | undefined {
  const draft = parseStored(
    saved,
    z.strictObject({
      title: z.string(),
      // catch は無い値も受けてしまうので、キーが無い下書きを通さないために transform を使う。
      kind: z
        .string()
        .transform((kind) => (isWorkItemKind(kind) ? kind : savedValues.kind)),
      description: z.string(),
      productId: z.string().nullable().optional(),
      repository: z.string().nullable().optional(),
      causedBy: z
        .strictObject({ id: z.string(), number: z.int(), title: z.string() })
        .nullable()
        .optional(),
      pattern: z.string().nullable().optional(),
      factoryChooses: z.boolean().optional(),
      startAfter: z.string().optional(),
      recording: z.boolean().optional(),
    }),
  );
  if (draft === undefined) return undefined;
  return {
    ...draft,
    productId:
      draft.productId === undefined ? savedValues.productId : draft.productId,
    repository:
      draft.repository === undefined
        ? savedValues.repository
        : draft.repository,
    causedBy:
      draft.causedBy === undefined ? savedValues.causedBy : draft.causedBy,
    pattern: patternOfDraft(draft.pattern, savedValues.pattern),
    factoryChooses: draft.factoryChooses ?? savedValues.factoryChooses,
    startAfter: draft.startAfter ?? savedValues.startAfter,
    recording: draft.recording ?? savedValues.recording,
  };
}

// 下書きのパターンを、入力のパターンにする。キーがなければ保存した値、null なら既定に戻す選び、知らない値は保存した値で読む。
function patternOfDraft(
  draft: string | null | undefined,
  saved: FlowPattern | null,
): FlowPattern | null {
  if (draft === undefined) return saved;
  if (draft === null) return null;
  return isFlowPattern(draft) ? draft : saved;
}

/**
 * 入力のうち、保存した値と違う項目を返す。そのまま更新の API に送る。
 *
 * 空白を除くなどの決まりは画面に書かないので、入力そのままで比べる。
 * 「ファクトリーに任せる」が入っている間は、パターンを比べない(切ったときに戻る、入力が持つ選びだけが残る)。
 *
 * @param values 今の入力。
 * @param saved 保存した値。
 * @returns 違う項目だけを持つ値。1つも違わなければ undefined。
 */
export function changedFields(
  values: EditFormValues,
  saved: EditFormValues,
): Partial<EditFormValues> | undefined {
  const changes = {
    ...(values.title === saved.title ? {} : { title: values.title }),
    ...(values.kind === saved.kind ? {} : { kind: values.kind }),
    ...(values.description === saved.description
      ? {}
      : { description: values.description }),
    ...(values.productId === saved.productId
      ? {}
      : { productId: values.productId }),
    ...(values.repository === saved.repository
      ? {}
      : { repository: values.repository }),
    ...(sameCause(values.causedBy, saved.causedBy)
      ? {}
      : { causedBy: values.causedBy }),
    // 「ファクトリーに任せる」が入っている間は、入力が持つパターンを比べない。2つのチェックボックスは、ファクトリーの選びを見せ、保存はパターンを送らないため。
    ...(values.factoryChooses || values.pattern === saved.pattern
      ? {}
      : { pattern: values.pattern }),
    ...(values.factoryChooses === saved.factoryChooses
      ? {}
      : { factoryChooses: values.factoryChooses }),
    ...(values.startAfter === saved.startAfter
      ? {}
      : { startAfter: values.startAfter }),
    ...(values.recording === saved.recording
      ? {}
      : { recording: values.recording }),
  };
  return Object.keys(changes).length === 0 ? undefined : changes;
}

/**
 * 編集の入力を、保存する下書きの文字列にする。
 *
 * プロダクトとリポジトリと原因のタスクとパターンと「ファクトリーに任せる」と開始日時と「録画を残す」は、利用者が変えたときだけ書く。手を付けていなければ、読むときに保存した値を使う。
 * 消したプロダクトのタスクは、未定として読まれる。そのまま書くと、プロダクトを戻した後も、下書きの未定が上書きしてしまうため。
 *
 * @param values 今の入力。
 * @param saved 保存した値。
 * @returns 保存する文字列。入力が保存した値と同じなら null で、下書きを消すことを表す。
 */
export function serializeEditDraft(
  values: EditFormValues,
  saved: EditFormValues,
): string | null {
  if (changedFields(values, saved) === undefined) return null;
  return JSON.stringify({
    title: values.title,
    kind: values.kind,
    description: values.description,
    ...(values.productId === saved.productId
      ? {}
      : { productId: values.productId }),
    ...(values.repository === saved.repository
      ? {}
      : { repository: values.repository }),
    ...(sameCause(values.causedBy, saved.causedBy)
      ? {}
      : { causedBy: toCauseChoice(values.causedBy) }),
    ...(values.pattern === saved.pattern ? {} : { pattern: values.pattern }),
    ...(values.factoryChooses === saved.factoryChooses
      ? {}
      : { factoryChooses: values.factoryChooses }),
    ...(values.startAfter === saved.startAfter
      ? {}
      : { startAfter: values.startAfter }),
    ...(values.recording === saved.recording
      ? {}
      : { recording: values.recording }),
  });
}

/**
 * タスクが読み直されたときの入力を返す。手を付けていない項目だけを、読み直した値に揃える。
 *
 * 手を付けた項目まで揃えると、入力が消える。
 * 手を付けていない項目を古い値のまま残すと、画面の値と食い違い、下書きにも古い値が残る。
 * パターンは、「ファクトリーに任せる」に手を付けたときも、手を付けた項目として残す。
 *
 * @param values 今の入力。
 * @param baseline 入力と比べている、読み直す前の保存した値。
 * @param saved 読み直した保存した値。
 * @param aliveProductIds 生きているプロダクトの ID。手を付けたプロダクトが消えていたら、読み直した値に戻す。
 * @returns 新しい入力。
 */
export function rebaseEditValues(
  values: EditFormValues,
  baseline: EditFormValues,
  saved: EditFormValues,
  aliveProductIds: ReadonlySet<string>,
): EditFormValues {
  return keepAliveProduct(
    {
      title: values.title === baseline.title ? saved.title : values.title,
      kind: values.kind === baseline.kind ? saved.kind : values.kind,
      description:
        values.description === baseline.description
          ? saved.description
          : values.description,
      productId:
        values.productId === baseline.productId
          ? saved.productId
          : values.productId,
      repository:
        values.repository === baseline.repository
          ? saved.repository
          : values.repository,
      causedBy: sameCause(values.causedBy, baseline.causedBy)
        ? saved.causedBy
        : values.causedBy,
      // パターンは、「ファクトリーに任せる」と対で決まる。任せる状態に手を付けたなら、パターンが空でも、人の選びとして残す。
      // 揃えると、切って空にした入力が、読み直したファクトリーの選びに変わり、保存で人の選びとして記録される。
      pattern:
        values.pattern === baseline.pattern &&
        values.factoryChooses === baseline.factoryChooses
          ? saved.pattern
          : values.pattern,
      factoryChooses:
        values.factoryChooses === baseline.factoryChooses
          ? saved.factoryChooses
          : values.factoryChooses,
      startAfter:
        values.startAfter === baseline.startAfter
          ? saved.startAfter
          : values.startAfter,
      recording:
        values.recording === baseline.recording
          ? saved.recording
          : values.recording,
    },
    saved,
    aliveProductIds,
  );
}

/**
 * 着手待ちと保留の間だけ変えられる欄(開始日時と「録画を残す」)の、保存に使う値を返す。
 *
 * ほかの状態では、欄を出さず、サーバーも違う値を断る。着手の前に残した下書きの値で、ほかの欄の保存まで断られないよう、保存した値に戻す。
 *
 * @param values 今の入力。
 * @param saved 保存した値。
 * @param status タスクの今の状態。
 */
export function preStartFields(
  values: Pick<EditFormValues, "startAfter" | "recording">,
  saved: Pick<EditFormValues, "startAfter" | "recording">,
  status: WorkItemStatus,
): Pick<EditFormValues, "startAfter" | "recording"> {
  const { startAfter, recording } = takesStartAfter(status) ? values : saved;
  return { startAfter, recording };
}

/**
 * 選んだプロダクトが消えていたら、代わりの値に戻す。
 *
 * リポジトリも、代わりの値に戻す。プロダクトを変えたときに未定に戻したリポジトリを、戻した先のプロダクトに残さないため。
 *
 * @param values 今の入力。
 * @param fallback 戻す先のプロダクトとリポジトリ。保存した値を渡す。
 * @param aliveProductIds 生きているプロダクトの ID。
 * @returns 戻した入力。変える必要がなければ `values` そのもの。
 */
export function keepAliveProduct(
  values: EditFormValues,
  fallback: Pick<EditFormValues, "productId" | "repository">,
  aliveProductIds: ReadonlySet<string>,
): EditFormValues {
  return isChoosable(values.productId, aliveProductIds)
    ? values
    : {
        ...values,
        productId: fallback.productId,
        repository: fallback.repository,
      };
}

/**
 * プロダクトを選んだときの、リポジトリの入力を返す。
 *
 * 保存したプロダクトに戻したときは、保存したリポジトリに戻す。
 * 元の Issue を持つタスクと、レビューか監査が見る PR を持つタスクは、選んだプロダクトが元の Issue か PR のリポジトリを登録していれば(`issueRepositoryIn`)、それを選んだ状態にする。利用者は変えられる。
 * ほかは、リポジトリが違うので未定にする。
 *
 * @param productId 選んだプロダクトの ID。null なら未定。
 * @param baseline 入力と比べている、保存した値。
 * @param origin タスクの元の Issue か、レビューか監査が見る PR。どちらも持たないタスクは null。
 * @param products 生きているプロダクトの一覧。
 * @returns 保存したプロダクトなら保存したリポジトリ。そうでなければ、元の Issue か PR のリポジトリか、null。
 */
export function repositoryForProduct(
  productId: string | null,
  baseline: Pick<EditFormValues, "productId" | "repository">,
  origin: { readonly repository: string } | null,
  products: readonly ProductOption[],
): string | null {
  if (productId === baseline.productId) return baseline.repository;
  return origin === null
    ? null
    : issueRepositoryIn(productId, origin.repository, products);
}

/**
 * 「ファクトリーに任せる」が入っている間の入力を返す。
 *
 * 入っている間、2つのチェックボックスは、保存したタスクのファクトリーの選びを見せる。ファクトリーが選んでいなければ、種別の既定(どちらも空)である。
 * 入力が持つパターンは、そのまま残す。切ったときに、切る前の選びに戻るため。入っている間は、比べ(`changedFields`)にも保存(`updateBody`)にも使わない。下書きは、入力が持つパターンを書く(`serializeEditDraft`)。
 * この関数は、画面に見せる値だけを決める。
 * 切れていれば、入力そのままである。
 *
 * @param values 今の入力。追加のダイアログの入力も受ける。
 * @param baseline 入力と比べている、保存した値。まだ保存していないタスク(追加のダイアログ)は省く。
 */
export function shownWithFactoryChoice<
  T extends Pick<WorkItemFormValues, "pattern" | "factoryChooses">,
>(
  values: T,
  baseline: Pick<WorkItemFormValues, "pattern" | "factoryChooses"> = {
    pattern: null,
    factoryChooses: false,
  },
): T {
  return values.factoryChooses
    ? {
        ...values,
        pattern: baseline.factoryChooses ? baseline.pattern : null,
      }
    : values;
}

/**
 * 更新の API に送る変更を返す。
 *
 * 入力の比べと下書きは、選んだリポジトリそのままで行う。送るのは、今のプロダクトにあると確かめた値だけ。
 * プロダクトを変えたときも、リポジトリを足して送る。読み直しで入力が揃い、画面のリポジトリと食い違うのを防ぐため。
 *
 * 「ファクトリーに任せる」を切った保存は、2つのチェックボックスの選びを、パターンとして必ず送る。今の値や既定と同じでも送る。人が選んだことを、記録するため。
 *
 * @param changed `changedFields` が返した、保存した値と違う項目。
 * @param shown 画面に出している入力。
 * @param products 生きているプロダクトの一覧。
 * @returns プロダクトかリポジトリが変わっていれば、リポジトリを決めた値にした変更。「ファクトリーに任せる」を切ったときは、パターンを足した変更。ほかは `changed` そのもの。
 */
export function requestChanges(
  changed: Partial<EditFormValues>,
  shown: EditFormValues,
  products: readonly ProductOption[],
): Partial<EditFormValues> {
  const withPattern =
    changed.factoryChooses === false
      ? { ...changed, pattern: shown.pattern }
      : changed;
  if (changed.productId === undefined && changed.repository === undefined) {
    return withPattern;
  }
  return {
    ...withPattern,
    repository: resolveRepositoryChoice(
      shown.repository,
      shown.productId,
      products,
    ),
  };
}

/**
 * 更新の API に送る本文を返す。
 *
 * 原因のタスクは、選びを ID にして送る。結びを外すときは null を送る。
 * 種別を不具合から替えるときは、入力が持つ選びによらず、いつも null を送る。
 * 外さずに替えると、サーバーは `locked` で断る。画面は、入力が持つ選びによらず外すので、断られない。
 * 結んだ原因のタスクを削除したタスクは、詳細が原因を返さず、入力は空である。サーバーが、種別を替える更新で結びを外す。
 * 「ファクトリーに任せる」を入れた変更は、パターンを送らず、選びを外す指定(`returnPatternToFactory`)を送る。サーバーが、人の選びも外す。
 * 切った変更は、`requestChanges` が足したパターンを、そのまま送る。
 * 開始日時は、時刻(ISO 8601)にして送る。消すときは null を送る(`startAfterToSend`)。
 *
 * @param changes `requestChanges` が返した変更。
 * @param baseline 入力と比べている、保存した値。
 * @returns 更新の API の本文。
 */
export function updateBody(
  changes: Partial<EditFormValues>,
  baseline: Pick<EditFormValues, "kind">,
): UpdateWorkItemBody {
  const { causedBy, factoryChooses, pattern, startAfter, ...fields } = changes;
  const others =
    startAfter === undefined
      ? fields
      : { ...fields, startAfter: startAfterToSend(startAfter) };
  const rest =
    factoryChooses === true
      ? { ...others, returnPatternToFactory: true as const }
      : pattern === undefined
        ? others
        : { ...others, pattern };
  const leavesBug =
    changes.kind !== undefined &&
    showsCauseField(baseline.kind) &&
    !showsCauseField(changes.kind);
  if (leavesBug) return { ...rest, causedBy: null };
  return causedBy === undefined
    ? rest
    : { ...rest, causedBy: causedBy?.id ?? null };
}

/**
 * チェックボックスで文書を入れ替えて、パターンを選んだときの、入力の変わる項目を返す。
 *
 * 選んだ後の値は、人の選びなので、「ファクトリーに任せる」は切れる。
 * 選びは、画面に見せている選び(`shownWithFactoryChoice`)から決まっているので、入っている間は、ファクトリーの選びを入れ替えた値になる。
 * 種別の既定を選んだときは、パターンを空(null)にする。
 *
 * @param kind 入力の種別。
 * @param picked 選んだパターン。
 */
export function patternPickedFields(
  kind: WorkItemFormValues["kind"],
  picked: FlowPattern,
): Pick<WorkItemFormValues, "pattern" | "factoryChooses"> {
  return { pattern: patternChoiceOf(kind, picked), factoryChooses: false };
}

/**
 * 保存で、更新の API に送る本文を返す。保存した値から何も変わっていなければ undefined(送らずに閉じる)。
 *
 * 比べ(`changedFields`)、送る値の決め(`requestChanges`)、本文の形(`updateBody`)を、この順につなぐ。
 * 画面の入力が、「ファクトリーに任せる」の状態の組み合わせごとに、何を送るかは、この関数のテストが確かめる。
 *
 * @param shown 画面に出している入力。
 * @param baseline 入力と比べている、保存した値。
 * @param products 生きているプロダクトの一覧。
 */
export function saveRequest(
  shown: EditFormValues,
  baseline: EditFormValues,
  products: readonly ProductOption[],
): UpdateWorkItemBody | undefined {
  const changed = changedFields(shown, baseline);
  if (changed === undefined) return undefined;
  return updateBody(requestChanges(changed, shown, products), baseline);
}
