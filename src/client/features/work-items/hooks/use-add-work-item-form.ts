import { useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { dismissToast, notifySuccess } from "@/client/components/toaster";
import {
  addWorkItem,
  type AddWorkItemBody,
  addWorkItemWithImages,
  type ReadinessBody,
  type RepositorySetup,
} from "@/client/features/work-items/api/work-items-api";
import { useAttachedImages } from "@/client/features/work-items/hooks/use-attached-images";
import { useFormElements } from "@/client/features/work-items/hooks/use-form-elements";
import {
  addedToastMessage,
  type AddFormValues,
  changeKind,
  createDefectForm,
  createEmptyForm,
  createSeededForm,
  isBlankAdd,
  patternToSend,
  reconcileKind,
  settleProductOnOpen,
} from "@/client/features/work-items/lib/add-form";
import {
  judgeEarlierAdd,
  parseDraft,
  resolveOnOpen,
  serializeDraft,
} from "@/client/features/work-items/lib/draft";
import {
  patternPickedFields,
  shownWithFactoryChoice,
} from "@/client/features/work-items/lib/edit-form";
import {
  dropRecordingError,
  dropStartAfterError,
  firstErrorField,
  type FormErrors,
  keepUncheckedErrors,
  type SaveFailure,
  saveFailureErrors,
  splitImageErrors,
} from "@/client/features/work-items/lib/form-errors";
import {
  choosableKindsAt,
  hasAnyRepository,
  kindAvailability,
  kindChoices,
  kindRestrictionParts,
  setupTargetOf,
} from "@/client/features/work-items/lib/kind-availability";
import { startAfterToSend } from "@/client/features/work-items/lib/start-after-input";
import {
  type CauseChoice,
  causeIdToSend,
} from "@/client/features/work-items/lib/work-item-cause";
import { showsPatternField } from "@/client/features/work-items/lib/work-item-pattern";
import {
  initialProductId,
  type ProductOption,
  resolveProductChoice,
  undecideDeletedProduct,
} from "@/client/features/work-items/lib/work-item-product";
import { showsRecordingField } from "@/client/features/work-items/lib/work-item-recording";
import {
  resolveRepositoryChoice,
  undecideRemovedRepository,
  usedRepository,
} from "@/client/features/work-items/lib/work-item-repository";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useSaveState } from "@/client/hooks/use-save-state";
import type { AddSeed } from "@/client/hooks/use-seeded-add-dialog";
import { type Destination } from "@/client/lib/audit-item-destination";
import { type DraftRead } from "@/client/lib/draft";
import { readStoredDraft, writeStoredDraft } from "@/client/lib/draft-storage";
import { NO_ERRORS } from "@/client/lib/form-errors";
import { finishDescription } from "@/shared/description-template";
import type { FlowPattern } from "@/shared/flow-pattern";
import { ADDABLE_KINDS, isWorkItemKind } from "@/shared/work-item-labels";

// 下書きを置く localStorage のキー。
const DRAFT_STORAGE_KEY = "work-item-draft";

function readDraft(): DraftRead<AddFormValues> {
  return readStoredDraft(DRAFT_STORAGE_KEY, parseDraft);
}

/** 保存できたか。できなかったときは false。 */
function writeDraft(values: AddFormValues): boolean {
  return writeStoredDraft(DRAFT_STORAGE_KEY, serializeDraft(values));
}

// 下書きの置き場。通常のダイアログは localStorage に置く。
const STORED_DRAFT = { read: readDraft, write: writeDraft };

// 下書きの置き場を持たない。用意した入力から開くダイアログは、入力をメモリにだけ持ち、通常のダイアログの下書きを、読みも、書きも、消しもしない。
const NO_DRAFT = {
  read: (): DraftRead<AddFormValues> => ({ kind: "unavailable" }),
  write: (_values: AddFormValues): boolean => true,
};

/**
 * 追加のダイアログの、入力の出どころ。
 *
 * - `draft`: 通常のダイアログ。入力は下書きとして localStorage に残り、開くたびに戻る
 * - `seed`: 用意した入力から開くダイアログ。開くたびに `seed` から作り、閉じたら捨てる。`seed` は、開く前は undefined
 *   `destination` は、使える設定の行き先(`liveDestination`)。改善案からの入力だけが使う。あれば、そのプロダクトとリポジトリを初めに選ぶ。なければ、選ばない
 */
