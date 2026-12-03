import { useLocation } from "@tanstack/react-router";
import { CircleUserRoundIcon } from "lucide-react";
import { useId, useState } from "react";

import { ExternalLink } from "@/client/components/external-link";
import {
  FieldError,
  FieldHint,
  SaveButton,
} from "@/client/components/form-feedback";
import {
  RemoveRowMenu,
  RowList,
  RowListItem,
} from "@/client/components/row-list";
import { Input } from "@/client/components/ui/input";
import type { GithubOwnerSummary } from "@/client/features/settings/api/github-owners-api";
import { SettingRow } from "@/client/features/settings/components/setting-row";
import { useAddGithubOwnerForm } from "@/client/features/settings/hooks/use-add-github-owner-form";
import { useRemoveGithubOwner } from "@/client/features/settings/hooks/use-remove-github-owner";
import { githubOwnerLimitNote } from "@/client/features/settings/lib/github-owner-errors";
import { githubOwnerAddedMessage } from "@/client/features/settings/lib/github-owner-messages";
import { ANY_ARRIVAL } from "@/client/lib/arrival-focus";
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
      <RemoveRowMenu
        label={`${owner.name} の操作`}
        onRemove={onRemove}
        focusInput={focusInput}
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
  const errorId = useId();
  const noteId = useId();
  const form = useAddGithubOwnerForm();
  const remove = useRemoveGithubOwner();
  // リポジトリの欄の「GitHub の設定を開く」から来たときだけ、この欄がフォーカスを受ける(use-focus-on-navigation.ts)。
  // ほかのときは、見出しが受ける。
  const arrivedForOwners = useLocation({
    select: (location) => location.hash === "github",
  });
  const full = owners.length >= limit;
  // 欄に結べないエラー(通信の失敗)も、この欄の下に出す。保存の操作(「追加」)が、欄の横にあるため。
  const message = form.errors.fields.name ?? form.errors.form;
  const note = full ? githubOwnerLimitNote(limit) : undefined;
  const describedBy =
    [
      ...(note === undefined ? [] : [noteId]),
      ...(message === undefined ? [] : [errorId]),
    ].join(" ") || undefined;
  const { announcement } = form;
  // 読み上げる文は、知らせごとに、知らせた描画で1度だけ決める。
  // 後で行を外して上限を下回ったときに、文が替わって読み上げ直されないようにするため。
  // 知らせは一覧を読み直した後に届くので、この描画の `full` は、その登録の後の数で決まっている。
  const [spoken, setSpoken] = useState<
    { readonly key: number; readonly text: string } | undefined
  >(undefined);
  if (announcement !== undefined && spoken?.key !== announcement.key) {
    setSpoken({
      key: announcement.key,
      text:
        announcement.kind === "failed"
          ? announcement.text
          : githubOwnerAddedMessage(
              announcement.name,
              full ? limit : undefined,
            ),
    });
  }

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
              {/* 外観の行と同じく、行の名前で欄を名付ける。節の見出しも足し、「GitHub owner」と読ませる。 */}
              <Input
                aria-labelledby={`${headingId} ${rowTitleId}`}
                ref={form.inputRef}
                data-arrival-focus={arrivedForOwners ? ANY_ARRIVAL : undefined}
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
            <span key={spoken?.key}>{spoken?.text}</span>
          </p>
        </div>
      </SettingRow>
    </section>
  );
}
