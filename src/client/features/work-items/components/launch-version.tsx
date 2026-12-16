import { CLAUDE_CODE_NAME } from "@/shared/claude-code-version-text";

/**
 * 作業ログの起動の見出しに添える、起動した claude の版。
 *
 * 見出しの幅が `@md` 以上では「Claude Code 2.1.348」と書く。それより狭い見出しでは、「v2.1.348」の短い形にする。
 * 途中で切らずに、形を替えるため。幅は、画面ではなく、見出し(`@container`)の幅で決める。作業ログは、画面より狭い列に入るため。
 * 幅は、クラスだけで切り替える(幅を測らず、見出しは動かない)。
 * 読み上げの名前は、どの幅でも「Claude Code 2.1.348」である。
 * 狭い見出しの製品名は、`@max-md:sr-only` で見えなくするだけで、文字は残す。「v」は、読み上げから外す。
 *
 * @param version 版。
 */
export function LaunchVersion({ version }: { version: string }) {
  return (
    <span className="font-normal whitespace-nowrap text-muted-foreground tabular-nums">
      <span className="@max-md:sr-only">{CLAUDE_CODE_NAME} </span>
      <span aria-hidden="true" className="@md:hidden">
        v
      </span>
      {version}
    </span>
  );
}