export type AddOrigin =
  | { readonly kind: "draft" }
  | {
      readonly kind: "seed";
      readonly seed: AddSeed | undefined;
      readonly destination: Destination | undefined;
    };

// 最後に出した、追加を知らせるトースト。通常のダイアログと、案の行から開くダイアログは、別のフォームの状態を持つが、トーストは1つの画面を共有する。
// どちらを開いても、どちらが出したトーストも消えるよう、モジュールで1つだけ持つ。
let addedToast: string | number | undefined;

/** 追加に成功したことの知らせ。`id` は追加したタスクの ID で、同じタイトルが続いても別の知らせにする。 */
export type AddedNotice = { readonly id: string; readonly title: string };

/**
 * タスクを追加するダイアログの入力、エラー、保存を扱う。
 *
 * 入力は、変わるたびに下書きとして localStorage に保存する。保存に成功したら、空に戻して下書きも消す。
 * 「破棄」は、下書きをすぐ消し、入力を空に戻すのはダイアログが閉じる動きを終えた後にする。
 * 「続けて追加」でない保存の成功も同じで、閉じる動きを終えてから、一覧を読み直し、追加したことをトーストで知らせる。
 * 読み直しを閉じる動きの後にするのは、新しい行が入る動きを、ダイアログが消えてから見せるため。
 * トーストも閉じた後に出すのは、閉じる動きの間は、後ろの画面が読み上げから外れていて、届かないため。
 * 保存の途中に閉じて開き直されたら、前の開き方で始めた保存の結果は、開き直した後の入力、エラー、知らせ、下書き、開閉に触れない。
 * ただし追加の成功は、開き直した後も追加した入力のままなら、二重に追加しないよう、続けて追加の成功と同じく空に戻して知らせる(`judgeEarlierAdd`)。
 * 画像は下書きに入れず、ページを開いている間だけ持つ(`useAttachedImages`)。入力を空に戻すときは、画像も空にする。
 *
 * @param open ダイアログが開いているか。開いたときに、下書きを読み戻す。
 * @param close ダイアログを閉じる関数。「続けて追加」でない保存に成功したときに呼ぶ。
 * @param products 生きているプロダクトの一覧。選んでいないときの初期値と、選んだプロダクトがまだあるかを決めるのに使う。
 * @param pageProductId 開いている画面がプロダクトのページなら、そのプロダクトの ID。選んでいないときの初期値に使う。
 *   閉じている間は、開いていた最後の値を使う。閉じる動きの間に画面が移っても、選択を替えないため。
 * @param setups 登録したリポジトリごとの、設定のファイルの有無と、終わっていない初期設定のタスクの有無と、録画のコマンドの有無。選べる種別を絞ることと、録画の欄を出すかを決めることに使う。
 *   絞りは案内で、保存の可否はサーバーが決める。一覧そのものが読めていない(null)ときは、絞らず、理由の文も出さず、戻した下書きの種別も替えない。
 *   一覧が読めていて、選んだリポジトリがその中にないときは、設定のファイルをまだ読んでいないものとして絞る。
 * @param origin 入力の出どころ。`seed` のときは、下書きに触れず、開くたびに用意した入力から始める。
 *   改善案からの入力は、種別を、選べるなら「改善」にする(`createSeededForm`)。
 *   行き先(`destination`)があれば、そのプロダクトとリポジトリを選んで始める。
 *   保存に成功したら、結ぶ改善案の番号(`seed.auditProposal`)を送る。
 *   監査の指摘からの入力は、種別を、選べるなら「不具合」にし、原因のタスクと、監査のタスクのプロダクトとリポジトリを選んで始める(`createDefectForm`)。改善案には結ばない。
 *   どちらも、種別が選べるかは、選んで始めるリポジトリで決める。
 * @returns 入力とエラー、それらを変える関数、フォーカスを移す先の要素を登録する `elements`。
 *   `productId` は、画面に出し、保存に送るプロダクト(選んでいなければ初期値)。`setProduct` で選ぶ。
 *   選んだプロダクトが消えていて保存に失敗したときは、未定を選んだことにする(`undecideDeletedProduct`)。
 *   `repository` は、画面に出し、保存に送るリポジトリ(選んだものがそのプロダクトになければ null)。`setRepository` で選ぶ。
 *   プロダクトを選び直すと、リポジトリは選んでいない状態に戻る。
 *   選んだリポジトリが外されていて保存に失敗したときは、未定を選んだことにする(`undecideRemovedRepository`)。
 *   `saving` は保存の途中か。`pending` は保存が少し続いたか(速い保存で表示がちらつかないように、遅らせて true にする)。
 *   保存に成功して閉じるときは、閉じる動きが終わるまで、どちらも変えない。
 *   `kindChoices` は種別の選択欄に並べる4つの種別と、押せないか。`kindNote` は、種別を絞っている理由の文(絞っていなければ undefined)。
 *   リポジトリの選択や状態が替わって、選んだ種別が選べなくなったら、選べる先頭の種別に替える。
 *   初期設定に替わったとき、タイトルが空なら初めの文を入れる(`reconcileKind`)。
 *   `showsRecording` は、「録画を残す」の欄を出すか(`showsRecordingField`)。出さない間も、入力の値は残し、そのまま送る。
 *   `session` は開いた回数。閉じる動きの途中に開き直したときに、動きで前の状態から戻して見せず、作り直したい部品の `key` に使う。
 *   `emptied` は、「続けて追加」で入力を空に戻した回数。開いたまま次のタスクへ移ったときに、作り直したい部品の `key` に使う。
 *   `save` は、引数が `true` なら開いたまま入力を空に戻し、`false` なら閉じる。
 *   `discard` は下書きを捨てる。閉じる動きが終わったら、`resetAfterClose` を呼ぶこと。
 *   `readinessBody` は、足す前の確かめに送る本文。`showCheckFailure` は、確かめの失敗を、保存の失敗と同じに欄とフォームに出す。
 *   `clearErrors` は、足す前の確かめが見た欄のエラーを消す。確かめに送らない開始日時と録画のエラーは残す。
 *   `attached` は、付けている画像と、付ける、外す関数。`blank` は、画像も含めて、まだ何も入れていないか。
 */
