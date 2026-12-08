import { PathText } from "@/client/components/path-text";
import { TextParts } from "@/client/components/text-parts";
import { code, type TextPart } from "@/client/lib/text-parts";

/**
 * 承認する設定のコマンドの塊。承認するものなので、出どころと理由から離して、コードの字体の名前と同じ地の箱で出す。
 *
 * 全文を出し、省略しない。長ければ、空白と `/` の後で折り返し、ハイフンの後では折らない(`PathText`)。`--flag` を割らないため。
 * 1行に収まらない語だけは、途中で折る。横にも縦にもスクロールさせない。
 * 先頭の空白と続く空白は、畳まずにそのまま出す(`whitespace-pre-wrap`)。人が承認する文字を、流される文字と同じにするため。
 * 上下の余白は付けない。1行目の高さ(20px)を文と揃え、黒丸の位置を変えないため。
 * エージェントやリポジトリの文なので、文として出す(リンクにも Markdown にもしない)。
 */
export function CommandBlock({ run }: { run: string }) {
  return (
    <code className="mb-1 block w-fit max-w-full rounded-sm bg-foreground/5 px-1.5 font-mono text-[12px] leading-5 wrap-anywhere whitespace-pre-wrap">
      <PathText text={run} />
    </code>
  );
}

/** コマンドの下の、出どころと理由。13px の控えめな文で出す。 */
export function CommandNote({ parts }: { parts: readonly TextPart[] }) {
  return (
    <p className="text-muted-foreground">
      <TextParts parts={parts} />
    </p>
  );
}

/** 名前かパスを、コードの字体で1つ出す。 */
export function NameText({ text }: { text: string }) {
  return <TextParts parts={[code(text)]} />;
}
