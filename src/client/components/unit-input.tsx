import type { ComponentProps } from "react";

import { Input } from "@/client/components/ui/input";
import { isComposing } from "@/client/lib/keyboard";
import { cn } from "@/client/lib/utils";

/**
 * 単位を中に添えた、数の欄。Enter でフォームを送る。変換を確定する Enter では送らない。
 *
 * 単位は、欄の名前の一部として読ませる。呼ぶ側が、`aria-labelledby` に `unitId` を入れる。
 *
 * @param unit 単位の文字。
 * @param unitBefore 単位を、数の前に置くか。
 * @param unitId 単位に付ける ID。
 */
export function UnitInput({
  unit,
  unitBefore,
  unitId,
  ...props
}: {
  unit: string;
  unitBefore: boolean;
  unitId: string;
} & Omit<ComponentProps<typeof Input>, "className" | "onKeyDown">) {
  return (
    <div className="relative">
      {/* 名前の一部として読むので、ここでは読み上げから外し、二度読ませない。 */}
      <span
        id={unitId}
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-y-0 flex items-center text-sm text-muted-foreground",
          unitBefore ? "left-3" : "right-3",
        )}
      >
        {unit}
      </span>
      <Input
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        {...props}
        onKeyDown={(event) => {
          if (event.key === "Enter" && isComposing(event.nativeEvent)) {
            event.preventDefault();
          }
        }}
        className={cn("tabular-nums", unitBefore ? "pl-7" : "pr-9")}
      />
    </div>
  );
}
