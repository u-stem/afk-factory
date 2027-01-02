import type { AgentEffort, AgentModelAlias } from "@/server/domain/agent-model";
import type { AgentApiCall } from "@/server/domain/agent-telemetry";
import type { CodexModel } from "@/server/domain/codex-model";
import type {
  ExpectedInit,
  InstructionAudience,
} from "@/server/domain/extension";
import type { RunPlace } from "@/server/domain/run-place";
import type { UsageWindow } from "@/server/domain/usage-window";
import type { LaunchLabel } from "@/server/domain/work-log";

/** エージェントが最後に知らせた、利用の上限の状態。 */
export type RateLimitInfo = {
  /** 利用の状態。claude 2.1.335 で `allowed`、`allowed_warning`、`rejected` を確かめた。2.1.340 で確かめたのは `allowed` だけ。 */
  readonly status: string;
  /** 上限が解ける時刻。知らされていなければ null。 */
  readonly resetsAt: Date | null;
  /** この知らせの元になった枠の名前。知らされていなければ null。 */
  readonly limitType: string | null;
  /**
   * エージェントがこの知らせを受け取った時刻。claude では、出力の行を読んだときの、サーバーの時計の時刻である。
   * codex では、codex がセッションの記録に書いた時刻である。続けた起動が、前の起動の古い知らせを読むことがあるため。
   * 複数の実行が同時に知らせても、古い知らせが新しい知らせを置き換えないために、記録が比べる(`FactoryStatus.recordRateLimit`)。
   */
  readonly observedAt: Date;
  /** 知らされた利用の枠。形が違う枠は含めない。アカウントのプランによって、枠の組み合わせが違い、1つの知らせがすべての枠を載せるとは限らない。 */
  readonly windows: readonly UsageWindow[];
};

/** 起動時の `system/init` が知らせた、起動の事実。 */
type AgentInit = {
  /** 起動したセッションの ID。 */
  readonly sessionId: string;
  /** 起動した claude の版(`claude_code_version`)。知らされていないか、版の形でなければ null。 */
  readonly claudeCodeVersion: string | null;
  /** 動くモデルの名前(`model`)。別名を渡した起動は、完全な名前になる。知らされていないか、名前の形でなければ null。 */
  readonly model: string | null;
};

/**
 * エージェントが、モデルを呼んだ記録(OpenTelemetry のログ)を送る先。
 *
 * 記録は、読むための内訳である。送り先がなくても、起動は同じに進む。
 */
export type AgentTelemetryTarget = {
  /** ログを POST する URL。そのまま使う。 */
  readonly endpoint: string;
  /** 送るときに `Authorization: Bearer` で渡す値。起動ごとに違う。 */
  readonly token: string;
};

