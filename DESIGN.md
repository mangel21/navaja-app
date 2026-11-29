# Navaja · Design

Operate surface: a working desktop tool. The world lends type, palette, density and one signature move; the layout and controls are the standard ones.

## Palette (strict monochrome, user decision)

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0b0b0c` | window ground, title bar (DWM caption colour) |
| `--rail` / `--panel` | `#0e0e0f` / `#111112` | sidebar, inspector, page wells |
| `--raise` / `--raise-2` | `#18181a` / `#202023` | hover, active nav, pressed segments |
| `--line` / `--line-2` | `#222225` / `#333337` | hairlines, control borders |
| `--fg` / `--fg-2` / `--fg-3` | `#ededeb` / `#a8a8a4` / `#82827d` | text levels (all ≥ 4.5:1 on `--bg`) |
| `--paper` | `#f2f2ef` | the only "accent": primary button, selected chips, filled tags |
| `--ok` / `--err` | `#63c993` / `#ff7a6e` | states only |

### Themes (2026-10-30, user request)

The table above is **Negro**, the default. Ajustes → Apariencia adds three more, each mapped onto the same tokens from a published palette: **Grafito** (GitHub Dark Dimmed), **Claro** (GitHub Light) and **Crema** (Flexoki light). In the light ones `--paper` is dark and `--ink` light, so primary buttons, selected chips and filled tags invert. Rules:

- No literal colours in the sheets: hover borders use `--line-3`, floating backgrounds `--veil`/`--scrim`, glows `rgba(var(--glow), a)`, the checkerboard `--check-a/b`, the Convert diagram `--fl-*`. Literal values are only for shadows, masks, the white page sheet and the `difference` text of the format tag.
- The format tag needs a backdrop for its `difference` text: in the light themes `.tag` gets `background: var(--bg)`.
- File-type tints have darker variants for the light themes (`files.css`).
- `ui/js/theme.js` applies the theme, makes the waves re-read their colours and repaints the Windows title bar (`Api.window_theme` → `winshell.title_bar`). `winshell.THEME_COLORS` paints the window and title bar before the UI loads (main window and floating windows); keep it in sync with `--bg`, `--rail` and `--fg`.
- The PDF reader keeps its own light/dark switch (T).
- Class names in per-view sheets must be prefixed (`pv-`, `fx-`…): an unprefixed `.chip` and `.dot` in `pdfview.css` broke the Convert format chips and the Ajustes status dots.

## Type

- Barlow 400/500/600 (self-hosted, OFL): all UI text. Its DIN/road-sign lineage carries the industrial tone.
- Barlow Semi Condensed 500/600, uppercase, +0.06em: format codes only (JPG, MP4…), because they are codes.
- JetBrains Mono 400: paths, URLs, numeric readouts. Never decorative.
- Tabular figures everywhere. Scale: 22 view title · 16 group title · 14 body · 12.5 meta.

## Signature move: the format tag

`HEIC → JPG` is a bordered tag that fills with paper white from left to right as the job runs (`--p`), with the text in `mix-blend-mode: difference` so it stays legible over the fill. Indeterminate jobs show a band flowing through it. Done = solid white in the working list; in the history it returns to outline so a long list is not a wall of white. Error = red outline and text.

## Components

- Shell: 208 px rail · content · 340 px inspector (Convertir). Views: Convertir, PDF, Descargar, Abrir, Actividad, Ajustes.
- Rows 64 px with 44 px thumbnails (photo, video frame, waveform, isometric 3D render, first PDF page).
- Segmented controls for ≤4 short choices (two columns when labels are long), chips for output formats, switches, thin range sliders.
- Empty states are spec sheets (type · in · out) generated from the catalogue.
- Radii 4–6 px; one elevation (page sheets and toasts get a real soft shadow).
- Mark: a snap-off cutter blade, five segments at 45° (`scripts/crear_icono.py`).
- Batch tabs (Convertir): «Nueva» plus one tab per submitted batch; a 2 px bar under each tab fills with paper white like the format tag. Finished tabs show «Lista» (ok) or the error count (err) and can be closed.
- Batch flow (`ui/js/flow.js`): SVG, three branches each side. Up to ten previews from the batch leave the left branches with an outline tag of their source format, shrink as they cross the central bar and land on the right with a filled tag of the target format. The trip is a decorative loop; only the bar is real progress (size-weighted, cancelled files excluded), with a soft white glow and a bright head. Reduced motion: no trips, the bar still fills.

