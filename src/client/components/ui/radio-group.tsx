import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import * as React from "react";

/**
 * 1つだけを選ぶ組。Radix の `RadioGroup` に、ダイアログの中での Shift+Tab を直す手当てを足す。
 *
 * Radix は、組の枠そのもの(`radiogroup`)にも `tabIndex=0` を付ける。
 * 枠は、中の項目より前に並ぶので、ダイアログのフォーカスを閉じ込める仕組み(`FocusScope`)から、最初のタブの止まり先に見える。
 * 組がダイアログの最初の止まり先だと、項目で Shift+Tab を押しても、`FocusScope` は「先頭にいる」と見なさず、最後へ回さない。
 * ブラウザの既定の動きも、枠の前に行き先がなく、フォーカスが動かなくなる。
 * フォーカスが組の中にある間だけ、枠を `tabIndex=-1` にして、項目を最初の止まり先にする。
 * 枠の `tabIndex=0` は、外から Tab で入るときの入口(何も選んでいない組が、先頭の項目へ送る道)なので、組の外では残す。
 */
function RadioGroup({
  onFocus,
  onBlur,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Root>) {
  const [focusWithin, setFocusWithin] = React.useState(false);
  return (
    <RadioGroupPrimitive.Root
      // `tabIndex` のキーを残すと、Radix の値を undefined で上書きする。中にいるときだけ足す。
      {...(focusWithin ? { tabIndex: -1 } : {})}
      onFocus={(event) => {
        onFocus?.(event);
        setFocusWithin(true);
      }}
      onBlur={(event) => {
        onBlur?.(event);
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocusWithin(false);
        }
      }}
      {...props}
    />
  );
}

function RadioGroupItem(
  props: React.ComponentProps<typeof RadioGroupPrimitive.Item>,
) {
  return <RadioGroupPrimitive.Item data-slot="radio-group-item" {...props} />;
}

export { RadioGroup, RadioGroupItem };
