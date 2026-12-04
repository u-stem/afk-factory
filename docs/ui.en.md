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
  - Auto run is on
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
- A theme switch changes colors in a single frame, without easing
  - Intermediate colors would mix and look like flicker
  - `use-theme.ts` turns off `transition` on every element only while the switch is applied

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
  - Exception: text that contains a file path may break after a `/` in the path (`breakPaths` of `Phrases`)
    - Example: the start blocker 「.afk-factory/config.json がありません」
    - So that a narrow column never splits a path segment in the middle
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

The "自動進行" (auto run) row and the one-line factory status sit at the top of the sidebar footer.

- Make the row a footer row shaped like the theme toggle (`ThemeToggle`)
  - Use the same single row in the expanded sidebar, the collapsed sidebar, and the mobile drawer
  - Put the icon on the left, then the text
- Show in the row what pressing it does (as the theme toggle row shows the name of the theme it switches to)
  - When off, show the robot (`BotIcon`) and "自動進行を始める" (start auto run)
  - When on, show the robot with a slash (`BotOffIcon`) and "自動進行を止める" (stop auto run)
  - Convey the state with the icon and the text, not with color
  - Do not show a separate state word ("入" or "切")
  - The icons swap with the same motion as the theme toggle
    - The old icon rotates and shrinks away, and the new icon rotates and grows in
    - Do not animate the first render
    - With reduced motion, swap with opacity only
  - Do not use the selected background (`isActive`), because it marks the current screen
- Make the accessible name of the button the same as the visible text ("自動進行を始める" or "自動進行を止める")
  - The text of the name conveys on and off
  - Do not add `aria-pressed`, because the name already says what pressing does
- When the text changes, swap it without motion, as the text of the theme toggle row does
- In the collapsed sidebar, show only the icon
  - The tooltip says the same text as the row
  - Do not show the status line
- "自動進行を止める" only stops starting new work items automatically
  - A run already in progress continues
- Show nothing until the factory state has been read
- Put the status line under the row, starting under the text of the label, and show only one
  - Show no line when there is nothing to tell
  - Show login problems first
  - Show the running work item right after login problems
  - Show the reason for not starting only while auto run is on
  - Show that the login is about to expire only when nothing else needs saying
- Make the status line a link when it points somewhere
  - Login problems lead to the settings, and a running item leads to its detail
- The status line enters and leaves with its height
  - When the text changes, the new text fades in
  - When the new text has a different number of lines, the height moves too
- Do not show the elapsed time of the running item in the status line
  - The elapsed time is shown in the row and in the detail
- When the button is pressed, change its look without waiting for the result
  - The icon and the text change
  - If saving fails, put the look back and report it with an error toast (`notifyError`)
  - Show no toast on success
    - The change of the icon and the text is the result
- Tooltips on the status line follow the rule for run details ("Row status details")
- Put "自動進行を始める" (start) or "自動進行を止める" (stop), the same text as the row, at the end of the "操作" (Actions) group in ⌘K
  - Do not add it until the factory state has been read

## Headings

- Every screen's heading starts at the same position and size
  - So the heading does not shift when you move between screens
  - A screen passes its heading as `Page`'s `title`
- Do not put an object's mark or icon to the left of a heading
  - It would push only that screen's heading to the right
  - A product's initial mark is already visible in its sidebar item
- The heading row's height matches the action buttons on the right
  - So that the position below the heading does not change whether or not there are actions
- The space from the heading block (the description, the tabs, or the view switch) to the first section is the same on every screen
  - So the start of the content does not move when you move between screens or tabs

## Back

- A screen with a parent level puts "Back" at the left of the band above the content
  - The left of the band says where you go back to. The right holds actions on this screen
  - The screen passes the parent's destination and name through `back` of `Page`
- "Back" shows a left arrow and the name of where it goes
  - The destination is visible as text, so it has no tooltip
  - It matches the shape and weight of the action buttons on the right
- If you came from another screen in the app, it returns to that screen, just like the browser's Back
  - Its name is that screen's heading
  - Each time you open a new screen, the app remembers the previous screen's heading for the new history entry
- If the previous screen is unknown, it moves to the parent level
  - Examples: opening the screen directly, reloading
  - Its name is then the parent's name
- Moving between tabs of the same page keeps "Back" pointing to the screen before the page
  - Tabs switch views within one screen
  - Pressing it goes back through the history, including the tab moves
- The work item list's switch between unfinished and done is treated as tabs of the same page too
- The browser's Back (⌘[ and so on) keeps working
  - The app adds no shortcut of its own
- The band keeps the same height on every screen
  - This keeps the heading from shifting between screens

## Product page

- A product is a top-level place in the sidebar
  - Pressing its sidebar item opens that product's work items tab
  - While the settings tab is open, its sidebar item still shows as selected
- There is no screen that lists products
  - There are few of them, and the sidebar items are enough
- The heading is the product's name
- The tabs "作業項目" (Work items) and "設定" (Settings) sit below the heading
  - The tabs are links that move between screens (`nav` and `aria-current`)
  - Moving between tabs keeps the heading, the row of tabs, and the top band, and replaces only the content
    - Re-creating them would make the background of the hovered tab disappear and then reappear
    - The parent route of the two tabs owns the heading and the row of tabs
  - The first tab's text aligns with the heading's left edge
    - So the heading and the tab text do not look offset from each other
    - The tab's hit area and background extend to the left by that amount
  - A tab shows a background on hover, like the other navigation
    - To match the look of sidebar items and list rows
  - The current tab is underlined
  - The underline slides to the chosen tab (`SELECTION_SLIDE`)
  - The tab content does not animate and is replaced at once
    - Common tabs (Vercel, Linear) do not animate their content and treat it like a screen change
  - Moving to another product's page does not slide the underline
