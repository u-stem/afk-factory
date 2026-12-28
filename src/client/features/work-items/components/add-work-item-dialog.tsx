import { CircleCheckIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useId, useLayoutEffect, useState } from "react";

import { DiscardButton } from "@/client/components/discard-button";
import { FormDialog } from "@/client/components/form-dialog";
import {
  FooterMessageRow,
  FormAlert,
  SaveButton,
} from "@/client/components/form-feedback";
import { Label } from "@/client/components/ui/label";
import { Switch } from "@/client/components/ui/switch";
import type { RepositorySetup } from "@/client/features/work-items/api/work-items-api";
import { AttachedImagesField } from "@/client/features/work-items/components/attached-images-field";
import { ReadinessCheckButton } from "@/client/features/work-items/components/readiness-check-button";
import { ReadinessResult } from "@/client/features/work-items/components/readiness-result";
import { WorkItemFields } from "@/client/features/work-items/components/work-item-fields";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import {
  type AddOrigin,
  useAddWorkItemForm,
} from "@/client/features/work-items/hooks/use-add-work-item-form";
import { useFileIntake } from "@/client/features/work-items/hooks/use-file-intake";
import { useFormShortcuts } from "@/client/features/work-items/hooks/use-form-shortcuts";
import { useReadinessCheck } from "@/client/features/work-items/hooks/use-readiness-check";
import { useWorkItemDialogLifecycle } from "@/client/features/work-items/hooks/use-work-item-dialog-lifecycle";
import {
  addedMessage,
  findingSeedDescription,
  seededDescription,
} from "@/client/features/work-items/lib/add-form";
import { factoryChoicePending } from "@/client/features/work-items/lib/work-item-pattern";
import type { ProductOption } from "@/client/features/work-items/lib/work-item-product";
import { useFocusOnOpenRequest } from "@/client/hooks/use-focus-on-open-request";
import {
  type AddSeed,
  useSeededAddDialog,
} from "@/client/hooks/use-seeded-add-dialog";
import type { Destination } from "@/client/lib/audit-item-destination";
import { CHECK_SPRING, EASE_OUT } from "@/client/lib/motion";
import { finishDescription } from "@/shared/description-template";

type DialogProps = {
  products: readonly ProductOption[];
  pageProductId: string | undefined;
  setups: readonly RepositorySetup[] | null;
};

/**
 * タスクを追加するダイアログ。一覧の上の帯のボタンか、コマンドパレットから開く。
 *
 * 保存したら閉じる。「続けて追加」がオンのときは、開いたまま入力を空に戻し、続けて次のタスクを書けるようにする。
 * 「不足を確かめる」は、押したときだけ、足す前に、足りないものを確かめる。結果は説明の下に出す。保存を待たせず、止めない。
 * 閉じるときと、「続けて追加」で次のタスクへ移るときは、動いている確かめをやめ、結果を消す。
 * 「続けて追加」は、開くたびにオフから始める。
 * 画像は、選ぶ、貼り付ける、落とす、のどれでも付けられる。閉じても、ページを開いている間は残る。
 * スマホの幅では画面いっぱいに広げ、保存ボタンをキーボードの上の下端に固定する。
 * `products` は生きているプロダクトの一覧で、プロダクトの選択肢と初期値に使う。
 * `pageProductId` は、開いている画面がプロダクトのページなら、そのプロダクトの ID。プロダクトの初期値に使う。
 * `setups` は、登録したリポジトリごとの状態。選んだリポジトリに合う種別だけを選べるようにすることと、録画の欄を出すかを決めることに使う。
 * 一覧そのものが読めていない(null)ときは、種別を絞らず、録画の欄も出さない。
 * ダイアログは案内で、種別の可否はサーバーが着手のときに決める。
 */
export function AddWorkItemDialog(props: DialogProps) {
  return (
    <AddDialog
      {...props}
      dialog={useAddWorkItemDialog()}
      origin={{ kind: "draft" }}
    />
  );
}

