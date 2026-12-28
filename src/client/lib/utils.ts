import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// 名前を付けた文字の大きさ(globals.css)を教える。教えないと、色のクラス(`text-foreground` など)とみなして、片方を消す。
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["note", "label", "read", "row", "row-note"] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