- After moving between tabs, focus moves to the chosen tab
  - So that keyboard users do not leave the row of tabs
- Rename and delete sit at the right end of the top band and in ⌘K, on both tabs
  - They act on the whole product
  - So the band does not change when moving between tabs
- The work items tab uses the same component as the overall list (`/`) and lists only that product's items
  - The switch between unfinished and done sits inside the tab ("List sections")
  - Rows do not show the product name
    - They all belong to the same product
  - The counts in the switch and the headings are that product's counts
  - When the unfinished view is empty and nothing has finished either, it says "このプロダクトの作業項目はまだありません。" (This product has no work items yet.)
    - "作業項目はまだありません。" (No work items yet.) appears only on `/` when there are none overall
  - When the unfinished view is empty but some items have finished, it says "このプロダクトの未完了の作業項目はありません。" (This product has no unfinished work items.)
  - When the done view is empty, it says "このプロダクトの完了した作業項目はまだありません。" (This product has no done work items yet.)
- Undecided work items are listed only on `/`
- `/` has no filter field
  - Moving through the sidebar does the job of filtering by product
- Opening the add dialog on the work items tab sets that product as the initial value
  - On other screens, the product is the only one if there is just one, and undecided otherwise
- On a product page, ⌘K's "項目を追加" (Add item) opens on that product's work items tab
  - From the settings tab, it moves to the work items tab first and then opens
- A setting that affects only one product goes on that product's settings tab
- The user's settings (`/settings`) hold only settings that span products

## Focus after moving to another screen

- The shell decides in one place where focus goes after navigation (`useFocusOnNavigation`)
  - A screen marks the element that takes focus on arrival with `data-arrival-focus`
    - With a path as its value, the element takes focus only when you arrive from that path or a tab below it (such as `/items/:id/runs`)
    - With an empty value, it takes focus however you arrive
  - With no such element, focus moves to the heading
  - A screen does not move focus itself right after navigation
    - The shell decides after the screen's effects and would overwrite it
- Example: when you go back from a detail screen to the list, focus moves to the link of the row you had open
  - The same happens with "Back" and with the browser's Back
  - Keyboard users keep their place
  - If the row is gone (deleted, or removed in another tab), focus moves to the heading
- Example: right after creating a product, focus moves to the repository input on that product's settings tab
  - The repository can then be registered right away
  - Focus moves after the add dialog finishes closing
  - When the same screen is opened again later, focus moves to the heading
- Example: after following "GitHub の設定を開く" (Open GitHub settings) from the repository input, focus moves to the GitHub owner input on the settings screen
  - The owner can then be registered right away
  - The `#github` in the URL tells this arrival apart
- The router's own mechanism restores the scroll position
  - If the element taking focus is out of view, the page scrolls until it is visible
