# Screen rules

[日本語](./ui.md) | English

This document is the canonical source for the rules shared across screens.

- The code is the canonical source for values
- This document does not copy values; it refers to them by name (such as the names in `src/client/lib/motion.ts`)
- The structure and dependency rules are in `docs/architecture.en.md`

## What this document leaves out

- Colors, spacing, and sizes. The `bun ui-check` screenshots are their canonical source
- The list of elements on each screen. The code is its canonical source
- Animation values such as durations and curves. The code is their canonical source
- Reasons that concern only one place in the code. They go in a comment next to that code

## How screens are designed

People touch the factory only before they step away and when they come back.
Screens optimize for these two things.

- When you come back, you can see at a glance what to deal with first
- Before you step away, you can quickly queue items that can proceed without questions

## Screen data

- Screens load their data in TanStack Router loaders
  - The screen renders after the data has loaded, so no empty loading state appears
- After changing data, reload the loaders with `router.invalidate()`
  - Wait for the reload to finish before announcing the change
  - This makes sure the change is already on the screen behind by the time it is announced

## No flicker

Nothing flickers, whether navigating, reloading, or switching.

- While data reloads, the previous screen stays until the reload finishes
  - The setting is `defaultStaleReloadMode` in `src/client/app/router.tsx`
  - This prevents a flicker where a stale list appears first and rows show up later
- Screens are not lazy-loaded
  - The blank wait for loading would flicker on every navigation
- A waiting indicator appears only when the wait lasts a little while
  - This keeps a fast operation from flashing the indicator for an instant
  - Example: the saving indicator in the add dialog (`PENDING_DELAY_MS`)
- When a result arrives, replace the previous content in one step
  - Clearing it first and then showing the new content flickers the text out and back in
- When content changes, the surrounding elements do not jump
  - Example: a saving button hides its label without losing its width

## Motion

### Tools

- Animation uses motion (`motion/react`)
  - It handles enter and exit, springs, and movement without hand-written timers or math
- Simple changes, such as a hover color, stay in CSS
- Animations that shadcn/ui components already have also stay in CSS
- Components use `m.*`, not `motion.*`
  - `LazyMotion` in `src/client/app/App.tsx` blocks `motion.*` with `strict`
- Buttons animated by motion limit their CSS `transition` to color properties (`MOTION_BUTTON_TRANSITION`)
  - `transition-all` overlaps the `opacity` and `transform` that motion writes, and doubles the animation

### What moves

- Only things that show a change of state move
  - Examples: a selection moves, an item comes in, a save succeeds, a button is pressed
- Whether to add an animation follows what the well-known apps (Linear, GitHub, Vercel) do
- Opening a screen or reloading it does not animate content that was already there
  - Only what an action newly brings in moves
  - Give `AnimatePresence` `initial={false}`, and key elements by their ID
  - Moving unchanged content makes it look changed, which is confusing

### Shared values

- Only values used in two or more files live in `src/client/lib/motion.ts`, and they are used by name
- Each name and where it is used are documented in the JSDoc of `src/client/lib/motion.ts`
- Moving a selection does not use a spring
  - A spring overshoots and comes back, so selection marks would not feel the same

### `layout` and `layoutId`

- The `LazyMotion` features are `domMax`
  - `layout` and `layoutId` exist only in `domMax`
  - The bundle grows, which is acceptable for an app that runs locally
- A selection mark moving to the chosen item is written with `layoutId`
  - No code that measures positions (`useLayoutEffect`, `ResizeObserver`) is needed
  - Even when a narrower width wraps the items, the mark sits inside the chosen item, so it does not drift
- Each component scopes its `layoutId` with a `LayoutGroup`
  - The `LayoutGroup` `id` comes from `useId`
  - This keeps two copies of the same component from fighting over the mark
- When the size changes, `layout` stretches the content with `scale`
  - Elements that contain text use `layout="position"` so that only their position moves
  - Write border radius and shadow in `style`
    - motion corrects the stretching only for values in `style`
    - Values in `className` distort
- Boxes whose size changes do not get `layout`
  - Their height animates with `height: "auto"`
  - Two contents of different size swap by opacity

### Reduced motion

Screens follow the OS setting to reduce motion (such as "Reduce motion" on macOS).

- `MotionConfig reducedMotion="user"` in `App.tsx` handles motion animations
  - Opacity animations remain
  - Transform (position and size) and height animations jump straight to their end values
  - `layout` and `layoutId` animations jump too
- With this setting, exit animations (`exit`) and the response while pressed (`whileTap`) do not use transforms
  - Because they jump, closing or every press would look like a sudden shrink
  - Read the setting with `usePrefersReducedMotion`
  - Add the response while pressed with `tapMotion`
- `@media (prefers-reduced-motion)` in `src/client/index.css` stops all CSS animations (`animation` and `transition`)
  - Components need nothing extra
- Anything animated outside motion and CSS (such as a View Transition) checks `prefers-reduced-motion` itself
  - Example: the theme switch in `src/client/hooks/use-theme.ts`

### Animations left out

| Animation                                          | Why it is left out                                                                                                                                      |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List rows appearing one after another at first     | Well-known lists show everything as soon as it loads. The content frame already appears when the app starts, so adding more delays reading              |
| Rows moving when you return to a list or reload it | Moving unchanged content makes it look changed, which is confusing                                                                                      |
| Rotating the "+" of the add button                 | Well-known add buttons do not rotate. The shrink on press is enough                                                                                     |
| Shaking when a save fails                          | It scolds the mistake and burdens people sensitive to motion. The error already comes across through text, `aria-invalid`, focus, and the screen reader |
| Smoothly animating the height of an input          | If the height trails each keystroke, the line being written hides for a moment. Well-known inputs grow at once when a line is added                     |
| Transitions between screens                        | Well-known apps do not animate navigation. Screens render after the loader finishes, so nothing flickers either                                         |
| Shrinking a full-width row on press                | A full-width row that shrinks looks like it wobbles. Rows show a press with a background color change                                                   |

