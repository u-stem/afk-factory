import type { AuditProposalLinkStore } from "@/server/application/ports/audit-proposal-link-store";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import { needsPatternJudgement } from "@/server/domain/pattern-routing";
import type { Result } from "@/server/domain/validation";
import type {
  InitialWorkItemStatus,
  NewWorkItem,
  WorkItemSource,
} from "@/server/domain/work-item";
import type { WorkItemImageContent } from "@/server/domain/work-item-image";

type AddWorkItemInput = {
  readonly title: string;
  readonly kind: string;
  readonly description: string;
  /** null なら未定。 */
  readonly productId: string | null;
  /** 選んだリポジトリの正式な表記。null なら選んでいない。 */
  readonly repository: string | null;
  /** 原因のタスクの ID。省くか null なら、結ばない。種別が不具合のときだけ結べる。 */
  readonly causedBy?: string | null | undefined;
  /** パターン。null なら、種別の既定のパターンを選んだことにする。省くと、誰も選んでいないことになり、着手の前にファクトリーが選ぶ(`needsPatternJudgement`)。選べるのは、種別が選べるパターンだけ。 */
  readonly pattern?: string | null | undefined;
  /** 開始日時。省くか null なら、待たない。この時刻が来るまで着手しない。 */
  readonly startAfter?: Date | null | undefined;
  /** 「録画を残す」の入切。省くと、切。種別やリポジトリの設定によらず受ける。 */
  readonly recording?: boolean | undefined;
  /** 初期設定で、Docker を使う設定を書くか。省くと、使わない。真にできるのは、初期設定だけ。 */
  readonly docker?: boolean | undefined;
  /**
   * 足すタスクを結ぶ、提案の番号。省くと結ばない。案がなければ、足さずに断る。
   * 案の詳細の「タスクにする」が開くダイアログから足すときだけ、画面が渡す。MCP の入口は渡せない。
   */
  readonly auditProposal?: number | undefined;
  /** 付ける画像。並びは、付ける順。省くと付けない。決まりに合うと確かめたもの(`readWorkItemImages`)だけを渡す。 */
  readonly images?: readonly WorkItemImageContent[] | undefined;
};

/**
 * 追加する入口と、作った直後の状態。入口が決めて渡す。リクエストの本文からは受け取らない。
 *
 * `status` を省くと着手待ちにする。
 */
type AddWorkItemEntry = {
  readonly source: WorkItemSource;
  readonly status?: InitialWorkItemStatus;
};

export type AddWorkItem = (
  input: AddWorkItemInput,
  entry: AddWorkItemEntry,
) => Result<{ readonly id: string }>;

/**
 * タスクを追加するユースケースを作る。
 *
 * 返す関数は、値の形（文字列か、配列か）を呼び出し側が検査済みであるとする。
 * ここで検査するのは、値が決まりに合うかどうかと、入口がパターンを選べるか(MCP の入口は選べない)だけである。
 *
 * 提案の番号(`auditProposal`)を渡されたときは、タスクと案との結びを、1つのトランザクションで書く。案の扱いは変えない。
 * 案がなければ、何も書かず、`auditProposal` の `invalid_value` で断る。
 *
 * 画像(`images`)も、タスクと同じトランザクションで書く。画像の欠けたタスクを残さないため。
 *
 * 足したタスクが、パターンの判断を待つなら、`onJudgementWaiting` を呼ぶ。
 *
 * @param deps 保存先、プロダクトの保存先、時刻と ID の ports。プロダクトの保存先は、送られたプロダクトが生きているかと、リポジトリがそのプロダクトにあるかを確かめるのに使う。保存先は、原因のタスクを引くのにも使う。`links` は、案との結びを書く保存先。
 * @returns 値が決まりに合えば、入口と状態を付けて保存し、ID を返す。合わなければ理由をすべて返す関数。
 */
export function createAddWorkItem(deps: {
  readonly repository: WorkItemRepository;
  readonly products: Pick<ProductRepository, "findById">;
  readonly links: Pick<AuditProposalLinkStore, "addLinkedWorkItem">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** 足したタスクが、パターンの判断を待つときに呼ぶ。判断を急がせる。省くと、呼ばない。 */
  readonly onJudgementWaiting?: () => void;
}): AddWorkItem {
  const assembler = createWorkItemAssembler(deps);
  const added = (item: NewWorkItem) => {
    if (needsPatternJudgement(item)) deps.onJudgementWaiting?.();
    return { ok: true, value: { id: item.id } } as const;
  };
  return (input, entry) => {
    // MCP の入口は、パターンを選べない(docs/development/entries.md)。入口が入力に載せなくても、ここでも断る。
    // 「設計から始める」「要件から始める」を選ぶと、設計や要件の費用と時間がかかるので、エージェントが自分で決められないようにするため。
    if (entry.source === "mcp" && input.pattern !== undefined) {
      return { ok: false, errors: [{ field: "pattern", code: "locked" }] };
    }
    // 提案との結びも、MCP の入口は持てない。人が案の詳細から足す操作なので、エージェントが自分で結べないようにする。
    if (entry.source === "mcp" && input.auditProposal !== undefined) {
      return {
        ok: false,
        errors: [{ field: "auditProposal", code: "locked" }],
      };
    }
    // 決まりに合うと分かってから、ID を使う。合わない入力で ID を使い切らないため。
    // bun:sqlite は同期で、このユースケースも同期で走る。確かめてから書くまでに、プロダクトは消されない。
    const fields = assembler.validate(input);
    if (!fields.ok) return fields;

    // 保留で作るのは、作ってから保留にする間に、自動の着手が始めないようにするため。
    const item = assembler.assemble(fields.value, {
      source: entry.source,
      status: entry.status ?? "todo",
    });
    const images = (input.images ?? []).map((image) => ({
      ...image,
      id: deps.idGenerator.generate(),
      createdAt: item.createdAt,
    }));
    if (input.auditProposal === undefined) {
      deps.repository.add(item, images);
      return added(item);
    }
    // 案があるかの確かめと、タスクと結びの書き込みは、保存先が1つのトランザクションで行う。確かめてから書くまでに、案は消えない(案は消さない)。
    const linked = deps.links.addLinkedWorkItem({
      item,
      images,
      proposalNumber: input.auditProposal,
    });
    return linked
      ? added(item)
      : {
          ok: false,
          errors: [{ field: "auditProposal", code: "invalid_value" }],
        };
  };
}
