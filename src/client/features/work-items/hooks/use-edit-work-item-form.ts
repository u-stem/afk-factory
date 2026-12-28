import { useRouter } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  type ReadinessBody,
  type RepositorySetup,
  updateWorkItem,
  type WorkItemDetail,
} from "@/client/features/work-items/api/work-items-api";
import { useFormElements } from "@/client/features/work-items/hooks/use-form-elements";
import {
  changedFields,
  editDraftKey,
  type EditFormValues,
  keepAliveProduct,
  parseEditDraft,
  patternPickedFields,
  preStartFields,
  rebaseEditValues,
  repositoryForProduct,
  saveRequest,
  serializeEditDraft,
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
} from "@/client/features/work-items/lib/form-errors";
import { isEditKind } from "@/client/features/work-items/lib/pickable-kinds";
import { locksQuestion } from "@/client/features/work-items/lib/question-lock";
import { startAfterInputOf } from "@/client/features/work-items/lib/start-after-input";
import {
  type CauseChoice,
  showsCauseField,
  toCauseChoice,
} from "@/client/features/work-items/lib/work-item-cause";
import {
  factoryChoosesPattern,
  locksPattern,
  patternOfKind,
  showsFactoryChoice,
  showsPatternField,
} from "@/client/features/work-items/lib/work-item-pattern";
import {
  type ProductOption,
  undecideDeletedProduct,
} from "@/client/features/work-items/lib/work-item-product";
import { showsRecordingField } from "@/client/features/work-items/lib/work-item-recording";
import {
  locksPlacement,
  resolveRepositoryChoice,
  undecideRemovedRepository,
  usedRepositoryAfterEdit,
} from "@/client/features/work-items/lib/work-item-repository";
import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { useSaveState } from "@/client/hooks/use-save-state";
import type { DraftRead } from "@/client/lib/draft";
import { readStoredDraft, writeStoredDraft } from "@/client/lib/draft-storage";
import { NO_ERRORS } from "@/client/lib/form-errors";
import type { FlowPattern } from "@/shared/flow-pattern";
import { takesStartAfter } from "@/shared/start-after-text";

function savedValues(item: WorkItemDetail): EditFormValues {
  return {
    title: item.title,
    kind: item.kind,
    description: item.description,
    productId: item.productId,
    repository: item.repository,
    causedBy: toCauseChoice(item.cause),
    pattern: item.pattern,
    factoryChooses: factoryChoosesPattern(item),
    startAfter: startAfterInputOf(item.startAfter),
    recording: item.recording,
  };
}

function readEditDraft(item: WorkItemDetail): DraftRead<EditFormValues> {
  return readStoredDraft(editDraftKey(item.id), (saved) =>
    parseEditDraft(saved, savedValues(item)),
  );
}

/** 保存できたか。できなかったときは false。`draft` が null なら、下書きを消す。 */
function writeEditDraft(id: string, draft: string | null): boolean {
  return writeStoredDraft(editDraftKey(id), draft);
}

