import { WrappedText } from "@/client/components/wrapped-text";

/**
 * 文の並び。順のあるものは番号を、ないものは点を付ける。設計の要点と、画面のモックアップの下で使う。
 *
 * @param props `items` は、エージェントが書いた文。書かれたとおりの文字で出す。`numbered` は、順のある並びか。
 */
export function TextLines({
  items,
  numbered = false,
}: {
  items: readonly string[];
  numbered?: boolean;
}) {
  const List = numbered ? "ol" : "ul";
  return (
    <List className="space-y-1">
      {/* 同じ文が2つあってもよいよう、key には位置も入れる。 */}
      {items.map((text, index) => (
        <li key={`${index}-${text}`} className="flex gap-2 text-sm/6">
          <span
            aria-hidden="true"
            className="w-4 shrink-0 text-muted-foreground tabular-nums"
          >
            {numbered ? (
              `${index + 1}.`
            ) : (
              <span className="mt-2.25 ml-1 block size-1.5 rounded-full bg-muted-foreground" />
            )}
          </span>
          <span className="min-w-0 wrap-anywhere">
            <WrappedText text={text} />
          </span>
        </li>
      ))}
    </List>
  );
}
