import { useCommandState } from "cmdk";
import { BookOpenIcon } from "lucide-react";

import { CommandGroup, CommandItem } from "@/client/components/ui/command";
import { docValue } from "@/client/lib/palette-search";

/** ⌘K に出すドキュメントのページか見出し。パレットは機能を import できないので、受け取る形を自前で持つ。 */
export type PaletteDoc = {
  readonly slug: string;
  /** ページの題。 */
  readonly page: string;
  /** 当たった見出し。ページそのものなら undefined。 */
  readonly heading: { readonly id: string; readonly text: string } | undefined;
};

/** 打った文を受け取って、当たるページと見出しを返す関数。 */
export type PaletteDocSearch = (query: string) => readonly PaletteDoc[];

/**
 * 打った文に当たる、ドキュメントのページと見出し。打っていないときは、何も出さない。
 *
 * 見出しの行には、どのページのものかを、控えめな色で添える。
 */
export function PaletteDocList({
  search,
  onSelect,
}: {
  search: PaletteDocSearch;
  onSelect: (doc: PaletteDoc) => void;
}) {
  const docs = search(useCommandState((state) => state.search));
  if (docs.length === 0) return null;
  return (
    <CommandGroup heading="ドキュメント">
      {docs.map((doc) => {
        const value = docValue(doc.slug, doc.heading?.id);
        return (
          <CommandItem key={value} value={value} onSelect={() => onSelect(doc)}>
            <BookOpenIcon />
            <span className="min-w-0 flex-1 truncate">
              {doc.heading?.text ?? doc.page}
            </span>
            {doc.heading !== undefined && (
              <span className="shrink-0 text-xs text-muted-foreground">
                {doc.page}
              </span>
            )}
          </CommandItem>
        );
      })}
    </CommandGroup>
  );
}