## Abrir (player and viewer, 2026-10-29)

Behaviour borrowed, look kept. The audio player takes its feel from Untitled (iOS) and the image viewer its handling from Zeiger, both redrawn in Navaja's own language: strict monochrome, Barlow, hairlines, paper white as the only accent.

- **Tape waveform** (`ui/js/wave.js`): mirrored 2 px bars with 2 px gaps, 42 px per second, scrolling under a fixed centre playhead (2 px paper line with a soft glow; Untitled's is yellow, ours stays white). Played bars `--wave-played`, unplayed `--wave-rest`, not yet decoded `--wave-pending` dots; the edges fade with a mask. Peaks stream in while FFmpeg decodes, so the waveform draws itself left to right and each bar grows in over 320 ms. Drag = tape, click = jump, wheel = scrub, Ctrl + wheel = zoom.
- **Disc**: the cover as a circle that turns once every 24 s while playing. Without a cover, a vinyl with fine grooves and a paper label carrying the format code (MP3, FLAC…) in Barlow Semi Condensed, the same code language as the format tag.
- **Deck**: disc, title (26 px), artist · album, a technical line (codec chip + mono kbps · kHz · size), tape, mono clock, transport (shuffle, previous, 64 px paper play button, next, repeat; pressed state = paper dot), foot with speed chip, whole-track overview (the tape's visible window shaded) and volume. Queue on the right (320 px): the folder in Explorer order, the current row with three animated bars.
- **Mini player**: in the rail, above Ajustes, whenever audio plays and the deck is not on screen. Same tape at 16 px/s with its own playhead.
- **Image viewer** (`ui/js/imageview.js`): photo fitted edge to edge; wheel zooms towards the cursor up to 128×; nearest-neighbour from 2×, pixel grid from 8× (opacity ramps 0.12 → 0.40 up to 24×); transparency checker drawn in screen space behind the visible part only; bottom bar with name, size · format · weight · EXIF date · camera, pixel readout (x · y · swatch · hex) and zoom chip. Side arrows fade after 1.5 s idle. F hides rail and header (focus mode).

## Video (2026-10-30)

The picture rules: black ground in every theme (a screening room), chrome floats over it on a bottom scrim and leaves after 2.2 s still (`data-idle`), with fixed white-on-black colours because the backdrop is the image, not the theme. Same language otherwise: Barlow, mono time readouts, hairline chips, paper white as the only accent.

- Timeline: 3 px track that grows to 5 px on hover, received range in 30 % white, played part white with a soft glow, knob only on hover or drag. Hover shows a storyboard frame (keyframes every few seconds, one sprite from Python) with a mono time chip.
- Gestures over the picture: drag sideways to scrub (full width = 90 s or the whole clip), with a centred time chip (`0:10 +0:04`); press and hold = 2× with a top badge; wheel = ±5 s; click = play/pause with a centre flash that grows and fades; double click = full screen.
- «Al vuelo»: a small outlined uppercase tag next to the technical line when FFmpeg is converting while you watch.
- Folder list (L): 300 px panel over the right edge, 80 × 45 thumbnails, current row raised.

## Floating windows (2026-10-30)

A frameless Windows window (sizable border, native shadow, Windows 11 rounded corners, Aero Snap), our own 32 px bar: blade mark, title, pin (siempre delante · normal · siempre detrás, remembered), «Volver a Navaja», close (red on hover, like Windows). Over video and photos the bar floats on a scrim and leaves with the controls; in the mini player it is a small veil of buttons in the top right corner on hover.

- Mini player (reworked after his feedback: it looked lopsided): three rows. Top: 48 px turning disc with title and artist. Middle: the tape at full width with its playhead in the exact centre. Bottom: a 1fr · auto · 1fr grid so the transport (38 px paper play button) sits in the centre of the window, the mono clock on the left and speed + mute on the right. Default 400 × 176; taller windows grow the disc, under 140 px the top row goes.
- Motion: the view in the main window shrinks towards the bottom-right corner (340 ms) while the little window fades and scales in (380 ms); docking does the reverse. Reduced motion: none.
- Main window while something is out: a row per floating thing at the top of Abrir («El reproductor está en una ventana aparte», Traer aquí, Cerrar).

## PDF reader (2026-10-30)

The one place the app is light: the document is white paper and the reader's chrome is a paper-toned island inside the black shell (user decision: easier to read, and it tells the reader apart). Same language: Barlow, hairlines, ink black as the only accent, no colour except the annotation marks. A toggle (T, or the moon/sun in the bar) switches to a dark theme where pages are inverted with a filter and marks switch to screen blending. Tokens live in `ui/css/pdfview.css` as `--pv-*`.

- Layout: tab strip, one 46 px toolbar (sidebar, page box, zoom, fit, layout · highlighter, note, search, theme, more), sidebar 252 px (thumbnails · outline · annotations · search results), pages on a cool grey well with one soft sheet shadow.
- Marks: five soft highlighter colours, multiply-blended over the page; underline and strike are 1.3 px lines in a darker tint. Comments are a floating card anchored under the quote (colour dots, quote, text, delete) and a small pin; the same comments are listed in the sidebar and can be copied as Markdown.
- Speed: only visible pages exist in the DOM; page images come from the local server at the screen's resolution (JPEG via Pillow, ~5 ms/MP); beyond 26 MP only the visible crop is rendered. Text layer for selection is built per page on demand.
- Saves into the PDF itself (standard Highlight/Underline/StrikeOut/Text annotations) as an incremental update on a copy, then swaps the file; a backup goes to `%APPDATA%/Navaja/backups` before the first write of a session.

## Files explorer (2026-10-30)

Operate surface, same shell: rail item «Archivos» (Ctrl+5), place list 208 px · file list · optional 300 px details pane. Rows 30 px with 17 px icons, tabular figures, sortable headers, one selection style (`--raise-2`), a 1 px outline for the keyboard cursor. Grid view uses 132 × 134 tiles with real thumbnails. Drop targets fill with paper white. Context menu and rename field follow the rest of the app (hairline border, one real shadow).

- **Icon tints (2026-10-30, user decision):** the one exception to strict monochrome. File icons carry a muted tone per kind so a folder can be scanned at a glance (`--k-*` in `files.css`: image teal, audio violet, video pink, PDF coral, document blue, slides orange, sheet green, code cyan, archive amber, 3D lime, app steel, font orchid; text and unknown stay grey; folders stay paper white). Only the glyph is tinted, never rows, text or backgrounds. «Iconos en color» in the view menu turns them back to grey.
- **Columns:** fixed widths in CSS variables (`--col-tpl`, `--col-w`), so dragging a header edge never repaints a row; a 10 px grab zone with a 1 px hairline, double-click autofits with `canvas.measureText`. The list ends after the last column: the empty strip on the right (and below the rows) is where a rubber band starts. Search results add a mono «Carpeta» column.
- **Rubber band:** 1 px paper line at 55 % over a 7 % paper wash, square-ish corners. Only the icon + name of a row are draggable; anywhere else starts the band.
- **Palettes:** Ir a carpeta (Ctrl+P) and the shortcuts sheet (F1) are floating sheets at the top of the view, `--raise` with one real shadow; the active row gets a 2 px paper bar on its left. Quick look (Space) and batch rename (F2 with several) are full sheets over the window in the same language.

## Direction contract

THESIS: a workbench, not a website; the file list is the instrument and refuses cards, gradients and emoji.
OWN-WORLD: graphite black, paper white, hairlines, Barlow; format codes as stamped tags.
STORY: drop files, see what each becomes, choose where it goes, watch the tags fill.
FIRST VIEWPORT: rail left, file list centre, inspector right with the white primary action at its foot.
FORM: brief-pinned (dark, white text, industrial, strict monochrome); concept-seed not run because the user pinned the world. seed: none (unavailable)
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

## Finish review (2026-10-29)

Checked on real renders (headless Edge via `scripts/servidor_dev.py` and the pywebview window at 150 % scaling). Detector: one false positive (centred drop frame, padding added) and the indeterminate tag animation flagged as a marquee, kept on purpose because it only runs while a job has no measurable progress. Rasters: `ui/navaja.ico` and `ui/navaja.png` are generated by `scripts/crear_icono.py`; fonts from Fontsource (OFL); icons from Lucide (ISC).
