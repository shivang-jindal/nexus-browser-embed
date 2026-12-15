// Generate the brand artwork.
//
// WHY THIS IS A SCRIPT AND NOT A SET OF FILES
// -------------------------------------------
// The artwork is one geometry per design, drawn five ways, in two
// colourways. That is many files which have to agree with each other, and
// hand-editing them guarantees they will not: an earlier attempt to change
// the mark by string-replacing across the set produced a nested <path>
// inside a <path> in every file, and the browser drew a slanted Z.
//
// So the geometry lives here, once per design, and the files are generated
// from it.
//
// Run with: npm run brand:generate
// The PNGs are made from these by: npm run brand:render

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRAND = path.resolve(HERE, "../resources/brand");
const DESIGNS_DIR = path.join(BRAND, "designs");

/* ================================================================== *
 * The colourways.
 * ================================================================== */

const WAYS = {
  mono: {
    wire: "#E8E8E8",
    node: "#FFFFFF",
    field: "#0A0A0A",
    fieldTop: "#1C1C1C",
    edge: "#FFFFFF",
    halo: "#E8E8E8",
  },
  accent: {
    wire: "#00F58C",
    node: "#B0FF3C",
    field: "#030604",
    fieldTop: "#12251A",
    edge: "#B0FF3C",
    halo: "#00F58C",
  },
};

/* ================================================================== *
 * The designs. Each design is a genuine, different mark - no letters.
 * Geometry is on a 100 x 100 grid. `parts` are drawn in order, so later
 * parts sit on top of earlier ones.
 * ================================================================== */

function mkPath(d, fillKey) {
  return { d, fillKey };
}

const DESIGNS = [
  {
    id: "join",
    name: "The Join",
    default: true,
    note:
      "A solid diamond split horizontally at the waist by a precise seam. " +
      "The seam is the nexus - the exact line where two separate halves " +
      "meet. One shape, one cut, no letter. Reads as a diamond at 16px and " +
      "as a deliberate join at 512px.",
    mark: [
      mkPath("M50 10 L90 50 L50 45 L10 50 Z", "wire"),
      mkPath("M50 55 L90 50 L50 90 L10 50 Z", "wire"),
    ],
    favicon: [
      mkPath("M16 2 L30 16 L16 13 L2 16 Z", "wire"),
      mkPath("M16 19 L30 16 L16 30 L2 16 Z", "wire"),
    ],
  },
  {
    id: "aperture",
    name: "The Aperture",
    default: false,
    note:
      "A broken ring with a luminous blade across the opening. An aperture " +
      "is a portal - the point where something passes through - which is " +
      "what a browser is. The bright blade sits in the gap, so the mark is " +
      "a circle with a precise opening and a point of light at its centre.",
    mark: [
      // Annulus: outer ring with a wedge gap on the right, closed by the
      // two radial edges of the gap.
      mkPath(
        "M85.71 37 A38 38 0 1 0 85.71 63 L70.67 57.52 A22 22 0 1 1 70.67 42.48 L85.71 37 Z",
        "wire",
      ),
      // The blade: the gap itself, filled bright.
      mkPath("M70.67 42.48 L85.71 37 L85.71 63 L70.67 57.52 Z", "node"),
    ],
    favicon: [
      mkPath("M17 2 A14 14 0 1 0 17 30 L13 28 A8 8 0 1 1 13 4 L17 2 Z", "wire"),
      mkPath("M13 4 L17 2 L17 30 L13 28 Z", "node"),
    ],
  },
  {
    id: "hub",
    name: "The Hub",
    default: false,
    note:
      "A junction drawn as a diagram: a central node with four spokes " +
      "running to four satellites. The literal picture of a nexus - many " +
      "lines meeting at one point. Clean and diagrammatic, though at the " +
      "smallest sizes it can read as a target rather than as Nexus.",
    mark: [
      mkPath("M62 50 A12 12 0 1 0 38 50 A12 12 0 1 0 62 50 Z", "node"),
      mkPath("M44 26 H56 V38 H44 Z", "wire"),
      mkPath("M62 44 H74 V56 H62 Z", "wire"),
      mkPath("M44 62 H56 V74 H44 Z", "wire"),
      mkPath("M26 44 H38 V56 H26 Z", "wire"),
      mkPath("M57 17 A7 7 0 1 0 43 17 A7 7 0 1 0 57 17 Z", "wire"),
      mkPath("M76 50 A7 7 0 1 0 62 50 A7 7 0 1 0 76 50 Z", "wire"),
      mkPath("M57 83 A7 7 0 1 0 43 83 A7 7 0 1 0 57 83 Z", "wire"),
      mkPath("M43 50 A7 7 0 1 0 57 50 A7 7 0 1 0 43 50 Z", "wire"),
    ],
    favicon: [
      mkPath("M18 16 A6 6 0 1 0 6 16 A6 6 0 1 0 18 16 Z", "node"),
      mkPath("M13 14 H19 V18 H13 Z", "wire"),
      mkPath("M19 14 H25 V18 H19 Z", "wire"),
      mkPath("M13 18 H19 V22 H13 Z", "wire"),
      mkPath("M19 18 H25 V22 H19 Z", "wire"),
    ],
  },
  {
    id: "weave",
    name: "The Weave",
    default: false,
    note:
      "Two ribbons crossing at right angles, one interrupted where the " +
      "other passes over it, with a bright node at the crossing. Two " +
      "strands meeting and joining - the nexus as a true weave. At 16px it " +
      "reads as a bold cross with a gap; at 512px the interlace is clear.",
    mark: [
      mkPath("M42 10 H58 V90 H42 Z", "wire"),
      mkPath("M10 42 H34 V58 H10 Z", "wire"),
      mkPath("M66 42 H90 V58 H66 Z", "wire"),
      mkPath("M50 42 L66 50 L50 58 L34 50 Z", "node"),
    ],
    favicon: [
      mkPath("M13 3 H19 V13 H13 Z", "wire"),
      mkPath("M3 13 H13 V19 H3 Z", "wire"),
      mkPath("M19 13 H29 V19 H19 Z", "wire"),
      mkPath("M13 19 H29 V25 H13 Z", "wire"),
      mkPath("M16 14 L20 16 L16 18 L12 16 Z", "node"),
    ],
  },
];

