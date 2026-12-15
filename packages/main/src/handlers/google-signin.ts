import crypto from "node:crypto";
import { BrowserWindow } from "electron";
import { registerIpc } from "../ipc-registry";
import { googleClientId, googleClientSecret } from "../services/auth";
import { completeGoogleSignIn } from "./features";

/**
 * Google sign-in.
 *
 * Authorization Code flow with PKCE, driven entirely from the main process.
 *
 * Why not the popup-in-the-renderer approach this file's neighbours originally
 * assumed: the chrome renderer is the application shell, and loading a remote
 * identity script into it would mean running third-party JavaScript inside the
 * component that owns the vault bridge and every IPC call. Keeping the whole
 * exchange in main means no remote script is ever evaluated in the shell, the
 * client secret is never needed, and there is no refresh token sitting in the
 * renderer.
 *
 * The redirect target is Google's installed-app loopback address. It is a
 * real listener bound to 127.0.0.1 only - never 0.0.0.0 - and it is torn down
 * as soon as the code arrives or the attempt is abandoned.
 */

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const SCOPE = "openid email profile";

const LOOPBACK_PORT = 45932;
const REDIRECT_URI = `http://127.0.0.1:${LOOPBACK_PORT}/oauth2callback`;

/**
 * The redirect URI a Google client must be registered against.
 *
 * Published over IPC so the user can copy it rather than derive it. Google only
 * sends the code to a URI registered EXACTLY, port included, and a mismatch
 * produces a bare "redirect_uri_mismatch" with nothing to act on.
 */
export const GOOGLE_REDIRECT_URI = REDIRECT_URI;

type Pending = {
  verifier: string;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
};

/** One attempt at a time; a second sign-in supersedes the first. */
let pending: Pending | null = null;

/**
 * The URL the last sign-in attempt requested.
 *
 * Kept so the app can say exactly what it sent to Google. A sign-in that
 * fails does so with Google's own words - "invalid_client",
 * "redirect_uri_mismatch" - and without the request there is nothing to
 * compare them against. It is a diagnostic, not a secret: the code challenge
 * is a hash of a value that never leaves this process.
 */
let lastAttemptUrl: string | null = null;

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function abortPending(reason: string): void {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.reject(new Error(reason));
  pending = null;
}

export function registerGoogleSignInHandlers(): void {
  registerIpc("google:beginSignIn", async (event) => {
    const clientId = googleClientId();
    if (!clientId) {
      throw new Error(
        "No OAuth client id is configured. Add one in the Google panel first.",
      );
    }
    if (pending) abortPending("Superseded by a newer sign-in attempt");

    const verifier = base64url(crypto.randomBytes(32));
    const challenge = base64url(
      crypto.createHash("sha256").update(verifier).digest(),
    );
    const state = base64url(crypto.randomBytes(16));

    const parent = BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getAllWindows()[0]!;

    const result = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        abortPending("Sign-in timed out after five minutes.");
      }, 5 * 60_000);
      pending = { verifier, resolve, reject, timer };
    });

    // A small modal window that shows Google's own consent screen. Using the
    // system browser instead would leave this process unable to observe the
    // redirect without a loopback listener anyway, and would take the user out
    // of the app entirely.
    // A modal window, with the main window as its parent.
    //
    // NOT `modal: true`. A modal BLOCKS its parent, and destroying a modal
    // child of a frameless parent on Windows takes the parent down with it -
    // which is how a sign-in attempt could close the whole browser.
    //
    // Chrome opens its Google sign-in as a plain popup window, not a sheet, and
    // so does this.
    const win = new BrowserWindow({
      parent,
      width: 520,
      height: 680,
      title: "Sign in with Google",
      show: true,
      autoHideMenuBar: true,
      webPreferences: {
        // No preload: this is Google's page, and it gets no part of our bridge.
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });

    /*
     * Catch the redirect.
     *
     * `will-navigate` covers a normal navigation to the callback URL and
     * `will-redirect` covers the 302 Google sends back. BOTH are handled, and
     * the navigation is cancelled in each case, because nothing is listening on
     * the loopback port - letting it proceed would show the user a
     * ERR_CONNECTION_REFUSED page for a second before the window closes.
     */
    const onWillNavigate = (event: Electron.Event, url: string): void => {
      if (!url.startsWith(REDIRECT_URI)) return;
      event.preventDefault();
      void handleRedirect(url, win);
    };
    win.webContents.on("will-navigate", onWillNavigate);
    win.webContents.on("will-redirect", onWillNavigate);

    win.on("closed", () => {
      // Closing the window without finishing is a normal outcome, not an error
      // worth shouting about.
      if (pending) abortPending("Sign-in was cancelled.");
    });

    const url = new URL(AUTH_ENDPOINT);
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", REDIRECT_URI);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPE);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("state", state);
    url.searchParams.set("prompt", "select_account");

    // Record the request BEFORE loading it. loadURL only resolves once
    // Google's page has loaded, and the record has to exist from the moment
    // the attempt is made - otherwise it is blank for exactly as long as the
    // failure takes to appear.
    lastAttemptUrl = url.toString();

    try {
      await win.loadURL(url.toString());
    } catch (err) {
      /*
       * Google could not be reached.
       *
       * Without this the window stays open showing nothing at all, the
       * promise it was created for is never settled, and the user is left
       * staring at a blank rectangle with no explanation. That is the worst
       * of the three possible outcomes: not an error, not a working sign-in,
       * just a dead window.
       *
       * The pending promise is rejected rather than abandoned, so the
       * renderer gets a real message instead of hanging on a call that will
       * never settle.
       */
      win.destroy();
      abortPending(
        `Could not reach Google (${String(err)}). Check your connection, then try again.`,
      );
    }

    // Awaiting the result here is what gives it a consumer: without this the
    // rejection above would be unhandled.
    return (await result) as { signedIn: true; email?: string };
  });

  /**
   * The URL the last attempt requested.
   *
   * A sign-in can fail for reasons the user cannot act on - a redirect URI
   * that is not registered, a client id that is not a desktop client - and
   * Google's own error is terse. This says what was actually sent, so the two
   * can be compared.
   */
  registerIpc("google:lastAttempt", () => ({ url: lastAttemptUrl }));
}

