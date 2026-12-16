import { WORK_LOG_TEXTS } from "@/client/features/work-items/lib/work-log";

/**
 * 作業ログの起動の見出しに添える、その起動の費用。
 *
 * 見出しの右の端に寄せる(`ml-auto`)。時刻と同じ控えめな字にする。
 * 名前と時刻と版を並べた箱の、いちばん後ろに置く。幅が足りないときは、版より先に、次の行へ回って切れ、まるごと消える。途中では切らない。
 * 読み上げでは、金額の前に「費用」を足す。見える字は、時刻と同じく、金額だけである。
 *
 * @param text 費用の文字列(`launchCallsViewOf` の `costText`)。
 */
export function LaunchCost({ text }: { text: string }) {
  return (
    <span className="ml-auto font-normal whitespace-nowrap text-muted-foreground tabular-nums">
      <span className="sr-only">{WORK_LOG_TEXTS.cost} </span>
      {text}
    </span>
  );
}
