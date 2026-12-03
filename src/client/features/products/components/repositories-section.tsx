import { ArrowUpRightIcon, BookAIcon, CircleMinusIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useId, useState } from "react";

import { FieldError, SaveButton } from "@/client/components/form-feedback";
import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import { Phrases } from "@/client/components/phrases";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import type {
  ProductDetail,
  RepositorySummary,
} from "@/client/features/products/api/products-api";
import { useAddRepositoryForm } from "@/client/features/products/hooks/use-add-repository-form";
import { useArrivedFromCreation } from "@/client/features/products/hooks/use-created-product";
import { useRemoveRepository } from "@/client/features/products/hooks/use-remove-repository";
import { repositoryAddedMessage } from "@/client/features/products/lib/product-messages";
import {
  addedRepositoryName,
  githubUrl,
  splitFullName,
} from "@/client/features/products/lib/repository-name";
import { ANY_ARRIVAL } from "@/client/lib/arrival-focus";
import { isComposing } from "@/client/lib/keyboard";
import {
  HEIGHT_REVEAL,
  ROW_HIGHLIGHT_FADE,
  ROW_PRESENCE,
} from "@/client/lib/motion";

function RepositoryRow({
  repository,
  onRemove,
  focusInput,
}: {
  repository: RepositorySummary;
  onRemove: () => void;
  focusInput: () => void;
}) {
  const { owner, name } = splitFullName(repository.fullName);

  return (
    // 高さを動かして出入りするので、li は枠だけを持ち、並びは中の div に任せる。
    // 区切り線は疑似要素で引く。border だと、高さ 0 まで縮んでも線の分だけ残るため。
    // 線は先頭の行にも引き、一覧が上の 1px で切る。先頭が入れ替わるときに、線が一瞬で出入りしないため。
    // 上の余白は線の 1px を足した 9px にする。線の上下の隙間を、どちらも 8px にそろえるため。
    // 下の行は、この行の高さに付いて上がる。`layout` で滑らせると、二重に動く。
    <m.li
      className="relative isolate overflow-hidden before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-border"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={ROW_PRESENCE}
    >
      {/* 入ったばかりの行だけ、淡い地が消えていく。最初からある行は、この動きを飛ばして透明で描かれる。 */}
      <m.span
        aria-hidden="true"
        initial={{ opacity: 1 }}
        animate={{ opacity: 0 }}
        transition={ROW_HIGHLIGHT_FADE}
        className="pointer-events-none absolute inset-0 -z-10 bg-primary/10 dark:bg-primary/20"
      />
      <div className="flex items-center gap-3 pt-[9px] pr-2 pb-2 pl-4">
        <BookAIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        {/* 戻した行へフォーカスを移す目印(use-remove-repository.ts)。 */}
        <a
          href={githubUrl(repository.fullName)}
          target="_blank"
          rel="noreferrer"
          data-repository-link={repository.fullName}
          className="inline-flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="truncate">
            <span className="text-muted-foreground">{owner}</span>
            <span className="font-medium">{name}</span>
          </span>
          <ArrowUpRightIcon
            aria-hidden="true"
            className="size-3 shrink-0 text-muted-foreground"
          />
          <span className="sr-only">(新しいタブで開く)</span>
        </a>
        {/* 外すと「…」が行ごと消えるので、メニューが閉じ終えたら、入力欄へフォーカスを移す。 */}
        <MoreActionsMenu
          label={`${repository.fullName} の操作`}
          actions={[
            {
              id: "remove",
              label: "外す",
              icon: CircleMinusIcon,
              onSelect: onRemove,
              focusAfterClose: focusInput,
            },
          ]}
        />
      </div>
    </m.li>
  );
}

/**
 * プロダクトの設定の画面の「リポジトリ」の節。
 *
 * 入力欄から GitHub のリポジトリを登録し、一覧の行の「…」から外す。
 * 入力欄は一覧の上に固定し、足すたびに下へ動かさない。見出しに件数は出さない(一覧を見れば分かるため)。
 */