export function useAddWorkItemForm(
  open: boolean,
  close: () => void,
  products: readonly ProductOption[],
  pageProductId: string | undefined,
  setups: readonly RepositorySetup[] | null,
  origin: AddOrigin = { kind: "draft" },
) {
  const router = useRouter();
  const seeded = origin.kind === "seed";
  const seed = origin.kind === "seed" ? origin.seed : undefined;
  const destination = origin.kind === "seed" ? origin.destination : undefined;
  const drafts = seeded ? NO_DRAFT : STORED_DRAFT;
  const [values, setValues] = useState<AddFormValues>(() => {
    const read = drafts.read();
    return read.kind === "draft" ? read.values : createEmptyForm();
  });
  const aliveProductIds = useMemo(
    () => new Set(products.map((product) => product.id)),
    [products],
  );
  // 開いている間の画面のプロダクト。閉じている間は、開いていた最後の値のままにする。
  // 画面の移動でダイアログが閉じると、閉じる動きの間にもう次の画面が決まっている。
  // その値で初期値を引くと、動きの途中でプロダクトの選択が替わるちらつきになる。
  const [openedOn, setOpenedOn] = useState(pageProductId);
  if (open && openedOn !== pageProductId) setOpenedOn(pageProductId);
  // 選んでいないとき、選んだプロダクトが消えたときに使うプロダクト。描くたびに、今の一覧から引き直す。
  const productId = resolveProductChoice(
    values.productId,
    aliveProductIds,
    initialProductId(products, openedOn),
  );
  // 選んだリポジトリが、上のプロダクトにないときは未定にする。プロダクトの初期値が替わったときや、リポジトリが外されたときのため。
  const repository = resolveRepositoryChoice(
    values.repository,
    productId,
    products,
  );
  const usedRepositoryName = usedRepository(productId, repository, products);
  const availability = kindAvailability(
    setupTargetOf(productId, usedRepositoryName, setups),
    hasAnyRepository(products),
  );
  // 最新の描画の入力。保存の結果を待つ処理は、待ち始めた描画の古い入力を持っているため、開き直した後の入力はこちらで見る。
  const latestValues = useRef(values);
  useLayoutEffect(() => {
    latestValues.current = values;
  });
  const attached = useAttachedImages(!seeded);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [notice, setNotice] = useState<AddedNotice | undefined>(undefined);
  // 「続けて追加」で、入力を空に戻した回数。
  const [emptied, setEmptied] = useState(0);
  const saveState = useSaveState(open);
  // 「破棄」の後、閉じる動きが終わるまで入力を残すための印。動きの途中で空にすると、入力が消えるちらつきになる。
  const discarding = useRef(false);
  // 閉じる動きが終わってから実行する処理。「続けて追加」でない保存の成功で、一覧の読み直しとトーストを入れる。
  const afterClose = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (!open) return;
    // 開いている間は、後ろの画面と同じく読み上げから外れ、狭い幅では保存のボタンを覆うので、消す。
    if (addedToast !== undefined) dismissToast(addedToast);
    addedToast = undefined;
  }, [open]);
  const { elements, focusField } = useFormElements();

  // 保存に失敗したままだと、読み直しても今の入力を反映していない。開くときの判断で読めないものとして扱う。
  const writeFailed = useRef(false);
  useEffect(() => {
    // 破棄した後は、下書きを消してある。残っている古い入力を書き戻さない。
    if (discarding.current) return;
    writeFailed.current = !drafts.write(values);
  }, [values]);

  // 入力、エラー、知らせを空に戻す。破棄の印も下ろすので、これ以降の入力は下書きに書かれる。
  // 閉じる動きが終わった後なので、待たせていた処理もここで実行する。
  const resetInputs = () => {
    discarding.current = false;
    const run = afterClose.current;
    afterClose.current = undefined;
    run?.();
    setValues(createEmptyForm());
    attached.clear();
    setErrors(NO_ERRORS);
    setNotice(undefined);
  };

  const requestFocus = useFocusAfterRender(focusField);

  // 閉じる動きが終わる前に開き直されたときは、破棄を済ませる。
  // 古い入力が一瞬でも描かれないよう、描画の前(レイアウトの段階)で空に戻す。
  useLayoutEffect(() => {
    if (open && discarding.current) resetInputs();
  }, [open]);

  // 用意した入力から、初めの入力を作る。
  // 選んで始めるリポジトリがあるときは、種別が選べるかも、そのリポジトリで決める。今の入力のリポジトリでは決めない。
  const seededValues = (from: AddSeed): AddFormValues => {
    const choosableAt = (placement: Destination | undefined) =>
      placement === undefined
        ? availability.choosable
        : choosableKindsAt(placement, setups, products);
    if (from.from === "proposal") {
      return createSeededForm(from, choosableAt(destination), destination);
    }
    const { productId: product, repository: chosen } = from;
    const placement =
      product === null || chosen === null
        ? undefined
        : { productId: product, repository: chosen };
    return createDefectForm(from, choosableAt(placement));
  };

  // 開いたときに、別のタブでの下書きの変化を取り込み、プロダクトの選択を整える(settleProductOnOpen)。
  // 前の開き方の選択が一瞬でも描かれないよう、描画の前(レイアウトの段階)で済ませる。
  // 用意した入力から開くときは、下書きを読まず、入力を用意した入力から作り直す。前の開き方で手を入れた分は、捨てる。
  useLayoutEffect(() => {
    if (!open) return;
    if (seeded) {
      attached.clear();
      // 入力を用意する前の描画では、何もしない。空の入力のまま見せ、案や原因のタスクに結ばないタスクを足してしまわないよう、保存も断る(`save`)。
      if (seed !== undefined) setValues(seededValues(seed));
      return;
    }
    const read: DraftRead<AddFormValues> = writeFailed.current
      ? { kind: "unavailable" }
      : drafts.read();
    setValues((current) =>
      settleProductOnOpen(
        resolveOnOpen(read, current),
        aliveProductIds,
        attached.current().length,
      ),
    );
    // 開閉と、用意した入力が変わったときだけ動かす。
    // 開いている間に設定の行き先が変わっても、取り込まない(`destination` を依存に入れない)。人が選んでいる最中の選択を、書き戻さないため。
  }, [open, seed]);

  // 選んだ種別が選べなくなったとき(リポジトリを替えた、状態が替わった、下書きを戻した)に、選べる種別へ替える。
  // 状態は5秒ごとに読み直されるが、選べる種別が替わらなければ動かさない。入力の途中で、消したタイトルを書き戻さないため。
  // 種別が替わったときにも動かす。「続けて追加」で入力を空に戻した後に、選べない種別のままにしないため。
  // 描画の前(レイアウトの段階)で済ませ、選べない種別が一瞬でも描かれないようにする。
  const choosableKey = availability.choosable.join(",");
  useLayoutEffect(() => {
    if (!open) return;
    setValues((current) =>
      reconcileKind(current, {
        repository: usedRepositoryName,
        choosable: availability.choosable,
      }),
    );
    // 開閉、使うリポジトリ、選べる種別、種別が変わったときだけ動かす。
  }, [open, usedRepositoryName, choosableKey, values.kind]);

  // 閉じる動きが終わった後に呼ぶ。閉じた後に届いた結果は、開き直したときに見える。
  // 破棄していたときは、入力もここで空に戻す。
  const resetAfterClose = () => {
    saveState.markCloseSettled();
    if (discarding.current) {
      resetInputs();
      return;
    }
    setErrors(NO_ERRORS);
    setNotice(undefined);
    // 用意した入力から開いたときは、画像も、閉じたら捨てる。
    if (seeded) attached.clear();
    else attached.dismissMessages();
  };

  // 下書きをすぐ消す。閉じる動きの途中で再読み込みされても、復元されないようにする。
  // 入力と画像は、閉じる動きが終わるまで残す。
  const markDiscarding = () => {
    discarding.current = true;
    attached.forgetCount();
    writeFailed.current = !drafts.write(createEmptyForm());
  };

  // 保存の途中は何もしない。
  const discard = () => {
    if (saveState.isSaving()) return;
    markDiscarding();
  };

  const change = (next: Partial<AddFormValues>) => {
    setValues((current) => ({ ...current, ...next }));
    setNotice(undefined);
  };

  // 閉じる動きが終わった後に、一覧を読み直し、追加したことをトーストで知らせる処理を作る。
  const afterAdded = (title: string, id: string) => {
    const message = addedToastMessage(title);
    return () => {
      // 読み直しに失敗しても、追加はできている。知らせる。
      void router
        .invalidate()
        .catch(() => undefined)
        .then(() => {
          // 読み直しの間に開き直されていたら、出さない。開いている間は、後ろの画面が読み上げから外れていて、届かないため。
          if (saveState.isOpen()) return;
          addedToast = notifySuccess(message, {
            label: "開く",
            onClick: () =>
              void router.navigate({ to: "/items/$id", params: { id } }),
          });
        });
    };
  };

  // エラーを欄とフォームに出し、最初の欄へフォーカスを移す。
  const showErrors = (next: FormErrors) => {
    setErrors(next);
    saveState.countFailure();
    const field = firstErrorField(next);
    if (field !== undefined) requestFocus(field);
  };

  // 追加に失敗したときに、エラーを出し、消えた選択を未定に戻す。開いていないか、開き直されていれば、何も出さない。
  const showSaveFailure = async (
    result: Parameters<typeof splitImageErrors>[0],
    images: readonly File[],
    sessionOf: ReturnType<typeof saveState.startSaving>,
  ) => {
    // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
    const { failure, refusals } = splitImageErrors(result, images);
    const next = saveFailureErrors(failure);
    // 選んだプロダクトが別のタブなどで消されていたら、読み直して選択肢から外してから、エラーを出す。
    // リポジトリが外されていたときも同じく、読み直して選択肢から外す。
    // 読み直しに失敗しても、エラーは出す。
    if (
      next.fields.productId !== undefined ||
      next.fields.repository !== undefined
    ) {
      await router.invalidate().catch(() => undefined);
    }
    // 閉じた後に届いた失敗は見せない。閉じていく中身が変わったり、開く側のダイアログからフォーカスを奪ったりするため。
    // 下書きは残る。エラーは、閉じる動きの終わりで消える(resetAfterClose)。
    // 開き直されていたときも、古い入力のエラーを新しい開き方に出さない。
    if (sessionOf() !== "current") return;
    // 選んだものを未定に戻すのは、消えたか外されたとき(`invalid_value`)だけ。
    const fieldErrors = failure.reason === "invalid" ? failure.errors : [];
    setValues((current) =>
      undecideRemovedRepository(
        undecideDeletedProduct(current, fieldErrors),
        fieldErrors,
      ),
    );
    setNotice(undefined);
    showErrors(next);
    if (refusals.length > 0) {
      attached.refuse(refusals, firstErrorField(next) === undefined);
    }
  };

  // continuous は、保存を始めたときの切り替えの状態。保存の途中で切り替えても、この保存には効かない。
  const save = async (continuous: boolean) => {
    // 保存の途中は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    // 追加して閉じる動きの間も、入力が残っているので受け付けない。同じタスクが二重に入るため。
    if (saveState.isSaving() || discarding.current) return;
    // 用意した入力から開くダイアログは、入力が届くまで保存しない。案や原因のタスクに結ばないタスクを足してしまうため。
    if (seeded && seed === undefined) return;
    const sessionOf = saveState.startSaving();
    // 保存中の状態を、閉じる動きの後まで残すか(useSaveState が下ろす)。保存に成功して閉じるときと、閉じた後に届いた結果を見せないときに残す。
    let closing = false;
    const submitted = values;
    try {
      // 付けたばかりの画像を、まだ読んでいることがある。読み終えるのを待ち、欠けたまま足さない。
      // 待つ間に断られた画像があれば、断りを見せて、足さない。
      const submittedImages = await attached.settle();
      if (submittedImages === undefined) return;
      const files = submittedImages.map(({ file }) => file);
      const body: AddWorkItemBody = {
        title: submitted.title,
        kind: submitted.kind,
        // テンプレートの案内の行と、中身のない節は、送る前に取り除く。
        description: finishDescription(submitted.description),
        productId,
        repository,
        // 不具合以外の入力は、選びが残っていても送らない。
        causedBy: causeIdToSend(submitted.kind, submitted.causedBy),
        // 「ファクトリーに任せる」が入っている間は、送らない。
        ...patternToSend(submitted),
        startAfter: startAfterToSend(submitted.startAfter),
        // 欄が隠れていても、入力の値のまま送る。
        recording: submitted.recording,
        // 改善案の行から足すときだけ、案に結ぶ。
        ...(seed?.from === "proposal"
          ? { auditProposal: seed.auditProposal }
          : {}),
      };
      const result = await (files.length === 0
        ? addWorkItem(body)
        : addWorkItemWithImages(body, files));
      if (result.ok) {
        const title = submitted.title.trim();
        // 開き直されていたら、「続けて追加」でなくても閉じない。下の「続けて追加」と同じく、一覧の読み直しを待ってから決める。
        if (!continuous && sessionOf() !== "superseded") {
          // 入力は、閉じる動きが終わるまで残す。空に戻すと、中身が消えるちらつきになる。
          // 追加したことは、一覧の新しい行の動きと、トーストで伝える。
          // 読み直しは閉じた後にする。ダイアログの後ろで行が入る動きは、見えないため。
          afterClose.current = afterAdded(title, result.id);
          markDiscarding();
          closing = true;
          // 閉じる動きがもう終わっていたら、すぐ空に戻して伝える。
          // 閉じる動きの途中なら、破棄の印を残してあるので、動きの終わり(resetAfterClose)で実行される。
          saveState.closeAfterSuccess(close, resetInputs);
          return;
        }
        // 後ろの一覧に、追加した行が入ってから知らせる。
        // 読み直しに失敗しても、追加はできている。入力を空に戻して知らせる。
        await router.invalidate().catch(() => undefined);
        const state = sessionOf();
        // 開き直されていたら、追加した入力のまま出ているときだけ、今の開き方での成功と同じに扱う。
        // 手を入れた入力には触れない。下書きが追加した入力のままなら、次に開いたときに戻らないよう、下書きだけを消す。
        if (state === "superseded") {
          const outcome = judgeEarlierAdd({
            open: saveState.isOpen(),
            current: latestValues.current,
            stored: writeFailed.current
              ? { kind: "unavailable" }
              : drafts.read(),
            submitted,
            currentImages: attached.current(),
            submittedImages,
            discardsImages: seeded,
            aliveProductIds,
          });
          if (outcome !== "adopt") {
            if (outcome === "clearDraft") {
              // 閉じていれば、下書きのほかに、残っている画像も、次に開くまでに捨てる。
              if (!saveState.isOpen()) markDiscarding();
              else writeFailed.current = !drafts.write(createEmptyForm());
            }
            closing = saveState.holdIfClosed();
            return;
          }
          // 用意した入力から開くダイアログは、空に戻して開いたままにしない。次の保存が、同じ案や指摘のタスクを、もう1つ足してしまうため。
          // 追加した入力のまま開き直されているので、追加できたことを知らせて、閉じる。入力は、閉じる動きが終わってから捨てる。
          if (seeded) {
            afterClose.current = afterAdded(title, result.id);
            markDiscarding();
            close();
            return;
          }
        }
        // 閉じた後に届いたら、追加はできているので、下書きだけを消す。見えている入力、知らせ、フォーカスは変えない。
        // 空に戻すのは、閉じる動きが終わってから(resetAfterClose)。
        if (state === "closed") {
          markDiscarding();
          closing = saveState.holdIfClosed();
          return;
        }
        // 空に戻すと、下書きも消える(writeDraft が空の入力を消す)。
        setValues(createEmptyForm());
        attached.clear();
        setEmptied((count) => count + 1);
        setErrors(NO_ERRORS);
        setNotice({ id: result.id, title });
        requestFocus("title");
        return;
      }
      await showSaveFailure(result, files, sessionOf);
    } finally {
      // 閉じた後に終わった保存は、保存中の状態を、閉じる動きの終わりまで残す。
      if (!closing && !saveState.holdIfClosed()) saveState.stopSaving();
    }
  };

  // 足す前の確かめに送る本文。保存に送る本文と同じ決まりで作る。画像は、枚数だけを送る。
  const imageCount = attached.images.length;
  const readinessBody: ReadinessBody = {
    title: values.title,
    kind: values.kind,
    description: finishDescription(values.description),
    productId,
    repository,
    ...(imageCount === 0 ? {} : { imageCount }),
  };

  // 足す前の確かめが、入力を決まりに合わないと答えたときの出し方。保存に失敗したときと同じで、欄の下に出し、最初の欄へフォーカスを移す。
  // 選んだプロダクトとリポジトリを未定に戻す処理は、保存のときだけ行う。確かめは、入力を変えない。
  const showCheckFailure = (failure: SaveFailure) => {
    showErrors(saveFailureErrors(failure));
  };

  return {
    // 「ファクトリーに任せる」が入っている間は、2つの文書のチェックボックスを空で見せる。入力が持つ選びは、切ったときに戻るよう残す。
    values: shownWithFactoryChoice(values),
    productId,
    repository,
    errors,
    attached,
    blank: isBlankAdd(values, imageCount),
    readinessBody,
    showCheckFailure,
    // 確かめで入力が決まりに合うと分かったら、前の保存や確かめが残した欄のエラーは、もう当たらない。
    clearErrors: () => setErrors(keepUncheckedErrors),
    notice,
    failures: saveState.failures,
    session: saveState.session,
    emptied,
    saving: saveState.saving,
    pending: saveState.pending,
    elements,
    // 人が書き換えたタイトルは、初めの文ではなくなる。
    setTitle: (title: string) => change({ title, titlePrefilled: false }),
    // 説明がまだ空なら、新しい種別のテンプレートに替わる。初期設定へは、タイトルの初めの文も入る(changeKind)。
    setKind: (kind: string) => {
      if (!isWorkItemKind(kind)) return;
      setValues((current) => changeKind(current, kind, usedRepositoryName));
      setNotice(undefined);
    },
    kindChoices: kindChoices(availability.choosable, ADDABLE_KINDS),
    kindNote:
      availability.restriction === null
        ? undefined
        : kindRestrictionParts(availability.restriction),
    setDescription: (description: string) => change({ description }),
    // リポジトリは、選んでいたプロダクトのものなので、選んでいない状態に戻す。
    setProduct: (next: string | null) =>
      change({ productId: next, repository: undefined }),
    setRepository: (next: string | null) => change({ repository: next }),
    setCausedBy: (causedBy: CauseChoice | null) => change({ causedBy }),
    // チェックボックスを入れ替えたら、「ファクトリーに任せる」は切れる(`patternPickedFields`)。
    setPattern: (picked: FlowPattern) =>
      change(patternPickedFields(values.kind, picked)),
    setFactoryChooses: (factoryChooses: boolean) => change({ factoryChooses }),
    // 「ファクトリーに任せる」を出すか。選べるパターンが2つ以上の種別のときだけ出す。
    showsFactoryChoice: showsPatternField(values.kind),
    showsRecording: showsRecordingField(
      { kind: values.kind, productId, repository: usedRepositoryName },
      setups,
      errors.fields.recording,
    ),
    setRecording: (recording: boolean) => {
      change({ recording });
      setErrors(dropRecordingError);
    },
    // 直した後に、前の日時のエラーを残さない。
    setStartAfter: (startAfter: string) => {
      change({ startAfter });
      setErrors(dropStartAfterError);
    },
    focusTitle: () => focusField("title"),
    save,
    discard,
    resetAfterClose,
  };
}