/**
 * 用意した入力から開く、タスクを追加するダイアログ。改善案の行の「タスクを足す」と、監査の指摘の「不具合のタスクを足す」が開く。
 *
 * 通常のダイアログと同じ入力欄と保存の動きで、次が違う。
 * - 開くたびに、用意した入力(`AddSeed`)から始める
 * - 改善案からは、種別を、選べるなら「改善」にする。使える設定の行き先(`destination`)があれば、そのプロダクトとリポジトリを選んで始め、なければ選ばない
 * - 監査の指摘からは、種別を、選べるなら「不具合」にし、原因のタスクと、監査のタスクのプロダクトとリポジトリを選んで始める
 * - どの選びも、人が選び直せる
 * - 入力と画像はメモリにだけ持つ。通常のダイアログの下書き(localStorage)は、読みも、書きも、消しもしない。閉じたら、入力を捨てる
 * - 「破棄」と「続けて追加」は置かない。閉じれば入力は捨てられ、追加したら閉じる
 * - 改善案から開いたときは、保存すると、足したタスクを、案に結ぶ
 * - 閉じ終えたとき、開く前の押した要素がもうなければ、開いた画面が決めた先(`AddSeed.returnFocus`)へフォーカスを移す
 */
export function SeededAddWorkItemDialog({
  destination,
  ...props
}: DialogProps & {
  /** 使える設定の行き先(`liveDestination`)。なければ undefined。 */
  destination: Destination | undefined;
}) {
  const dialog = useSeededAddDialog();
  return (
    <AddDialog
      {...props}
      dialog={dialog}
      origin={{ kind: "seed", seed: dialog.seed, destination }}
    />
  );
}

// 用意した入力の出どころを伝える、見出しの下の文。
function seedNote(seed: AddSeed): string {
  return seed.from === "proposal"
    ? seededDescription(seed.auditProposal)
    : findingSeedDescription(seed.auditNumber);
}

