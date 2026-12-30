import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";

import { SettingGroup } from "@/client/components/setting-group";
import { SettingRow } from "@/client/components/setting-row";
import { useDockerOverview } from "@/client/features/docker/hooks/use-docker-overview";
import {
  preparationTextOf,
  sandboxFactsOf,
  sandboxStateTextOf,
  type SeenDocker,
} from "@/client/features/docker/lib/docker-text";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";
import type { DockerOverview } from "@/shared/api-types";
import { formatByteSize } from "@/shared/byte-size";
import { workItemRef } from "@/shared/work-item-ref";

// 名前の右端に、今の様子を置く行。
function StateRow({
  title,
  description,
  note,
  state,
}: {
  title: ReactNode;
  description?: string;
  note?: ReactNode;
  state: string;
}) {
  const titleId = useId();
  return (
    <SettingRow
      labelId={titleId}
      title={title}
      description={description}
      note={note}
      layout="inline"
    >
      <p className="text-right text-sm text-muted-foreground tabular-nums">
        {state}
      </p>
    </SettingRow>
  );
}

function PreparationGroup({ seen }: { seen: SeenDocker }) {
  const text = preparationTextOf(seen);
  return (
    <SettingGroup title="準備">
      <StateRow
        title="Docker Sandboxes"
        description="Docker を使うリポジトリの作業を、VM の中で動かします。"
        state={text.tool}
      />
      <StateRow title="Docker のログイン" state={text.dockerLogin} />
      <StateRow
        title="VM で使う Claude のログイン"
        description="この Mac の Claude のログインとは別です。"
        state={text.claudeLogin}
      />
      {text.hasGithubLogin && (
        <StateRow
          title="GitHub の認証"
          description="VM の中から GitHub を操作できてしまうため、消すまで作業を始めません。"
          state="登録あり"
        />
      )}
      {text.lacks && (
        <p className="border-t border-border px-4 py-3.5 text-note">
          <Link
            to="/docs/$page"
            params={{ page: "repositories" }}
            hash="docker-を使う準備"
            className={TEXT_LINK_CLASS_NAME}
          >
            準備の手順を見る
          </Link>
        </p>
      )}
    </SettingGroup>
  );
}

function SandboxRow({ entry }: { entry: DockerOverview["sandboxes"][number] }) {
  const { id, number, title } = entry.workItem;
  const facts = sandboxFactsOf(entry);
  return (
    <StateRow
      title={
        <Link
          to="/items/$id/runs"
          params={{ id }}
          data-return-focus={`/items/${id}`}
          className={TEXT_LINK_CLASS_NAME}
        >
          {workItemRef(number)} {title}
        </Link>
      }
      note={
        facts.length > 0 && (
          <p className="flex flex-wrap gap-x-4">
            {facts.map((fact) => (
              <span key={fact}>{fact}</span>
            ))}
          </p>
        )
      }
      state={sandboxStateTextOf(entry)}
    />
  );
}

function SandboxGroup({ overview }: { overview: DockerOverview }) {
  const { sandboxes, diskBytes } = overview;
  return (
    <SettingGroup title="VM">
      {sandboxes.map((entry) => (
        <SandboxRow key={entry.id} entry={entry} />
      ))}
      {sandboxes.length === 0 && (
        <p className="px-4 py-3.5 text-sm text-muted-foreground">
          使っている VM はありません。
        </p>
      )}
      <StateRow
        title="使っているディスク"
        description="VM と、VM のテンプレートを合わせた量です。"
        state={diskBytes === null ? "不明" : formatByteSize(diskBytes)}
      />
    </SettingGroup>
  );
}

/**
 * 設定の画面の「Docker」のページの本文。Docker を使う作業の、準備と VM の様子を出す。
 *
 * ここでは何も変えられない。開いている間、読み直し続ける(`useDockerOverview`)。
 * 道具(`sbx`)がないか、まだ読めていなければ、VM のまとまりを出さない。
 */
export function DockerSettings() {
  const seen = useDockerOverview();
  return (
    <>
      <PreparationGroup seen={seen} />
      {typeof seen !== "string" && seen.installed && (
        <SandboxGroup overview={seen} />
      )}
    </>
  );
}
