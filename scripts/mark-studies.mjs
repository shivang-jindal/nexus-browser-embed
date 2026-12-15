// Generate mark studies - alternative directions for the Nexus mark.
//
// WHY
// ---
// The current mark is untidy, and untidy is a specific fault rather than a
// vague one: the stems have chamfered corners, the diagonal's ends are
// square, and the node is a soft curve. Three corner treatments and two
// shape languages in one drawing.
//
// These studies are the opposite: each one is built from a SINGLE geometric
// system, so every corner and every curve in it agrees with every other.
//
// They are written to resources/brand/studies/ and rendered to a comparison
// sheet. They are not shipped - the sheet is for choosing between them.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(HERE, "../resources/brand/studies");

fs.mkdirSync(OUT, { recursive: true });

/* ================================================================== *
 * A. "The Gate"
 *
 * The N, with square corners throughout and a DIAMOND node - the same
 * shape as the break in the diagonal, so the node and the letter are one
 * geometric system.
 *
 * Every corner in this drawing is square and every node is a rotated
 * square. Nothing is chamfered, nothing is curved.
 * ================================================================== */

const A_LEFT = "M13 8 H30 V92 H13 Z";
const A_RIGHT = "M70 8 H87 V92 H70 Z";
/*
  The break and the node are the SAME size.

  The diagonal is 17 wide and centred on x=50, so it spans 41.5 to 58.5.
  A node of the same size, sitting in a break cut at the same height,
  exactly fills it - the node's points meet the wire's cut ends and nothing
  bulges past.

  A node smaller than the break floats; a node larger than it looks stuck
  on. This is the only size that reads as "fitted".
*/
const A_DIAG_TOP = "M30 8 H47 L56.04 41 H39.04 Z";
const A_DIAG_BOTTOM = "M43.96 59 H60.96 L70 92 H53 Z";
/* A diamond, the same shape as the break in the diagonal. */
const A_NODE = "M50 41.5 L58.5 50 L50 58.5 L41.5 50 Z";
/* The same break, with a lens instead of a diamond. */
const A2_NODE = "M50 41.5 Q58.5 50 50 58.5 Q41.5 50 50 41.5 Z";

/* ================================================================== *
 * B. "The Hub"
 *
 * A junction, drawn only with circles and straight lines. The centre is a
 * filled disc, the three neighbours are smaller filled discs, and the
 * spokes are one weight.
 *
 * Not a letter, so it cannot be confused with every other browser whose
 * logo is a letter.
 * ================================================================== */

const B_CENTRE = 15;
const B_SAT = 8;
const B_ARM = 33;

function hubSatellites() {
  const out = [];
  for (let i = 0; i < 3; i++) {
    const angle = (-90 + i * 120) * (Math.PI / 180);
    out.push([50 + B_ARM * Math.cos(angle), 50 + B_ARM * Math.sin(angle)]);
  }
  return out;
}