/**
 * タスクを編集するダイアログの入力、エラー、保存を扱う。
 *
 * 入力が保存した値と違うあいだは、変わるたびに下書きとして localStorage に保存する。下書きはタスクごとに分ける。
 * 開いたときに下書きがあれば戻し、なければ保存した値から始める。
 * 「破棄」と保存の成功は、下書きをすぐ消し、入力を保存した値に戻すのはダイアログが閉じる動きを終えた後にする。
 * 保存に成功したら、画面の読み直しを待ってから閉じる。閉じた時点で、後ろの画面に新しい値が出ているようにするため。
 * 保存の途中に閉じて開き直されたら、前の開き方で始めた保存の結果は、開き直した後の入力、エラー、下書き、開閉に触れない。
 *
 * @param item 編集するタスク。読み直すと新しい値に替わる。
 * @param open ダイアログが開いているか。開いたときに、下書きを読み戻す。
 * @param close ダイアログを閉じる関数。保存に成功したときと、変えた項目がない保存で呼ぶ。
 * @param products 生きているプロダクトの一覧。選んだプロダクトがまだあるかを決めるのに使う。
 * @param setups 登録したリポジトリごとの状態。録画の欄を出すかを決めるのに使う。一覧そのものが読めていなければ null。
 * @returns 入力とエラー、それらを変える関数、フォーカスを移す先の要素を登録する `elements`。
 *   `values.productId` は、画面に出し、保存に送るプロダクト。`setProduct` で選ぶ。
 *   選んだプロダクトが消えていて保存に失敗したときは、未定を選んだことにする(`undecideDeletedProduct`)。
 *   `repository` は、画面に出すリポジトリ(選んだものがそのプロダクトになければ null)。`setRepository` で選ぶ。
 *   プロダクトを選び直すと、リポジトリは未定に戻る。
 *   選んだリポジトリが外されていて保存に失敗したときは、未定を選んだことにする(`undecideRemovedRepository`)。
 *   `changed` は、入力が保存した値と違うか(「破棄」を出すか)。
 *   `saving` は保存の途中か。`pending` は保存が少し続いたか(速い保存で表示がちらつかないように、遅らせて true にする)。
 *   保存に成功して閉じるときは、閉じる動きが終わるまで、どちらも変えない。
 *   `showsRecording` は、「録画を残す」の欄を出すか。出さない間も、入力の値は変えない。
 *   `session` は開いた回数。閉じる動きの途中に開き直したときに、動きで前の状態から戻して見せず、作り直したい部品の `key` に使う。
 *   `discard` は下書きを捨てる。閉じる動きが終わったら、`resetAfterClose` を呼ぶこと。
 *   `readinessBody` は、足す前の確かめに送る本文。`showCheckFailure` は、確かめの失敗を、保存の失敗と同じに欄とフォームに出す。
 *   `clearErrors` は、足す前の確かめが見た欄のエラーを消す。確かめに送らない開始日時と録画のエラーは残す。
 */
