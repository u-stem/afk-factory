// `src/client/main.tsx` の `import "./index.css"` を、型検査に通すための宣言。消すと TS2882 で落ちる。
declare module "*.css" {}
