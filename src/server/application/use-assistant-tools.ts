import type { AssistantSessions } from "@/server/application/assistant-sessions";
import {
  type AssistantRun,
  type AssistantWorkItem,
  workItemParts,
} from "@/server/application/assistant-status";
import type { DocumentLibrary } from "@/server/application/ports/document-library";
import {
  DOC_LIMITS,
  type DocHit,
  searchDocSections,
} from "@/server/domain/doc-sections";
import { fenceUntrusted, truncateText } from "@/server/domain/untrusted-text";

/** 道具が答えを返せなかった理由。 */
export type AssistantToolFailure =
  "unknown_session" | "call_limit" | "not_found";

/** 道具の答え。 */
export type AssistantToolAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: AssistantToolFailure };

/**
 * AFK アシスタントが引ける、読むだけの3つの道具。
 *
 * 返すのは、`docs/reference/` と `docs/factory/` の節と、作業項目だけである。パスは受けず、節は、あるものの名前との一致だけで選ぶ。
 */
export type UseAssistantTools = {
  /** 接続の値が、開いている質問のものか。回数には数えない。 */
  isOpen(token: string): boolean;
  /** 語をすべて含む節を探す。 */
  searchDocs(
    token: string,
    query: string,
  ): Promise<AssistantToolAnswer<readonly DocHit[]>>;
  /** 節を1つ読む。`truncated` は、長いので後ろを省いたか。 */
  readDoc(
    token: string,
    id: string,
  ): Promise<
    AssistantToolAnswer<{
      readonly heading: string;
      readonly body: string;
      readonly truncated: boolean;
    }>
  >;
  /** 番号の作業項目の詳細を、区切りで囲んだ文で返す。 */
  readWorkItem(token: string, number: number): AssistantToolAnswer<string>;
};

/** 項目の詳細を読む口。状況を集める側と、道具が使う。 */
export type AssistantWorkItems = {
  /** 番号の項目の ID。削除した項目は引かない。 */
  readonly findIdByNumber: (number: number) => string | undefined;
  readonly getWorkItem: (id: string) => AssistantWorkItem | undefined;
  /** 項目の実行。新しい順。 */
  readonly listRuns: (id: string) => readonly AssistantRun[];
};

/**
 * AFK アシスタントの道具のユースケースを作る。
 *
 * どの道具も、先に接続の値を確かめて、回数を数える。
 *
 * @param deps 接続の値、文書、作業項目と、区切りの値を作る関数。
 */
export function createUseAssistantTools(deps: {
  readonly sessions: Pick<AssistantSessions, "isOpen" | "use">;
  readonly library: Pick<DocumentLibrary, "sections">;
  readonly workItems: AssistantWorkItems;
  readonly nextNonce: () => string;
}): UseAssistantTools {
  return {
    isOpen: (token) => deps.sessions.isOpen(token),
    async searchDocs(token, query) {
      const use = deps.sessions.use(token);
      if (!use.ok) return { ok: false, failure: use.reason };
      return {
        ok: true,
        value: searchDocSections(await deps.library.sections(), query),
      };
    },
    async readDoc(token, id) {
      const use = deps.sessions.use(token);
      if (!use.ok) return { ok: false, failure: use.reason };
      const sections = await deps.library.sections();
      const section = sections.find((candidate) => candidate.id === id);
      if (section === undefined) return { ok: false, failure: "not_found" };
      const { text, truncated } = truncateText(
        section.body,
        DOC_LIMITS.body,
        "start",
      );
      return {
        ok: true,
        value: { heading: section.trail.join(" > "), body: text, truncated },
      };
    },
    readWorkItem(token, number) {
      const use = deps.sessions.use(token);
      if (!use.ok) return { ok: false, failure: use.reason };
      const id = deps.workItems.findIdByNumber(number);
      const item =
        id === undefined ? undefined : deps.workItems.getWorkItem(id);
      if (id === undefined || item === undefined) {
        return { ok: false, failure: "not_found" };
      }
      const parts = workItemParts(item, deps.workItems.listRuns(id));
      return { ok: true, value: fenceUntrusted(parts, deps.nextNonce).text };
    },
  };
}
