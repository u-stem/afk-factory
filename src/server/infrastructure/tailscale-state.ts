import { z } from "zod";

import type { PhoneTunnelState } from "@/server/application/ports/phone-tunnel";

// `tailscale status --json` のうち、使う所だけを読む。形は、Tailscale の ipn/ipnstate/ipnstate.go にある。
// ログインしていないときは、`Self` の中身と `User` が空である。
const statusShape = z.object({
  BackendState: z.string(),
  CertDomains: z.array(z.string()).nullish(),
  Self: z
    .object({
      DNSName: z.string().optional(),
      UserID: z.number().optional(),
      Tags: z.array(z.string()).nullish(),
    })
    .nullish(),
  User: z.record(z.string(), z.object({ LoginName: z.string() })).nullish(),
});

const servedShape = z.object({
  Web: z
    .record(
      z.string(),
      z.object({
        Handlers: z
          .record(z.string(), z.object({ Proxy: z.string().optional() }))
          .nullish(),
      }),
    )
    .nullish(),
  AllowFunnel: z.record(z.string(), z.boolean()).nullish(),
});

// `tailscale serve status --json`。形は、ipn/serve.go の `ServeConfig` にある。
// `Foreground` は、端末で動いたままの `tailscale serve` と `tailscale funnel` の分である。
const serveShape = servedShape.extend({
  Foreground: z.record(z.string(), servedShape).nullish(),
});

type Status = z.infer<typeof statusShape>;
type Serve = z.infer<typeof serveShape>;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const configsOf = (serve: Serve) => [
  serve,
  ...Object.values(serve.Foreground ?? {}),
];

// どれか1つでも公開していれば、公開しているとみなす。どの名前の分かは問わない。
function isPublic(serve: Serve): boolean {
  return configsOf(serve).some((config) =>
    Object.values(config.AllowFunnel ?? {}).includes(true),
  );
}

// この端末の持ち主のログイン名。タグを付けた端末は、人のものではないので、持ち主がいない。
function loginOf({ Self, User }: Status): string | undefined {
  if (Self?.UserID === undefined || (Self.Tags ?? []).length > 0) {
    return undefined;
  }
  return User?.[String(Self.UserID)]?.LoginName;
}

// 証明書を使える、この Mac の名前。`DNSName` は終わりに点が付くが、証明書の名前には付かない。
function certifiedHostOf({ Self, CertDomains }: Status): string | undefined {
  const host = Self?.DNSName?.replace(/\.$/, "");
  return (CertDomains ?? []).find((name) => name === host);
}

// 同じ名前とポートに載るものは、パスが違っても、ブラウザから見て同じオリジンである。
// そこのページは、デバイスの画面が残した鍵を読めるので、ほかのものが1つでもあれば、つながったとはみなさない。
// 空いている場所だけに載せるので、利用者が別の用途で使っている入口を、上書きもしない。
function servedAs(serve: Serve, host: string, socketPath: string) {
  const handlers = configsOf(serve).flatMap((config) =>
    Object.entries(config.Web?.[`${host}:443`]?.Handlers ?? {}),
  );
  if (handlers.length === 0) return "not_served";
  const alone = handlers.every(
    ([path, { Proxy }]) => path === "/" && Proxy === `unix:${socketPath}`,
  );
  return alone ? "ready" : "shared";
}

/**
 * Tailscale が答えた JSON から、デバイスをつなげる様子かを決める。
 *
 * 読めない答えは、サービスが動いていないものとして扱う。動いていないと、標準出力には何も出ないためである。
 *
 * @param statusText `tailscale status --json` の出力。
 * @param serveText `tailscale serve status --json` の出力。
 * @param socketPath デバイスの入口のソケットの絶対パス。
 */
export function tailscaleState(
  statusText: string,
  serveText: string,
  socketPath: string,
): PhoneTunnelState {
  const status = statusShape.safeParse(parseJson(statusText));
  if (!status.success) return { kind: "not_running" };
  if (status.data.BackendState !== "Running") return { kind: "signed_out" };
  const serve = serveShape.safeParse(parseJson(serveText));
  if (!serve.success) return { kind: "not_running" };
  // 公開は、ほかの設定が足りないときも、先に伝える。
  if (isPublic(serve.data)) return { kind: "public" };
  const login = loginOf(status.data);
  if (login === undefined) return { kind: "no_owner" };
  const host = certifiedHostOf(status.data);
  if (host === undefined) return { kind: "no_https" };
  const kind = servedAs(serve.data, host, socketPath);
  return kind === "shared" ? { kind } : { kind, host, login };
}