## Japanese line breaks

- Japanese text that may wrap breaks only between phrases (bunsetsu)
  - Examples: headings, list row titles, screen descriptions, empty states, Markdown bodies
  - Breaking in the middle of a word is hard to read
- Plain strings are rendered with `Phrases` (`src/client/components/phrases.tsx`)
  - How it works, and the classes for the wrapping element, are in the `Phrases` JSDoc
- Markdown bodies are split with `rehypePhraseBreaks` (`src/client/lib/phrase-breaks.ts`)
- CSS `word-break: auto-phrase` is not used
  - The reason is in `src/client/lib/phrases.ts`

## Tooltips

- A tooltip does not appear when the pointer just passes over. It appears after the pointer rests for a moment (`QUIET_TOOLTIP`)
  - Showing on every pass would be noisy
- Focus opens a tooltip only when focus moved with the Tab key (`preventTooltipUnlessTab`)
  - If a script only returns focus (such as when a dialog closes) and the tooltip opens, it stays until focus leaves
- A tooltip closes when the pointer moves onto it
  - This keeps it from covering the neighboring button

## Dialogs

- On close, focus returns to the element that had it before the dialog opened
  - Keyboard users keep their place
  - If that element is gone (such as when the dialog opened from the command palette), focus moves to the main heading
- Notices, errors, and discarded input are cleared after the close animation finishes
  - Clearing them during the animation makes the content flicker away
- Keys pressed during Japanese input composition neither save nor close
  - Enter during composition neither saves nor moves to another field
  - Esc during composition does not close the dialog
    - Esc is used to cancel the composition
  - Composition is detected with `isComposing`

### Description preview

- Above the description field, there are "Write" and "Preview" tabs
  - They let users check the Markdown before saving
- The dialog always opens on "Write"
- After a successful save, the dialog returns to "Write"
  - The next item is then written on "Write"
- While returning, the preview content does not change
  - The empty text does not flash when the description is cleared
- The preview is rendered with the same `MarkdownBody` as the detail screen
  - The safety rules are the same too (see "Markdown rendering")
- The height of the preview frame is fixed to the input field's height at the moment of switching to "Preview"
  - The fields below never move when switching
  - The frame has the same minimum and maximum height as the input field
  - Content taller than the frame scrolls inside it
- The "Write" input field stays mounted while previewing and is only hidden
  - This keeps the undo history (⌘Z) and any size the user dragged
- The hidden input field receives no focus
- The hidden input field is not read by screen readers
- The content that is fading out is not read either
  - This leaves exactly one tab panel for screen readers
- The preview frame is a Tab stop and shows a focus ring
  - Keyboard users can scroll inside it
- When the description is empty (ignoring surrounding whitespace), "プレビューする内容がありません。" is shown in muted text
- The mark on the selected tab slides with `layoutId`, like the kind selection
  - Under reduced motion, it jumps
- The content is swapped with opacity only
  - No height animation is added
- A shortcut (Ctrl + Shift + P, or ⌘ + Shift + P on Apple devices) switches the tab
  - `isPreviewShortcut` decides whether a key press matches
- The shortcut works only inside the dialog
- When the dialog receives the shortcut, the browser's default action is prevented
  - Keys that the browser takes first (such as ⌘ + Shift + P in Firefox) may not be preventable
- The shortcut does not switch during Japanese input composition
- The shortcut does not switch while the key is held down
- After the shortcut switches to "Write", focus goes to the input field
- After the shortcut switches to "Preview", focus goes to the tab
- When Enter is pressed in the title while on "Preview", the dialog switches to "Write" and focuses the input field
- Saving and discarding work the same on both tabs
- When a save fails and the description has an error, the dialog returns to "Write" before moving focus
  - The hidden input field cannot receive focus

### Drafts and discarding

- Input in progress is saved automatically as a draft in the browser (localStorage)
- Opening the dialog restores the draft
- A successful save deletes the draft
- Closing the dialog or moving to another screen is not stopped by a confirmation dialog
  - The draft remains, so no input is lost
- A "Discard" button throws the draft away and closes the dialog
  - It appears only when the input is not empty
  - It sits away from the save action
    - A mispress then does not lose input
  - Pressing it shows neither a confirmation dialog nor an undo notice

## Forms

- Screens do not state the input rules (such as maximum lengths)
  - This keeps the canonical rules in one place, the server's domain layer
  - Screens build their messages from the error codes that the server returns
- Errors appear below the field they concern
  - `aria-invalid` and `aria-describedby` tie them to the field
- When a save fails, focus moves to the first field with an error
- Network failures and server errors appear near the save action
  - The input is kept

## Color

- Distinctions such as the kind are shown as text, not by color
  - Colors would clash with the accent color the user picks

## Markdown rendering

Markdown written by users (such as work item descriptions) is rendered as untrusted data.

- Raw HTML is not interpreted. It is shown as text
  - Do not add `rehype-raw`
  - Do not use `dangerouslySetInnerHTML`
- Links keep only URLs of kinds that are safe to open, and lose `href` otherwise
  - `toSafeHref` decides which kinds are kept
  - The react-markdown default lets `mailto:` and others through
- Images are not shown
  - Just opening the page would fetch them from an outside server
- No replacement text is shown for images either
