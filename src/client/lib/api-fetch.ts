import { accessKeyStore } from "@/client/lib/access-key";
import { signInState } from "@/client/lib/sign-in-state";

// この画面が、変える要求を送り始めたか、送り終えた回数。
let changes = 0;

/**
 * この画面が、変える要求(読むだけでない要求)を送り始めたか、送り終えた回数。
 *
 * 2つの時点で同じなら、その間に、この画面は何も変えていない。前に読めた内容を、使ってよいかの判断に使う(`createKeptScreens`)。
 * ほかの画面、CLI、ファクトリーによる変化は、数えない。
 */
export function apiChanges(): number {
  return changes;
}

type Send = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/**
 * API への要求にアクセスキーを添える、`fetch` と同じ形の関数を作る。
 *
 * サーバーが 401 で断ったら、鍵を捨てて、サインインしていないと知らせ、約束を解決しないままにする。
 * 画面は丸ごとサインインの画面に替わるので、呼んだ側に失敗を返すと、替わる前に、失敗の表示が一瞬出るためである。
 * 待つ間に、ほかのタブが新しい鍵を残していれば、その鍵で送り直す。401 の要求は、サーバーが何もしていない。
 *
 * @param deps.send 要求を送る関数。
 * @param deps.keys 鍵の置き場。
 * @param deps.signedOut サインインしていないと分かったときに呼ぶ関数。
 */
export function createApiFetch(deps: {
  readonly send: Send;
  readonly keys: Pick<typeof accessKeyStore, "read" | "forget">;
  readonly signedOut: () => void;
}): Send {
  const apiFetch: Send = async (input, init) => {
    const sent = deps.keys.read();
    const headers = new Headers(init?.headers);
    if (sent !== null) headers.set("Authorization", `Bearer ${sent}`);
    const changing = (init?.method ?? "GET") !== "GET";
    if (changing) changes += 1;
    let response: Response;
    try {
      response = await deps.send(input, { ...init, headers });
    } finally {
      // 届かなくても数える。答えだけが届かず、サーバーは変えていることがある。
      if (changing) changes += 1;
    }
    if (response.status !== 401) return response;
    const current = deps.keys.read();
    if (current !== null && current !== sent) return apiFetch(input, init);
    if (sent !== null) deps.keys.forget(sent);
    deps.signedOut();
    return new Promise<never>(() => {});
  };
  return apiFetch;
}

/** 画面が API を呼ぶときの `fetch`。 */
export const apiFetch = createApiFetch({
  send: (input, init) => fetch(input, init),
  keys: accessKeyStore,
  signedOut: () => signInState.set("signed-out"),
});
