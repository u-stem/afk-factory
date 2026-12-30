import { commandParts } from "@/client/features/products/lib/command-parts";
import { cn } from "@/client/lib/utils";

/**
 * 承認するコマンドの文字。見えない文字は、地の色を付けた符号(`U+200B` など)で見せる。
 * 文字で書いた `U+200B` と、色だけで見分けさせないよう、読み上げの語と、強制カラーでも残る枠線を付ける。
 *
 * 右から左へ書く文字があっても並びが変わらないよう、`bdo` で、実行される順のまま左から右へ描く。
 * コマンドを承認の前に見せる所は、どこもこれで描く。
 */
export function CommandCharacters({ text }: { text: string }) {
  return (
    <bdo dir="ltr">
      {commandParts(text).map((part, index) =>
        part.kind === "text" ? (
          part.text
        ) : (
          <span
            key={index}
            className="relative mx-px rounded-sm border border-foreground bg-foreground px-1 text-background"
          >
            <span className="sr-only">見えない文字 </span>
            {part.text}
          </span>
        ),
      )}
    </bdo>
  );
}

/**
 * 点検のコマンド。設定ファイルに書いてある全文を、改行も残して出す。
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
      <CommandCharacters text={text} />
    </pre>
  );
}
