import { useId, useState } from "react";

import { AgentMarkdown } from "@/client/components/agent-markdown";
import { ExternalLink } from "@/client/components/external-link";
import { Phrases } from "@/client/components/phrases";
import { RenderGuard } from "@/client/components/render-guard";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import {
  type FindingItem,
  FindingList,
} from "@/client/features/work-items/components/finding-list";
import {
  findingStatusSummary,
  replyPostParts,
  toggled,
} from "@/client/features/work-items/lib/finding-list";
import { REQUEST_CONTENT_LABEL } from "@/client/features/work-items/lib/revision";
import { cn } from "@/client/lib/utils";
import type { ReplyPost } from "@/shared/api-types";
import { REPLY_POST_LINK_LABEL, replyPostLine } from "@/shared/reply-post-text";
import {
  entrySourceWords,
  entryText,
  FINDING_SOURCE_LABEL,
  FINDING_WHOLE_PULL_REQUEST,
  hasGithubEntry,
  WITHDRAW_GITHUB_NOTE,
} from "@/shared/request-entry-text";
import { REPLY_KIND_LABELS } from "@/shared/run-labels";

/** 実行を始めていない修正依頼。詳細の応答の `changeRequest` で、中身と依頼した時刻(ISO 8601)を持つ。 */
export type QueuedRequest = NonNullable<WorkItemDetail["changeRequest"]>;

/** 修正依頼の中身1件。修正の実行が答えを返していれば、`reply` を持つ。 */
type RequestEntry = QueuedRequest["entries"][number];

// GitHub への返信の投稿の状態を、小さく控えめな1行で出す。色は付けない。
// 書いたコメントがあれば、その後ろに、新しいタブで開くリンクを添える。リンクは、GitHub が返した同じリポジトリの URL だけである。
// 返信したスレッドを解決した結果は、レビューの指摘への答えだけが持つので、ここには出さない(`FindingReply`)。
function ReplyPostNote({
  post,
  kind,
}: {
  post: ReplyPost;
  kind: "reply" | "notice";
}) {
  const { text, link } = replyPostLine(post, kind);
  return (
    <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground text-pretty">
      <span>
        <Phrases text={text} />
      </span>
      {link !== null && (
        <span className="whitespace-nowrap">
          <ExternalLink href={link}>{REPLY_POST_LINK_LABEL}</ExternalLink>
        </span>
      )}
    </p>
  );
}

// 修正の実行が、依頼の中身1件に返した答え。種類の名前を小さく出し、その下に、そのままの文字で出す。
// 答えは、GitHub に書かれる文と同じ Markdown なので、Markdown として出す(`AgentMarkdown`)。リンクは、押せる形にしない。
// 描画が落ちても、画面全体を落とさない。落ちたときは、答えの文を、Markdown として読まない、そのままの文字で出す(`RenderGuard`)。
// 依頼の文と見分けるため、左に細い線を引く。色では分けない。
// ダークでは、区切り線の色だと背景に沈むので、薄めた文字の色にする(回の左の縦の線と同じ)。
// GitHub に返信した結果があれば、答えの文の下に1行で出す。
function EntryReply({ reply }: { reply: NonNullable<RequestEntry["reply"]> }) {
  return (
    <div className="mt-1.5 border-l-2 border-border pl-3 dark:border-muted-foreground/30">
      <p className="text-xs text-muted-foreground">
        {REPLY_KIND_LABELS[reply.kind]}
      </p>
      <div className="mt-0.5">
        <RenderGuard
          resetKey={reply.body}
          fallback={
            <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
              {reply.body}
            </p>
          }
        >
          <AgentMarkdown source={reply.body} headingBase={4} size="card" />
        </RenderGuard>
      </div>
      {reply.post !== null && <ReplyPostNote post={reply.post} kind="reply" />}
    </div>
  );
}

// GitHub のコメントの出どころ。小さく控えめな文字で、文の上に置く。「GitHub」、コメントを付けた場所、差分が変わった印の順である。
// 場所のファイルは、リポジトリが決めた名前なので、コードの字体で、どこでも折る。画面で打った中身には、何も出さない。
function EntrySource({
  words,
}: {
  words: NonNullable<ReturnType<typeof entrySourceWords>>;
}) {
  return (
    <p className="mb-0.5 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
      {words.map((word) => (
        <span
          key={word.text}
          className={word.path ? "font-mono break-all" : undefined}
        >
          {word.text}
        </span>
      ))}
    </p>
  );
}

// 指摘への答えを、行を開いたときの中身にする。答えの全文と、GitHub への投稿の、済んだことの1行を出す。
// 状態の名前(「修正」など)は付けない。行のアイコンと、一覧の見出しが言うため。
function FindingReply({
  reply,
  done,
  link,
}: {
  reply: NonNullable<RequestEntry["reply"]>;
  done: readonly string[];
  link: string | null;
}) {
  return (
    <>
      <RenderGuard
        resetKey={reply.body}
        fallback={
          <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
            {reply.body}
          </p>
        }
      >
        <AgentMarkdown source={reply.body} headingBase={4} size="card" />
      </RenderGuard>
      {done.length > 0 && (
        <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground text-pretty">
          <span>
            <Phrases text={done.join(" · ")} />
          </span>
          {link !== null && (
            <span className="whitespace-nowrap">
              <ExternalLink href={link}>{REPLY_POST_LINK_LABEL}</ExternalLink>
            </span>
          )}
        </p>
      )}
    </>
  );
}

