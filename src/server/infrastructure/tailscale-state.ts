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

// どれか1つでも公開していれば、公開しているとみなす。どの名前の分かは問わない。
function isPublic(serve: Serve): boolean {
  return [serve, ...Object.values(serve.Foreground ?? {})].some((config) =>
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

function servesSocket(serve: Serve, host: string, socketPath: string) {
  const handlers = serve.Web?.[`${host}:443`]?.Handlers;
  return handlers?.["/"]?.Proxy === `unix:${socketPath}`;
}

/**
 * Tailscale が答えた JSON から、スマホをつなげる様子かを決める。
 *
 * 読めない答えは、ログインしていないものとして扱う。分からないまま、つなげるとは答えない。
 *
 * @param statusText `tailscale status --json` の出力。
 * @param serveText `tailscale serve status --json` の出力。
 * @param socketPath スマホの入口のソケットの絶対パス。
 */
export function tailscaleState(
  statusText: string,
  serveText: string,
  socketPath: string,
): PhoneTunnelState {
  const status = statusShape.safeParse(parseJson(statusText));
  const serve = serveShape.safeParse(parseJson(serveText));
  if (!status.success || !serve.success) return { kind: "signed_out" };
  if (status.data.BackendState !== "Running") return { kind: "signed_out" };
  // 公開は、ほかの設定が足りないときも、先に伝える。
  if (isPublic(serve.data)) return { kind: "public" };
  const login = loginOf(status.data);
  if (login === undefined) return { kind: "no_owner" };
  const host = certifiedHostOf(status.data);
  if (host === undefined) return { kind: "no_https" };
  const served = servesSocket(serve.data, host, socketPath);
  return { kind: served ? "ready" : "not_served", host, login };
}
