import { Link } from "@tanstack/react-router";

import { ExternalLink } from "@/client/components/external-link";
import { Phrases } from "@/client/components/phrases";
import type {
  Run,
  WorkItemKind,
} from "@/client/features/work-items/api/work-items-api";
import type { attemptReportNote } from "@/client/features/work-items/lib/investigation-result";
import { attemptFigures } from "@/client/features/work-items/lib/run-attempts";
import type { CurrentPullRequest } from "@/client/features/work-items/lib/run-summary";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";
import { cn } from "@/client/lib/utils";
import { formatDateTime } from "@/shared/date-format";
import { attemptText } from "@/shared/run-labels";
import { runPlaceText } from "@/shared/run-place-text";

// 回の見出しの、開始の日時、時間、金額の添え書き(attemptFigures)。囲いか VM の中で動いた回は、金額の後ろに、そのことを足す(runPlaceText)。
// 開始の日時(「12月5日 19:51」)と時間(「1分」)は、途中で折り返さない。折り返すのは「·」の後だけにするため、「·」の前は改行しない空白(U+00A0)でつなぐ。
export function AttemptMeta({ run, now }: { run: Run; now: number }) {
  const [time, cost] = attemptFigures(run, now);
  const place = runPlaceText(run);
  return (
    <span className="text-note text-muted-foreground tabular-nums">
      <time dateTime={run.startedAt} className="whitespace-nowrap">
        {formatDateTime(new Date(run.startedAt), new Date(now))}
      </time>
      {"\u00a0· "}
      {/* 進んでいる回の時間は、1分ごとに変える(useMinuteClock)。毎秒は変えない。 */}
      <span className="whitespace-nowrap">{time}</span>
      {"\u00a0· "}
      <span className="whitespace-nowrap">{cost}</span>
      {place !== undefined && (
        <>
          {"\u00a0· "}
          <span className="whitespace-nowrap">{place}</span>
        </>
      )}
    </span>
  );
}

// 回の見出しの下に付け足す、PR を開くリンクの行。一覧の行の「PR #n」と同じ見た目にする。
// 見出しのボタンを広げた面(after)より上に重ね、押しても開閉しないようにする。
export function AttemptPullRequest({
  pullRequest,
}: {
  pullRequest: CurrentPullRequest;
}) {
  return (
    <p className="pt-0.5 text-note text-muted-foreground tabular-nums">
      <span className="relative z-10">
        <ExternalLink href={pullRequest.url}>
          <Phrases text={`PR #${pullRequest.number}`} />
        </ExternalLink>
      </span>
    </p>
  );
}

// 調査とレビューの回の見出しの下に付け足す、報告への一行。報告の全文は、結果のタブ(「調査結果」と「レビュー結果」)にあるので、回の中には出さない。
// 報告を、そのタブが出している回には、そのタブへ移るリンクを置く。やり直しで破棄された報告には、文だけを置く。
// 見出しのボタンを広げた面(after)より上に重ね、押しても開閉しないようにする(PR のリンクと同じ)。
export function AttemptReportNote({
  itemId,
  itemKind,
  note,
}: {
  itemId: string;
  itemKind: WorkItemKind;
  note: Exclude<ReturnType<typeof attemptReportNote>, "continued" | undefined>;
}) {
  return (
    <p className="pt-0.5 text-note text-muted-foreground">
      {note === "open" ? (
        <Link
          to="/items/$id/result"
          params={{ id: itemId }}
          className={cn("relative z-10", TEXT_LINK_CLASS_NAME)}
        >
          {itemKind === "review" ? "レビュー結果を開く" : "調査結果を開く"}
        </Link>
      ) : (
        <Phrases text="この回の結果はやり直しで破棄されました" />
      )}
    </p>
  );
}

// 回の見出しの下に付け足す、小さな一行。リンクは付けないので、押しても回は開閉する。
// 次の一行に使う。文は、結果のタブと `afktory show` と同じ決まりから作る。
// - 結果が破棄された回の、投稿の状態(`attemptPostNote`)
// - 指摘を元のタスクの修正に渡したか(`reviewHandoffLine`)
// - 自動の再レビューが上限に達したこと(`attemptRereviewLimitNote`)
// - 既定のブランチを取り込んだ実行であること(`resolvesConflictLines`)
// - 再レビューが片づいたと判断した前の指摘のスレッドを、解決した結果(`attemptThreadResolveLines`)
// - 注意が必要な変更(`attemptCautionLine`)。PR を作った回と、種類が変わった回にだけ出す
// - 起動に使った claude の版が変わったこと(`attemptVersionLine`)。見出しの数字には足さない。開けない回と、閉じた回でも読めるように、本文ではなく、見出しの下に置く
// - 指定と違うモデルか effort で動いたこと(`attemptModelLine`)。置き場は版の行と同じ
export function AttemptNote({ text }: { text: string }) {
  return (
    <p className="pt-0.5 text-note text-muted-foreground">
      <Phrases text={text} />
    </p>
  );
}

// 修正の実行と、入力を受けて続けた回を示す小さな印。回数と結果の間に置く。枠線は、色ではなく形で区別するため、控えめなトークンにする。
// 文字は終わり方で替わる(revisionMarkOf)。色は替えない。
function RevisionMark({ mark }: { mark: string }) {
  return (
    <span className="rounded-full border border-border px-2 text-[11px] leading-[18px] text-muted-foreground">
      {mark}
    </span>
  );
}

// 回の見出しの、回数と結果。修正の実行には、回数の後ろに印を置く。
export function AttemptTitle({
  attempt,
  revisionMark,
  result,
}: {
  attempt: number;
  revisionMark: string | undefined;
  result: string;
}) {
  return (
    <span className="flex items-center gap-2">
      <span className="font-semibold">{attemptText(attempt)}</span>
      {revisionMark !== undefined && <RevisionMark mark={revisionMark} />}
      <span>{result}</span>
    </span>
  );
}
