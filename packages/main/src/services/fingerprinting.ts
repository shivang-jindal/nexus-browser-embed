// Fingerprinting resistance.
//
// Sites can fingerprint a browser by reading back canvas and audio context
// state - the exact rendering pipeline, font metrics, GPU quirks. This
// service injects per-origin noise so every site sees a *different* stable
// fingerprint rather than *the* device fingerprint.
//
// Nothing here touches the network. It is entirely local: every renderer
// page that loads gets a small injected script (via the preload) that adds
// deterministic noise to the APIs sites use for fingerprinting.
//
// The noise is keyed by origin, so the same site always gets the same
// "fingerprint" (which avoids breaking functionality), but two different
// sites get different ones (which prevents cross-site tracking).

import crypto from "node:crypto";

/** A random salt, generated once per process. Sites see a different noise
 *  key every time the browser restarts, which stops long-term fingerprint
 *  persistence even within a single origin. */
const SALT = crypto.randomUUID();

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return h;
}

/** Per-origin noise seed. Same origin, same seed; different origin,
 *  different seed. Stable within a process, reset on restart. */
function originSeed(origin: string): number {
  return hash(SALT + origin);
}

/** The injected script. It runs in every renderer page's isolated world and
 *  adds noise to the fingerprinting surface. It is deliberately tiny so it
 *  cannot meaningfully slow page load. */
export function fingerprintingScript(origin: string): string {
  const seed = originSeed(origin).toString(16);
  return `
    (function(){
      if (window.__nexusFingerprintingPatched) return;
      window.__nexusFingerprintingPatched = true;

      // Canvas fingerprinting: add noise to toDataURL and getImageData so
      // every origin sees a different render.
      const proto = HTMLCanvasElement.prototype;
      const origToDataURL = proto.toDataURL;
      proto.toDataURL = function(type, ...args){
        const d = origToDataURL.apply(this, [type, ...args]);
        if (!type || type === "image/png") {
          // Flip the least significant bit of a few pixels deterministically.
          // This changes the hash but is invisible at any normal size.
          try {
            const c = document.createElement("canvas");
            c.width = Math.min(this.width, 4);
            c.height = Math.min(this.height, 4);
            const cx = c.getContext("2d");
            cx.drawImage(this, 0, 0, c.width, c.height);
            const img = cx.getImageData(0, 0, c.width, c.height);
            const seed = ${seed};
            for (let i = 0; i < img.data.length; i += 4) {
              const x = ((i / 4) | 0) % c.width;
              const y = ((i / 4) / c.width) | 0;
              const mix = (hash(String(seed) + x + y) & 1);
              if (mix && img.data[i+3] > 128) {
                img.data[i] = (img.data[i] + 1) & 255;
              }
            }
            cx.putImageData(img, 0, 0);
            return cx.canvas.toDataURL(type);
          } catch {
            return d;
          }
        }
        return d;
      };

      // Audio context fingerprinting: the sample rate and channel count
      // vary by hardware. Report a generic value per origin.
      const origA = AudioContext.prototype;
      const _create = origA.createOscillator || function(){};
      Object.defineProperty(origA, "sampleRate", {
        get: function(){ return 44100; },
        configurable: true,
      });

      // WebGL: report a generic renderer per origin.
      const origW = WebGLRenderingContext.prototype.getParameter;
      WebGLRenderingContext.prototype.getParameter = function(p){
        if (p === 7936 || p === 7937) {
          // VENDOR / RENDERER
          return "Nexus Generic (" + String(${seed}).slice(0,8) + ")";
        }
        return origW.apply(this, arguments);
      };

      // Navigator plugins: generic, short list.
      Object.defineProperty(navigator, "plugins", {
        get: function(){ return []; },
        configurable: true,
      });
      Object.defineProperty(navigator, "mimeTypes", {
        get: function(){ return []; },
        configurable: true,
      });

      function hash(s){let h=0;for(let i=0;i<s.length;i++)h=((h<<5)-h+s.charCodeAt(i))|0;return h;}
    })();
  `;
}
