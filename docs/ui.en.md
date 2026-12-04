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
- Call `router.invalidate()` after changing data, separately from the screen change, even when the action also moves to another screen
  - The root loader (the sidebar's list of products and the factory state) is not reloaded by a screen change
- Reload every 5 seconds in any of these cases
  - Auto-run is on
  - A work item is in progress
  - Work items are waiting for review
- Do not reload while the tab is hidden
  - Reload once as soon as the tab becomes visible again
- Show no pending indicator during the reload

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
  - Rows entering an empty list also count as newly added, so they animate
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
    - Exception: the trigger of a Radix menu does not use `whileTap` and applies the same shrink with motion only while a real pointer presses it (`usePointerPress`)
      - motion replaces the keyboard Enter with a pointerdown, and Radix can no longer tell it from a pointer, so it does not focus the first item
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
| Enlarging a grabbed row while reordering           | Text blurs. Well-known lists lift a row with only a background and a shadow                                                                             |
| Shifting the arrow of "Back" left on hover         | Well-known apps (Linear, Vercel, macOS) leave out this decoration                                                                                       |
| Animating "Back" as it appears                     | It is treated like navigation ("Transitions between screens")                                                                                           |

## Japanese line breaks

- Japanese text that may wrap breaks only between phrases (bunsetsu)
  - Examples: headings, list row titles, screen descriptions, empty states, Markdown bodies
  - Breaking in the middle of a word is hard to read
- Text does not break next to ASCII symbols (such as `/` and `-`)
  - URLs and `owner/name` are not split in the middle
  - Only a run too long for one line wraps in the middle
- Inside a phrase, text does not break at a single space between Latin and Japanese text
  - Example: 「です」 in 「owner です」 and 「の」 in 「GitHub の」 never start a line
  - A space at a phrase boundary may still break
    - Exception: in Markdown bodies, a space at the edge of an inline element (a link, emphasis, `code` and so on) does not break
    - Example: 「を」 in 「`bun test` を」 never starts a line
    - If the edge of a link, emphasis or a similar element (not `code`) is a symbol run, the space at that edge may break
      - So that two wrapped parts never touch
    - If the edge of an element is an element without text (an image or a line break), the space at that edge may break
      - The space then has no character beside it
  - Spaces in English text still break as before
  - A Latin word too long for one line wraps in the middle
  - Copied text keeps a normal space
- Plain strings are rendered with `Phrases` (`src/client/components/phrases.tsx`)
  - How it works is in the `Phrases` JSDoc
  - `keepTogetherClassName` (`src/client/lib/phrases.ts`) chooses the classes for the wrapping element
- Markdown bodies are split with `rehypePhraseBreaks` (`src/client/lib/phrase-breaks.ts`)
- CSS `word-break: auto-phrase` is not used
  - The reason is in `src/client/lib/phrases.ts`

## Tooltips

- A tooltip does not appear when the pointer just passes over. It appears after the pointer rests for a moment (`QUIET_TOOLTIP`)
  - Showing on every pass would be noisy
  - The wait is long enough that resting the pointer on a button just before pressing it does not show the tooltip
    - A tooltip that appears right before the press and then disappears reads as flicker
- Focus opens a tooltip only when focus moved with the Tab key (`preventTooltipUnlessTab`)
  - If a script only returns focus (such as when a dialog closes) and the tooltip opens, it stays until focus leaves
- A tooltip closes when the pointer moves onto it
  - This keeps it from covering the neighboring button

## Opening and closing the sidebar

- The buttons that open and close the sidebar live inside the sidebar
  - The way to toggle it stays in nearly the same place whether it is open or collapsed
  - Buttons that control the sidebar belong on the sidebar's side
- When open, "Close sidebar" sits at the right end of the top row
- When collapsed, the logo at the top becomes the "Open sidebar" button
  - Only on hover and on keyboard focus does the logo turn into the "open" icon
  - The swap happens only in the collapsed state
    - Even if the pointer is still over the logo right after opening, the picture does not change
  - In the collapsed state the logo does not link home
    - "Work items" takes you home
- The logo does not move between the open and collapsed states
- The toggle buttons mention ⌘B in their tooltips and report the state with `aria-expanded`
- At wider widths, if focus is in the top row right before toggling, it moves to the counterpart button afterwards
  - The elements in the top row (the home link, the close button and the logo button) become unusable or are removed when the sidebar toggles
  - This applies to toggling with a button and with ⌘B
  - Focus outside the top row stays where it is
- The rail on the sidebar's edge and ⌘B also toggle it
- "Close sidebar" does not move with the edge
  - It stays where it sits when open, and the shrinking edge covers it
  - While it is covered, it fades with the same values as the item labels
  - Moving with the edge would make it pass over the logo while closing
  - The top row does not show anything that sticks out of it
- At phone widths, "Open sidebar" sits at the left of the band above the content
  - Only on screens with nothing to go back to
  - Screens with a place to go back to show "Back" instead, and you open the sidebar from the screen you return to (as on iOS)
  - It is large enough to press with a finger
- At phone widths, moving to another screen while the drawer is open closes the drawer
  - The same applies whether you move with an item in the drawer, the command palette or the browser's Back
  - Left open, it would cover the screen you moved to
- At phone widths, closing the drawer while staying on the same screen moves focus to "Open sidebar"
  - The same applies whether it is closed with its close button, Escape, a press outside it or ⌘B
  - Focus inside the drawer would otherwise be left with nowhere to go
  - Focus moves only after the closing animation has finished
    - During the animation, everything outside the drawer is still hidden from screen readers
  - On screens without "Open sidebar" (screens with a place to go back to), focus moves to the heading
  - When the drawer closes because you moved to another screen, the rule of the screen you arrive on decides (see "Focus after moving to another screen")

## The sidebar's auto run button

The "自動で進める" (Auto-run) row and the one-line factory status sit at the top of the sidebar footer.

- Make the row a footer row shaped like the theme toggle (`ThemeToggle`)
  - Use the same single row in the expanded sidebar, the collapsed sidebar, and the mobile drawer
  - Put the icon on the left, then "自動で進める", then the state word "入" (on) or "切" (off) at the right end
- Convey the state with the icon and the word, not with color
  - Use a robot arm for the icon (`RobotArmIcon`)
  - When off, the arm droops and the jaws are open
  - When on, the arm is level and the jaws are slightly closed (gripping)
  - The arm and jaws move only when the state changes
    - The jaws close a moment after the arm lifts
    - Do not animate the first render
    - With reduced motion, jump to the pose without animating
  - Do not use the selected background (`isActive`), because it marks the current screen
- The button conveys on and off with `aria-pressed`, and its accessible name stays "自動で進める"
  - Keep the state word out of screen readers
- In the collapsed sidebar, show only the icon
  - The state word fades out like the item labels
  - The tooltip says "自動で進める: 入" (on) or "自動で進める: 切" (off)
  - Do not show the status line
- Show nothing until the factory state has been read
- Put the status line under the row, starting under the text of the label, and show only one
  - Show no line when there is nothing to tell
  - Show login problems first
  - Show the running work item right after login problems
  - Show the reason for not starting only while auto-run is on
  - Show that the login is about to expire only when nothing else needs saying
- Make the status line a link when it points somewhere
  - Login problems lead to the settings, and a running item leads to its detail
- The status line enters and leaves with its height
  - When the text changes, the new text fades in
- Do not show the elapsed time of the running item in the status line
  - The elapsed time is shown in the row and in the detail
- When the button is pressed, change its look without waiting for the result
  - The icon pose and the state word change
  - If saving fails, put the look back and report it with an error toast (`notifyError`)
  - Show no toast on success
    - The change of the icon and the word is the result
- Add no tooltip to the run information (the status line)
- Put "自動で進めるを入れる" (turn on) or "自動で進めるを切る" (turn off) at the end of the "操作" (Actions) group in ⌘K
  - Do not add it until the factory state has been read
