/** 読み直すプロダクトの1つ。 */
export type RefreshTarget = {
  readonly id: string;
  /** リポジトリの並び。前に読み直したときと違えば、もう1回読み直す。空なら、リポジトリがないので読まない。 */
  readonly version: string;
};

/**
 * プロダクトの設定のファイルを、1つずつ読み直す列を作る。
 *
 * 読み直しは GitHub に問い合わせるので、同時には増やさない。
 * 読み直しの途中で、プロダクトかリポジトリが増えたら、終わった後にその分を読み直す。途中の読み直しは、始めたときの並びだけを回るため。
 * 人が頼んだ読み直しは、待っているほかのプロダクトより先に行う。
 *
 * @param deps.read 1つのプロダクトを読み直す関数。失敗は、呼ぶ側が中で扱う。投げても、次へ進む。
 * @param deps.onBusyChange 読んでいるか、人が頼んで待っているプロダクトの ID が変わったときに呼ぶ。
 * @returns 読み直すプロダクトの並びを渡す `sync` と、1つのプロダクトをもう1回読み直す `again`。
 *   `sync` に空の並びを渡すと、読んでいるものだけを終えて止まる。
 *   `again` は、読み終えたら解決する。もう読んでいるか、頼んであれば、それを待つ。
 */
export function createRefreshQueue(deps: {
  readonly read: (id: string) => Promise<void>;
  readonly onBusyChange: (busy: ReadonlySet<string>) => void;
}): {
  readonly sync: (targets: readonly RefreshTarget[]) => void;
  readonly again: (id: string) => Promise<void>;
} {
  let targets: readonly RefreshTarget[] = [];
  let reading: { readonly id: string; readonly done: Promise<void> } | null =
    null;
  // 最後に読み直しを始めたときの、リポジトリの並び。
  const started = new Map<string, string>();
  const requested = new Map<string, PromiseWithResolvers<void>>();

  const next = (): string | undefined =>
    requested.keys().next().value ??
    targets.find(
      ({ id, version }) => version !== "" && started.get(id) !== version,
    )?.id;
  const report = () =>
    deps.onBusyChange(
      new Set([...(reading === null ? [] : [reading.id]), ...requested.keys()]),
    );

  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    for (let id = next(); id !== undefined; id = next()) {
      const request = requested.get(id);
      requested.delete(id);
      const version = targets.find((target) => target.id === id)?.version;
      if (version !== undefined) started.set(id, version);
      reading = { id, done: deps.read(id).catch(() => undefined) };
      report();
      await reading.done;
      reading = null;
      report();
      request?.resolve();
    }
    running = false;
  };

  return {
    sync: (latest) => {
      targets = latest;
      // 並びが変わったら、前の記録を忘れる。外して足し直したときに、前と同じ並びに戻っても、読み直すため。
      for (const { id, version } of latest) {
        if (started.get(id) !== version) started.delete(id);
      }
      void run();
    },
    again: (id) => {
      if (reading?.id === id) return reading.done;
      const request = requested.get(id) ?? Promise.withResolvers<void>();
      requested.set(id, request);
      report();
      void run();
      return request.promise;
    },
  };
}
