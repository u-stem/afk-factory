import { Kbd, KbdGroup } from "@/client/components/ui/kbd";
import { isApplePlatform, shortcutKeys } from "@/client/lib/shortcut";

/** 修飾キー(⌘ か Ctrl)と文字の組み合わせを、キーの形で出す。 */
export function Shortcut({
  letter,
  className,
}: {
  letter: string;
  className?: string;
}) {
  const keys = shortcutKeys(letter, isApplePlatform(navigator.userAgent));
  return (
    <KbdGroup className={className}>
      {keys.map((key) => (
        <Kbd key={key}>{key}</Kbd>
      ))}
    </KbdGroup>
  );
}
