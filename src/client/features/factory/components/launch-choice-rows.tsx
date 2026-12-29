import { AnimatePresence } from "motion/react";
import { useId } from "react";

import { BelowFieldReveal } from "@/client/components/form-feedback";
import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { SettingRow } from "@/client/components/setting-row";
import type { RecentEfforts } from "@/client/features/factory/api/recent-efforts-api";
import { LaunchSelect } from "@/client/features/factory/components/launch-select";
import {
  BASE_NOTE,
  EFFORT_ROWS,
  effortOptions,
  type EffortRow,
  type LaunchChoices,
  modelOptions,
  type ModelRow,
  recentEffortsNote,
  selectValue,
  shownRows,
} from "@/client/features/factory/lib/launch-choice";

type Props = {
  choices: LaunchChoices;
  onChoose: (key: keyof LaunchChoices, raw: string) => void;
};

/** 一覧の1行。名前と、その名前の選択欄が保存する設定と、選択肢。 */
type Line = {
  readonly key: keyof LaunchChoices;
  readonly label: string;
  readonly nameSuffix: string;
  readonly options: readonly {
    readonly value: string;
    readonly label: string;
  }[];
};

/**
 * 選択欄を、名前と選択欄の組で縦に並べた一覧。1行に1つの選択欄を置き、名前を左に置く。
 *
 * 「モデル」の行と「effort」の行が、同じ一覧を使う。2つの行の選択欄の左端と幅が、ずれないため。
 * 名前は、詳細の属性と同じ控えめな字にする。名前の列の幅は固定にする。
 * 基本の一覧と、作業ごとの一覧を、別々の一覧として並べても、選択欄の左端が揃うため。
 * 名前は `<label>` で選択欄に結ぶ。名前の続き(「のモデル」)は、見えずに読み上げだけに残る。
 */
function LineList({
  lines,
  choices,
  onChoose,
}: Props & { lines: readonly Line[] }) {
  const idBase = useId();
  return (
    <dl className="grid grid-cols-[8.5em_minmax(0,1fr)] items-center gap-x-4 gap-y-3 text-note">
      {lines.map((line) => {
        const id = `${idBase}-${line.key}`;
        return (
          <div key={line.key} className="contents">
            <dt>
              <label htmlFor={id} className="text-muted-foreground">
                {line.label}
                <span className="sr-only">{line.nameSuffix}</span>
              </label>
            </dt>
            <dd className="min-w-0">
              <LaunchSelect
                id={id}
                value={selectValue(choices, line.key)}
                options={line.options}
                onChoose={(raw) => onChoose(line.key, raw)}
              />
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

// モデルの行き先を、一覧の行にする。
function modelLines(rows: readonly ModelRow[]): readonly Line[] {
  return rows.map((row) => ({
    key: row.key,
    label: row.label,
    nameSuffix: row.nameSuffix,
    options: modelOptions(row.override),
  }));
}

/**
 * 「モデル」の行。基本の選択欄を、いつも1つ出す。
 *
 * 作業ごとの4つの選択欄は、基本を選んでいる間だけ、基本の下に足す。押せない見た目では並べない。
 * 基本は、多くの人が選ぶ1つの選択で、作業ごとの選び方は、その次の段である。
 * 足すときは、箱が高さごと現れ(`HeightReveal`)、下の行を飛ばさない。ページを開いたときは動かさない(`initial={false}`)。
 * 基本の一覧は、足し引きの外にあり、作り直さない。選んだ後も、フォーカスを残すため。
 * 基本が何に使われるかの説明は、作業ごとの選択欄と一緒に出入りする。
 */
function ModelSettingRow({ choices, onChoose }: Props) {
  const titleId = useId();
  const [base, ...overrides] = shownRows(choices);

  return (
    <SettingRow
      labelId={titleId}
      title="モデル"
      description="エージェントを起こすときのモデルです。指定しないときは、ログインしているアカウントの既定のモデルを使います。基本を選ぶと、作業ごとにも選べます。実行は、始めたときの選びのまま動きます。"
    >
      <div className="min-w-0">
        {base !== undefined && (
          <LineList
            lines={modelLines([base])}
            choices={choices}
            onChoose={onChoose}
          />
        )}
        <AnimatePresence initial={false}>
          {overrides.length > 0 && (
            <HeightReveal key="overrides">
              {/* 基本との間の余白は、動く箱の中に持たせる。外に持たせると、畳んだときにも残る。 */}
              <div className="pt-3">
                <LineList
                  lines={modelLines(overrides)}
                  choices={choices}
                  onChoose={onChoose}
                />
                <p className="mt-3 text-note text-pretty text-muted-foreground">
                  <Phrases text={BASE_NOTE} />
                </p>
              </div>
            </HeightReveal>
          )}
        </AnimatePresence>
      </div>
    </SettingRow>
  );
}

// effort の行き先を、一覧の行にする。
function effortLine(row: EffortRow): Line {
  return {
    key: row.key,
    label: row.label,
    nameSuffix: row.nameSuffix,
    options: effortOptions(row.override),
  };
}

/**
 * 「effort」の行。基本と、レビューの2つの選択欄を、いつも出す。
 *
 * 「モデル」の行と同じ、名前と選択欄の1行を縦に並べる。
 * 基本が「指定しない」の間だけ、最近の実行で使われた値を、基本の選択欄のすぐ下に添える。レビューの値を言っていると読ませないため、レビューの下には置かない。
 * モデルと effort の名前は、記録の送り手が書くので、文字としてだけ出す。
 */
function EffortSettingRow({
  choices,
  onChoose,
  recentEfforts,
}: Props & { recentEfforts: RecentEfforts | null }) {
  const titleId = useId();
  const note = recentEffortsNote(choices, recentEfforts);
  const [base, ...overrides] = EFFORT_ROWS;
  return (
    <SettingRow
      labelId={titleId}
      title="effort"
      description="effort は、モデルが考える深さです。指定しないときは、手元の Claude Code の設定は使わず、Claude Code の既定で動きます。レビューだけ、別の深さを選べます。深くするほど、時間と費用が増えます。"
    >
      <div className="min-w-0">
        <LineList
          lines={[effortLine(base)]}
          choices={choices}
          onChoose={onChoose}
        />
        <BelowFieldReveal show={note !== undefined}>
          <p className="pt-3 text-note text-pretty text-muted-foreground">
            {note !== undefined && <Phrases text={note} />}
          </p>
        </BelowFieldReveal>
        <div className="pt-3">
          <LineList
            lines={overrides.map(effortLine)}
            choices={choices}
            onChoose={onChoose}
          />
        </div>
      </div>
    </SettingRow>
  );
}

/**
 * 起動のモデルと effort の2つの行。
 *
 * 「モデル」の行は、基本を選ぶと、作業ごと(要件と設計、レビュー、PR の本文と回答、進め方の判断)の選択欄が、基本の下に現れる。
 * 「effort」の行は、基本とレビューの2つの選択欄で、「モデル」の行と同じ形である。
 * `recentEfforts` は、effort を指定していない最近の実行で使われた値。一度も読めていなければ null。
 */
export function LaunchChoiceRows({
  choices,
  onChoose,
  recentEfforts,
}: Props & { recentEfforts: RecentEfforts | null }) {
  return (
    <>
      <ModelSettingRow choices={choices} onChoose={onChoose} />
      <EffortSettingRow
        choices={choices}
        onChoose={onChoose}
        recentEfforts={recentEfforts}
      />
    </>
  );
}
