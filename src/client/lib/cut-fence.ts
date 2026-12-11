// 行頭の囲みの印。字下げは、箇条書きの中の囲みコードのために、深さを問わず許す。
const FENCE_MARK = /^(`{3,}|~{3,})/;

type Fence = {
  /** 印そのもの(``` や ~~~)。長さも、閉じる側の条件に使う。 */
  readonly mark: string;
  readonly backtick: boolean;
  /** 印のあとに文字がない。閉じる側になれるのは、この形だけである。 */
  readonly plain: boolean;
};

// 行を、囲みの印として読む。印でなければ null。
function parseFence(line: string): Fence | null {
  const trimmed = line.trimStart();
  const mark = FENCE_MARK.exec(trimmed)?.[0];
  if (mark === undefined) return null;
  const rest = trimmed.slice(mark.length);
  const backtick = mark.startsWith("`");
  // バッククォートの囲みは、情報の文字列にバッククォートを含められない。`` ```x``` `` は、文中のコードである。
  if (backtick && rest.includes("`")) return null;
  return { mark, backtick, plain: rest.trim() === "" };
}

// 開いている囲みを、この印が閉じるか。同じ種類で、同じ長さ以上で、あとに文字がない印だけが閉じる。
function closes(open: Fence, fence: Fence): boolean {
  return (
    fence.plain &&
    fence.backtick === open.backtick &&
    fence.mark.length >= open.mark.length
  );
}

// 印の並びを読み終えたとき、囲みが開いたままか。`initial` は、読み始めに開いている囲み。
function endsOpen(fences: readonly Fence[], initial: Fence | null): boolean {
  let open = initial;
  for (const fence of fences) {
    if (open === null) {
      open = fence;
    } else if (closes(open, fence)) {
      open = null;
    }
  }
  return open !== null;
}

/**
 * 前を省いた Markdown の文で、欠けた頭が囲みコードの途中だったときに、囲みの開きの印を先頭に足す。
 *
 * 前を省くと、囲みコードの途中から文が始まることがある。そのまま描くと、後ろの閉じの印が開きの印になり、
 * 以降のコードと地の文が逆転する。
 * 文の頭で囲みが開いていたと仮定して、読み終えたとき囲みが閉じるなら、頭が囲みの途中だったと判断する。
 * 足す印は、閉じの印の候補のうち、仮定すると読み終えて閉じるもので、いちばん先のものと同じ種類と長さにする。
 * 印の数ではなく種類と長さで見るので、`~~~` の囲みの中の ``` の行や、長い印の囲みも誤らない。
 * 頭が囲みの途中だったかは、省かれた部分が残っていないので、文からは確かめきれない。
 * 仮定しても閉じない文(言語つきの開きの印で終わる文など)には、足さない。そのまま描けば、末尾までがコードになる。
 *
 * @param text 前を省いた Markdown の文。
 * @returns 頭が囲みの途中と判断したら、開きの印を行として先頭に足した文。そうでなければ、そのままの文。
 */
export function reopenCutFence(text: string): string {
  const fences = text.split("\n").flatMap((line) => {
    const fence = parseFence(line);
    return fence === null ? [] : [fence];
  });
  if (!endsOpen(fences, null)) return text;
  const opener = fences.find(
    (fence) => fence.plain && !endsOpen(fences, fence),
  );
  return opener === undefined ? text : `${opener.mark}\n${text}`;
}
