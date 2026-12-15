import type { WebContents } from "electron";
import { randomId } from "@nexus/shared/utils/id";
import { emit } from "../ipc-registry";
import { onCredentialFilled } from "./privacy-leak";

/**
 * Autofill and save-login.
 *
 * WHY ISOLATED-WORLD
 * A remote page never sees the IPC bridge (the preload is protocol-gated), and
 * nothing here runs in the page's main world either - `executeJavaScript` would
 * hand the site every line, let it replace the functions, forge the events and
 * read the credential out of the call. Every script below runs in an isolated
 * world instead: it shares the DOM (so it can read and fill the form) but has
 * its own JavaScript globals that the page can neither read nor modify.
 *
 * Nothing is written into a field, and nothing is written to the vault, until
 * the user accepts.
 */

/**
 * World id for our scripts.
 *
 * Arbitrary but fixed: a page cannot reach into a world whose id it does not
 * know, and reusing one number keeps every call on the same world.
 */
const ISOLATED_WORLD = 9911;

async function runIsolated(wc: WebContents, code: string): Promise<unknown> {
  // One entry per script, and there is always exactly one here.
  const results: unknown = await wc.executeJavaScriptInIsolatedWorld(
    ISOLATED_WORLD,
    [{ code }],
    false,
  );
  return Array.isArray(results) ? (results[0] as unknown) : results;
}

/** True when an input collects a password. */
const IS_PASSWORD = `(el) =>
  el.type === 'password' ||
  (el.getAttribute('autocomplete') || '').toLowerCase().includes('current-password')`;

/**
 * True when an input plausibly collects a username.
 *
 * Interpolated directly after `IS_PASSWORD`, which every script binds to the
 * name `isPassword` - so this calls that name, not the constant.
 */
const IS_USERNAME = `(el) => {
  if (isPassword(el)) return false;
  const t = (el.type || 'text').toLowerCase();
  if (t !== 'text' && t !== 'email' && t !== 'tel' && t !== 'number') return false;
  const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
  return ac.includes('username') || ac.includes('email') || t === 'email';
}`;

/**
 * Does this page have a login form?
 *
 * Only booleans cross back - no page text is harvested, because nothing
 * downstream needs it.
 */
const DETECT = `(() => {
  try {
    const inputs = Array.from(document.querySelectorAll('input'));
    const isPassword = ${IS_PASSWORD};
    const isUser = ${IS_USERNAME};
    const passwordEl = inputs.find(isPassword);
    // One password box is enough: many sites split sign-in across steps.
    if (!passwordEl) return JSON.stringify({ found: false, hasUsername: false });
    return JSON.stringify({ found: true, hasUsername: !!inputs.find(isUser) });
  } catch (e) {
    return JSON.stringify({ found: false, hasUsername: false });
  }
})()`;

/**
 * Read a login form the user has filled in, or '' if there is nothing to read.
 *
 * Deliberately stateless. An earlier version installed a `submit` listener in
 * the isolated world and stashed the values on that world's `window` for a
 * later call to collect; it never fired, because a listener registered during
 * one `executeJavaScriptInIsolatedWorld` call does not survive to observe
 * events in a later one even though the world id is reused. Reading the field
 * on each poll needs no carried state at all.
 *
 * Nothing here is secret to the page - it reads back a field the user typed
 * into the page's own DOM. The script stays isolated so the page cannot tamper
 * with what gets read.
 */
const READ_FILLED_LOGIN = `(() => {
  try {
    const inputs = Array.from(document.querySelectorAll('input'));
    const isPassword = ${IS_PASSWORD};
    const isUser = ${IS_USERNAME};
    const pw = inputs.find(isPassword);
    if (!pw || !pw.value) return '';
    const u = inputs.find(isUser);
    return JSON.stringify({ u: u ? u.value : '', p: pw.value });
  } catch (e) {
    return '';
  }
})()`;

