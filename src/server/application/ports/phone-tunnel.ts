/** デバイスの入口の相手。`host` は Tailscale がこの Mac に付けた名前、`login` は持ち主のログイン名。 */
export type PhoneTunnelOwner = {
  readonly host: string;
  readonly login: string;
};

/**
 * この Mac と、デバイスをつなぐ Tailscale の様子。
 *
 * - `missing`: Tailscale が入っていない
 * - `not_running`: 入っているが、サービスが答えない
 * - `signed_out`: 動いているが、ログインしていないか、つながりを切っている。ログインの期限が切れたときも同じである
 * - `no_owner`: ログインしているが、持ち主が分からない(タグを付けた端末)
 * - `no_https`: HTTPS の証明書を使えない設定である
 * - `not_served`: 使えるが、まだデバイスの入口につながっていない
 * - `public`: 入口が、インターネットに公開されている(Funnel)。デバイスは登録させない
 * - `shared`: 同じ名前とポートに、ほかのものも載っている。デバイスは登録させない
 * - `ready`: 持ち主の端末だけがつながる
 */
export type PhoneTunnelState =
  | {
      readonly kind:
        | "missing"
        | "not_running"
        | "signed_out"
        | "no_owner"
        | "no_https"
        | "public"
        | "shared";
    }
  | ({ readonly kind: "not_served" | "ready" } & PhoneTunnelOwner);

/** デバイスをつなぐ Tailscale の様子を読む。設定は変えない。 */
export interface PhoneTunnel {
  /** 今の様子を読む。投げない。 */
  read(): Promise<PhoneTunnelState>;
}
