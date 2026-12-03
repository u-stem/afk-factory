/** 着手できない理由。今は、リポジトリの `.afk-factory/config.json` がないか、読めないことだけ。 */
type StartBlockReason = "missing_config";

/** 着手できない印。`sha` は、調べたときの既定のブランチの SHA。 */
type StartBlock = {
  readonly reason: StartBlockReason;
  readonly sha: string;
};

/**
 * 着手できない作業項目の印を、メモリに持つ。
 *
 * 着手のユースケースが付け外しし、ファクトリーの状態のユースケースが読む。
 * サーバーを起こし直すと消える。次の着手で調べ直すので、持ち越さなくてよい。
 */
export type StartBlocks = {
  /** 作業項目の印を返す。なければ undefined。 */
  get(workItemId: string): StartBlock | undefined;
  /** 作業項目に印を付ける。前の印は置き換える。 */
  set(workItemId: string, block: StartBlock): void;
  delete(workItemId: string): void;
  /** 印のある作業項目と理由を、最初に印を付けた順に返す。 */
  list(): readonly {
    readonly workItemId: string;
    readonly reason: StartBlockReason;
  }[];
};

/**
 * 空の、着手できない印の置き場を作る。
 *
 * @returns 着手とファクトリーの状態のユースケースに、同じものを渡す置き場。
 */
export function createStartBlocks(): StartBlocks {
  const blocks = new Map<string, StartBlock>();
  return {
    get: (workItemId) => blocks.get(workItemId),
    set: (workItemId, block) => {
      blocks.set(workItemId, block);
    },
    delete: (workItemId) => {
      blocks.delete(workItemId);
    },
    list: () =>
      [...blocks].map(([workItemId, { reason }]) => ({ workItemId, reason })),
  };
}
