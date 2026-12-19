# The Nexus brand

The mark, the wordmark, and the rules for using them.

Open `nexus://brand` for the same thing, live, inside the product.

---

## 1. The identity

**Black and white.** A near-black field, a hairline grey for edges, and
white for anything that matters. The accent *is* the foreground, so
"emphasis" stops being a question of colour and becomes a question of
weight and contrast.

This is the default theme, and because every colour in the application is a
token, adopting it restyled the whole product — every glow, every gradient,
every hairline — without a single component being touched.

The green identities are still shipped, as opt-in themes, and so are two light
ones. Nothing was lost; the green became a choice rather than a constraint.

| Theme | What it is |
| --- | --- |
| **Obsidian** | Black and white. The default. |
| Apex | Emerald and lime on black — the original Nexus identity. |
| Nocturne | The classic green-on-black. |
| Vertex | Deep matrix green, darker and lower contrast. |
| Daylight | Clean, high-contrast light theme with a deep green accent. |
| Paper | Warm neutral light theme — newsprint instead of glass. |

The mark ships in both: monochrome as the default, and the green version as
`-accent.svg`.

---

## 2. The mark

**"The Gate"** — a geometric **N** whose diagonal is interrupted at its centre
by a bright diamond.

The N is the initial. The interruption is the idea: *nexus* is the point where
separate things meet, and the mark shows exactly that — a wire that would run
through, and the join that makes it one thing rather than two.

![The Nexus mark](../resources/brand/png/nexus-mark-512.png)

### Geometry

Everything is drawn on a 100 × 100 grid.

| Element | Value |
| --- | --- |
| Stems | 17 wide, x 13–30 and x 70–87, y 8–92 |
| Diagonal | 17 wide, axis (30, 8) → (70, 92) |
| Break in the wire | y 41 / y 59 |
| Node | centre (50, 50), 17 × 17, a rotated square |

### One shape language

**Every corner in the mark is square, and the node is a rotated square** —
the same shape as the break it sits in.

This is the rule the mark was rebuilt around, and it came from a specific
fault rather than a vague one. An earlier version chamfered the stems' outer
corners, left the diagonal's ends square, and put a soft curve in the
middle. Three corner treatments and two shape languages in one drawing, and
it read as untidy however good each piece was on its own.

One primitive. One treatment. Nothing to reconcile.

### The node fits exactly

The diagonal is 17 wide and centred on x = 50, so it spans 41.5 → 58.5. The
node is the same size, and the break is cut at the same height, so the node's
points meet the wire's cut ends and nothing bulges past.

A node **smaller** than the break floats in it. A node **larger** than it
looks stuck on. This is the only size that reads as fitted, and it is a
sizing rule rather than a matter of taste.

### The diagonal

The diagonal is a parallelogram whose **horizontal** width equals the stem
weight. That is what makes the letter read as an N rather than as an H with a
slash through it — a diagonal measured perpendicular to itself would be a
different width, and the letter falls apart.

### Colour

| Role | Monochrome | Green variant |
| --- | --- | --- |
| The wire | `#E8E8E8` | `#00F58C` |
| The node | `#FFFFFF` | `#B0FF3C` |
| The field | `#0A0A0A` | `#030604` |

In monochrome the node is pure white and the wire is a shade below it, so
the hierarchy survives the loss of hue. The node is still the brightest
thing in the mark, which is the only thing the hierarchy really needed.

### The glow

The aura is a **separate, blurred, semi-transparent copy of the mark behind
it** — not a filter merged onto the shape. Merging a blur with the source
graphic doubles the brightness of the shape itself, which is exactly how a
mark ends up looking like a neon sign instead of a logo. The first draft of
this icon was a neon sign, and it is worth writing down why it was wrong.

---

## 3. The variants

| File | Use |
| --- | --- |
| `nexus-mark.svg` | The bare mark. Transparent. For inline use. |
| `nexus-icon.svg` | The mark on a chamfered badge. The app icon. |
| `nexus-favicon.svg` | The mark simplified for 16 px. The browser tab. |
| `nexus-lockup.svg` | The mark and the wordmark together. |
| `nexus-mark-mono.svg` | One colour, `currentColor`. For embos­sing. |
| `*-accent.svg` | The green versions of all of the above. |

Rendered PNGs are in `resources/brand/png/`, and `resources/icon.png` is the
512 px copy that electron-builder and the window chrome use.

### Why the badge is chamfered

The badge's top-left and bottom-right corners are cut at 56 px. That is the
**product's own shape** — the HUD panels, the wire corners and the permission
prompt all use the same 14 px notch, scaled up. An icon that ignores the
language it belongs to reads as a sticker put on afterwards; one that repeats
it reads as part of the thing.

