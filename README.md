# Synapse

**An infinite canvas for mind maps and diagrams. Everything on it moves on springs.**

React + TypeScript + Vite. No canvas library, no state library, no UI kit: the renderer, physics,
layout, ink, hit testing, camera and share links are all written for this project, and React is the
only runtime dependency.

---

## What makes it different

| | |
|---|---|
| **Everything is a spring** | The document stores only *target* positions. Every node's on-screen position, size and presence chases that target with a damped spring, every frame. Because of that, layout changes, undo/redo, collapsing, re-parenting and time travel all animate with no animation code of their own. |
| **Time machine** | History is an array of immutable snapshots that share structure. Open the clock and scrub through every change, or press ▶ to replay the board being built. The demo board ships with its own construction history. |
| **The board lives in the URL** | *Share* serializes the board, compresses it with the browser's native `CompressionStream('deflate-raw')`, base64url-encodes it and puts it in the URL fragment. Fragments never reach a server, so there's no backend, no account and no tracking. The demo board fits in about 2 KB. |
| **Smooth zoom that travels like a camera** | Long jumps (palette "jump to", fit, minimap) use van Wijk & Nuij's *smooth and efficient zooming and panning*: zoom out, travel, zoom in. Wheel zoom is damped and anchored to the cursor, and panning has momentum. |
| **Mind maps that feel like XMind** | Balanced tidy-tree layout. `Tab` adds a child, `Enter` a sibling, and typing renames. Drag the ⊕ handle to pull a new branch out. Drag a topic onto another to re-parent it, or drop it anywhere else and it springs back home. Branches are tapered bezier ribbons with color gradients, and selecting a topic sends a signal pulse along its path from the root. |
| **Paste an outline → get a map** | Paste any Markdown or indented list (headings, bullets, numbers, checkboxes) and it becomes a mind map, then the camera flies to it. |
| **Diagramming** | Rectangles, ellipses, decision diamonds and sticky notes (each tilted slightly by a hash of its id), free text, and connectors with marching-ant flow and shape-aware clipping. There are smart alignment guides with snapping, corner resizing, `Alt`-drag to duplicate, and marquee selection. |
| **Ink** | A pressure-sensitive pen that uses real pen pressure and fakes it from velocity for mouse and touch. It records coalesced pointer events, smooths the line, and builds the outline from offset normals with round caps. There's also an eraser and a fading laser pointer for presenting. |
| **Level of detail** | Off-screen culling, and text that's too small to read is drawn as bars instead of glyphs. |
| **Details** | A command palette with fuzzy search that also jumps to any topic, a contextual inspector that follows the selection, a live minimap, light and dark themes (dark has a parallax star field), pinch-zoom on touch, and support for reduced motion. |

## Architecture

```
src/
  core/          pure logic — no React, no DOM rendering
    types.ts       Doc = { nodes, links, strokes }  (immutable)
    doc.ts         operations, tidy-tree layout, cached indexes (WeakMap by identity)
    store.ts       external store + snapshot history (useSyncExternalStore)
    camera.ts      momentum, damped zoom, van Wijk fly-to
    freehand.ts    pressure → variable-width outline (Path2D)
    outline.ts     Markdown/indent parser + demo board (with its own history)
    share.ts       deflate-raw + base64url codec for share links
    text.ts        font specs, measuring, cached word-wrap
  canvas/        the engine
    renderer.ts    rAF loop, per-node springs, Canvas2D drawing, minimap, PNG export
    gestures.ts    pointer/wheel/touch state machine, snapping, pinch
    hit.ts         hit testing for shapes, handles, ink and connectors
  ui/            React chrome (toolbar, inspector, palette, time machine, …)
  actions.ts     every command, shared by keyboard, menus and palette
```

**Three-layer state.** The *document* is an immutable value: an undo step is one snapshot.
*Interaction* state (hover, drag, guides, drafts) is a mutable object that the renderer reads each
frame, so dragging never re-renders React. *UI* state (tool, selection, modals) lives in the store.
React renders only the chrome around the canvas. Inside the canvas, nothing goes through React.

## Run it

```bash
npm install
npm run dev
```

## Deploy to GitHub Pages

Pick either option. Both work under any repository name, because Vite is configured with `base: './'`.

**Option A: push and you're done (recommended).**
1. Push this folder to a GitHub repository on the `main` branch.
2. In the repository, open **Settings → Pages → Source** and choose **GitHub Actions**.

From then on, every push to `main` builds and publishes the site with
`.github/workflows/deploy.yml`. The site appears at `https://<user>.github.io/<repo>/`.

**Option B: one command from your machine.**
```bash
npm run deploy
```
This builds and pushes `dist/` to a `gh-pages` branch. Then set **Settings → Pages → Source** to that branch.

## Shortcuts

Press `?` in the app or open the command palette with `Ctrl/⌘ K`. The essentials:
`Tab` child · `Enter` sibling · type to rename · `/` collapse · `Space`+drag pan ·
`Ctrl`+scroll zoom · `⇧1` fit · `Ctrl Z` undo · `Alt`+drag copy · `V H M S R O D T A P E L` tools.
