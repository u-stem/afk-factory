import { BookAIcon, CircleMinusIcon } from "lucide-react";
import { useId, useState } from "react";

import { ExternalLink } from "@/client/components/external-link";
import {
  FieldError,
  FieldHint,
  SaveButton,
} from "@/client/components/form-feedback";
import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import { Phrases } from "@/client/components/phrases";
import { RowList, RowListItem } from "@/client/components/row-list";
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
    <RowListItem>
      <BookAIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      {/* 戻した行へフォーカスを移す目印(use-remove-repository.ts)。 */}
      <ExternalLink
        href={githubUrl(repository.fullName)}
        data-repository-link={repository.fullName}
      >
        <span className="truncate">
          <span className="text-muted-foreground">{owner}</span>
          <span className="font-medium">{name}</span>
        </span>
      </ExternalLink>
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
    </RowListItem>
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
        <FieldHint
          id={hintId}
          message={
            empty
              ? "例: acme/blog-web、https://github.com/acme/blog-web。読めるかどうかを gh で確かめてから登録します。"
              : undefined
          }
        />
      </form>
      <RowList empty={empty}>
        {product.repositories.map((repository) => (
          <RepositoryRow
            key={repository.id}
            repository={repository}
            onRemove={() => remove(repository)}
            focusInput={form.focusInput}
          />
        ))}
      </RowList>
      {/* 登録の結果を読み上げる。key を替えて、同じ文が続いても知らせ直す。 */}
      <p aria-live="polite" className="sr-only">
        <span key={spoken?.key}>{spoken?.text}</span>
      </p>
    </section>
  );
}
