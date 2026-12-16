import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";

/**
 * 起動のモデルか effort を選ぶ選択欄。選んだらすぐ保存する(呼ぶ側が行う)。
 *
 * 大きさは、「レビューの書き方」の選択欄と同じである。
 * 読み上げの名前は、呼ぶ側が決める。左に名前を持つ欄は `<label htmlFor>` で `id` に結び、名前を持たない欄は `labelledBy` で行の名前に結ぶ。
 *
 * @param id 名前の `<label>` が指す ID。
 * @param labelledBy 名前になる要素の ID。`<label>` を使わないときに渡す。
 * @param value 今の値。
 * @param options 選択肢。値は、選択欄が返す文字である。
 * @param onChoose 選んだ値を渡す。選択欄が返した文字である。
 */
export function LaunchSelect({
  id,
  labelledBy,
  value,
  options,
  onChoose,
}: {
  id?: string;
  labelledBy?: string;
  value: string;
  options: readonly { readonly value: string; readonly label: string }[];
  onChoose: (raw: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChoose}>
      <SelectTrigger
        id={id}
        aria-labelledby={labelledBy}
        className="w-full sm:w-60"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
