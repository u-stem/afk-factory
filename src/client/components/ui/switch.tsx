import { Switch as SwitchPrimitive } from "radix-ui";
import * as React from "react";

import { cn } from "@/client/lib/utils";

// 溝とつまみの見た目。`Switch` と、行全体が操作の部品のときに使う `SwitchIndicator` で共有する。
// 切の溝の色は、どの場所のスイッチも同じ(`--switch-off`)。背景とサイドバーの地から見分けられる濃さにする。
const TRACK_CLASS_NAME =
  "group/switch inline-flex shrink-0 items-center rounded-full border border-transparent shadow-xs transition-all data-[size=default]:h-[1.15rem] data-[size=default]:w-8 data-[size=sm]:h-3.5 data-[size=sm]:w-6 data-[size=lg]:h-7 data-[size=lg]:w-12 data-[state=checked]:bg-primary data-[state=unchecked]:bg-switch-off";
const THUMB_CLASS_NAME =
  "pointer-events-none block rounded-full bg-background ring-0 transition-transform group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3 group-data-[size=lg]/switch:size-6 data-[state=checked]:translate-x-[calc(100%-2px)] data-[state=unchecked]:translate-x-0 dark:data-[state=checked]:bg-primary-foreground dark:data-[state=unchecked]:bg-foreground";

function Switch({
  className,
  size = "default",
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: "sm" | "default";
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
        TRACK_CLASS_NAME,
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={THUMB_CLASS_NAME}
      />
    </SwitchPrimitive.Root>
  );
}

/**
 * 見た目だけのスイッチ。操作は受けず、読み上げからも外す。
 *
 * 行全体が `role="switch"` のボタンのとき、その中に置く。ボタンの中に、もう1つの操作の部品(`Switch`)は置けないため。
 * 押す、フォーカス、読み上げは、外のボタンが受け持つ。
 */
function SwitchIndicator({
  checked,
  size = "default",
  className,
}: {
  checked: boolean;
  size?: "sm" | "default" | "lg";
  className?: string;
}) {
  const state = checked ? "checked" : "unchecked";
  return (
    <span
      aria-hidden="true"
      data-slot="switch"
      data-size={size}
      data-state={state}
      className={cn(TRACK_CLASS_NAME, className)}
    >
      <span
        data-slot="switch-thumb"
        data-state={state}
        className={THUMB_CLASS_NAME}
      />
    </span>
  );
}

export { Switch, SwitchIndicator };
