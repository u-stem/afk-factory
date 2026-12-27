/**
 * 詳細のタブの中の、まとまりの見出し。横に、まとまりの全体を言う短い文字(`aside`。例: 「2 / 4 完了」、「合計 $18.14」)を淡く添える。
 *
 * 添える文字は、見出しの名前に含めない。まとまりを名前で探す読み上げに、変わる数字を混ぜないため。
 */
export function SectionHeading({
  id,
  label,
  aside,
}: {
  id?: string | undefined;
  label: string;
  aside?: string | undefined;
}) {
  return (
    <div className="flex items-baseline gap-2">
      <h2 id={id} className="text-sm font-medium">
        {label}
      </h2>
      {aside !== undefined && (
        <span className="text-sm text-muted-foreground tabular-nums">
          {aside}
        </span>
      )}
    </div>
  );
}