/** エージェントを1回起動するための値。 */
export type AgentRequest = {
  /** エージェントが作業するフォルダの絶対パス。 */
  readonly cwd: string;
  /**
   * 動かす場所。
   *
   * セッションの記録は、動かした場所にだけ残る。続ける起動には、前と同じ場所を渡す。
   */
  readonly place: RunPlace;
  readonly prompt: string;
  /** 拡張を書いたフォルダ(`<runDir>/ext`)の絶対パス。 */
  readonly extensionDir: string;
  /**
   * 指示の届け先。渡す指示のファイル(`INSTRUCTION_FILES`)を決める。
   *
   * 同じセッションの起動には、道具を渡さない起動も含めて、いつも同じ値を渡す。
   * 指示は、会話の前置きに入る。途中で変えると、続けるセッションのキャッシュが書き直されるため。
   */
  readonly audience: InstructionAudience;
  /** 起動時の `system/init` に現れるはずの値。 */
  readonly expected: ExpectedInit;
  /**
   * 渡すモデルの別名(`--model`)。null なら渡さず、続けた起動は前の起動のモデルのままで動く。
   * Codex のモデル(`CodexModel`)なら、claude ではなく codex を起動する。続ける起動には、セッションを始めたのと同じモデルを渡す。別の CLI は記録を読めず、codex の金額は、合計のトークン数を、渡したモデルの価格で換算するため。
   * 選び方は `launchChoiceOf`(`domain/launch-purpose.ts`)が決める。
   */
  readonly model: AgentModelAlias | CodexModel | null;
  /** 渡す effort(`--effort`)。null なら渡さない。 */
  readonly effort: AgentEffort | null;
  /** この起動で使ってよい金額(米ドル)。上限から、それまでの合計を引いた残り。 */
  readonly budgetUsd: number;
  /** 諦めるまでのミリ秒。 */
  readonly timeoutMs: number;
  /** 続けるセッションの ID。新しく始めるときは null。 */
  readonly resumeSessionId: string | null;
  /**
   * セッションの記録を、ログインのフォルダに残すか。
   *
   * 残さない起動は、続けられない。後で `resumeSessionId` に渡さない起動(登録の前の確かめ)は、false にする。
   * 残すと、入力の文が、足していないタスクのものでも、フォルダに残るため。
   */
  readonly persistSession: boolean;
  /** 結果の形を決める JSON Schema の文字列。決めないときは null。 */
  readonly jsonSchema: string | null;
  /**
   * 読むだけの起動か。
   *
   * 真なら、MCP の設定は、GitHub を読むサーバーだけの設定のファイル(`MCP_READ_ONLY_FILE`)から渡し、フックはすべて切る。
   * 道具の呼び出しを断る起動(`denyToolCalls`)と、動かす道具を持つ起動(`sharesWorkTools`)では、断るフックを動かすために、フックを切らない。
   * `expected.mcpServers` が空なら、MCP の設定を渡さない(`--strict-mcp-config` だけが残り、どのサーバーもつながらない)。
   * 渡す道具は、呼ぶ側が `expected.tools` で絞る。
   */
  readonly readOnly: boolean;
  /**
   * 道具の呼び出しを、すべて断る起動か。省くと false。
   *
   * 真なら、`expected` の道具と MCP の設定は、続ける起動(作業か、読むだけ)と同じまま渡し、設定のファイルだけを、道具の呼び出しをフックで断るもの(`SETTINGS_DENY_TOOLS_FILE`)にする。
   * 道具の一覧は、会話の前置きの先頭に入る。道具を減らしたり、`jsonSchema` で道具を足したりすると、続けるセッションのキャッシュが書き直される。
   * 道具を同じに保つ代わりに、呼び出しをフックで断り、答えを文で書かせる。
   * 道具を1つも渡さない起動(`expected.tools` が空)は、フックを切る設定のファイルを使うので、この値は効かない。
   * codex では、この2つの起動にも、読む道具が残る。書くことはできない(`createCodexRunner`)。
   */
  readonly denyToolCalls?: boolean;
  /**
   * 読むだけの起動(`readOnly`)が、続く動かす起動と同じ道具の一覧を、`expected` に持つか。省くと false。
   *
   * 真なら、一覧には Bash や Edit も入る。フックを切らず、読む道具だけを通すフックの設定のファイル(`SETTINGS_READ_GUARD_FILE`)を渡す。
   * `denyToolCalls` も真なら、すべて断る設定のファイルを渡す。
   * どちらでも、断ったはずの道具が動いたことを出力で見つけたら、止めて `extension_mismatch` にする。
   */
  readonly sharesWorkTools?: boolean;
  /**
   * 読むだけの起動で、読んだ場所の確かめ(`ReadAudit`)が、作業のフォルダの中とみなす、外のファイル。
   *
   * 実行が自分で書いたファイル(PR 前のレビューに渡す patch、設計に添えた画面のモックアップ)を、外を読んだ数に入れないために使う。ファイルそのものだけで、同じフォルダの別のファイルは含まない。
   * 省くと、作業のフォルダの中だけが、中である。
   */
  readonly readableFiles?: readonly string[] | undefined;
  /** エージェントの出力を追記するファイルの絶対パス。フォルダは先にあること。 */
  readonly logFile: string;
  /**
   * 起動の名前。起動した時点の実行の段階か、答えを書く起動の名前(`REPLYING_LAUNCH`)である。
   *
   * 名前があれば、ファクトリーが、起動の最初の行として、起動の印(`launchMarkerLine`)を `logFile` に書く。
   * 作業ログが、起動を区切り、名前を付けるため。起動が始まらなくても、印は残る。
   * 実行の外の起動(登録の前の確かめ)は、作業ログを持たないので null で、印を書かない。
   */
  readonly launchLabel: LaunchLabel | null;
  /**
   * 起動の鍵。起動の印に書き、作業ログが、モデルの呼び出しの記録(`run_api_calls`)と起動を結ぶ。
   *
   * `telemetry` の送り先を開いた起動だけが持つ。送り先がなければ null で、印に書かない。
   * 実行の外の起動(登録の前の確かめ)は null である。
   */
  readonly launchKey: string | null;
  /**
   * 起動時の `system/init` を受けたときに、セッションの ID と、claude の版と、モデルを知らせる。
   *
   * 拡張を確かめる前に呼ぶ。起動が途中で止まっても、ID と版を残せるため。
   * 投げた例外は、起動を `error` で終わらせずに、そのまま呼び出しの外へ出す。
   */
  readonly onInit: (init: AgentInit) => void;
  /**
   * モデルを呼んだ記録の送り先。実行の起動だけが渡す。
   *
   * null なら、エージェントに記録を送らせる変数を、1つも渡さない。登録の前の確かめは、null である。
   */
  readonly telemetry: AgentTelemetryTarget | null;
  /** 止める合図。合図が出たら、エージェントをプロセスグループごと止め、`error` で返す。 */
  readonly signal: AbortSignal;
};

