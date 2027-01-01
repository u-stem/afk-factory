import { WrappedText } from "@/client/components/wrapped-text";
import { hasUnclearCharacter } from "@/client/features/products/lib/command-parts";

type Setting = { readonly enabled: boolean } | null;

// 有効な点検は、画面を閉じるだけでは決めた時刻に実行され続けるので、止める操作を勧める。
function adviceOf(setting: Setting): string {
  if (setting === null) return "承認せずに";
  return setting.enabled ? "点検を無効にして、" : "点検を有効にせずに、";
}

/**
 * コマンドに見えない文字があるときだけ、符号の意味と、することを伝える。
 *
 * @param props.command 見せているコマンド。
 * @param props.setting 点検の今の設定。未設定か、変わったコマンドを承認するかを決める所では null。
 */
export function UnclearCommandNote({
  command,
  setting,
}: {
  command: string;
  setting: Setting;
}) {
  if (!hasUnclearCharacter(command)) return null;
  return (
    <p className="mt-2 text-note text-pretty">
      <WrappedText
        text={`見えない文字を符号で表示しています。心当たりがなければ、${adviceOf(setting)}設定ファイルを確認してください。`}
      />
    </p>
  );
}
