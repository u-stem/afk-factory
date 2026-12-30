import { Phrases } from "@/client/components/phrases";
import { hasUnclearCharacter } from "@/client/features/products/lib/command-parts";

/**
 * 承認するコマンドに見えない文字があるときだけ、符号の意味と、することを伝える。
 *
 * @param props.command これから承認するコマンド。
 */
export function UnclearCommandNote({ command }: { command: string }) {
  if (!hasUnclearCharacter(command)) return null;
  return (
    <p className="mt-2 text-note text-pretty">
      <Phrases text="見えない文字を符号で表示しています。心当たりがなければ、承認せずに設定ファイルを確認してください。" />
    </p>
  );
}
