import { Link } from "@tanstack/react-router";

import { WrappedText } from "@/client/components/wrapped-text";
import {
  type AttemptFailure,
  STOP_MESSAGE_LINK_TEXT,
} from "@/client/features/work-items/lib/run-attempts";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";

// 失敗した回の中身。理由の文、通らなかった検証の名前、出力の末尾を出す。何を出すかは attemptFailureOf が決める。
// 理由の文は、見出しの形(少し強い文字)にし、その下の説明の文と見分ける。知らせの帯に出ている回では省く。
// 出力の末尾は折り返さず、箱の中で横に流す。高さにも上限を付け、超えた分は縦に流す。
// 通らなかった検証が何も出力しなかったときは、空の箱の代わりに、そのことを文で出す(`failureOutput`)。
export function FailureBody({ failure }: { failure: AttemptFailure }) {
  const { reason, check, output } = failure;
  return (
    <>
      {reason !== undefined && (
        <p className="text-sm font-medium text-pretty">
          <WrappedText text={reason} />
        </p>
      )}
      {check !== null && (
        <dl className="flex flex-wrap items-center gap-x-3 gap-y-1 text-note">
          <dt className="text-muted-foreground">通らなかった検証</dt>
          <dd className="min-w-0">
            <code className="rounded-sm bg-muted px-1.5 py-0.5 font-mono break-all">
              {check}
            </code>
          </dd>
        </dl>
      )}
      {output === "no_output" && (
        <p className="text-note text-pretty text-muted-foreground">
          <WrappedText text="検証は何も出力しませんでした。" />
        </p>
      )}
      {output !== null && output !== "no_output" && (
        <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
          <code>{output.output}</code>
        </pre>
      )}
    </>
  );
}

// 止まりの回の中身に置く、作業ログの最後の文へのリンクの1行(`stopMessageLinkOf`)。全文は作業ログに1か所だけ置き、ここには同じ文を出さない。
// 見た目は、見出しの下の「調査結果を開く」(`AttemptReportNote`)と同じ控えめなリンクにする。行き先は、作業ログのタブで、この回を選んだ状態である。
// 回の中身にあり、見出しのボタンの面の外なので、重ねる指定(`relative z-10`)は要らない。
// 着く位置は、作業ログのタブが決める(`at`)。ルーターが、描いた後に先頭へ戻して、その位置を打ち消さないよう、スクロールは戻さない(`resetScroll`)。
export function StopMessageLink({
  itemId,
  runId,
}: {
  itemId: string;
  runId: string;
}) {
  return (
    <p className="text-note text-muted-foreground">
      <Link
        to="/items/$id/log"
        params={{ id: itemId }}
        search={{ run: runId, at: "last" }}
        resetScroll={false}
        className={TEXT_LINK_CLASS_NAME}
      >
        {STOP_MESSAGE_LINK_TEXT}
      </Link>
    </p>
  );
}
