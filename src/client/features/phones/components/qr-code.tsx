import { useMemo } from "react";

import { qrPath } from "@/client/features/phones/lib/qr-path";

/**
 * 文を入れた QR。ダークモードでも、白い地に黒で描く。白黒を逆にすると、読めないカメラがあるため。
 *
 * @param text 入れる文。
 * @param label 読み上げの名前。
 */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => qrPath(text), [text]);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-44 shrink-0 rounded-xl border border-border bg-white"
    >
      <path d={path} fill="black" />
    </svg>
  );
}