/** Write a credential into the form, dispatching what a real user would. */
const FILL_FORM = (username: string, password: string) => `(() => {
  try {
    const inputs = Array.from(document.querySelectorAll('input'));
    const isPassword = ${IS_PASSWORD};
    const isUser = ${IS_USERNAME};
    const pw = inputs.find(isPassword);
    if (!pw) return false;

    const set = (el, value) => {
      if (!el || !value) return;
      // The native setter bypasses React's value tracker, which is what makes
      // controlled inputs accept the change instead of reverting it.
      const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
      if (d && d.set) d.set.call(el, value); else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };

    set(inputs.find(isUser), ${JSON.stringify(username)});
    set(pw, ${JSON.stringify(password)});
    pw.focus();
    return true;
  } catch (e) {
    return false;
  }
})()`;

type DetectedForm = { found: boolean; hasUsername: boolean };

/** The offer as it crosses to the chrome. Matches AutofillOfferSchema. */
export type AutofillOffer = {
  offerId: string;
  origin: string;
  username: string;
};

/** A filled login awaiting the user's decision to store it. */
export type SaveOffer = {
  offerId: string;
  origin: string;
  username: string;
  password: string;
};

/**
 * Live offers, keyed by the view that produced them.
 *
 * WeakMaps, not Maps: when the tab closes the offer must not be retained, or a
 * credential offer would outlive the page that triggered it.
 */
const offers = new WeakMap<WebContents, AutofillOffer>();
const saveOffers = new WeakMap<WebContents, SaveOffer>();
/** Outstanding save-watch polls, keyed by view. */
const watchers = new WeakMap<WebContents, ReturnType<typeof setTimeout>>();