const DEFAULT = DESIGNS.find((d) => d.default) ?? DESIGNS[0];

/* ================================================================== *
 * Colour resolution.
 * ================================================================== */

function colorsFor(way) {
  return WAYS[way];
}

/* ================================================================== *
 * The file generators. Each one is generic over a design's parts.
 * ================================================================== */

function partsSvg(parts, colors) {
  return parts.map((p) => `  <path d="${p.d}" fill="${colors[p.fillKey]}" />`).join("\n");
}

function markSvg(design, colors) {
  return `<svg
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 100 100"
  width="100"
  height="100"
  role="img"
  aria-label="Nexus"
>
  <title>Nexus</title>
  ${partsSvg(design.mark, colors)}
</svg>
`;
}

function iconSvg(design, colors) {
  const c = colors;
  return `<svg
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 512 512"
  width="512"
  height="512"
  role="img"
  aria-label="Nexus"
>
  <title>Nexus</title>
  <defs>
    <linearGradient id="nexus-badge-bg" x1="0" y1="0" x2="0.75" y2="1">
      <stop offset="0" stop-color="${c.fieldTop}" />
      <stop offset="0.5" stop-color="#0A0A0A" />
      <stop offset="1" stop-color="${c.field}" />
    </linearGradient>

    <radialGradient id="nexus-badge-halo" cx="0.5" cy="0.42" r="0.6">
      <stop offset="0" stop-color="${c.halo}" stop-opacity="0.26" />
      <stop offset="0.5" stop-color="${c.halo}" stop-opacity="0.08" />
      <stop offset="1" stop-color="${c.halo}" stop-opacity="0" />
    </radialGradient>

    <linearGradient id="nexus-badge-edge" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${c.halo}" stop-opacity="0.55" />
      <stop offset="0.5" stop-color="${c.halo}" stop-opacity="0.12" />
      <stop offset="1" stop-color="${c.edge}" stop-opacity="0.4" />
    </linearGradient>

    <filter id="nexus-icon-aura" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="11" />
    </filter>

    <clipPath id="nexus-badge-shape">
      <path d="M56 0 H512 V456 L456 512 H0 V56 Z" />
    </clipPath>
  </defs>

  <g clip-path="url(#nexus-badge-shape)">
    <rect width="512" height="512" fill="url(#nexus-badge-bg)" />
    <rect width="512" height="512" fill="url(#nexus-badge-halo)" />
  </g>

  <path
    d="M56 0 H512 V456 L456 512 H0 V56 Z"
    fill="none"
    stroke="url(#nexus-badge-edge)"
    stroke-width="3"
  />

  <!-- The mark, scaled to 3.8 and centred: translate = 256 - 50 * 3.8 = 66. -->
  <g transform="translate(66 66) scale(3.8)">
    <g filter="url(#nexus-icon-aura)" opacity="0.55">
      ${partsSvg(design.mark, c)}
    </g>
    ${partsSvg(design.mark, c)}
  </g>
</svg>
`;
}

