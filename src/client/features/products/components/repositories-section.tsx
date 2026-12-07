import { BookAIcon } from "lucide-react";
import { useId, useState } from "react";

import {
  BelowFieldReveal,
  FieldError,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { RepositoryLink } from "@/client/components/repository-link";
import {
  RemoveRowMenu,
  RowList,
  RowListItem,
} from "@/client/components/row-list";
import { Label } from "@/client/components/ui/label";
import type {
  ProductDetail,
  RepositorySummary,
} from "@/client/features/products/api/products-api";
import { CiExposureStatus } from "@/client/features/products/components/ci-exposure-status";
import { PreparationStatus } from "@/client/features/products/components/preparation-status";
import { RemoveRepositoryDialog } from "@/client/features/products/components/remove-repository-dialog";
import { RepositoryBlockerStatus } from "@/client/features/products/components/repository-blocker-status";
import { RepositoryPicker } from "@/client/features/products/components/repository-picker";
import { useAddRepositoryForm } from "@/client/features/products/hooks/use-add-repository-form";
import { useRemoveRepository } from "@/client/features/products/hooks/use-remove-repository";
import { addedAnnouncement } from "@/client/features/products/lib/repository-picker";
import { rowBelowOrder } from "@/client/features/products/lib/row-below";
import { rowStateSentence } from "@/client/features/products/lib/row-state";
import { ANY_ARRIVAL } from "@/client/lib/arrival-focus";

// 行の下の表示を、`rowBelowOrder` の順に並べる。鍵を付けて並べるので、並びが替わっても表示を作り直さない。
function RowBelow({
  productId,
  repository,
}: {
  productId: string;
  repository: RepositorySummary;
}) {
  const displays = {
    preparation: (
      <PreparationStatus
        key="preparation"
        productId={productId}
        repository={repository}
      />
    ),
    ci: (
      <CiExposureStatus
        key="ci"
        productId={productId}
        repository={repository}
      />
    ),
    blocker: (
      <RepositoryBlockerStatus
        key="blocker"
        productId={productId}
        repository={repository}
      />
    ),
  };
  return rowBelowOrder(
    repository.preparation?.kind ?? null,
    repository.ci.state,
    repository.blocker !== null,
  ).map((key) => displays[key]);
}

function RepositoryRow({
  productId,
  repository,
  onRemove,
  focusInput,
  focusOnArrival,
}: {
  productId: string;
  repository: RepositorySummary;
  onRemove: () => void;
  focusInput: () => void;
  focusOnArrival: boolean;
}) {
  return (
    // 行の全体を、リポジトリの名前と今の状態を持つまとまりにする。着手できない理由の文などから移ってきたときは、このまとまりがフォーカスを受ける。
    // 受ける先を GitHub へのリンクにすると、読み上げが「新しいタブで開く」と言い、Enter で GitHub が開いてしまうため。
    <RowListItem
      group={{
        name: repository.fullName,
        description: rowStateSentence(repository),
        arrival: focusOnArrival,
      }}
      below={<RowBelow productId={productId} repository={repository} />}
    >
      <BookAIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      {/* 戻した行と、CI とリポジトリの準備の表示が替わってボタンが消えた行へ、フォーカスを移す目印(use-remove-repository.ts、row-focus.ts)。 */}
      <RepositoryLink
        fullName={repository.fullName}
        data-repository-link={repository.fullName}
      />
      <RemoveRowMenu
        label={`${repository.fullName} の操作`}
        onRemove={onRemove}
        focusInput={focusInput}
      />
    </RowListItem>
  );
}

/**
 * プロダクトの設定の画面の「リポジトリ」の節。
 *
 * 欄から開く一覧で GitHub のリポジトリを選んで登録し、一覧の行の「…」から外す。
 * 欄は一覧の上に固定し、足すたびに下へ動かさない。見出しに件数は出さない(一覧を見れば分かるため)。
 * `focusOnArrival` なら、画面に着いたときに、登録の欄がフォーカスを受ける。作ったばかりのプロダクトの画面に着いたときに渡す。
 * `focusRepository` のリポジトリの行があれば、画面に着いたときに、その行の全体(名前と今の状態を持つまとまり)がフォーカスを受ける。
 */
export function RepositoriesSection({
  product,
  focusOnArrival,
  focusRepository,
}: {
  product: ProductDetail;
  focusOnArrival: boolean;
  focusRepository: string | undefined;
}) {
  const headingId = useId();
  const inputId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const form = useAddRepositoryForm(product.id, () => setOpen(false));
  const removal = useRemoveRepository(product.id);
  const empty = product.repositories.length === 0;
  // 欄に結べないエラー(通信の失敗)も、この欄の下に出す。登録の操作が、欄そのものであるため。
  const message = form.errors.fields.repository ?? form.errors.form;
  const { lastResult } = form;
  // 読み上げる文は、知らせごとに、知らせた描画で1度だけ決める。
  // 一覧から引き続けると、後でその行を外したときに文が替わり、追加したことを読み上げ直してしまうため。
  const [spoken, setSpoken] = useState<
    { readonly key: number; readonly text: string } | undefined
  >(undefined);
  if (lastResult !== undefined && spoken?.key !== lastResult.key) {
    setSpoken({
      key: lastResult.key,
      text:
        lastResult.kind === "added"
          ? addedAnnouncement(lastResult.id, product.repositories)
          : lastResult.text,
    });
  }

  return (
    <section aria-labelledby={headingId} className="mt-9">
      {/* 節の見出しは、控えめな名前と区切り線にする。 */}
      <h2
        id={headingId}
        className="mb-1 text-[13px] font-semibold text-muted-foreground"
      >
        リポジトリ
      </h2>
      <div className="border-t border-border pt-6">
        <p className="text-sm text-pretty text-muted-foreground">
          <Phrases text="作業を進める GitHub のリポジトリです。ファクトリーが自分でクローンするので、手元のフォルダには触りません。" />
        </p>
        <div className="mt-4">
          <Label htmlFor={inputId} className="sr-only">
            リポジトリ
          </Label>
          <RepositoryPicker
            inputId={inputId}
            inputRef={form.inputRef}
            value={form.value}
            onValueChange={form.setValue}
            open={open}
            onOpenChange={setOpen}
            registered={product.repositories}
            choosing={form.choosing}
            saving={form.saving}
            pending={form.pending}
            invalid={form.errors.fields.repository !== undefined}
            describedBy={message === undefined ? undefined : errorId}
            arrivalFocus={focusOnArrival ? ANY_ARRIVAL : undefined}
            onChoose={(githubId) => {
              void form.save(githubId);
            }}
          />
          <FieldError id={errorId} message={message} />
        </div>
        {/* リポジトリがないときは、欄の下に空の文を出す。ほかの空の表示(「説明はありません。」「実行はまだありません。」)と揃えるため。 */}
        {/* 1件目が入ったら、一覧が伸びて入るのと一緒に、高さごと畳む。 */}
        <BelowFieldReveal show={empty}>
          <p className="pt-3 text-sm text-muted-foreground">
            リポジトリはまだありません。
          </p>
        </BelowFieldReveal>
        <RowList empty={empty}>
          {product.repositories.map((repository) => (
            <RepositoryRow
              key={repository.id}
              productId={product.id}
              repository={repository}
              onRemove={() => removal.remove(repository)}
              focusInput={form.focusInput}
              focusOnArrival={repository.fullName === focusRepository}
            />
          ))}
        </RowList>
      </div>
      {removal.confirmation !== null && (
        <RemoveRepositoryDialog
          confirmation={removal.confirmation}
          dialog={removal.dialog}
          onConfirm={removal.confirm}
        />
      )}
      {/* 登録の結果を読み上げる。key を替えて、同じ文が続いても知らせ直す。 */}
      <p aria-live="polite" className="sr-only">
        <span key={spoken?.key}>{spoken?.text}</span>
      </p>
    </section>
  );
}
