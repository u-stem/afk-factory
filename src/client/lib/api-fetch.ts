import { accessKeyStore } from "@/client/lib/access-key";
import { signInState } from "@/client/lib/sign-in-state";

// この画面が、変える要求を送り始めたか、送り終えた回数。
let changes = 0;

/**
 * この画面が、変える要求(読むだけでない要求)を送り始めたか、送り終えた回数。
 *
 * 2つの時点で同じなら、その間に、この画面は何も変えていない。前に読めた内容を、使ってよいかの判断に使う(`createKeptScreens`)。
 * 数えないのは、次の2つである。
 * - ほかの画面、CLI、ファクトリーによる変化
 * - 通知の送り先のように、デバイスが自分から送る要求(`uncountedApiFetch`)。タスクと提案の内容は、変わらないため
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
 * @param deps.changing 変える要求を送り始めたときと、送り終えたときに呼ぶ関数。
 */
export function createApiFetch(deps: {
  readonly send: Send;
  readonly keys: Pick<typeof accessKeyStore, "read" | "forget">;
  readonly signedOut: () => void;
  readonly changing: () => void;
}): Send {
  const apiFetch: Send = async (input, init) => {
    const sent = deps.keys.read();
    const headers = new Headers(init?.headers);
    if (sent !== null) headers.set("Authorization", `Bearer ${sent}`);
    const isChange = (init?.method ?? "GET") !== "GET";
    if (isChange) deps.changing();
    let response: Response;
    try {
      response = await deps.send(input, { ...init, headers });
    } finally {
      // 届かなくても数える。答えだけが届かず、サーバーは変えていることがある。
      if (isChange) deps.changing();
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

const inBrowser = {
  send: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
  keys: accessKeyStore,
  signedOut: () => signInState.set("signed-out"),
};

/** 画面が API を呼ぶときの `fetch`。 */
export const apiFetch = createApiFetch({
  ...inBrowser,
  changing: () => {
    changes += 1;
  },
});

/** 変えた回数(`apiChanges`)に数えない要求の `fetch`。使う所は `createApiClient` の `uncounted` で選ぶ。 */
export const uncountedApiFetch = createApiFetch({
  ...inBrowser,
  changing: () => undefined,
});
