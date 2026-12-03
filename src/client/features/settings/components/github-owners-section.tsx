import { CircleMinusIcon, CircleUserRoundIcon } from "lucide-react";
import { useId } from "react";

import { ExternalLink } from "@/client/components/external-link";
import {
  FieldError,
  FieldHint,
  SaveButton,
} from "@/client/components/form-feedback";
import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import { RowList, RowListItem } from "@/client/components/row-list";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import type { GithubOwnerSummary } from "@/client/features/settings/api/github-owners-api";
import { SettingRow } from "@/client/features/settings/components/setting-row";
import { useAddGithubOwnerForm } from "@/client/features/settings/hooks/use-add-github-owner-form";
import { useRemoveGithubOwner } from "@/client/features/settings/hooks/use-remove-github-owner";
import { githubOwnerLimitNote } from "@/client/features/settings/lib/github-owner-errors";
import { isComposing } from "@/client/lib/keyboard";

function GithubOwnerRow({
  owner,
  onRemove,
  focusInput,
}: {
  owner: GithubOwnerSummary;
  onRemove: () => void;
  focusInput: () => void;
}) {
  return (
    <RowListItem>
      <CircleUserRoundIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      {/* 戻した行へフォーカスを移す目印(use-remove-github-owner.ts)。名前は英数字とハイフンだけなので、URL に符号化は要らない。 */}
      <ExternalLink
        href={`https://github.com/${owner.name}`}
        data-github-owner-link={owner.name}
      >
        <span className="truncate font-medium">{owner.name}</span>
      </ExternalLink>
      {/* 外すと「…」が行ごと消えるので、メニューが閉じ終えたら、入力欄へフォーカスを移す。 */}
      <MoreActionsMenu
        label={`${owner.name} の操作`}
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
 * 設定の画面の「GitHub」の節。リポジトリを名前だけで登録したときに探す owner を、登録して外す。
 *
 * 入力欄と一覧は、プロダクトの設定のリポジトリの節と同じ形と動きにする(`RowList`)。
 * 上限に達したら、入力欄と「追加」を無効の見た目にし、上限に達したことを添える。
 * 無効にしてもフォーカスは受けたままにする(`aria-disabled`)。上限に達した追加の直後に、フォーカスが行き場を失わないため。
 */
export function GithubOwnersSection({
  owners,
  limit,
}: {
  owners: readonly GithubOwnerSummary[];
  limit: number;
}) {
  const headingId = useId();
  const rowTitleId = useId();
  const inputId = useId();
  const errorId = useId();
  const noteId = useId();
  const form = useAddGithubOwnerForm();
  const remove = useRemoveGithubOwner();
  const full = owners.length >= limit;
  // 欄に結べないエラー(通信の失敗)も、この欄の下に出す。保存の操作(「追加」)が、欄の横にあるため。
  const message = form.errors.fields.name ?? form.errors.form;
  const note = full ? githubOwnerLimitNote(limit) : undefined;
  const describedBy =
    [
      ...(note === undefined ? [] : [noteId]),
      ...(message === undefined ? [] : [errorId]),
    ].join(" ") || undefined;

  return (
    // リポジトリの欄の「GitHub の設定を開く」は、`#github` でここへ来る。
    <section id="github" aria-labelledby={headingId} className="mt-9">
      <h2
        id={headingId}
        className="mb-1 text-[13px] font-semibold text-muted-foreground"
      >
        GitHub
      </h2>
      <SettingRow
        labelId={rowTitleId}
        title="owner"
        description="リポジトリを名前だけで登録したときに探す owner です。ユーザー名か組織名を入れます。"
      >
        <div className="min-w-0">
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              // 上限では、Enter でも「追加」でも送らない。見た目と読み上げで、押せないことを伝えている。
              if (!full) void form.save();
            }}
          >
            <div className="flex gap-2">
              <Label htmlFor={inputId} className="sr-only">
                GitHub の owner
              </Label>
              <Input
                id={inputId}
                ref={form.inputRef}
                value={form.value}
                onChange={(event) => form.setValue(event.target.value)}
                onKeyDown={(event) => {
                  // 変換を確定する Enter で、フォームを送らない。
                  if (event.key === "Enter" && isComposing(event.nativeEvent)) {
                    event.preventDefault();
                  }
                }}
                readOnly={full}
                aria-disabled={full || undefined}
                aria-invalid={
                  form.errors.fields.name !== undefined || undefined
                }
                aria-describedby={describedBy}
                placeholder="ユーザー名か組織名"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="done"
                className="min-w-0 flex-1 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              />
              <SaveButton
                label="追加"
                saving={form.saving}
                pending={form.pending}
                showShortcut={false}
                disabled={full}
              />
            </div>
            <FieldError id={errorId} message={message} />
            <FieldHint id={noteId} message={note} />
          </form>
          <RowList empty={owners.length === 0}>
            {owners.map((owner) => (
              <GithubOwnerRow
                key={owner.id}
                owner={owner}
                onRemove={() => remove(owner)}
                focusInput={form.focusInput}
              />
            ))}
          </RowList>
          {/* 登録の結果を読み上げる。key を替えて、同じ文が続いても知らせ直す。 */}
          <p aria-live="polite" className="sr-only">
            <span key={form.announcement?.key}>{form.announcement?.text}</span>
          </p>
        </div>
      </SettingRow>
    </section>
  );
}