function faviconSvg(design, colors) {
  const c = colors;
  return `<svg
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 32 32"
  width="32"
  height="32"
  role="img"
  aria-label="Nexus"
>
  <title>Nexus</title>
  <defs>
    <clipPath id="nexus-favicon-shape">
      <path d="M5 0 H32 V27 L27 32 H0 V5 Z" />
    </clipPath>
  </defs>

  <g clip-path="url(#nexus-favicon-shape)">
    <rect width="32" height="32" fill="#0C0C0C" />
  </g>
  <path
    d="M5 0 H32 V27 L27 32 H0 V5 Z"
    fill="none"
    stroke="${c.wire}"
    stroke-opacity="0.4"
    stroke-width="1"
  />

  <!-- The mark at 0.28 scale: translate = 16 - 50 * 0.28 = 2. -->
  <g transform="translate(2 2) scale(0.28)">
    ${partsSvg(design.favicon, c)}
  </g>
</svg>
`;
}

function lockupSvg(design, colors) {
  const c = colors;
  return `<svg
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 340 100"
  width="340"
  height="100"
  role="img"
  aria-label="Nexus"
>
  <title>Nexus</title>
  <defs>
    <linearGradient id="nexus-lockup-word" x1="0" y1="0" x2="1" y2="0.35">
      <stop offset="0" stop-color="${c.wire}" />
      <stop offset="1" stop-color="${c.node}" />
    </linearGradient>
  </defs>

  <g transform="translate(27.5 27.5) scale(0.45)">
    ${partsSvg(design.mark, c)}
  </g>

  <text
    x="90"
    y="70"
    font-family="Inter, Montserrat, 'Segoe UI', system-ui, -apple-system, sans-serif"
    font-size="52"
    font-weight="900"
    letter-spacing="8.3"
    fill="url(#nexus-lockup-word)"
  >NEXUS</text>
</svg>
`;
}

function markMonoSvg(design) {
  return `<svg
  xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 100 100"
  width="100"
  height="100"
  role="img"
  aria-label="Nexus"
>
  <title>Nexus</title>
  ${partsSvg(design.mark, { wire: "currentColor", node: "currentColor" })}
</svg>
`;
}

/* ================================================================== *
 * Write them.
 * ================================================================== */

fs.mkdirSync(BRAND, { recursive: true });
fs.mkdirSync(DESIGNS_DIR, { recursive: true });

function designFiles(design) {
  const out = {};
  for (const way of ["mono", "accent"]) {
    const colors = colorsFor(way);
    const waySuffix = way === "mono" ? "" : "-accent";
    out[`nexus-mark${waySuffix}.svg`] = markSvg(design, colors);
    out[`nexus-icon${waySuffix}.svg`] = iconSvg(design, colors);
    out[`nexus-favicon${waySuffix}.svg`] = faviconSvg(design, colors);
    out[`nexus-lockup${waySuffix}.svg`] = lockupSvg(design, colors);
  }
  out["nexus-mark-mono.svg"] = markMonoSvg(design);
  return out;
}

let written = 0;

// Canonical files: the DEFAULT design takes the standard filenames so the
// browser (and the launch splash) always loads the chosen mark.
const canon = designFiles(DEFAULT);
for (const [name, content] of Object.entries(canon)) {
  fs.writeFileSync(path.join(BRAND, name), content);
  written += 1;
}

// Variants: every design gets a full set under designs/<id>/, so the brand
// page and the comparison sheet can show all of them side by side.
for (const design of DESIGNS) {
  const dir = path.join(DESIGNS_DIR, design.id);
  fs.mkdirSync(dir, { recursive: true });
  const files = designFiles(design);
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content);
    written += 1;
  }
}

console.log(
  `[brand] generated ${written} file(s) in resources/brand (default: ${DEFAULT.name})`,
);