/**
 * 読むだけの起動が、ファイルを読んだ場所の確かめ。
 *
 * 読む道具の呼び出しごとに、読む場所が、作業のフォルダの中かを、リンクをたどって確かめた数である。
 * claude では、防ぐものではなく、読んだ後の確かめである。
 * codex では、外を読ませないので、外を読んだ数はいつも 0 である(`createCodexRunner`)。
 */
export type ReadAudit = {
  /** 読む道具(`Read`、`Grep`、`Glob`)を呼んだ数。codex では、終わったシェルのコマンドの数。 */
  readonly reads: number;
  /** 道具(読む道具と、ファイルを読まないと分かっている道具)を呼び、その結果を受けた数。確かめが、この実行まで届いた印になる。 */
  readonly matched: number;
  /** 読む場所が、実際に作業のフォルダの外だった数。 */
  readonly outside: number;
  /** 中とも外とも言えなかった数。読む場所が決まらないもの、結果が返らなかった呼び出し、呼び出しのない結果など。 */
  readonly unconfirmed: number;
  /** 形が読めない行と、知らない種類の行と、知らない道具の呼び出しの数。 */
  readonly unknown: number;
};

/**
 * エージェントを1回起動した結果。`durationMs` は、起動から終わりまでのミリ秒。
 *
 * `readAudit` は、道具を使える、読むだけの起動(`AgentRequest.readOnly` で、`denyToolCalls` でない)の結果だけが持つ。終わり方によらず、持つ。
 * codex は、どの起動にも読む道具が残るので、起動できたときはいつも持つ。有無で、起動の種類を見分けない。
 * `calls` は、モデルを呼んだ記録を、終わった後に知らせるエージェント(codex)だけが持つ。claude は、起動の間に送る(`AgentRequest.telemetry`)。
 * `usageResetsAt` は、利用の上限に達した(`usage_limited`)codex の起動だけが持つ、枠が戻る時刻。claude は `rateLimit` が持つ。`rateLimit` に入れると、claude の上限として覚えてしまうため、分ける。
 * `usedModels` は、`result` を受けた起動だけが持つ。この起動が実際に呼んだモデルの完全な名前で、読めなければ null。
 * `result` を受ける前に終わった起動は、持たない。
 */
export type AgentOutcome = (
  | {
      readonly kind: "completed";
      readonly sessionId: string;
      /** セッションの合計。`--resume` で続けたときは、前の起動の分を含む。 */
      readonly totalCostUsd: number;
      readonly resultText: string;
      /** `jsonSchema` を渡したときの、形に沿った結果。中身は検証していない。 */
      readonly structuredOutput: unknown;
      readonly durationMs: number;
      readonly rateLimit: RateLimitInfo | null;
    }
  | {
      /** `sandbox_failed` は、VM かコマンドの囲いを使えなかったか、VM がエージェントを終わりまで動かせなかったこと。 */
      readonly kind:
        | "budget_exceeded"
        | "timed_out"
        | "error"
        | "sandbox_failed"
        | "usage_limited";
      /** `system/init` を受ける前に終わったときは null。 */
      readonly sessionId: string | null;
      /** セッションの合計。結果を受ける前に終わったときは null。codex は、使った量を読めれば、どう終わっても持つ。 */
      readonly totalCostUsd: number | null;
      /** 人が読める短い英語の説明。 */
      readonly detail: string;
      readonly durationMs: number;
      readonly rateLimit: RateLimitInfo | null;
    }
  | {
      readonly kind: "extension_mismatch";
      readonly sessionId: string | null;
      /** 食い違いの短い英語の説明。 */
      readonly mismatches: readonly string[];
      readonly durationMs: number;
    }
) & {
  readonly readAudit?: ReadAudit | undefined;
  readonly usedModels?: readonly string[] | null | undefined;
  readonly calls?: readonly AgentApiCall[] | undefined;
  readonly usageResetsAt?: Date | undefined;
};

/** エージェントを動かす。 */
export interface AgentRunner {
  /**
   * エージェントを1回起動し、終わるまで待つ。
   *
   * 起動時の拡張が渡したつもりの内容と違うとき、利用の上限に達したとき、時間切れのときは、途中で止める。
   * エージェントの失敗は、例外ではなく終わり方で返す。
   *
   * @param request 起動の値。
   * @returns 終わり方。
   */
  run(request: AgentRequest): Promise<AgentOutcome>;
}
