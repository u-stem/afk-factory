import { WrappedText } from "@/client/components/wrapped-text";

/**
 * 「実装の前に」の行の下に添える、ファクトリーが選んだことと理由の1文。控えめな色で出す。
 *
 * 理由はエージェントが書いた文で、Issue の文を写すことがある。Markdown にも HTML にもせず、文字として出す。
 *
 * @param props `note` は、1文(`factoryChoiceNote`)。
 */
export function PatternNote({ note }: { note: string }) {
  return (
    <p className="pb-1 text-pretty text-muted-foreground">
      <WrappedText text={note} />
    </p>
  );
}
