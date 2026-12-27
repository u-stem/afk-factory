import { splitLocation } from "@/client/features/work-items/lib/finding-list";
import { cn } from "@/client/lib/utils";

/**
 * 1行に収める、ファイルの場所(パスか、`パス:行`)。横に並べる箱(`flex`)の中に置く。
 *
 * 幅が足りなければ、フォルダの側だけを省き、ファイルの名前と行を残す。
 * ファイルの名前だけでも入らないほど狭いときは、名前の終わりを省く。行は、いつも残す。
 * 読み上げは、分けた3つではなく、場所の全体を1つの文字として読む。
 */
export function FileLocation({ location }: { location: string }) {
  const { folder, file, line } = splitLocation(location);
  return (
    <>
      <span className="sr-only">{location}</span>
      {folder !== "" && (
        // 2文字は、頭の1文字と「…」の幅。これより狭いと「…」が消えて、名前とつながって読める。
        <span aria-hidden="true" className="min-w-[2ch] truncate">
          {folder}
        </span>
      )}
      {/* 縮まない箱にして、フォルダだけを縮ませる。縮む割合の差で分けると、端数の分だけ名前も縮み、名前に「…」が付く。 */}
      <span
        aria-hidden="true"
        className={cn(
          "flex shrink-0",
          folder === "" ? "max-w-full" : "max-w-[calc(100%-2ch)]",
        )}
      >
        <span className="truncate">{file}</span>
        <span className="shrink-0">{line}</span>
      </span>
    </>
  );
}
