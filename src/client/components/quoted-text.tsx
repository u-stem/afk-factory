import { useLayoutEffect, useRef, useState } from "react";

import {
  graphemeCount,
  longestFit,
  type QuotedMessage,
  quotedText,
  shortenedQuotedText,
} from "@/client/lib/quoted-message";

/**
 * 名前を括弧に入れた文(「…」を追加しました)を、1行に収めて出す。トーストと、タスクの追加の知らせが使う。
 *
 * 括弧の中の名前だけを切り、閉じ括弧と後ろの文は切らない。長い名前でも、何をしたかが読めるようにするため。
 * 切った名前の文は、幅を測って作り、省略記号(…)のすぐ後に閉じ括弧を続ける。
 * CSS の省略(text-overflow)では、切った箱の中で、省略記号の後に1文字分近い隙間が残り、閉じ括弧と離れるため。
 * 箱の幅は、置く側が決めること。中身の長さで決まると、測れない。
 * 描く前(useLayoutEffect)に測るので、全文が一瞬出ることはない。幅が変われば、測り直す。
 * 切るのは見た目だけで、読み上げは全文を伝える。
 */
export function QuotedText({ message }: { message: QuotedMessage }) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(() => quotedText(message));
  useLayoutEffect(() => {
    const box = boxRef.current;
    const measure = measureRef.current;
    if (box === null || measure === null) return;
    const fit = () => {
      const width = box.getBoundingClientRect().width;
      const keep = longestFit(graphemeCount(message.quoted), (count) => {
        measure.textContent = shortenedQuotedText(message, count);
        return measure.getBoundingClientRect().width <= width;
      });
      // 測り終えた写しは空にする。長い写しが、箱のはみ出しとして残らないようにするため。
      measure.textContent = "";
      setShown(shortenedQuotedText(message, keep));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [message]);
  return (
    <span
      ref={boxRef}
      className="relative block overflow-hidden whitespace-nowrap"
    >
      <span className="sr-only">{quotedText(message)}</span>
      <span aria-hidden="true">{shown}</span>
      {/* 幅を測るための写し。見えず、読み上げにも出さない。 */}
      <span
        ref={measureRef}
        aria-hidden="true"
        className="invisible absolute top-0 left-0 w-max"
      />
    </span>
  );
}