export function useEditWorkItemForm(
  item: WorkItemDetail,
  open: boolean,
  close: () => void,
  products: readonly ProductOption[],
  setups: readonly RepositorySetup[] | null,
) {
  const router = useRouter();
  const [values, setValues] = useState<EditFormValues>(() => {
    const read = readEditDraft(item);
    return read.kind === "draft" ? read.values : savedValues(item);
  });
  // 比べる相手の、保存した値。開いたときと、閉じ終えたときにだけ取り直す。
  // 保存の後の読み直しで、閉じる動きの途中に「破棄」が出入りしないようにするため。
  const [baseline, setBaseline] = useState<EditFormValues>(() =>
    savedValues(item),
  );
  const aliveProductIds = useMemo(
    () => new Set(products.map((product) => product.id)),
    [products],
  );
  // 画面に出し、保存した値と比べ、保存に送る入力。選んだプロダクトが消えていたら、保存した値に戻して扱う。
  // 変えられない間(`locksPlacement`)は、プロダクトとリポジトリを保存した値のまま扱う。欄は押せないので、下書きの値も戻せないため。
  const alive = keepAliveProduct(values, baseline, aliveProductIds);
  const placed = locksPlacement(item.status, item.canceledMidRun)
    ? {
        ...alive,
        productId: baseline.productId,
        repository: baseline.repository,
      }
    : alive;
  // タイトルと説明を変えられないタスク(`locksQuestion`)は、保存した値のまま扱う。欄は押せないので、下書きの値も戻せないため。
  const unlocked = locksQuestion(item.kind, item.status)
    ? { ...placed, title: baseline.title, description: baseline.description }
    : placed;
  // 原因のタスクは、種別が不具合のときだけ持つ。不具合以外にした間は、選びを残したまま、結んでいないものとして扱う。
  // 不具合に戻せば、選びが戻る。保存した値と比べるので、不具合から替えるときは、結びを外す変更になる。
  const caused = showsCauseField(unlocked.kind)
    ? unlocked
    : { ...unlocked, causedBy: null };
  // パターンは、着手した後(`locksPattern`)は変えられない。欄を出さないので、下書きの値も保存した値に戻して扱う。「ファクトリーに任せる」も同じである。
  // 選べない種別のタスクは、選びを持たない。
  // 比べと下書きと保存は、入力が持つパターンのまま使う。「ファクトリーに任せる」が入っている間の扱いは、`changedFields` と `updateBody` が決める。
  // 画面に見せる値だけは、入っている間、2つのチェックボックスに、保存したタスクのファクトリーの選びを見せる(`shownWithFactoryChoice`)。
  const patternLocked = locksPattern(item.status, item.canceledMidRun);
  // 開始日時と「録画を残す」は、着手待ちと保留の間だけ変えられる。ほかの状態では欄を出さないので、下書きの値も保存した値に戻して扱う(`preStartFields`)。
  const startAfterLocked = !takesStartAfter(item.status);
  const shown = {
    ...caused,
    pattern: patternLocked
      ? baseline.pattern
      : patternOfKind(caused.kind, caused.pattern),
    factoryChooses: patternLocked
      ? baseline.factoryChooses
      : caused.factoryChooses,
    ...preStartFields(caused, baseline, item.status),
  };
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const { elements, focusField } = useFormElements();
  const requestFocus = useFocusAfterRender(focusField);
  const saveState = useSaveState(open);
  // 「破棄」か保存の成功の後、閉じる動きが終わるまで入力を残すための印。動きの途中で戻すと、入力が替わるちらつきになる。
  const discarding = useRef(false);

  // 保存に失敗したままだと、読み直しても今の入力を反映していない。開くときの判断で読めないものとして扱う。
  const writeFailed = useRef(false);
  useEffect(() => {
    // 破棄と保存の成功の後は、下書きを消してある。残っている古い入力を書き戻さない。
    // 閉じている間も書かない。閉じた後に別のタブが書いた下書きを、このタブの古い入力で上書きしないため。
    // 閉じている間に選んだプロダクトが消えたときは、開くときに下書きから外す。
    if (!open || discarding.current) return;
    // 画面に出している入力を書く。選んだプロダクトが消えていたら、消えた ID を下書きに残さない。
    writeFailed.current = !writeEditDraft(
      item.id,
      serializeEditDraft(shown, baseline),
    );
    // 入力が変わったときと、プロダクトの一覧が読み直されたときだけ書く。比べる相手は、入力と同じ描画で取り直す。
    // 一覧でも書き直すのは、開いたまま選んだプロダクトが消えたときに、入力に手を付けなくても下書きから外すため。
  }, [values, aliveProductIds]);

  // 入力とエラーを、保存した値から始め直す。破棄の印も下ろすので、これ以降の入力は下書きに書かれる。
  const resetInputs = (saved: EditFormValues) => {
    discarding.current = false;
    setValues(saved);
    setBaseline(saved);
    setErrors(NO_ERRORS);
  };

  // 開いたときに、下書きと保存した値を読み直す。別のタブでの下書きの変化と、読み直したタスクの値を取り込む。
  // 古い入力が一瞬でも描かれないよう、描画の前(レイアウトの段階)で済ませる。
  useLayoutEffect(() => {
    if (!open) return;
    const saved = savedValues(item);
    // 閉じる動きが終わる前に開き直されたときは、破棄を済ませる。
    if (discarding.current) resetInputs(saved);
    setBaseline((current) =>
      changedFields(current, saved) === undefined ? current : saved,
    );
    const read: DraftRead<EditFormValues> = writeFailed.current
      ? { kind: "unavailable" }
      : readEditDraft(item);
    if (read.kind === "unavailable") return;
    const next =
      read.kind === "draft"
        ? keepAliveProduct(read.values, saved, aliveProductIds)
        : saved;
    setValues((current) =>
      changedFields(current, next) === undefined ? current : next,
    );
    // 保存した値と同じ下書きと、読めない下書きは、戻さずに消す。
    writeFailed.current = !writeEditDraft(
      item.id,
      serializeEditDraft(next, saved),
    );
    // 開閉が変わったときだけ動かす。
  }, [open]);

  // 最新の描画のタスク。保存の結果を待つ処理は、待ち始めた描画の古いタスクを持っているため、こちらを読む。
  // localStorage が使えないときは、開いたときに下書きを読めず、閉じている間の入力をそのまま出す。
  // 閉じ終えた後に保存が成功したとき、ここで古い値に戻すと、開き直したときに保存前の値が出るため。
  const latestItem = useRef(item);
  useLayoutEffect(() => {
    latestItem.current = item;
  });

  // 開いたままタスクが読み直されたとき、手を付けていない項目を新しい値に揃える。
  // 保存の後の読み直しの途中に、閉じ終えて開き直すと、読み直す前の値で開くため。
  // 破棄と保存の成功の後は、閉じる動きが終わるまで入力を残すので、揃えない。
  useLayoutEffect(() => {
    if (!saveState.isOpen() || discarding.current) return;
    const saved = savedValues(item);
    if (changedFields(baseline, saved) === undefined) return;
    setValues(rebaseEditValues(values, baseline, saved, aliveProductIds));
    setBaseline(saved);
    // タスクが読み直されたときだけ動かす。
  }, [item]);

  // 閉じる動きが終わった後に呼ぶ。破棄していたときは、入力もここで保存した値に戻す。
  const resetAfterClose = () => {
    saveState.markCloseSettled();
    if (discarding.current) {
      resetInputs(savedValues(item));
      return;
    }
    setErrors(NO_ERRORS);
  };

  // 下書きをすぐ消す。閉じる動きの途中で再読み込みされても、復元されないようにする。
  // 入力は、閉じる動きが終わるまで残す。
  const markDiscarding = () => {
    discarding.current = true;
    writeFailed.current = !writeEditDraft(item.id, null);
  };

  // 保存の途中は何もしない。
  const discard = () => {
    if (saveState.isSaving()) return;
    markDiscarding();
  };

  const change = (next: Partial<EditFormValues>) => {
    setValues((current) => ({ ...current, ...next }));
  };

  // エラーを欄とフォームに出し、最初の欄へフォーカスを移す。
  const showErrors = (next: FormErrors) => {
    setErrors(next);
    saveState.countFailure();
    const field = firstErrorField(next);
    if (field !== undefined) requestFocus(field);
  };

  const save = async () => {
    // 保存の途中は、次の保存を受け付けない。状態は描画まで反映されないので、ref で見る。
    // 保存して閉じる動きの間も受け付けない。
    if (saveState.isSaving() || discarding.current) return;
    // 比べと下書きは、選んだリポジトリそのままで行う。送る値だけを、今のプロダクトにあるものに決める。
    const body = saveRequest(shown, baseline, products);
    if (body === undefined) {
      close();
      return;
    }
    const sessionOf = saveState.startSaving();
    // 保存中の状態を、閉じる動きの終わりか開き直しまで残すか。保存に成功したときと、閉じた後に失敗が届いたときに残す。
    // 残した状態は useSaveState が下ろすので、ここでは下ろさない。
    let holding = false;
    try {
      const result = await updateWorkItem(item.id, body);
      if (result.ok) {
        // 開き直されていたら、開き直した後の入力、下書き、開閉には触れない。
        // 後ろの画面と、開き直した後の比べる相手を新しい値にするため、読み直しだけを待つ。
        // 手を付けていない項目は、読み直しで新しい値に揃う。
        if (sessionOf() === "superseded") {
          await router.invalidate().catch(() => undefined);
          holding = saveState.holdIfClosed();
          return;
        }
        holding = true;
        // 読み直しの間に閉じ終えるか開き直されたら、そこで保存中の状態を下ろす。入力を戻すのと同じ時点にするため。
        saveState.keepAfterSuccess();
        // 読み直しの途中に部品が外れても、下書きは消えているようにする。
        markDiscarding();
        // 閉じた時点で、後ろの画面に新しい値が出ているよう、読み直しを待つ。
        // 読み直しに失敗しても、保存はできている。閉じる。
        await router.invalidate().catch(() => undefined);
        // 読み直しの間に開き直されていたら、保存中の状態は開き直しで下ろしてあり、入力も戻してある。
        // 開き直した後の開き方は閉じない。そこで始まった次の保存や「破棄」が、破棄の印を立てていることがあるため。
        if (sessionOf() === "superseded") return;
        // 開いていれば閉じる。閉じる動きの途中なら、破棄の印を残してあるので、動きの終わり(resetAfterClose)で戻る。
        // 閉じる動きがもう終わっていたら、入力はそこで戻してある。読み直した値で、もう一度戻す。
        saveState.closeAfterSuccess(close, () =>
          resetInputs(savedValues(latestItem.current)),
        );
        return;
      }
      // 閉じた後に届いた失敗は見せない。閉じていく中身が変わったり、開く側のダイアログからフォーカスを奪ったりするため。
      // 下書きは残る。エラーは、閉じる動きの終わりで消える(resetAfterClose)。
      // 開き直されていたときも、古い入力のエラーを新しい開き方に出さない。
      if (sessionOf() !== "current") {
        holding = saveState.holdIfClosed();
        return;
      }
      // 前のエラーは、結果が出てから一度に置き換える。先に消すと、文が消えて現れるちらつきになる。
      const next = saveFailureErrors(result);
      // 選んだプロダクトが別のタブなどで消されていたら、読み直して選択肢から外してから、エラーを出す。
      // リポジトリが外されていたときも同じく、読み直して選択肢から外す。
      // 読み直しに失敗しても、エラーは出す。
      if (
        next.fields.productId !== undefined ||
        next.fields.repository !== undefined
      ) {
        await router.invalidate().catch(() => undefined);
        if (sessionOf() !== "current") {
          holding = saveState.holdIfClosed();
          return;
        }
      }
      // 選んだものを未定に戻すのは、消えたか外されたとき(`invalid_value`)だけ。
      const fieldErrors = result.reason === "invalid" ? result.errors : [];
      setValues((current) =>
        undecideRemovedRepository(
          undecideDeletedProduct(current, fieldErrors),
          fieldErrors,
        ),
      );
      showErrors(next);
    } finally {
      if (!holding) saveState.stopSaving();
    }
  };

  // 画面と送る値は、今のプロダクトで決めた値。`changed` と下書きの比べは、選んだ値のまま。
  // ダイアログを開いている間にリポジトリが外されると、両者は違う値になりうる。
  const repository = resolveRepositoryChoice(
    shown.repository,
    shown.productId,
    products,
  );

  // 足す前の確かめに送る本文。変えた項目だけでなく、今の入力のすべてを送る。確かめは、タスクを足す前の文を見る。
  // 画像は、タスクに付いている枚数だけを送る。
  const imageCount = item.images.length;
  const readinessBody: ReadinessBody = {
    title: shown.title,
    kind: shown.kind,
    description: shown.description,
    productId: shown.productId,
    repository,
    ...(imageCount === 0 ? {} : { imageCount }),
  };

  // 足す前の確かめが、入力を決まりに合わないと答えたときの出し方。保存に失敗したときと同じで、欄の下に出し、最初の欄へフォーカスを移す。
  // 選んだプロダクトとリポジトリを未定に戻す処理は、保存のときだけ行う。確かめは、入力を変えない。
  const showCheckFailure = (failure: SaveFailure) => {
    showErrors(saveFailureErrors(failure));
  };

  return {
    values: shownWithFactoryChoice(shown, baseline),
    repository,
    readinessBody,
    showCheckFailure,
    // 確かめで入力が決まりに合うと分かったら、前の保存や確かめが残した欄のエラーは、もう当たらない。
    clearErrors: () => setErrors(keepUncheckedErrors),
    errors,
    failures: saveState.failures,
    session: saveState.session,
    changed: changedFields(shown, baseline) !== undefined,
    saving: saveState.saving,
    pending: saveState.pending,
    elements,
    setTitle: (title: string) => change({ title }),
    setKind: (kind: string) => {
      if (isEditKind(kind)) change({ kind });
    },
    setDescription: (description: string) => change({ description }),
    // リポジトリは、選んでいたプロダクトのものなので、保存したプロダクトに戻すとき以外は未定に戻す。
    // ただし、元の Issue か、レビューか監査が見る PR を持つタスクは、選んだプロダクトが元の Issue か PR のリポジトリを登録していれば、それを選んだ状態にする。
    setProduct: (productId: string | null) =>
      change({
        productId,
        repository: repositoryForProduct(
          productId,
          baseline,
          item.issue ?? item.pullRequest,
          products,
        ),
      }),
    setRepository: (repository: string | null) => change({ repository }),
    setCausedBy: (causedBy: CauseChoice | null) => change({ causedBy }),
    // チェックボックスを入れ替えたら、「ファクトリーに任せる」は切れる(`patternPickedFields`)。
    setPattern: (picked: FlowPattern) =>
      change(patternPickedFields(values.kind, picked)),
    // 切っても、入力が持つパターンは残す。入れ直して、また切ったときに、切る前の選びへ戻るため。
    setFactoryChooses: (factoryChooses: boolean) => change({ factoryChooses }),
    // 「ファクトリーに任せる」を出すか。ファクトリーにパターンを選ばせられて、変えられるタスクの、選べる種別のときだけ出す。
    showsFactoryChoice:
      showsFactoryChoice(item) && showsPatternField(shown.kind),
    patternLocked,
    showsRecording: showsRecordingField(
      {
        kind: shown.kind,
        status: item.status,
        productId: shown.productId,
        repository: usedRepositoryAfterEdit(
          shown.productId,
          repository,
          baseline,
          products,
        ),
      },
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
    startAfterLocked,
    focusTitle: () => focusField("title"),
    save,
    discard,
    resetAfterClose,
  };
}