export function RepositoriesSection({ product }: { product: ProductDetail }) {
  const headingId = useId();
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const form = useAddRepositoryForm(product.id);
  const remove = useRemoveRepository(product.id);
  const arrivedFromCreation = useArrivedFromCreation(product.id);
  const empty = product.repositories.length === 0;
  // 欄に結べないエラー(通信の失敗、プロダクトがない)も、この欄の下に出す。保存の操作(「追加」)が、欄の横にあるため。
  const message = form.errors.fields.repository ?? form.errors.form;
  const describedBy =
    [
      ...(empty ? [hintId] : []),
      ...(message === undefined ? [] : [errorId]),
    ].join(" ") || undefined;
  const { announcement } = form;
  // 読み上げる文は、知らせごとに、知らせた描画で1度だけ決める。
  // 一覧から引き続けると、後でその行を外したときに文が替わり、追加したことを読み上げ直してしまうため。
  const [spoken, setSpoken] = useState<
    { readonly key: number; readonly text: string } | undefined
  >(undefined);
  if (announcement !== undefined && spoken?.key !== announcement.key) {
    setSpoken({
      key: announcement.key,
      text:
        announcement.kind === "failed"
          ? announcement.text
          : repositoryAddedMessage(
              addedRepositoryName(
                announcement.id,
                announcement.submitted,
                product.repositories,
              ),
            ),
    });
  }

  return (
    <section aria-labelledby={headingId} className="mt-10">
      <h2 id={headingId} className="text-base font-semibold">
        リポジトリ
      </h2>
      <p className="mt-1.5 text-sm text-pretty text-muted-foreground">
        <Phrases text="作業を進める GitHub のリポジトリです。ファクトリーが自分でクローンするので、手元のフォルダには触りません。" />
      </p>
      <form
        noValidate
        className="mt-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.save();
        }}
      >
        <div className="flex gap-2">
          <Label htmlFor={inputId} className="sr-only">
            リポジトリ
          </Label>
          {/* 作ったばかりのプロダクトの画面に着いたときだけ、この欄がフォーカスを受ける(data-arrival-focus、use-focus-on-navigation.ts)。 */}
          {/* 枠は、追加のダイアログが閉じ終え、本文が読み上げに戻ってから移す。ほかのときは、見出しが受ける。 */}
          <Input
            id={inputId}
            ref={form.inputRef}
            data-arrival-focus={arrivedFromCreation ? ANY_ARRIVAL : undefined}
            value={form.value}
            onChange={(event) => form.setValue(event.target.value)}
            onKeyDown={(event) => {
              // 変換を確定する Enter で、フォームを送らない。
              if (event.key === "Enter" && isComposing(event.nativeEvent)) {
                event.preventDefault();
              }
            }}
            aria-invalid={
              form.errors.fields.repository !== undefined || undefined
            }
            aria-describedby={describedBy}
            placeholder="owner/name または GitHub の URL"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="done"
            className="min-w-0 flex-1"
          />
          <SaveButton
            label="追加"
            saving={form.saving}
            pending={form.pending}
            showShortcut={false}
          />
        </div>
        <FieldError id={errorId} message={message} />
        {/* 1件目が入ったら、高さごと畳んで消す。下の一覧が飛んで上がらないようにするため。0 件に戻ったら、伸びて現れる。 */}
        <AnimatePresence initial={false}>
          {empty && (
            <m.div
              className="overflow-hidden"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={HEIGHT_REVEAL}
            >
              {/* 欄との隙間は、動く箱の中に持たせる。外に持たせると、高さ 0 でも隙間が残る。 */}
              <p
                id={hintId}
                className="pt-2 text-[13px] text-pretty text-muted-foreground"
              >
                <Phrases text="例: acme/blog-web、https://github.com/acme/blog-web。読めるかどうかを gh で確かめてから登録します。" />
              </p>
            </m.div>
          )}
        </AnimatePresence>
      </form>
      {/* 一覧の上の隙間。1件目が伸びて入る間に開き、最後の行が縮んで出る間に閉じる。 */}
      {/* 0 件では、節が例の文で終わる。隙間を margin にすると、0 件のときに下の節との間へ残るか、一瞬で出入りするため。 */}
      <m.div
        aria-hidden="true"
        initial={false}
        animate={{ height: empty ? 0 : 12 }}
        transition={ROW_PRESENCE}
      />
      {/* 枠と行を重ねて描く台。枠の線の下に、行の区切り線を描かないようにする(ダークでは線の色が半透明で、重なると濃くなるため)。 */}
      {/* 左右は 1px 内側に行を置き、枠の縦の線と区切り線の端を重ねない。上の 1px は ul が切り、下の 1px は下の線の場所を空ける。 */}
      {/* overflow-hidden は、行が高さ 0 のとき(動きを減らす設定で、最後の行が出ていく間)に、枠が線として残るのも切る。 */}
      <div className="relative overflow-hidden px-px">
        {/* 枠の内側の形で切る。入った行の淡い地を、枠の線と角の丸みの下に描かないため。 */}
        {/* 上の 1px は、先頭の行の区切り線。枠の上の線の下にあるので、切って描かない。 */}
        {/* 0 件では中身がなく、読み上げから外す(empty:hidden)。最後の行が出ていく間は残る。 */}
        <ul className="[clip-path:inset(1px_0_0_round_calc(var(--radius-xl)-1px))] empty:hidden">
          {/* 最初からある行は動かさず、あとから入った行だけを動かす。空の一覧に入る行も動かす。 */}
          <AnimatePresence initial={false}>
            {product.repositories.map((repository) => (
              <RepositoryRow
                key={repository.id}
                repository={repository}
                onRemove={() => remove(repository)}
                focusInput={form.focusInput}
              />
            ))}
          </AnimatePresence>
        </ul>
        {/* 枠の下の線の 1px の場所。最後の行の下の隙間を、ほかの行と同じ 8px にするため。 */}
        {/* 1件目と一緒に開き、最後の行と一緒に閉じる。動きを減らす設定では、行と同じくすぐ変わる。 */}
        <m.div
          aria-hidden="true"
          initial={false}
          animate={{ height: empty ? 0 : 1 }}
          transition={ROW_PRESENCE}
        />
        {/* 一覧の枠。1件目が伸びて入る間に現れ、最後の行が縮んで出る間に消える。 */}
        {/* ul の border にすると、最初の行が DOM に入った瞬間と、最後の行が外れた瞬間に、枠が一瞬で出入りするため。 */}
        {/* 色の遷移は付けない。テーマを替えたときに、枠だけ遅れて色が変わらないようにするため。 */}
        <m.div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 rounded-xl border border-border"
          initial={false}
          animate={{ opacity: empty ? 0 : 1 }}
          transition={ROW_PRESENCE}
        />
      </div>
      {/* 登録の結果を読み上げる。key を替えて、同じ文が続いても知らせ直す。 */}
      <p aria-live="polite" className="sr-only">
        <span key={spoken?.key}>{spoken?.text}</span>
      </p>
    </section>
  );
}