- While the focus target is hidden from screen readers, focus moves only once it is no longer hidden
  - Example: a dialog, the command palette or the phone drawer that closes because you moved to another screen keeps `aria-hidden` on the content or part of it while it animates closed
  - Focus moved into hidden content would not be announced
  - If the target is not hidden (for example, the new screen's elements are freshly drawn and nothing covers them), focus moves at once
  - If something else moves focus during the wait, focus is not moved
    - Pulling it back later would get in the way of that action
  - If the target is still hidden after a fixed time, focus is not moved
    - Something is still open, and focus should not be pulled back unexpectedly later

## Command palette

- A screen can add commands of its own to the palette with `commands` of `Page`
  - The palette cannot import features, so the screen passes them
  - The commands disappear when you leave the screen
- The group of a screen's commands goes after "操作" (Actions) and before "移動" (Go to)
  - It does not go first
    - The palette selects the first item on open, so Enter right after opening would run it
- Focus after the palette closes follows the rules for dialogs ("Dialogs")
  - When it closes because you chose a command, focus is decided after the command finishes
    - Deciding earlier would briefly return focus to the element focused before the palette opened, for a command that moves to another screen later (such as 「この項目を削除」)
- Choosing a command that opens a dialog while another dialog is open closes the open one first
  - This holds for the add dialogs the app frame holds and for dialogs a screen holds (such as the work item edit dialog)
  - Stacking dialogs would double the dimmed backdrop
  - The closing dialog does not return focus when its close finishes
    - Focus belongs to the dialog that is opening
  - A work item draft remains after the close
- A command that opens a dialog does not return focus when chosen
  - The dialog that opens moves focus to its first field
  - Returning focus would fight with the dialog's focus
  - This holds for commands in the "操作" (Actions) group and for screen commands (`opensDialog` of `PageCommand`)
- Choosing the command for a dialog that is already open moves focus to the dialog's first field after the palette closes

## Toasts

- The results of actions that finish outside a dialog are reported with a toast (sonner)
  - Actions that continue inside a dialog ("Add another") are reported with the notice inside the dialog
  - Saving an edit shows no toast
    - The reason is in "Editing"
  - Retrying shows no toast
    - The reason is in "Retrying"
  - Things added from an input outside a dialog (registering a repository or a GitHub owner) show no toast
    - The entering row and a screen reader announcement (`aria-live`) say enough
    - Adding several in a row would otherwise pile up toasts
  - Saving a number field in the settings shows no toast
    - The reason is in "Forms"
  - Copy buttons show no toast
    - The button briefly changing to "Copied" says enough
- The toasts live in `Toaster` in `src/client/components/toaster.tsx`, placed once in the app shell
  - A message then stays after a dialog closes and after moving to another screen
- The look follows the same approach as the shadcn/ui Sonner and matches the app's tokens
  - The matched tokens are the background, text, border, corner radius, and shadow
- Position and stacking follow sonner's defaults
- Display time also follows sonner's default (4 seconds)
  - Exception: a toast with "Undo" stays for 10 seconds
    - There is no other way to bring back what was deleted
    - The same holds for a deletion that asked for confirmation first
    - Other apps also show undo messages longer (Asana about 10 to 15 seconds, Material Design 4 to 10 seconds)
  - The timer stops while hovered, while pressed, and while the tab is hidden
  - With the keyboard, it stops when sonner's shortcut (Alt+T) moves focus to the toasts
- Failures are reported with an error toast (`notifyError`)
- Screen readers are told through sonner's live region
- Long titles are clipped to two lines
  - The full text is still read out by screen readers
- The text of a toast also breaks lines only between phrases
  - Every toast function in `toaster.tsx` renders it with `Phrases`
- With reduced motion, the entrance and exit animations stop
  - Both the rule in `src/client/index.css` and sonner's own support stop them

## Dialogs

- On close, focus returns to the element that had it before the dialog opened
  - Keyboard users keep their place
  - If that element is gone, focus moves to the main heading
    - Examples: the dialog opened from the command palette, the element was inside a drawer that is closing, or collapsing the sidebar made it unusable
- If, when it finishes closing, you are on a different screen from the one where it opened, focus does not return
  - Example: it closed because of the browser's Back
  - The shell decides where focus goes on the arriving screen ("Focus after moving to another screen")
  - Returning focus would overwrite the focus the shell moved
- Notices, errors, and discarded input are cleared after the close animation finishes
  - Clearing them during the animation makes the content flicker away
- When a successful save closes a dialog, the saving display stays unchanged until the close animation finishes
  - Buttons regaining their color or the spinner turning back into text as the dialog starts closing would flicker
- When a dialog is reopened during its close animation, the first frame already shows the new opening's state
  - Animating back from the previous opening's state would flicker
    - Examples: an error's red ring changing color, an error message collapsing, the kind or tab selection sliding back
  - Dialog-specific state is reset before paint (`onRestart` of `useFormDialogLifecycle`)
  - Parts animated with motion are remounted, keyed by the opening (`session` of `useSaveState`)
    - A remounted part starts in its final state without animating (`initial={false}`)
    - The field that receives focus on reopen is not remounted, because remounting would drop focus
    - The description textarea is not remounted, to keep its undo (⌘Z) history and a hand-resized height
      - The animation around the textarea runs with zero duration on the reopen frame only
  - CSS `transition`s that animate colors are turned off for the first frame only (`data-reopening` in `index.css`)
  - Interactions while the dialog is open still animate as before
    - Examples: the color when you fix an error by typing, switching the kind or the tab
- Keys pressed during Japanese input composition neither save nor close
  - Enter during composition neither saves nor moves to another field
  - Esc during composition does not close the dialog
    - Esc is used to cancel the composition
  - Composition is detected with `isComposing`

### Description preview

- A field written in Markdown offers a preview to check it before saving
  - The preview is rendered with the same `MarkdownBody` as the detail screen
  - The safety rules are the same too (see "Markdown rendering")
- The dialog always opens on "Write"
- After a successful save, the dialog returns to "Write"
  - The next item is then started by writing

### Add another

- A switch, "Add another", chooses whether the dialog stays open after a save
- The switch starts off every time the dialog opens
  - The previous state is not remembered
- A successful save with the switch off closes the dialog
  - The new row entering the list and a toast tell the user that the item was added
  - The toast has an "Open" action that moves to the detail of the added item
  - The list is reloaded only after the close animation finishes
    - The new row's entrance is then visible once the dialog is gone
  - The toast appears only after the reload finishes
    - While the dialog closes, the screen behind it is hidden from screen readers, so the toast would not reach them
  - If the dialog is open again when the reload finishes, no toast appears
- A successful save with the switch on empties the input and keeps the dialog open
  - Only a notice inside the dialog tells the user that the item was added
  - No toast appears
    - The same thing is not said in two places
- If the dialog is closed and opened again during a save, and that save then succeeds, the dialog does not close, whatever the switch says
  - If the input after reopening is still exactly what was sent, the input is emptied and the notice inside the dialog appears, as with the switch on
    - Otherwise the added input would stay and could be added twice
  - If the input was changed after reopening, nothing changes
- Opening the dialog dismisses the toast about an added item
  - While the dialog is open, the toast is hidden from screen readers, like the screen behind it
  - At narrow widths, the toast would cover the dialog's save button
- Saving with ⌘ + Enter follows the switch too
- The switch is always shown
  - The save button then never moves
- At narrow widths, the notice and errors go on the first row, and the switch and save button on the second
  - The notice would otherwise not have enough width
  - The first row takes space only while a notice or an error exists
    - No empty row is left when there is nothing to show
  - The first row opens and closes together with its height
    - The save button is anchored to the bottom edge of the dialog, so it does not move

### Drafts and discarding

- Only the work item dialogs keep drafts
  - Short input such as a product name is easy to type again
  - A dialog without drafts resets its input to the initial values after the close animation finishes
  - It also starts from the initial values when it opens
- In the work item dialogs:
  - Input in progress is saved automatically as a draft in the browser (localStorage)
  - Opening the dialog restores the draft
  - A successful save deletes the draft
  - Closing the dialog or moving to another screen is not stopped by a confirmation dialog
    - The draft remains, so no input is lost
  - A "Discard" button throws the draft away and closes the dialog
    - In the add dialog, it appears only when the input is not empty
    - The condition for the edit dialog is in the "Editing" section
    - It sits away from the save action
      - A mispress then does not lose input
    - Pressing it shows neither a confirmation dialog nor an undo notice

## Editing

- A work item is edited in a dialog with the same form as the add dialog
  - Fixing an item on the same screen used to create it is the standard pattern
  - The behavior refined in the add dialog is reused as is
- The "Edit" button sits small and quiet at the right end of the bar above the content frame
  - The title column keeps its full width
  - As an action on the whole item, it belongs in the screen's bar
- A screen that puts actions in the top bar uses the `toolbar` of `Page`
- "Discard" appears only when the input differs from the saved values
  - What is thrown away is the difference from the saved values
- Moving to another screen removes a dialog that a screen owns without the close animation
  - The dialog belongs to the screen, and unmounts with it
  - The work item edit dialog belongs to the detail screen
  - The product rename dialog belongs to the product page
- A dialog owned by something that does not unmount when moving to another screen closes with the close animation as soon as the move starts
  - So that "Back" or the command palette does not change only the screen behind the dialog
  - Example: the add dialogs owned by the app shell (`app-shell.tsx`)
  - Example: the dialogs owned by the product page, when moving to another tab of the same page
- Drafts are kept per item
- After a successful save, the dialog waits for the reload before closing
  - The screen behind it then already shows the new values when the dialog is gone
- Saving an edit shows no toast
  - Once the dialog closes, the new values are visible on the screen behind it
  - There is also nowhere to move to

## Deleting

- A confirmation dialog appears only for a deletion that affects other things
  - Any other deletion happens without a confirmation
  - Any other deletion can be brought back with the toast's "Undo"
- A work item is deleted without a confirmation, and the toast's "Undo" brings it back
  - This saves the confirmation step and lets a mistake be undone at once
- There are two ways in: the "…" (more actions) menu on the detail screen, and ⌘K opened on the detail screen
  - "…" sits to the right of "Edit" in the bar at the top
  - It is a menu even with one item
    - Without a confirmation, the extra step guards against a mistaken press
- After deleting, the list opens
  - It is the list and view that detail's "Back" points to (including the count loaded in the done view)
  - If "Back" does not point to a list, it is the view that listed the item (`/done` for a finished item, `/` otherwise)
  - The history entry is replaced
    - Back then does not return to the deleted item's screen
  - The toast appears after the list has loaded
- A row brought back with "Undo" enters with the same motion as an added row
  - On the list, focus moves to the restored row
    - The list is the view that lists the item (done for a finished item, unfinished otherwise), overall or on the work items tab of the restored item's product
    - The pressed button disappears with the toast
  - On the work items tab of another product, or in the view that does not list the item, focus moves to the main heading
    - The restored row is not in that list
  - If the restored row does not appear or cannot take focus, focus moves to the main heading
    - Only while focus has nowhere to go or is on the heading
    - If focus moved elsewhere while waiting, it is not pulled back
  - No toast follows the undo
    - The returning row says enough
- Deleting takes out the item's edit draft, and undoing writes it back
- Failures are reported with an error toast, and the screen stays as it is
  - If the item is already gone when deleting (deleted in another tab, for example), no toast appears
  - If the item is already gone when deleting, the screen reloads into "Not found"
  - The error toast for a failed undo also has "Undo"
    - There is no other way to retry
  - The error toast for a failed undo stays 10 seconds
  - When focus has nowhere to go, it moves to the main heading
- A product asks for confirmation only when work items belong to it
  - Deleting it makes those work items undecided
  - The text says "N 件の作業項目が未定になります。" (N work items become undecided)
  - Without work items, it is deleted without a confirmation
  - A product deleted after the confirmation can still be brought back with the toast's "Undo"
    - Its work items then return to it as well
  - The confirmation dialog opens after the "…" menu finishes closing
    - So that the menu returning focus to "…" does not clash with it
    - The "…" menu marks it with `opensDialog` on `MoreActionsMenu`
    - ⌘K marks it with `opensDialog` on `PageCommand`
  - On opening, focus is on "Cancel"
  - "Cancel" and Esc return focus to the element that had it before opening
  - "Delete" deletes after the close animation ends
    - Deleting moves to another screen, and moving while it closes would make the dialog vanish mid-animation
  - "Delete" does not return focus to "…"
    - The focus ring would flash just before the screen changes
  - If "Delete" fails and the product page stays, focus returns to the element that had it before the confirmation opened
    - When it was opened from "…", focus returns to "…"
    - Only while focus has nowhere to go
    - If that element is gone (opened from ⌘K, or deleted in another tab, for example), focus moves to the main heading
  - There are two ways in: the "…" menu on the product page (on either tab), and ⌘K
  - After deleting, the work item list opens. The history entry is replaced
  - After "Undo", focus moves to the product's item in the sidebar
    - The sidebar is on every screen, so this happens on whichever screen is open
    - If the item is not there (the drawer is closed at phone width, for example), focus moves to the main heading
  - When another product has the same name and the product cannot come back, the error toast has no "Undo"
    - Retrying cannot help
- A repository is removed without a confirmation with "外す" (Remove) in the "…" menu of its row
  - After removing, focus moves to the registration input
    - It moves after the menu finishes closing
    - During the close animation, everything outside the menu is hidden from screen readers
  - "Undo" registers the same `owner/name` again
    - It does not ask GitHub. The value was already checked before it was removed
    - Repositories are ordered by `owner/name`, so the restored row comes back to its place
  - After undoing, focus moves to the link of the restored row
    - This happens even when focus went back to where it was before the toast (such as the input) after pressing "Undo"
  - If the repository is already gone when removing (removed in another tab, for example), the screen reloads without a toast
  - If the product is gone or the repository is registered again when undoing, the error toast has no "Undo"
    - Retrying cannot help
  - If the repository is registered again when undoing (in another tab, for example), the screen reloads so the list shows its row
- A GitHub owner is also removed without a confirmation with "外す" (Remove) in the "…" menu of its row
  - The following work exactly as for repository rows
    - Focus after removing
    - Focus after undoing
    - The toast with "Undo"
    - Reloading without a toast when the owner is already gone when removing (removed in another tab, for example)
  - "Undo" registers the same name again with the registration time it had before
    - Owners are ordered by registration time, so the restored row comes back to its place
  - If the same name is registered again or the limit is reached when undoing, the error toast has no "Undo"
    - Retrying cannot help
  - When undoing is refused, the screen reloads to show the current list

## List sections

- The work item list has two views, "未完了" (Unfinished) and "完了" (Done)
  - So the items to act on when you come back do not mix with the ever-growing finished items
- The done view lists done and canceled items
- The unfinished view uses the list's own path (`/`, `/products/:id`)
- The done view uses the `done` path below it (`/done`, `/products/:id/done`)
- A switch between the two views sits below the heading
  - The switch is made of links that move between views (`nav` and `aria-current`)
  - Its shape and selection background match the kind picker
  - The selection background slides to the chosen view (`SELECTION_SLIDE`)
  - The view content does not animate and is replaced at once
    - It is treated like a screen change
  - Each name carries that view's count
  - The count is quieter than the name and uses `tabular-nums` to keep its width
- The switch is not nested inside the page tabs
  - On a product page, it sits inside the work items tab and looks different from the tabs
- Moving between views keeps the heading and the switch, and replaces only the content
  - The parent route of the two views owns the heading and the switch
- After moving between views, focus moves to the chosen view
  - So that keyboard users do not leave the switch
- ⌘K has no commands that move between views
  - ⌘K moves between screens, and it has no commands that move between tabs either
- The unfinished view is split into sections by status
- Sections are ordered from top to bottom by when a person needs to act
  - The order is failed, in review, running, waiting
  - So the items to act on are at the top when you come back
- Sections without items are not shown
- Inside a section, items keep the overall order
- A section heading shows the status icon, the name, and the count
- Next to the waiting heading, a quiet note says "上から順に着手します" (Started from the top)
  - It explains the order next to the list instead of in a page description
  - It sits outside the heading element so it does not join the heading's name
- The unfinished view lists every item without paging
  - Reordering waiting items needs the whole order
- Reordering works only inside the waiting section
  - The factory starts only waiting items, from the top
- The done view is one list without sections
- The done view is ordered by finish time, newest first
  - The finish time is when the PR result was taken in and the item became done or canceled (`work_items.finished_at`)
  - It is not when the PR was created
    - An item merged days after its PR was created is then ordered by the day it finished
- In the done view, a row shows the result (done or canceled) at the left instead of the kind
- In the done view, a row shows the finish date at the right end instead of the creation date
- A list row's date leaves out the year when it is the current year (for example "12/04")
  - Other years include the year (for example "2025/12/04")
  - The year is left out the same way as in the start date of an attempt on the runs tab
- Rows in the done view have no rank column and cannot be reordered
- The done view first loads 50 items
- If more follow, "さらに表示" (Show more) sits below the list and adds 50 items when pressed
  - The button disappears once nothing more follows
  - The number of items to load is kept in the URL's `limit`
    - So reloading, "Back", and the reload every 5 seconds load the same number
  - Raising the number adds no history entry and keeps the scroll position
  - Added rows grow in like rows entering any other list (`ROW_PRESENCE`)
  - Focus moves to the link of the first added row
    - The pressed button disappears once nothing more follows
  - While loading, the old list and the button stay and no waiting indicator is shown
- The server limits how many items one load can read (1000)
  - Once that many are loaded, "さらに表示" is not shown even if more follow
  - When that many are loaded and more follow, a quiet sentence "表示できるのは新しい 1000 件までです。" (Only the newest 1000 can be shown.) takes the button's place
    - So the remaining items are not hidden without a word
- When the unfinished view is empty but there are finished items, it says "未完了の作業項目はありません。" (No unfinished work items.)
- When the done view is empty, it shows a single sentence
  - The add button is already to the right of the heading, so the empty state does not repeat it
- Reloading the unfinished list reads only the number of finished items
  - So the reload every 5 seconds does not read the ever-growing finished items
- When a detail page was opened directly, "Back" moves to the done view for a finished item and to the unfinished view otherwise

## Row status details

- A row gets one extra line under its title, depending on its status
  - Running: the phase and the elapsed time (for example "実装 · 12 分")
  - In review: the PR number (for example "PR #34")
  - Done and canceled: the PR number, if there is a PR
  - Failed: a sentence giving the failure reason
  - Waiting, when the factory cannot start it: a sentence giving the reason
  - Other statuses get no extra line
- The fixing phase adds the attempt number and the limit (for example "直し 1/2")
  - When the factory state could not be loaded and the limit is unknown, only the attempt number is shown
- The PR number is a link that opens the PR on GitHub
  - It sits above the link that covers the whole row, so the PR link can be pressed
- At narrow widths too, the extra line sits above the line with the number, kind, and product
  - The status is what you read first when you come back
- The elapsed time changes once a minute
  - Numbers changing every second while you read are unsettling
  - The clock runs only while some row shows an elapsed time
- The elapsed time uses `tabular-nums` so its digits keep their width
- When the phase changes, the old text is replaced at once and the new text fades in place (`SELECTION_FADE`)
- The extra line enters and leaves with its height (`HEIGHT_REVEAL`)
  - For example, when a reload finds out later why the factory cannot start an item
- Run details get no tooltips
  - This covers the list rows, the run details on the detail page, and the status line in the sidebar
  - Failure reasons are shown as sentences in the row and on the detail page

## How factory status changes are shown

- A row whose status the factory changed shrinks out of its old section (`ROW_PRESENCE`)
- The row grows into its new section (`ROW_PRESENCE`)
  - Like an added row, its background lights up faintly and fades
- Rows do not slide between sections with `layout`
  - They would jump over the rows of the sections in between and look like a reorder
- Sections themselves also enter and leave with their height (`ROW_PRESENCE`)
  - When a whole section enters, the section grows, so its rows do not grow and only their background lights up
- A row that became done or canceled shrinks out of the unfinished view, and the done count goes up
- While the done view is open, a finished row grows in at the top (`ROW_PRESENCE`)
- Rows whose status did not change make no enter or leave motion
  - They are only pushed by the sections above growing or shrinking
- On opening the screen and on reloading, sections and rows whose status did not change do not move
- Status changes show no toast
  - The person is away, so seeing the sections on return is enough
  - Toasts piled up while away would cover the screen on return

## Run details on the detail page

- A work item's detail page has the tabs "説明" (Description) and "実行" (Runs) below the heading
  - So that run details are not pushed below a long description
  - The URL is `/items/:id` for the description and `/items/:id/runs` for the runs
  - The tabs behave like the product page tabs (links, underline, focus, and a frame that is not re-created)
  - The name "実行" comes with the number of runs
  - With no runs yet, it has no number, and the tab's body says "実行はまだありません。" (No runs yet.)
- On a work item's detail page, the current run's details go in the properties panel
  - "段階" (step), "時間" (time), "金額" (cost), and "PR" follow "状態" (status)
  - The current run is the newest run
  - An item that went back to waiting shows no current run properties
    - The earlier runs stay in the "実行" tab
  - The PR is shown only when there is one
- "状態" does not show the failure reason
  - The failure reason is shown inside the attempt in the "実行" tab
- The "段階" property shows, as text, the name of the stage to show and its position in the list (for example "検証 3/4")
  - The narrow panel could not fit the stage list once more stages are added
  - A running run shows its current stage
  - A failed run shows the stage where it stopped
  - A succeeded run shows the last stage
  - Fixing counts as the verifying stage, and a second line adds the attempt number and the limit (for example "直し 1/2")
  - When the stage changes, the old text is replaced at once and the new text fades in place (`SELECTION_FADE`)
- "時間" and "金額" show the limit next to the value (for example "12 分 / 1 時間" and "$1.23 / $10.00")
  - The limit is the current setting
  - The time limit is written in the same units as the elapsed time
  - When the factory state could not be loaded, the limit is left out
  - A running run's time counts from its start to now and changes once a minute
  - The time limit counts only the time the agent and the `setup` and `checks` commands were running
  - So a running run's time can read a little above the limit
  - A finished run's time is the time the run was active
  - The digits use `tabular-nums` to keep their width
- For a waiting item the factory cannot start, the reason is shown under the "状態" value
- The "実行" tab lists the run attempts vertically, newest first
  - It lists them even when there is only one run
  - A new attempt grows in with its height (`ROW_PRESENCE`)
    - So that the attempts below are pushed down without jumping
    - Opening the screen and reloading do not move the attempts already there
    - The first attempt also grows in, replacing the empty sentence
  - Each attempt has its result icon on the left, joined to the next attempt's icon by a thin line
  - The icons follow the same mapping as the list sections (failed, succeeded, running)
  - The running icon turns slowly
    - It shows that work is going on
    - With reduced motion, it does not turn
  - The attempt header shows the attempt number, the result, the start date and time, the time, and the cost
  - The start date leaves out the year when it is the current year (for example "12月4日 13:05")
    - This keeps the header note short so it fits narrow widths more easily
  - When the width is not enough, the part from the start date and time moves to a second line of the header
  - When there is a PR, a line below the header holds a link that opens it on GitHub (the same form as "PR #n" on list rows)
    - Pressing it does not open or close the attempt
- An attempt opens and closes with the button in its header
  - The newest attempt starts open and the others start closed
    - So that the progress of a running attempt is visible as soon as the tab opens
  - The open state is kept only while the screen is open
    - Moving between tabs and reloading do not change it
  - The arrow at the right of the header points down when open (`SIDEBAR_LABEL_TRANSITION`)
  - The body enters and leaves with its height (`HEIGHT_REVEAL`)
  - A succeeded attempt has nothing more to show than its header, so it cannot be opened
    - When an open running attempt succeeds, its body folds away with its height
- The stage list goes at the top of the attempt body
  - A failed attempt has the failure details below it
  - A running attempt has one sentence below it that points to the "段階" property
  - When a running attempt fails, the sentence and the failure details swap with their height (`HEIGHT_REVEAL`)
    - So that the attempts below do not jump at once
- The failure details show the failure reason as a sentence
  - They show the name of the check that did not pass, if there is one
  - They show the output tail in a box, if there is one
    - Lines in the box do not wrap and scroll sideways
    - The box has a maximum height, and the rest scrolls vertically
    - The output of the check that did not pass is shown without its first line, which names the check
      - The name of the check is already shown just above
    - When that check printed nothing, "検証は何も出力しませんでした。" (the check printed nothing) is shown instead of the box
      - An empty box looks broken
- The stage list puts each stage's mark on top and its name below, and joins the stages with lines
  - The list is drawn from the stage data and does not assume a number of stages
  - More stages, such as requirements and design, are expected to be added
  - The lines have a maximum length, and the list is aligned to the left
    - So that a few stages do not stretch across the whole width
  - A finished stage shows a filled circle with a check
  - The current stage shows the running icon
  - A failed attempt shows a circled × at the stage where it stopped, and the lines after it are not filled
- When the named list does not fit the width, only the marks and short lines are shown, without names
  - Below them goes the same text as the "段階" property (for example "検証 3/4")
  - It is not turned into a vertical list
    - It would double the vertical line of the attempt list
  - Which form to use is decided by measuring the width of the named list, not by the number of stages
- When the run moves to the next stage, the line to that stage fills from left to right
  - The marks change once the fill reaches them
  - The check on a finished stage pops in (`CHECK_SPRING`)
  - The running icon on the current stage fades in and turns slowly
- When the run fails, a circled × fades in at the stage where it stopped (`SELECTION_FADE`)
  - It does not shake, for the same reason as "Shaking when a save fails" in "Animations left out"
- With reduced motion, lines and marks change at once, and the check only fades in
  - The running icon does not turn either
- Opening the screen, reloading, and opening an attempt move neither the lines nor the marks
- The fixing attempt line enters and leaves with its height (`HEIGHT_REVEAL`)
  - When the attempt changes, the old text is replaced at once and the new text fades in place (`SELECTION_FADE`)
- When a reload adds or removes property rows, they enter and leave with their height (`HEIGHT_REVEAL`)
  - For example, when a run starts, when the item goes back to waiting, and when a PR is opened
  - The sentence giving the reason the factory cannot start the item moves the same way
  - The spacing between rows moves together with the height
    - Spacing left until the end would make the properties below jump the moment the row is gone
- Tooltips follow the rule for run details ("Row status details")

## Retrying

- A failed or canceled work item can be put back to waiting with "やり直す" (retry)
  - Its place in the order does not change
- There are two ways in: the button to the left of "編集" (Edit) in the top band of the detail page, and ⌘K opened on the detail page
  - Both appear only for failed and canceled items
  - It acts on the whole item, so it sits next to "編集"
- When the status changes, the button enters and leaves with opacity (`SELECTION_FADE`)
  - It is the leftmost of the buttons aligned to the right end of the band, so "編集" and "…" do not move
- While retrying, the button follows the same rule as save buttons (`PendingLabel`)
- On success, it finishes after the reload
  - No toast is shown
    - The "状態" value changing to waiting is the result
  - When the pressed button disappears and focus is lost, focus moves to the main heading
  - Pressing the button while it fades out does nothing
    - A second request would be refused and report that the status had changed
- Failures are shown with an error toast
  - When the item is gone or its status had changed, the screen reloads first and then shows "この項目の状態が変わっていたため、やり直せませんでした。"
  - Other failures show "やり直せませんでした。もう一度お試しください。"

## Reordering

- Rows of the waiting section are reordered by grabbing them anywhere
  - This matches Linear's lists
  - Releasing without moving opens the detail as before
  - Once the row starts moving, releasing it does not open the detail
- Only the left mouse button grabs a row
  - Holding ⌘, Shift, or another modifier does not grab
    - This keeps ⌘ + click for opening in a new tab
  - Touch does not reorder
    - A tap opens the item and a swipe scrolls
- Text in list rows cannot be selected
  - It would clash with pressing and moving a row
- With the keyboard, ⌥+↑ / ⌥+↓ (Alt on non-Apple devices) on a row's link moves it one step
  - The link carries an invisible description of these keys
  - Focus stays on the moved row's link
  - When the row leaves the viewport, the page scrolls just enough to show it
- Each move is announced through `aria-live` as "n 番目に動かしました。"
  - A mouse drop is announced the same way
- With the mouse, the screen's order changes during the drag
- With the mouse, a save is sent at drop if the order changed
- With ⌥+↑↓, each press changes the screen's order
- With ⌥+↑↓, each press sends a save
- The save sends the moves one at a time, in order
  - After the last move is sent, the list reloads once
  - While a row is grabbed, and until the saves and the reload finish, the reloaded order is not applied
    - This keeps rows from jumping back during back-to-back reorders
  - Rows deleted elsewhere shrink away at once
  - Title and kind changes apply at once
  - Rows added elsewhere, and rows restored, appear after the saves and the reload finish
- No success toast and no "Undo"
  - The row staying where it was dropped says enough, and moving it again undoes it
- When a save fails, the remaining moves are dropped, an error toast appears, and the list reloads
  - Rows slide back to the saved order
  - When the list had changed (404 / 409): "一覧が変わっていたため、並べ替えを保存できませんでした。"
  - Otherwise: "並べ替えを保存できませんでした。もう一度お試しください。"
- A grabbed row is lifted with a background and a shadow
  - They sit on a layer inside the row
    - So they do not overlap the row's hover color (a CSS `transition`)
  - The row does not change size
  - From grab until the dropped row settles and its shadow fades, the list's frame does not clip the shadow
  - While grabbed, the separators above the row and above the next row are hidden
- From grab until the dropped row settles and its shadow fades, other rows show no hover or press color
  - Colors lighting up as rows pass under the cursor look like flicker
- While a row is grabbed, the cursor is a grabbing hand
- Reordering motion uses a shorter value than the selection slide (`SELECTION_SLIDE`)
  - A drag interrupts it many times, and a long one feels heavy
  - Rank numbers change at once when the order changes
- With reduced motion, the dropped row settles at once
- The rank on the left is the rank among waiting items in the overall order
  - Items that are not waiting are not counted
  - It shows only the order in which the factory starts items
- Moving a waiting item does not change where items that are not waiting sit in the overall order
- Reordering in a product page's list also changes the overall order
  - There is one order overall, and the factory works through it from the top
  - Rank numbers show the rank among all waiting items (they skip, as in 1, 4, 7)
  - "n 番目に動かしました。" states the same rank
  - A moved item is placed right after the visible item before it
  - When moved to the top of what is visible, it is placed right before the next visible item
  - The reordering state holds every item and is filtered when drawn

## Forms

- Screens do not state the input rules (such as maximum lengths) up front
  - This keeps the canonical rules in one place, the server's domain layer
  - Any text that touches a rule is built from an error code or a value that the server returns
  - Example: the note shown once the limit is reached (see "when the limit is reached" below)
- Errors appear below the field they concern
  - `aria-invalid` and `aria-describedby` tie them to the field
- When a save fails, focus moves to the first field with an error
- Network failures and server errors appear near the save action
  - The input is kept
- An input outside a dialog (registering a repository or a GitHub owner) follows the same rules as a dialog
  - The saving state
  - Enter during IME composition
  - How errors appear
- An input outside a dialog stays fixed above its list
  - The input then does not move down each time something is added
- When saving from an input outside a dialog succeeds, the input is cleared and focus stays in it
  - The next one can then be added right away
  - Both success and failure are announced to screen readers (`aria-live`)
  - If focus was moved out of the form while waiting for the save, it is not pulled back
- An input outside a dialog shows errors that belong to no field below it too
  - The save action sits next to the input
- The number fields on the settings screen (the agent settings) follow the same rules as an input outside a dialog
  - Each row is saved with its own "Save" button
  - The screen does not check ranges and sends the input as typed
    - Error text is built from the range the server returns
  - When a row has two fields, errors appear below the row of fields, in field order
  - When a row has two fields, each error starts with the field's name
    - Example: "時間は 5 から 480 の整数で入れてください。" (Time must be a whole number from 5 to 480.)
    - Which field an error is about then does not rely on the red border alone
    - Rows with one field leave the name out, since the error is clearly about the field right above
  - A successful save does not clear the fields
    - They show the current value rather than add something
  - After a successful save, the button's text briefly turns into a check mark
    - The field values do not change, so nothing else shows that the save worked
    - The mark is laid over the hidden text, so the button keeps its width
  - After a successful save, "Saved." is announced to screen readers
  - A successful save shows no toast
    - The mark on the button and the announcement say enough
  - When a reload changes a value, only the fields the user has not touched follow the new value
    - A field still showing the previous value counts as untouched
    - A reload then never wipes a value being typed
- When the limit is reached and nothing more can be added, the input and the add button look unavailable
  - A note below the input says the limit is reached and how to add more
  - The value of the limit comes from the server
  - They use `aria-disabled`, not `disabled`, and keep taking focus
    - So that focus is not lost right after the add that reaches the limit
- If the product is gone when registering a repository (deleted in another tab, for example), the screen reloads without an error
  - The settings tab becomes "not found", and the product disappears from the sidebar
  - The input disappears with the screen, so focus moves to the main heading

## Properties

- Properties, such as those of a work item, are shown as label and value pairs
  - Values listed alone do not say what they are
  - The pairs are written as a `<dl>`
    - Screen readers then convey each label and value as a pair
- The kind and the status are shown as an icon and text
  - The icon is decoration, so it is hidden from screen readers
  - Screen readers convey the text
- The mapping from the kind and the status to icons lives in one place
  - Every screen then shows the same icons
  - It lives in `src/client/features/work-items/components/kind-status-label.tsx`
- A work item's number is shown in the form `#12`
  - In the list, the wide layout puts it to the left of the product column
  - In the list, the narrow layout puts it at the start of the line under the title
  - It is kept apart from the rank at the left edge
    - Two numbers side by side make it unclear which is which
- In the details, it is shown first among the properties, labeled "番号"
- The repository property is shown only when the product has two or more repositories
  - With one repository, that one is used
  - The same holds in the add and edit dialogs
- Changing the product clears the chosen repository
- In editing, going back to the saved product restores the saved repository
- In the details, the repository comes right after the product property

## What a row lets you press

- A whole row is pressable only when the row's main action is moving inside the app
  - Example: a row in the work item list opens the details wherever it is pressed
- In lists of registered things (repositories and GitHub owners), a row's main action is the "…" menu
- In those rows, only the name text and the arrow (↗) next to it open GitHub
  - The underline also appears only when the pointer is over them
  - Hovering the empty part of the row changes nothing
  - So that the area that looks pressable is the area that is pressable
  - So that pressing the empty part does not unexpectedly open a page outside the app

## Color

- Distinctions such as the kind and the status are not shown by color
  - Colors would clash with the accent color the user picks
  - They are shown as an icon and text instead (see "Properties")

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
