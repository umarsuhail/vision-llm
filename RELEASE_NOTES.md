# Release notes

Changes are described here. Commit messages, branch names and pull request titles are numbers only.

## Unreleased

Faster first load and smoother screens. Nothing about how features work has changed.

### Faster

- **Icons are built in.** The page no longer downloads the Font Awesome stylesheet (about 22 KB gzip, render-blocking) and font (about 156 KB) from a third-party CDN. Icons now ship as small inline SVGs (Lucide, ISC licence), so they also show without internet access instead of as empty boxes.
- **Settings load when needed.** The settings dialog is split out of the first download and fetched in the background once the page is idle, so it still opens at once.
- **Smaller caption cache.** The page's caption cache is a small built-in class (`lib/lruMap.ts`, with tests) instead of the lru-cache package. The server's rate limiter still uses lru-cache.
- **Less repainting.** The paused button's glow fades a ring's opacity instead of animating its shadow, and six `transition: all` rules now name only the properties that change.

First-load JS for a modern browser on `/` went from 199.7 KB to 193.4 KB gzip (650 KB to 629 KB raw), measured from the production build.

### Better looking

- **Sidebar resize.** Dragging the sidebar edge keeps the resize cursor, stops text from being selected, and stops the layout from easing behind the pointer.
- **Lock button.** Its locked colour moved from an inline style into the stylesheet, so it also gets a hover state.
- **Keyboard focus.** Font size, sidebar, permission, toast, close and mic buttons now show the same focus ring as the footer buttons, and the prompt box's focus glow is easier to see.
