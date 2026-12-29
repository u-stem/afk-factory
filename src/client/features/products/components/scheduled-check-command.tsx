import { cn } from "@/client/lib/utils";

/**
 * 点検のコマンド。設定ファイルに書いてあるとおりに、改行も残して、全文を出す。
 *
 * 人が、承認するものの全体を見られるようにするため、省かない。長いときは、箱の中を流す。
 * リポジトリが書いた文なので、文字としてだけ描く。
 *
 * @param props.labelledBy 名前を持つ要素の `id`。
 */
export function CommandText({
  text,
  labelledBy,
  className,
}: {
  text: string;
  labelledBy: string;
  className?: string;
}) {
  return (
    <pre
      role="region"
      aria-labelledby={labelledBy}
      // 箱の中を流せるよう、キーボードでも移れるようにする。
      tabIndex={0}
      className={cn(
        "max-h-60 overflow-y-auto rounded-lg bg-muted/60 px-3.5 py-2.5 font-mono text-note leading-5 wrap-anywhere whitespace-pre-wrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        className,
      )}
    >
      {text}
    </pre>
  );
}
