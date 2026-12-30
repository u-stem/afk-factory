import type { AgentVersionSource } from "@/server/application/ports/agent-version";
import { CLAUDE_CODE_VERSION_PATTERN } from "@/server/domain/run-launch";
import { agentEnv } from "@/server/infrastructure/agent/agent-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommand } from "@/server/infrastructure/process/spawn-command";

// `claude --version` を諦めるまでの既定のミリ秒。手元の版を出すだけで、ネットワークを待たない。
const VERSION_TIMEOUT_MS = 10_000;

/**
 * `claude --version` で版を読む `AgentVersionSource` を作る。
 *
 * 起動(`createClaudeRunner`)と同じ環境と同じ探し方で、同じ claude を動かす。
 *
 * @param options `command`、`loginDir`、`emptyGhConfig`、`runsDir`、`env` は、`createClaudeRunner` と同じ。
 *   `registry` があれば、動いている間の止め方を登録する。
 *   `timeoutMs` は、諦めるまでのミリ秒。省くと10秒。テストが短い時間を渡す。
 * @returns 版を読む ports。
 */
export function createClaudeVersion(options: {
  readonly command: string;
  readonly loginDir: string;
  readonly emptyGhConfig: string;
  readonly runsDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly registry?: ProcessRegistry;
  readonly timeoutMs?: number;
}): AgentVersionSource {
  return {
    async read(cwd) {
      // 版だけを読むので、作業のフォルダの mise の設定は要らない。
      const env = agentEnv({
        ...options,
        disableGitHooks: true,
        readsMiseConfig: false,
      });
      const command = Bun.which(options.command, { PATH: env.PATH ?? "", cwd });
      if (command === null) return null;
      const outcome = await runCommand([command, "--version"], {
        cwd,
        env,
        timeoutMs: options.timeoutMs ?? VERSION_TIMEOUT_MS,
        registry: options.registry,
      });
      if (outcome?.exitCode !== 0) return null;
      // 出力は `2.1.354 (Claude Code)` の形。
      const version = outcome.stdout.trim().replace(/\s.*$/s, "");
      return CLAUDE_CODE_VERSION_PATTERN.test(version) ? version : null;
    },
  };
}
