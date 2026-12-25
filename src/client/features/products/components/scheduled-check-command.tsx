/**
 * 定期の確認の、読むだけの文(コマンドと頼み)。設定のファイルに書いてあるとおりに、改行も残して出す。
 *
 * リポジトリが書いた文なので、文字としてだけ描く。長いときは、箱の中を流す。
 */
export function ScheduledCheckText({
  label,
  text,
  mono = false,
}: {
  label: string;
  text: string;
  /** コードの字体で出すか。コマンドに使う。 */
  mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd
        // 箱の中を流せるよう、キーボードでも移れるようにする。
        tabIndex={0}
        className={
          mono
            ? "mt-1 max-h-40 overflow-y-auto rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-[13px] leading-5 wrap-anywhere whitespace-pre-wrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            : "mt-1 max-h-40 overflow-y-auto rounded-sm text-[13px] leading-5 wrap-anywhere whitespace-pre-wrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        }
      >
        {text}
      </dd>
    </div>
  );
}