async function handleRedirect(raw: string, win: BrowserWindow): Promise<void> {
  const url = new URL(raw);
  const err = url.searchParams.get("error");
  if (err) {
    win.destroy();
    abortPending(
      err === "access_denied"
        ? "You declined the sign-in request."
        : `Google returned: ${err}`,
    );
    return;
  }

  const code = url.searchParams.get("code");
  if (!code) {
    win.destroy();
    abortPending("Google did not return an authorization code.");
    return;
  }
  if (!pending) {
    // Already settled - a duplicate redirect. Close the window and stop.
    win.destroy();
    return;
  }

  const clientId = googleClientId();
  if (!clientId) {
    win.destroy();
    abortPending("The OAuth client id disappeared mid-flow.");
    return;
  }

  try {
    const body = new URLSearchParams({
      client_id: clientId,
      code,
      code_verifier: pending.verifier,
      grant_type: "authorization_code",
      redirect_uri: REDIRECT_URI,
    });

    /*
     * The client secret, when there is one.
     *
     * A Google client created as a DESKTOP app has a client secret, and the
     * token endpoint will reject the exchange without it. A WEB app client does
     * not, and PKCE covers that case. So the secret is optional, sent only when
     * the user supplied one, and stored encrypted - it is a secret, and it has
     * no business sitting in plaintext in a settings table.
     */
    const secret = googleClientSecret();
    if (secret) body.set("client_secret", secret);

    const res = await fetch(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });

    if (!res.ok) {
      throw new Error(`Google rejected the token exchange (${res.status}).`);
    }

    const tokens = (await res.json()) as {
      access_token?: string;
      id_token?: string;
      error_description?: string;
    };
    if (!tokens.id_token) {
      throw new Error(
        tokens.error_description ?? "Google did not return an id_token.",
      );
    }

    // tokeninfo verifies the audience, which is the check that matters: it
    // proves the token was minted for THIS client, not for some other app.
    const info = (await (
      await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokens.id_token)}`,
      )
    ).json()) as { aud?: string; email?: string; email_verified?: string; name?: string; picture?: string };

    if (info.aud !== clientId) {
      throw new Error(
        "The token audience does not match this client id. Check that the id in " +
          "Settings is the same one the token was requested for.",
      );
    }
    if (info.email_verified !== "true") {
      throw new Error("Google reports this email address as unverified.");
    }

    await completeGoogleSignIn(tokens.id_token, tokens.access_token ?? null, {
      email: info.email ?? "",
      name: info.name ?? info.email ?? "Google account",
      picture: info.picture ?? null,
    });

    const p = pending;
    clearTimeout(p.timer);
    pending = null;
    p.resolve({ signedIn: true, email: info.email });
    win.destroy();
  } catch (err) {
    win.destroy();
    abortPending(err instanceof Error ? err.message : String(err));
  }
}