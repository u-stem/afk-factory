import type { ReactNode, Ref } from "react";

import type { DiagramDrawing } from "@/client/lib/diagram-message";
import { watchOverflow } from "@/client/lib/table-overflow";
import { cn } from "@/client/lib/utils";

// SVG を、画像の行き先(data の URL)にする。
function svgUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// 図を縮めてよい、いちばん小さい倍率。13px の字が、およそ 11px になる。
const MIN_SCALE = 0.85;

const watchDiagramOverflow = watchOverflow("図");

/**
 * 図の見た目。待つ間、描けた図、描けなかったときの元の文字の、3つを持つ。
 *
 * SVG は、`<img>` で出す。画像の中のスクリプト、外への通信、リンクは、ブラウザが動かさない。信頼しない文から作った図でも、ページに触れない。
 * 明るい配色と暗い配色の2枚を置き、片方だけを見せる。テーマを替えたとき、周りの色と同じ1フレームで替わる。
 * 箱より少し広い図は、`MIN_SCALE` まで縮めて収める。それより広い図は、箱の中で横に動かす。縮めすぎると、字が読めなくなるため(表と同じ)。
 *
 * @param props `drawing` は、描いた図。描けなければ null、待つ間は undefined。`source` は図の文で、読み上げに伝える。`waiting` は、待ちの文を出すか。`fallback` は、描けなかったときに出す元の文字。`boxRef` は、幅を測る箱の ref。
 */
export function DiagramView({
  drawing,
  source,
  waiting,
  fallback,
  boxRef,
}: {
  drawing: DiagramDrawing | null | undefined;
  source: string;
  waiting: boolean;
  fallback: ReactNode;
  boxRef?: Ref<HTMLDivElement>;
}) {
  if (drawing === null) return fallback;
  return (
    <div ref={boxRef} className="not-prose my-[1em]">
      {drawing === undefined ? (
        // 図の高さは、描くまで分からない。よくある図の高さに近い空きを取り、描けたときの動きを小さくする。
        <div className="grid h-48 place-items-center text-[13px] text-muted-foreground">
          {waiting && "図を描いています"}
        </div>
      ) : (
        <>
          {/* 端の影は、あふれている間(`role` が付く)だけ描く。いつも描くと、端に薄い線が漏れて見える。 */}
          <div
            ref={watchDiagramOverflow}
            className="overflow-x-auto outline-none [&[role=region]]:scroll-shadow-x focus-visible:rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {(["light", "dark"] as const).map((theme) => (
              <img
                key={theme}
                src={svgUrl(drawing[theme])}
                alt="図"
                width={drawing.width}
                height={drawing.height}
                style={{
                  maxWidth: `max(100%, ${Math.ceil(drawing.width * MIN_SCALE)}px)`,
                }}
                className={cn(
                  "mx-auto h-auto",
                  theme === "light" ? "dark:hidden" : "hidden dark:block",
                )}
              />
            ))}
          </div>
          {/* 図の中の文字は、画像なので読み上げられない。元の文を、読み上げにだけ伝える。 */}
          <pre className="sr-only">{source}</pre>
        </>
      )}
    </div>
  );
}
