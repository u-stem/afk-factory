import { WORK_LOG_TEXTS } from "@/client/features/work-items/lib/work-log";

/**
 * 作業ログの起動の見出しに添える、その起動の費用。
 *
 * 見出しの右の群のいちばん右、開閉の矢印の左に置く。印(「エラーあり」など)は、費用の左である。
 * 印は閉じている間だけ出るので、費用を印の左に置くと、区切りを開閉したときに費用が横へ動く。右端に置けば、起動の費用が、開閉によらず同じ位置で縦に揃う。
 * 時刻と同じ控えめな字で、数字は幅をそろえる(`tabular-nums`)。縮めない。
 * 見出しの幅が `@md` 未満のときは、どの起動でも、見えなくする(`@max-md:sr-only`)。読み上げには残す。
 * `@md` は、版が短い形から長い形に替わる幅と同じである(`LaunchVersion`)。幅は、画面ではなく、見出し(`@container`)の幅で決め、クラスだけで切り替える。
 * `@md` 以上で幅が足りないときは、費用ではなく、版が先に消える。
 * 読み上げでは、金額の前に「費用」を足す。
 *
 * @param text 費用の文字列(`launchCallsViewOf` の `costText`)。
 */
export function LaunchCost({ text }: { text: string }) {
  return (
    <span className="shrink-0 font-normal whitespace-nowrap text-muted-foreground tabular-nums @max-md:sr-only">
      <span className="sr-only">{WORK_LOG_TEXTS.cost} </span>
      {text}
    </span>
  );
}
