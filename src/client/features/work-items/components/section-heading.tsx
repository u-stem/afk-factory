/**
 * 詳細のタブの中の、まとまりの見出し。見出しの横に、まとまりの全体を言う短い文字(「2 / 4 完了」、「合計 $18.14」)を淡く添える。
 *
 * @param props `id` は見出しの要素の ID。`label` は見出し。`aside` は横に添える文字。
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
