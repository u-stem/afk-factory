import { AnimatePresence } from "motion/react";

import type {
  Run,
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  Attempt,
  type GateShown,
} from "@/client/features/work-items/components/attempt";
import type { QueuedRequest } from "@/client/features/work-items/components/attempt-request-content";
import { QueuedAttempt } from "@/client/features/work-items/components/queued-attempt";
import { RunsHeading } from "@/client/features/work-items/components/runs-heading";
import { queuedAttemptNumber } from "@/client/features/work-items/lib/revision";
import {
  isAttemptOpen,
  isNewestRun,
  newestAttemptId,
  QUEUED_ATTEMPT_ID,
} from "@/client/features/work-items/lib/run-attempts";
import type { ContinuationHold } from "@/shared/run-labels";

/**
 * 状況のタブの、回の並び。新しい順に、回ごとの結果、時間、金額、PR と、開くと中身を出す。
 *
 * 並びの上に、すべての回の費用の合計を持つ見出しを置く。合計が、どれかの回の金額と同じなら置かない(`RunsHeading`)。
 * 見出しのボタンで開閉する。一番新しい回は、既定で開いている(`isAttemptOpen`)。
 * 開いている回の中身は、段階の並びと、失敗した回なら失敗の詳細、一時停止と中止した回なら1つの文である。
 * 止まりの回には、エージェントの最後の文を作業ログで読むリンクを、1行置く(`stopMessageLinkOf`)。
 * 成功した回は、見出しより多く出すものがあるときだけ開ける(`isAttemptExpandable`)。
 * 修正の実行の回には、回数の後ろに「修正」の印を置き、開くと、段階の並びの下に、頼まれたこと(「依頼の内容」)を出す。
 * 実行を始めていない修正依頼があれば、一番上に、その回を足す(「修正待ち」)。回数は、実行の回数に続ける。
 * PR を閉じた回は、見出しの下に、閉じた理由を選ぶ並びを置く。
 * 右の欄に出ているもの(今の PR、知らせの帯の失敗の理由)は、回の中で繰り返さない。
 * 開閉の状態は、画面が持つ。タブを移っても、読み直しても、変わらない。
 *
 * 実行がまだなければ、空の文を出す。並びの枠は残し、最初の回も、伸びて入るようにする。
 *
 * @param itemId 作業項目の ID。閉じた理由を送る先に使う。
 * @param runs 作業項目の実行。新しい順。
 * @param queued 実行を始めていない修正依頼。なければ null。
 * @param toggled 人が開閉した回の、実行の ID と開いているか。実行を始めていない依頼の回は、`QUEUED_ATTEMPT_ID`。
 * @param onToggle 回を開閉したときに呼ぶ。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、直しの分母を省く。
 * @param itemStatus 作業項目の状態。知らせの帯に失敗の理由が出ているかの判断に使う。
 * @param stopReasonInBand 知らせの帯が、入力待ちの止まった理由を言っているか(`bandShowsStopReason`)。言っているときだけ、一番新しい回の詳細から、ファクトリーの最初の文を省く。
 * @param rereviewPending 着手待ちのレビューの項目が、再レビューを待っているときの、きっかけ。待っている間も、前の回の報告を、結果のタブが出す。
 * @param continuationHold 続きを止めているもの(`continuationHoldOf`)。一時停止した回の文が使う。枠を待つだけなら null。
 * @param itemKind 作業項目の種別。段階の並びを決める(調査は、準備、調査、報告。レビューは、準備、レビュー、報告)。
 * @param currentPrUrl 右の欄の「PR」に出している PR の URL。出していなければ null。
 * @param shownStopId 入力待ちのカードが見せている止まりの ID(`shownInputRequest`)。その止まりで止まった回には、最後の文へのリンクを置かない。カードが出ていなければ null。
 * @param shownDocuments 確認の節が文書を開いて出している、実行の ID と文書の並び。その回には、その文書の閉じた行を出さない。出していなければ空。
 * @param now 今の時刻(エポックからのミリ秒)。進んでいる回の時間に使う。
 */
export function RunAttempts({
  itemId,
  runs,
  queued,
  toggled,
  onToggle,
  fixLimit,
  itemStatus,
  stopReasonInBand,
  rereviewPending,
  continuationHold,
  itemKind,
  currentPrUrl,
  originNumber,
  shownStopId,
  shownDocuments,
  now,
}: {
  itemId: string;
  runs: readonly Run[];
  queued: QueuedRequest | null;
  toggled: ReadonlyMap<string, boolean>;
  onToggle: (runId: string, open: boolean) => void;
  fixLimit: number | undefined;
  itemStatus: WorkItemStatus;
  stopReasonInBand: boolean;
  rereviewPending?: "reply" | "relabel" | "fix" | null | undefined;
  continuationHold: ContinuationHold | null;
  itemKind: WorkItemKind;
  currentPrUrl: string | null;
  /** レビューの項目の、元の項目の番号。ファクトリーが作った PR のレビューでなければ null。 */
  originNumber: number | null;
  /** 入力待ちのカードが見せている止まりの ID。カードが出ていなければ null。 */
  shownStopId: string | null;
  /** 確認の節が文書を開いて出している、実行の ID と文書の並び。その回には、その文書の閉じた行を重ねて出さない。 */
  shownDocuments: readonly GateShown[];
  now: number;
}) {
  // 一番新しい回は、実行を始めていない依頼があればその回、なければ最新の実行である。既定で開くのは、その回だけ。
  const newestId = newestAttemptId(runs, queued !== null);
  return (
    <>
      {runs.length === 0 && (
        <p className="text-[15px] text-muted-foreground">
          実行はまだありません。
        </p>
      )}
      <RunsHeading runs={runs} />
      {/* 空の間は、読み上げから外す。空の並びを読み上げないため。最初の回が伸びて入れるよう、枠は残す。 */}
      <ol
        aria-label="実行の回"
        aria-hidden={(runs.length === 0 && queued === null) || undefined}
      >
        <AnimatePresence initial={false}>
          {queued !== null && (
            <QueuedAttempt
              key={QUEUED_ATTEMPT_ID}
              attempt={queuedAttemptNumber(runs)}
              request={queued}
              open={isAttemptOpen(QUEUED_ATTEMPT_ID, newestId, toggled)}
              onToggle={(open) => onToggle(QUEUED_ATTEMPT_ID, open)}
              now={now}
            />
          )}
          {runs.map((run, index) => (
            <Attempt
              key={run.id}
              itemId={itemId}
              itemKind={itemKind}
              runs={runs}
              run={run}
              newest={isNewestRun(index, queued !== null)}
              last={index === runs.length - 1}
              open={isAttemptOpen(run.id, newestId, toggled)}
              onToggle={(open) => onToggle(run.id, open)}
              fixLimit={fixLimit}
              itemStatus={itemStatus}
              stopReasonInBand={stopReasonInBand}
              rereviewPending={rereviewPending}
              continuationHold={continuationHold}
              currentPrUrl={currentPrUrl}
              originNumber={originNumber}
              shownStopId={shownStopId}
              shownDocuments={shownDocuments}
              now={now}
            />
          ))}
        </AnimatePresence>
      </ol>
    </>
  );
}