// 通常のダイアログと、用意した入力から開くダイアログが、共有する本体。違いは、開閉の状態(`dialog`)と、入力の出どころ(`origin`)だけである。
function AddDialog({
  products,
  pageProductId,
  setups,
  dialog,
  origin,
}: DialogProps & {
  dialog: ReturnType<typeof useAddWorkItemDialog>;
  origin: AddOrigin;
}) {
  const { open, setOpen, discardFocusReturn, focusRequests } = dialog;
  const seeded = origin.kind === "seed";
  // 用意した入力から開いたときは、押した要素がもうなければ(案の行が、区画を移ったときなど)、開いた画面が決めた先へ移す。
  const restoreFocus = () =>
    seeded
      ? dialog.restoreFocusOr(origin.seed?.returnFocus)
      : dialog.restoreFocus();
  const form = useAddWorkItemForm(
    open,
    () => setOpen(false),
    products,
    pageProductId,
    setups,
    origin,
  );
  const continuousId = useId();
  const { values, errors, notice, elements } = form;
  // 知らせかエラーが出ているか。狭い幅では、1行目の高さがこれで決まる。
  const hasMessage = notice !== undefined || errors.form !== undefined;
  const { focusTitle } = form;
  const dragging = useFileIntake(open, form.attached.attach);
  // 開いたまま「タスクを追加」を選ばれたときは、パレットが閉じた後に、タイトルへ移す。
  useFocusOnOpenRequest(focusRequests, () => elements.title, focusTitle);
  // 「続けて追加」。覚えずに、開くたびにオフから始める。用意した入力から開いたときは、置かず、いつもオフである。
  const [continuous, setContinuous] = useState(false);
  const readiness = useReadinessCheck({
    open,
    body: form.readinessBody,
    onValid: form.clearErrors,
    onFailure: form.showCheckFailure,
  });
  const { tabs, dialogProps } = useWorkItemDialogLifecycle({
    open,
    form,
    restoreFocus,
    discardFocusReturn,
    // 結果は、閉じ終えてから消す。閉じる動きの途中で消すと、中身が消えるちらつきになる。
    onRestart: () => {
      setContinuous(false);
      readiness.reset();
    },
  });
  const handleKeyDown = useFormShortcuts(tabs, () => {
    void form.save(continuous);
  });

  // 保存に成功したら、次のタスクを「書く」から始める。前のタスクの確かめの結果は、次のタスクのものではないので、消す。
  useLayoutEffect(() => {
    if (notice === undefined) return;
    tabs.setTab("write");
    readiness.reset();
  }, [notice]);

  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title="タスクを追加"
      description={
        origin.kind === "seed" && origin.seed !== undefined
          ? seedNote(origin.seed)
          : "質問されなくても進められるように書きます。"
      }
      {...dialogProps}
      onSubmit={() => {
        void form.save(continuous);
      }}
      onKeyDown={handleKeyDown}
      wide
      footer={
        <>
          {/* 開き方ごとに作り直す。兄弟どうしで key が重なると、React が古い部品を外せずに残すので、名前を分ける。 */}
          <DiscardButton
            key={`discard-${form.session}`}
            visible={!seeded && !form.blank}
            disabled={form.saving}
            onClick={() => {
              // 入力は、閉じる動きが終わってから空に戻る(onCloseAutoFocus)。
              form.discard();
              setOpen(false);
            }}
          />
          <FooterMessageRow
            key={`message-${form.session}`}
            visible={hasMessage}
          >
            {/* 読み上げに伝える領域は、知らせる前から置いておく。畳んでいても外さない。 */}
            <p role="status" className="truncate text-muted-foreground">
              {/* 知らせが続けて替わるときは、前の文が消えてから新しい文を出す。並んで見える間に、位置が飛ぶのを防ぐ。 */}
              <AnimatePresence initial={false} mode="wait">
                {notice !== undefined && (
                  <m.span
                    key={notice.id}
                    className="inline-flex max-w-full items-center gap-1.5"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2, ease: EASE_OUT }}
                  >
                    <m.span
                      className="inline-flex shrink-0"
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      transition={CHECK_SPRING}
                    >
                      <CircleCheckIcon className="size-4 text-primary-text" />
                    </m.span>
                    <span className="truncate">
                      {addedMessage(notice.title)}
                    </span>
                  </m.span>
                )}
              </AnimatePresence>
            </p>
            <FormAlert message={errors.form} failures={form.failures} />
          </FooterMessageRow>
          {/* 「追加」は、切り替えとの並びの右端に置く。左の「破棄」が出入りしても、動かない。 */}
          {/* 「不足を確かめる」は、主な操作の「追加」より控えめにし、「破棄」から離して、右の並びの左端に置く。 */}
          {/* 狭い幅で3つが1行に収まらないときは、この並びの中で折り返す。「追加」が最後に残り、右端に着く。 */}
          {/* 折り返した1行目では、「不足を確かめる」が左、切り替えが右に着く(mr-auto)。 */}
          <div className="ml-auto flex items-center gap-3 sm:shrink-0 max-sm:min-w-0 max-sm:flex-wrap max-sm:justify-end max-sm:gap-y-2">
            <ReadinessCheckButton
              className="max-sm:mr-auto"
              checking={readiness.checking}
              pending={readiness.pending}
              onCheck={readiness.check}
            />
            {!seeded && (
              <Label
                htmlFor={continuousId}
                className="cursor-pointer gap-2 whitespace-nowrap text-muted-foreground"
              >
                <Switch
                  id={continuousId}
                  size="sm"
                  checked={continuous}
                  onCheckedChange={setContinuous}
                />
                続けて追加
              </Label>
            )}
            <SaveButton
              label="追加"
              saving={form.saving}
              pending={form.pending}
            />
          </div>
        </>
      }
    >
      <WorkItemFields
        values={values}
        errors={errors}
        elements={elements}
        tabs={tabs}
        session={form.session}
        emptied={form.emptied}
        twoPane
        products={products}
        productId={form.productId}
        onProductChange={form.setProduct}
        repository={form.repository}
        onRepositoryChange={form.setRepository}
        kindChoices={form.kindChoices}
        kindNote={form.kindNote}
        onTitleChange={form.setTitle}
        onKindChange={form.setKind}
        onPatternChange={form.setPattern}
        factoryChoice={
          form.showsFactoryChoice
            ? {
                checked: values.factoryChooses,
                onChange: form.setFactoryChooses,
                pending: factoryChoicePending(values.factoryChooses, null),
              }
            : undefined
        }
        onCausedByChange={form.setCausedBy}
        onDescriptionChange={form.setDescription}
        showsRecording={form.showsRecording}
        onRecordingChange={form.setRecording}
        onStartAfterChange={form.setStartAfter}
        // プレビューには、保存される説明を出す。テンプレートのままなら、空の表示になる。
        previewOf={finishDescription}
        afterDescription={
          <>
            <AttachedImagesField
              key={`images-${form.session}`}
              attached={form.attached}
              dragging={dragging}
            />
            <ReadinessResult
              regionRef={readiness.regionRef}
              view={readiness.view}
              stale={readiness.stale}
            />
          </>
        }
      />
    </FormDialog>
  );
}