function parse(json: string): DetectedForm {
  try {
    const v = JSON.parse(json) as Partial<DetectedForm>;
    return { found: v.found === true, hasUsername: v.hasUsername === true };
  } catch {
    return { found: false, hasUsername: false };
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/**
 * Scan a page for a login form and act on what is found.
 *
 * `credentialFor` is only consulted once a form is confirmed, so on the
 * overwhelming majority of pages the detection string is the entire cost.
 */
export async function scanForLogin(
  wc: WebContents,
  pageUrl: string,
): Promise<AutofillOffer | null> {
  // Never probe an internal page: nexus:// routes have no login forms, and
  // scanning them would be pointless work on every single navigation.
  if (!/^https?:\/\//i.test(pageUrl)) {
    offers.delete(wc);
    return null;
  }

  let raw: unknown;
  try {
    raw = await runIsolated(wc, DETECT);
  } catch {
    return null;
  }
  if (typeof raw !== "string") return null;

  if (!parse(raw).found) {
    offers.delete(wc);
    return null;
  }

  const { credentialFor } =
    require("../services/vault") as typeof import("../services/vault");
  const cred = credentialFor(pageUrl);

  if (!cred) {
    // Nothing to fill, but the page has a login form - which is exactly when a
    // "save this?" prompt is worth offering.
    startSaveWatch(wc, pageUrl);
    return null;
  }

  const offer: AutofillOffer = {
    offerId: randomId("fill"),
    origin: hostOf(pageUrl),
    username: cred.username,
  };

  offers.set(wc, offer);
  emit("page:onAutofillOffer", offer);
  return offer;
}

/** How long a form stays eligible for a save prompt. */
const SAVE_WATCH_MS = 120_000;
const SAVE_POLL_MS = 1_200;
/** Consecutive filled reads required before prompting, to avoid autofill-on-focus. */
const SAVE_CONFIRM_POLLS = 2;

/**
 * Watch a login form for the user filling it in, and raise a save offer.
 *
 * Polling, because the isolated world cannot push back into main. It is
 * bounded (one call every 1.2s for at most two minutes), it only runs on pages
 * that had a login form and no saved credential, and it stops the moment an
 * offer is raised or the view goes away.
 */
function startSaveWatch(wc: WebContents, pageUrl: string): void {
  const pending = watchers.get(wc);
  if (pending) clearTimeout(pending);

  const origin = hostOf(pageUrl);
  const started = Date.now();
  let filledPolls = 0;

  const poll = async (): Promise<void> => {
    if (wc.isDestroyed()) return;
    if (Date.now() - started > SAVE_WATCH_MS) return;

    let raw: unknown;
    try {
      raw = await runIsolated(wc, READ_FILLED_LOGIN);
    } catch {
      // Navigated away: the isolated world is gone with the document.
      return;
    }

    if (typeof raw !== "string" || raw.length === 0) {
      filledPolls = 0;
      watchers.set(wc, setTimeout(() => void poll(), SAVE_POLL_MS));
      return;
    }

    let vals: { u?: string; p?: string };
    try {
      vals = JSON.parse(raw) as { u?: string; p?: string };
    } catch {
      watchers.set(wc, setTimeout(() => void poll(), SAVE_POLL_MS));
      return;
    }
    if (!vals.p) {
      filledPolls = 0;
      watchers.set(wc, setTimeout(() => void poll(), SAVE_POLL_MS));
      return;
    }

    // Two readings in a row, so a stray keystroke or a browser restoring a
    // form does not prompt on its own.
    if (++filledPolls < SAVE_CONFIRM_POLLS) {
      watchers.set(wc, setTimeout(() => void poll(), SAVE_POLL_MS));
      return;
    }

    const offer: SaveOffer = {
      offerId: randomId("save"),
      origin,
      username: vals.u ?? "",
      password: vals.p,
    };
    saveOffers.set(wc, offer);
    // The chrome is told a host and a username, never the secret.
    emit("page:onSaveOffer", {
      offerId: offer.offerId,
      origin: offer.origin,
      username: offer.username,
    });
  };

  watchers.set(wc, setTimeout(() => void poll(), SAVE_POLL_MS));
}

function stopSaveWatch(wc: WebContents): void {
  const pending = watchers.get(wc);
  if (pending) clearTimeout(pending);
  watchers.delete(wc);
}

async function fillForm(
  wc: WebContents,
  username: string,
  password: string,
): Promise<boolean> {
  try {
    const ok = await runIsolated(wc, FILL_FORM(username, password));
    return ok === true;
  } catch {
    return false;
  }
}

/**
 * Confirm and perform a fill.
 *
 * The offer id is checked against the one held for this view, so a stale offer
 * - a page that navigated, or a tab the user has since left - cannot be used to
 * write a credential.
 */
export async function acceptAutofill(
  wc: WebContents,
  offerId: string,
): Promise<boolean> {
  const offer = offers.get(wc);
  if (!offer || offer.offerId !== offerId) return false;

  const { credentialFor } =
    require("../services/vault") as typeof import("../services/vault");
  const cred = credentialFor(`https://${offer.origin}`);
  if (!cred) {
    offers.delete(wc);
    return false;
  }

  const ok = await fillForm(wc, cred.username, cred.password);
  offers.delete(wc);
  if (ok) {
    emit("page:onAutofillFilled", { origin: offer.origin, username: cred.username });
    onCredentialFilled(offer.origin);
  }
  return ok;
}

/**
 * Store a filled login the user chose to keep.
 *
 * The offer id is checked against the one held for this view, so a prompt left
 * over from a previous page cannot be used to write a credential.
 */
export function acceptSave(wc: WebContents, offerId: string): boolean {
  const offer = saveOffers.get(wc);
  if (!offer || offer.offerId !== offerId) return false;

  saveOffers.delete(wc);
  stopSaveWatch(wc);

  const { createPassword } =
    require("../services/vault") as typeof import("../services/vault");
  createPassword({
    origin: offer.origin,
    username: offer.username,
    password: offer.password,
  });
  emit("page:onAutofillFilled", { origin: offer.origin, username: offer.username });
  return true;
}

export function dismissAutofill(wc: WebContents): void {
  offers.delete(wc);
  saveOffers.delete(wc);
  stopSaveWatch(wc);
}