/** A spoke from the centre node's edge to the satellite's edge. */
function hubSpoke([x, y]) {
  const len = Math.hypot(x - 50, y - 50);
  const inner = B_CENTRE;
  const outer = len - B_SAT;
  const ux = (x - 50) / len;
  const uy = (y - 50) / len;
  const x1 = 50 + ux * inner;
  const y1 = 50 + uy * inner;
  const x2 = 50 + ux * outer;
  const y2 = 50 + uy * outer;
  return `M${x1.toFixed(2)} ${y1.toFixed(2)} L${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

/* ================================================================== *
 * C. "The Gateway"
 *
 * Two chamfered pillars and a bright node suspended between them: a gate
 * with a light in it.
 *
 * The chamfer is applied to EVERY corner of the pillars, so the treatment
 * is consistent - which is the thing the previous mark got wrong.
 * ================================================================== */

const C_LEFT = "M23 10 H35 V90 H23 L17 84 V16 Z";
const C_RIGHT = "M65 10 H77 L83 16 V84 L77 90 H65 Z";
const C_NODE = "M50 30 L66 50 L50 70 L34 50 Z";

/* ================================================================== *
 * Writing them out.
 * ================================================================== */

const WIRE = "#E8E8E8";
const NODE = "#FFFFFF";
const FIELD = "#0A0A0A";

const studies = [
  {
    id: "a-the-gate",
    name: "The Gate",
    idea:
      "The N, in one shape language. Square corners throughout, and a diamond node - the same shape as the break in the diagonal, so the node and the letter agree.",
    body: `<g fill="${WIRE}">
      <path d="${A_LEFT}" />
      <path d="${A_RIGHT}" />
      <path d="${A_DIAG_TOP}" />
      <path d="${A_DIAG_BOTTOM}" />
    </g>
    <path d="${A_NODE}" fill="${NODE}" />`,
  },
  {
    id: "a2-the-gate-lens",
    name: "The Gate, lens",
    idea:
      "The same letter, with a lens for a node instead of a diamond. A softer, more optical reading of the same idea - and the lens sits in a horizontal break, so it fits it exactly.",
    body: `<g fill="${WIRE}">
      <path d="${A_LEFT}" />
      <path d="${A_RIGHT}" />
      <path d="${A_DIAG_TOP}" />
      <path d="${A_DIAG_BOTTOM}" />
    </g>
    <path d="${A2_NODE}" fill="${NODE}" />`,
  },
  {
    id: "b-the-hub",
    name: "The Hub",
    idea:
      "A junction: three connections meeting at one point. Circles and straight lines only - one primitive, one stroke weight, and no letter to mistake it for something else.",
    body: `<g stroke="${WIRE}" stroke-width="6" fill="none">
      ${hubSatellites()
        .map((s) => `<path d="${hubSpoke(s)}" />`)
        .join("\n      ")}
    </g>
    <g fill="${WIRE}">
      ${hubSatellites()
        .map(([x, y]) => `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${B_SAT}" />`)
        .join("\n      ")}
    </g>
    <circle cx="50" cy="50" r="${B_CENTRE}" fill="${NODE}" />`,
  },
  {
    id: "c-the-gateway",
    name: "The Gateway",
    idea:
      "Two chamfered pillars and a bright node suspended between them - a gate with a light in it. The chamfer is on every corner, so the treatment is consistent.",
    body: `<g fill="${WIRE}">
      <path d="${C_LEFT}" />
      <path d="${C_RIGHT}" />
    </g>
    <path d="${C_NODE}" fill="${NODE}" />`,
  },
];

for (const study of studies) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100" role="img" aria-label="${study.name}">
  <title>${study.name}</title>
  <rect width="100" height="100" fill="${FIELD}" />
  ${study.body}
</svg>
`;
  fs.writeFileSync(path.join(OUT, `${study.id}.svg`), svg);
  console.log(`wrote ${study.id}.svg`);
}

/*
  The comparison sheet.
*/
const sheet = `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;background:#0A0A0A;color:#F5F5F5;
    font:14px/1.5 Inter,system-ui,sans-serif;padding:40px}
  .row{display:flex;gap:22px;align-items:flex-start;flex-wrap:wrap}
  figure{margin:0;width:270px}
  .box{width:270px;height:270px;border:1px solid #2C2C2C;border-radius:12px;
    display:grid;place-items:center;margin-bottom:14px;background:#0F0F0F}
  .box svg{width:200px;height:200px}
  .box.small{width:110px;height:110px}
  .box.small svg{width:88px;height:88px}
  h2{margin:0 0 6px;font-size:17px;font-weight:800;letter-spacing:.02em}
  p{margin:0;color:#8C8C8C;font-size:12.5px;line-height:1.6}
  .tag{display:inline-block;margin-top:10px;padding:3px 8px;border:1px solid #2C2C2C;
    border-radius:999px;font-size:10.5px;color:#8C8C8C;letter-spacing:.08em;text-transform:uppercase}
</style></head><body>
  <h1 style="font-size:15px;letter-spacing:.34em;text-transform:uppercase;color:#8C8C8C;margin:0 0 28px">
    Nexus mark studies
  </h1>
  <div class="row">
    ${studies
      .map(
        (s) => `<figure>
      <div class="box">${fs.readFileSync(path.join(OUT, `${s.id}.svg`), "utf8")}</div>
      <h2>${s.name}</h2>
      <p>${s.idea}</p>
    </figure>`,
      )
      .join("\n    ")}
  </div>
  <div class="row" style="margin-top:36px">
    ${studies
      .map(
        (s) => `<figure>
      <div class="box small" style="background:#000">
        ${fs.readFileSync(path.join(OUT, `${s.id}.svg`), "utf8")}</div>
      <p style="font-size:11px">${s.name} at small size</p>
    </figure>`,
      )
      .join("\n    ")}
  </div>
</body></html>`;

fs.writeFileSync(path.join(OUT, "sheet.html"), sheet);
console.log("wrote sheet.html");
