import { PuzzleIcon } from "lucide-react";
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
import { SpokenResult } from "@/client/components/spoken-result";
import { Label } from "@/client/components/ui/label";
import type { ProductDetail } from "@/client/features/products/api/products-api";
import { RepositoryPicker } from "@/client/features/products/components/repository-picker";
import { useClearExtension } from "@/client/features/products/hooks/use-clear-extension";
import { useSetExtensionForm } from "@/client/features/products/hooks/use-set-extension-form";
import { extensionBoundAnnouncement } from "@/client/features/products/lib/repository-picker";
import { useSpokenResult } from "@/client/hooks/use-spoken-result";

/**
 * プロダクトの設定の画面の「拡張リポジトリ」の節。
 *
 * 欄から開く一覧で GitHub のリポジトリを選んで結び、結んだ行の「…」から外す。
 * 結べるのは1つだけなので、別のリポジトリを選ぶと、結んでいるものと入れ替わる。
 * 欄は「リポジトリ」の節と同じ部品で、候補は、作業するリポジトリを除いたものになる。
 * 結んだ中身は、このプロダクトの実行が、プロダクトの拡張として読む。この節は、結ぶことだけを受け持つ。
 */
export function ExtensionSection({ product }: { product: ProductDetail }) {
  const headingId = useId();
  const inputId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const form = useSetExtensionForm(product.id, () => setOpen(false));
  const clear = useClearExtension(product.id);
  const { extension } = product;
  // 欄に結べないエラー(通信の失敗)も、この欄の下に出す。結ぶ操作が、欄そのものであるため。
  const message = form.errors.fields.extension ?? form.errors.form;
  const spoken = useSpokenResult(form.lastResult, (result) =>
    result.kind === "added"
      ? extensionBoundAnnouncement(result.githubId, extension)
      : result.text,
  );

  return (
    <section aria-labelledby={headingId} className="mt-9">
      {/* 節の見出しは、控えめな名前と区切り線にする。 */}
      <h2
        id={headingId}
        className="mb-1 text-[13px] font-semibold text-muted-foreground"
      >
        拡張リポジトリ
      </h2>
      <div className="border-t border-border pt-6">
        <p className="text-sm text-pretty text-muted-foreground">
          <Phrases text="このプロダクトに結ぶ、専用の GitHub のリポジトリです。作業するリポジトリとは兼ねられません。" />
        </p>
        <div className="mt-4">
          <Label htmlFor={inputId} className="sr-only">
            拡張リポジトリ
          </Label>
          <RepositoryPicker
            purpose="extension"
            inputId={inputId}
            inputRef={form.inputRef}
            value={form.value}
            onValueChange={form.setValue}
            open={open}
            onOpenChange={setOpen}
            registered={extension === null ? [] : [extension]}
            choosing={form.choosing}
            saving={form.saving}
            pending={form.pending}
            invalid={form.errors.fields.extension !== undefined}
            describedBy={message === undefined ? undefined : errorId}
            arrivalFocus={undefined}
            onChoose={(githubId) => {
              void form.save(githubId);
            }}
          />
          <FieldError id={errorId} message={message} />
        </div>
        {/* 結んでいないときは、欄の下に空の文を出す。「リポジトリ」の節と揃える。結んだら、高さごと畳む。 */}
        <BelowFieldReveal show={extension === null}>
          <p className="pt-3 text-sm text-muted-foreground">
            拡張リポジトリはまだありません。
          </p>
        </BelowFieldReveal>
        <RowList empty={extension === null}>
          {extension !== null && (
            <RowListItem key={extension.githubId}>
              <PuzzleIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              {/* 戻した行へフォーカスを移す目印(use-clear-extension.ts)。 */}
              <RepositoryLink
                fullName={extension.fullName}
                data-extension-link=""
              />
              <RemoveRowMenu
                label={`${extension.fullName} の操作`}
                onRemove={() => clear(extension)}
                focusInput={form.focusInput}
              />
            </RowListItem>
          )}
        </RowList>
      </div>
      <SpokenResult spoken={spoken} />
    </section>
  );
}
