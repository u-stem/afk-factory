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
 * 大きさは、「レビューの投稿方法」の選択欄と同じである。
 * 読み上げの名前は、呼ぶ側が `<label htmlFor>` で `id` に結ぶ。
 *
 * @param id 名前の `<label>` が指す ID。
 * @param value 今の値。
 * @param options 選択肢。値は、選択欄が返す文字である。
 * @param onChoose 選んだ値を渡す。選択欄が返した文字である。
 */
export function LaunchSelect({
  id,
  value,
  options,
  onChoose,
}: {
  id: string;
  value: string;
  options: readonly { readonly value: string; readonly label: string }[];
  onChoose: (raw: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChoose}>
      <SelectTrigger id={id} className="w-full @xl:w-52">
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