type FindingEntry = RequestEntry & {
  readonly finding: NonNullable<RequestEntry["finding"]>;
};

function toFindingItem({ id, finding, reply }: FindingEntry): FindingItem {
  const { alerts, done, link } = replyPostParts(reply?.post ?? null);
  return {
    key: id,
    title: finding.title,
    label: finding.label,
    depth: null,
    location: finding.location,
    status: finding.status,
    alerts,
    body:
      reply === null ? null : (
        <FindingReply reply={reply} done={done} link={link} />
      ),
  };
}

// 修正の実行に頼んだ、レビューの指摘。見出しが、件数と、直し方のまとめを1回だけ言い、下に、1件ずつの行を並べる(`FindingList`)。
// 開閉の状態は、保存しない。回の中身を畳むと、忘れる(PR 前のレビューの指摘と同じ)。
function RequestFindings({ entries }: { entries: readonly FindingEntry[] }) {
  const labelId = useId();
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const summary = findingStatusSummary(
    entries.map(({ finding }) => finding.status),
  );
  return (
    <div role="group" aria-labelledby={labelId}>
      <p
        id={labelId}
        className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-[13px]/5"
      >
        <span className="font-medium">
          {FINDING_SOURCE_LABEL}
          {entries.length}件
        </span>
        {summary !== null && (
          <span className="text-muted-foreground">
            <Phrases text={summary} />
          </span>
        )}
      </p>
      <FindingList
        items={entries.map(toFindingItem)}
        whole={FINDING_WHOLE_PULL_REQUEST}
        opened={opened}
        onToggle={(key) => setOpened((current) => toggled(current, key))}
      />
    </div>
  );
}

/**
 * 修正の実行に頼んだこと。人と CI と GitHub のコメントの依頼は、箱の中に、そのままの文字で出す。レビューの指摘は、その下に、開閉できる行の一覧で出す。
 *
 * 箱の中の文は、行の区切りを残し、Markdown や HTML としては読まない(信頼しないデータ)。
 * 中身は、並び順に、1件ずつの段落にする。GitHub のコメントには、出どころを文の上に出す。答えがあれば、その中身の下に出す。
 * 見た目は、失敗の出力の箱と同じ控えめなトークンにする。
 *
 * @param entries 依頼の中身。
 * @param notice 失敗か中止で終わった依頼への、PR への知らせの投稿の状態。あれば、終わりに1行で出す。
 * @param withdrawNote 真なら、並んでいる依頼の取り消しで、GitHub のコメントを受け取り直さないことを、箱の下に添える。
 */
export function RequestContent({
  entries,
  notice = null,
  withdrawNote = false,
}: {
  entries: readonly RequestEntry[];
  notice?: ReplyPost | null;
  withdrawNote?: boolean;
}) {
  const labelId = useId();
  const findings = entries.flatMap((entry) => {
    const { finding } = entry;
    return finding === null ? [] : [{ ...entry, finding }];
  });
  const others = entries.filter(({ finding }) => finding === null);
  return (
    <div className="space-y-3">
      {others.length > 0 && (
        <div
          role="group"
          aria-labelledby={labelId}
          className="rounded-lg border border-border bg-muted/40 px-3 py-2.5"
        >
          <p id={labelId} className="text-xs text-muted-foreground">
            {REQUEST_CONTENT_LABEL}
          </p>
          {others.map((entry, index) => {
            const words = entrySourceWords(entry);
            return (
              <div key={entry.id} className={cn(index === 0 ? "mt-1" : "mt-3")}>
                {words !== null && <EntrySource words={words} />}
                <p className="text-[13px] leading-relaxed text-pretty whitespace-pre-wrap">
                  <Phrases text={entryText(entry)} />
                </p>
                {entry.reply !== null && <EntryReply reply={entry.reply} />}
              </div>
            );
          })}
          {withdrawNote && hasGithubEntry(entries) && (
            <p className="mt-3 text-xs text-muted-foreground text-pretty">
              <Phrases text={WITHDRAW_GITHUB_NOTE} />
            </p>
          )}
        </div>
      )}
      {findings.length > 0 && <RequestFindings entries={findings} />}
      {notice !== null && <ReplyPostNote post={notice} kind="notice" />}
    </div>
  );
}

// 入力を受けて続けた回に、人が渡した補足を、そのままの文字で出す。設計をやり直した回の、人が添えた注文も同じ。行の区切りを残し、Markdown や HTML としては読まない(信頼しないデータ)。
// 見た目は、修正の実行が頼まれたこと(`RequestContent`)と同じ控えめな箱にする。
// 設計をやり直した回にも、人が添えた注文を、同じ箱で出す。見出しだけが違う。
export function HumanNote({
  heading,
  note,
}: {
  heading: string;
  note: string;
}) {
  const labelId = useId();
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="rounded-lg border border-border bg-muted/40 px-3 py-2.5"
    >
      <p id={labelId} className="text-xs text-muted-foreground">
        {heading}
      </p>
      <p className="mt-1 text-[13px] leading-relaxed text-pretty whitespace-pre-wrap">
        <Phrases text={note} />
      </p>
    </div>
  );
}