The chamfer is on the **badge**, not on the mark. The mark is one shape
language of its own, and borrowing the badge's cut for it would put two
different corner treatments in the same identity.

### Why the favicon is a different drawing

At 16 pixels the master mark's proportions fail. The 2-unit clearance
between the node and the wire is 0.3 of a pixel — less than the sampling
grid — so the node dissolves into the wire and the mark becomes a grey
smudge.

So the favicon is redrawn: no glow, a 16-unit node against a 12-unit break,
so the node reads as a bright point of light rather than as a diamond. Same
idea, drawn for a different distance.

---

## 4. The wordmark

**NEXUS**, set in a heavy geometric sans at 0.16 em tracking, filled with the
`120deg` green-to-lime gradient the interface uses (`.nx-gradient-text`).

The lockup scales the mark to 0.45 so its height matches the wordmark's cap
height. The mark in the lockup is the same drawing as the mark everywhere
else, at a different size.

---

## 5. Where it is used

| Where | What |
| --- | --- |
| `packages/renderer/index.html` | Launch splash, favicon, theme colour |
| `packages/renderer/internal.html` | Favicon, theme colour |
| `packages/renderer/src/internal.tsx` | The new-tab masthead |
| `packages/renderer/src/components/BrandPage.tsx` | `nexus://brand` |
| `packages/main/.../window-manager.ts` | The window and taskbar icon |
| `build/electron-builder.js` | The installer's icon |
| `resources/brand/` | The canonical artwork |

**One source.** The artwork lives in `resources/brand/` and nowhere else.

`npm run brand:generate` writes it. The geometry is defined **once**, in
`scripts/generate-brand.mjs`, and the five files — the mark, the badge, the
favicon, the lockup and the single-colour mark, in two colourways — are
generated from it.

That is not fussiness. The artwork is one drawing in ten files, and an
earlier attempt to change the mark by string-replacing across the set
produced a nested `<path>` inside a `<path>` in every file, and the browser
drew a slanted Z. Hand-editing ten copies of the same geometry is a
guarantee that they will disagree.

`npm run build:brand` copies what the renderer needs into its `public/`
folder and inlines the mark into the launch splash, replacing the region
between `<!--NEXUS_MARK-->` and `<!--/NEXUS_MARK-->`. If those markers are
missing the build fails rather than shipping a stale splash.

`npm run brand:render` regenerates the PNGs from the SVGs. It runs Electron
to do it, because there is no SVG rasteriser in the dependency tree and
adding one for this would be a worse trade than using what is already there.

### The XML rule, and why the build checks it

An SVG file is XML, and XML has a rule HTML does not: the string `--` may
not appear inside a comment. HTML's parser shrugs at it; an XML parser
rejects the whole document.

The badge had a section rule written as a row of dashes in its comment. The
consequence was that every browser refused to render it — while the
development renderer, which inlines the same file into an HTML document,
showed it perfectly. The artwork was broken in exactly the place it
matters, and nothing said so.

So `npm run build:brand` checks every SVG for well-formed comments and
fails, and a test asserts that each one actually **paints** rather than
merely downloading.

---

## 6. Rules

**Clear space.** Keep a margin of at least one stem width (17 units) around
the mark. Nothing enters it — not text, not a rule, not another mark.

**Minimum size.** 24 px for the mark alone, 32 px for the badge. Below 24 px
use the favicon drawing, which is drawn for that distance.

**Never.** Recolour the wire to something that is not the accent. Rotate
the mark. Stretch it. Put the mark on a light background without the badge —
the node stops reading. Add a drop shadow to the wire; the aura is already
doing that job and a second one turns it back into a neon sign.

**On light backgrounds.** Use the badge. The bare mark is designed for a dark
field; its contrast comes from the black behind it.

**Motion.** The mark does not animate. The node's glow may pulse in a
loading state, but the geometry never moves — a logo that moves is a
transition, and a brand needs one fixed thing to be itself.

---

## 7. The palette

The brand is a subset of the product's design tokens, so a theme change can
never leave the icon stranded.

```
--nx-bg         10 10 10     #0A0A0A
--nx-surface    20 20 20     #141414
--nx-surface-2  28 28 28     #1C1C1C
--nx-border     44 44 44     #2C2C2C
--nx-fg         245 245 245  #F5F5F5
--nx-fg-muted   140 140 140  #8C8C8C
--nx-accent     255 255 255  #FFFFFF
--nx-accent-2   214 214 214  #D6D6D6
--nx-success    126 186 145
--nx-warning    212 176 96
--nx-danger     214 112 120
```

The three semantic colours are the only chroma in the palette, and they are
deliberately desaturated. A browser has to be able to say "this is blocked"
and "this is fine" at a glance, and doing that with a red that shouts would
undo the whole point of the theme. So the red is quiet, and it is used only
where it means something.
