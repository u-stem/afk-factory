/** 登録したデバイスへ流している途中の答え。外したデバイスの分を、途中で切るために使う。 */
export type PhoneStreams = {
  /**
   * 答えの流れを、デバイスに結ぶ。
   *
   * @param id デバイスの ID。
   * @param response API の答え。
   * @returns 同じ中身の答え。本文がなければ、渡したものをそのまま返す。
   */
  follow(id: string, response: Response): Response;
  /**
   * 1台の、流れている答えをすべて切る。後ろの処理も止まる。
   *
   * @param id デバイスの ID。
   */
  cut(id: string): void;
};

/**
 * デバイスごとの答えの流れを切る口を作る。
 *
 * 流れ始めた答えには、鍵の確かめが掛からない。登録を外しても、アシスタントの答えのように長く続くものは流れ続けるため、これで切る。
 *
 * @returns 流れを結ぶ口と、切る口。サーバーに1つだけ作る。
 */
export function createPhoneStreams(): PhoneStreams {
  const cuts = new Map<string, AbortController>();
  return {
    follow(id, response) {
      if (response.body === null) return response;
      const cut = cuts.get(id) ?? new AbortController();
      cuts.set(id, cut);
      const body = response.body.pipeThrough(new TransformStream(), {
        signal: cut.signal,
      });
      return new Response(body, response);
    },
    cut(id) {
      cuts.get(id)?.abort();
      cuts.delete(id);
    },
  };
}
