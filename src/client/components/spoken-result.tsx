import type { SpokenResult as Spoken } from "@/client/hooks/use-spoken-result";

/**
 * 結果を読み上げる領域。見えない。`key` を替えて、同じ文が続いても知らせ直す。
 *
 * 読み上げる文は、`useSpokenResult` が決める。
 */
export function SpokenResult({ spoken }: { spoken: Spoken | undefined }) {
  return (
    <p aria-live="polite" className="sr-only">
      <span key={spoken?.key}>{spoken?.text}</span>
    </p>
  );
}
