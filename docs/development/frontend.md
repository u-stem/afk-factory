# フロントエンドの作り方

この文書が、画面のデータの読み方と、動きの道具の使い方の SSOT である。

- 層の構成と依存の規則は [dependency-rules.md](./dependency-rules.md) にある
- 画面の決まり（いつ読み直すか、何を動かすか）は [docs/ui/principles.md](../ui/principles.md) にある

## 画面のデータ

- 画面のデータは、TanStack Router の loader で読む
  - 読み終えてから画面を描くので、読み込み中の空白が出ない
- データを変えたら、`router.invalidate()` で loader を読み直す
  - 読み直しの完了を待ってから、変えたことを知らせる
  - 知らせた時点で、後ろの画面に変更が入っているようにするため
- 画面を移る操作でも、データを変えたら、移動とは別に `router.invalidate()` を呼ぶ
  - ルートの loader（サイドバーのプロダクトの一覧と、ファクトリーの状態）は、画面の移動では読み直されないため
- 自分のサーバーの応答なので、応答を `zod` で検証しない
- 状態の変化は、読み直しで受け取る
- サーバーから押し出す形（SSE）にはしない
  - 仕組みが小さく、今の `router.invalidate()` の流れにそのまま乗るため

## 動きの道具

- 動きは motion（`motion/react`）で付ける
  - 出入り、ばね、位置の移動を、手で書いたタイマーや計算なしで書けるため
- 部品は `m.*` を使い、`motion.*` は使わない
  - `src/client/app/App.tsx` の `LazyMotion` が、`strict` で `motion.*` を止める
- motion で動かすボタンは、CSS の `transition` を色の項目に絞る（`MOTION_BUTTON_TRANSITION`）
  - `transition-all` は、motion が書く `opacity` と `transform` に重なり、動きを二重にするため

### `layout` と `layoutId`

- `LazyMotion` の機能は `domMax` にしている
  - `layout` と `layoutId` は、`domMax` にしかないため
  - バンドルは大きくなるが、手元で動かすアプリなので許す
- 選択の印が選んだものへ移る動きは、`layoutId` で書く
  - 位置を測るコード（`useLayoutEffect`、`ResizeObserver`）が要らない
  - 幅が変わって折り返しても、印は選んだものの中に置かれるので、ずれない
- `layoutId` は、部品ごとに `LayoutGroup` で範囲を区切る
  - `LayoutGroup` の `id` は `useId` で作る
  - 同じ部品が2つ描かれても、印を取り合わないため
- `layout` は、大きさが変わると、中身を `scale` で伸び縮みさせる
  - 文字を含む要素は `layout="position"` にして、位置だけを動かす
  - 角の丸みと影は `style` に書く
    - motion が伸び縮みを打ち消すのは、`style` の値だけである
    - `className` の値は歪む
- 大きさの変わる箱には、`layout` を付けない
  - 高さは `height: "auto"` の動きで変える
  - 大きさの違う2つを入れ替えるときは、不透明度で入れ替える
