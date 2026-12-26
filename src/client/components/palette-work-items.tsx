import type { LinkOptions } from "@tanstack/react-router";
import { useCommandState } from "cmdk";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import {
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/client/components/ui/command";
import {
  isWorkItemValue,
  type PaletteAnswer,
  paletteSearchView,
  workItemValue,
} from "@/client/lib/palette-search";

// 打つたびに読まないよう、手が止まるのを短く待つ。
const SEARCH_DELAY_MS = 150;

/** ⌘K に出す作業項目。パレットは機能を import できないので、受け取る形を自前で持つ。 */
export type PaletteWorkItem = {
  readonly id: string;
  readonly title: string;
  /** 画面に出す形の番号。例: `AFK-12`。 */
  readonly number: string;
  /** 状態のアイコンと、読み上げに届ける状態の名前。 */
  readonly icon: ReactNode;
  /** 選んだときの行き先。 */
  readonly target: LinkOptions;
};

/** 打った文と中断の合図を受け取って作業項目を読み、今の文を受け取って当たる項目を返す関数を返す。 */
export type PaletteWorkItemSearch = (
  query: string,
  signal: AbortSignal,
) => Promise<(current: string) => readonly PaletteWorkItem[]>;

/**
 * パレットの候補の一覧。渡されたコマンドのグループの下に、打った文に当たる作業項目を足す。
 *
 * 打った文は、cmdk の状態から読む。パレットと一緒に外れるので、閉じると、検索の途中の要求も答えも捨てる。
 * 検索の答えを待つ間は、「見つかりません」を出さない。結果より先に、一瞬出ないようにするため。
 */
export function PaletteWorkItemList({
  search,
  onSelect,
  children,
}: {
  search: PaletteWorkItemSearch;
  onSelect: (item: PaletteWorkItem) => void;
  children: ReactNode;
}) {
  const query = useCommandState((state) => state.search).trim();
  const list = useRef<HTMLDivElement>(null);
  const [answer, setAnswer] = useState<PaletteAnswer<PaletteWorkItem>>();
  // 文を消したら、前の答えは捨てる。打ち直したときに、前の失敗の文が出ないようにするため。
  if (query === "" && answer !== undefined) setAnswer(undefined);

  const read = useEffectEvent((text: string, signal: AbortSignal) =>
    search(text, signal),
  );

  useEffect(() => {
    if (query === "") return;
    const controller = new AbortController();
    const settle = (next: PaletteAnswer<PaletteWorkItem>) => {
      // 次の文を打った後に届いた答えは、捨てる。
      if (!controller.signal.aborted) setAnswer(next);
    };
    const timer = setTimeout(() => {
      read(query, controller.signal).then(
        (match) => settle({ query, match }),
        () => settle({ query, match: null }),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  // cmdk は、打ったときにだけ先頭を選び直す。後から届いた答えで行が入れ替わると、選択が先頭でない行に残るか、消える。
  // 選んでいるのが作業項目か、何も選ばれていないときは、先頭を選び直す(cmdk の Home と同じ)。
  useEffect(() => {
    if (answer === undefined) return;
    const frame = requestAnimationFrame(() => {
      const selected = list.current?.querySelector(
        '[cmdk-item][aria-selected="true"]',
      );
      const value = selected?.getAttribute("data-value");
      if (value === undefined || value === null || isWorkItemValue(value)) {
        list.current?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Home", bubbles: true }),
        );
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [answer]);

  const { items, pending, failed } = paletteSearchView(query, answer);

  return (
    <CommandList ref={list}>
      {!pending && !failed && <CommandEmpty>見つかりません</CommandEmpty>}
      {children}
      {(failed || items.length > 0) && (
        <CommandGroup heading="作業項目" forceMount={failed}>
          {failed && (
            <p role="status" className="px-2 py-3 text-muted-foreground">
              作業項目を検索できませんでした
            </p>
          )}
          {items.map((item) => (
            <CommandItem
              key={item.id}
              value={workItemValue(item.id)}
              onSelect={() => onSelect(item)}
            >
              {item.icon}
              <span className="min-w-0 flex-1 truncate">{item.title}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {item.number}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </CommandList>
  );
}
