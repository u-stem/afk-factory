import { useId } from "react";

import { FieldHint } from "@/client/components/form-feedback";
import { SettingRow } from "@/client/components/setting-row";
import { Switch } from "@/client/components/ui/switch";

/**
 * 設定の画面の、スイッチの行。左に名前と説明、右にスイッチを置く。
 *
 * スイッチは、押したらすぐ保存する。保存の操作(「保存」)は置かない(docs/ui/principles.md の「スイッチ」)。
 * 名前は、スイッチの読み上げの名前になり、押すとスイッチを押したことになる(名札)。説明は、スイッチの読み上げの説明になる。
 * スイッチは、名前の1行目の高さの中央に置く。押せる範囲は、見た目より周りへ広げる。
 *
 * @param title 行の名前。スイッチの読み上げの名前にもなる。
 * @param description 行の説明。スイッチを入れると何が起きるかを、1文で書く。
 * @param checked 今の入切。保存の結果を待たずに、押した値へ替える側が持つ。
 * @param onCheckedChange 押したときに、替えたい値を受け取る関数。
 * @param unavailableReason 今は替えられないときの理由の文。渡すと、スイッチを押せない見た目にし、理由をスイッチの下に添える。省くと、替えられる。
 */
export function SwitchSettingRow({
  title,
  description,
  checked,
  onCheckedChange,
  unavailableReason,
}: {
  title: string;
  description: string;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  unavailableReason?: string | undefined;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const switchId = useId();
  const unavailable = unavailableReason !== undefined;

  return (
    <SettingRow
      labelId={titleId}
      title={title}
      description={description}
      descriptionId={descriptionId}
      control={{ id: switchId, disabled: unavailable }}
    >
      <div className="min-w-0">
        <div className="flex h-5 items-center">
          {/* 替えられないときは、disabled ではなく aria-disabled にする。フォーカスを受けたままにし、開いている間に状態が変わっても、フォーカスが行き場を失わないようにするため。 */}
          {/* 押せる範囲は、疑似要素で、見た目の外へ広げる(縦横 8px)。見た目の大きさと、周りの並びは変えない。 */}
          <Switch
            id={switchId}
            checked={checked}
            onCheckedChange={unavailable ? undefined : onCheckedChange}
            aria-labelledby={titleId}
            aria-describedby={
              unavailable ? `${descriptionId} ${reasonId}` : descriptionId
            }
            aria-disabled={unavailable || undefined}
            className="relative after:absolute after:-inset-2 after:content-[''] aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          />
        </div>
        <FieldHint id={reasonId} message={unavailableReason} />
      </div>
    </SettingRow>
  );
}
