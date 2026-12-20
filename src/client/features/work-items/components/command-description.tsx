import { WORK_LOG_TEXTS } from "@/client/features/work-items/lib/work-log";

/**
 * コマンドの行の2行目に出す、エージェントが付けた説明。
 *
 * 動かしたものと違うことも書ける文なので、書き手の名札を、ファクトリーの文として前に置く。
 * 説明は信頼しない文なので、平文で出す。1行に収め、長ければ末尾を省く。
 * 折り返さないのは、幅や印の出入りで、行の高さを変えないため。
 * ボタンの中に置くので、要素は `span` にする。
 */
export function CommandDescription({ text }: { text: string }) {
  return (
    <span className="flex min-w-0 gap-1 text-xs leading-[18px]">
      <span className="shrink-0">{WORK_LOG_TEXTS.descriptionBy}</span>{" "}
      <span className="min-w-0 flex-1 truncate">{text}</span>
    </span>
  );
}

/**
 * 開いた行の中に、折り返して出す、エージェントが付けた説明。
 *
 * 長い入力は後ろを省くので、コマンドの後ろにある説明は、入力の箱に残らないことがある。そのときも、閉じた行で省いた続きを読めるようにする。
 */
export function WrappedCommandDescription({ text }: { text: string }) {
  return (
    <p className="text-xs leading-relaxed wrap-anywhere text-muted-foreground">
      {WORK_LOG_TEXTS.descriptionBy} {text}
    </p>
  );
}
