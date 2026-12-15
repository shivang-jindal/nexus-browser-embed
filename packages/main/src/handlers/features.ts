import crypto from "node:crypto";
import { randomId } from "@nexus/shared/utils/id";
import { registerIpc } from "../ipc-registry";
import { parseExtension, installExtension } from "../services/extensions";
import {
  setGoogleClientSecret,
  googleClientSecret,
  googleClientId,
} from "../services/auth";
import { GOOGLE_REDIRECT_URI } from "./google-signin";
import { getDb, stmt, toTs, fromTs } from "../db";
import {
  createProvider,
  type ProviderConfig,
} from "@nexus/shared/ai/providers/_contract";
import {
  ThemeSchema,
  type Addon,
  type AiProvider,
  type Theme,
} from "@nexus/shared/types/browser";

/* ================================ addons ================================ */

type AddonRow = {
  id: string;
  name: string;
  version: string;
  description: string | null;
  author: string;
  enabled: number;
  permissions: string;
  /** Folder an unpacked extension came from; null for built-ins. */
  source: string | null;
  installed_at: number;
};

const toAddon = (r: AddonRow): Addon => ({
  id: r.id,
  name: r.name,
  version: r.version,
  description: r.description,
  author: r.author,
  enabled: r.enabled === 1,
  permissions: JSON.parse(r.permissions) as string[],
  source: r.source,
  installedAt: fromTs(r.installed_at),
});

const SELECT_ADDON = "SELECT * FROM addons";
const SELECT_ADDON_BY_ID = `${SELECT_ADDON} WHERE id = ?`;

export function registerAddonHandlers(): void {
  registerIpc("addons:list", () =>
    stmt<AddonRow, []>(`${SELECT_ADDON} ORDER BY name`).all().map(toAddon),
  );

  registerIpc("addons:setEnabled", (_e, input) => {
    stmt<unknown, [number, string]>("UPDATE addons SET enabled = ? WHERE id = ?").run(
      input.enabled ? 1 : 0,
      input.id,
    );
    const row = stmt<AddonRow, [string]>(SELECT_ADDON_BY_ID).get(input.id);
    if (!row) throw new Error(`Unknown addon: ${input.id}`);
    return toAddon(row);
  });

  registerIpc("addons:uninstall", (_e, input) => {
    // Built-ins ship with the app and cannot be removed. The service refuses
    // them too; this guard keeps the intent visible at the boundary.
    stmt<unknown, [string]>(
      "DELETE FROM addons WHERE id = ? AND source IS NOT NULL",
    ).run(input.id);
  });

  registerIpc("addons:inspect", async (_e, input) => {
    const parsed = await parseExtension(input.dir);
    return {
      name: parsed.name,
      version: parsed.version,
      description: parsed.description,
      permissions: parsed.permissions,
      contentScripts: parsed.contentScripts.length,
      backgroundDeclared: parsed.backgroundDeclared,
    };
  });

  registerIpc("addons:install", async (_e, input) => {
    const parsed = await parseExtension(input.dir);
    const installed = installExtension(parsed);
    return {
      id: installed.id,
      name: installed.name,
      version: installed.version,
      description: installed.description,
      author: installed.author,
      permissions: installed.permissions,
      contentScripts: parsed.contentScripts.length,
      backgroundDeclared: parsed.backgroundDeclared,
    };
  });
}

/* ================================= AI ================================= */

type ProviderRow = {
  id: string;
  name: string;
  type: string;
  base_url: string | null;
  api_key: string | null;
  default_model: string | null;
  enabled: number;
};

/**
 * API keys are stripped before crossing IPC - the renderer only ever learns
 * whether a key is configured, never its value.
 */
const toProvider = (r: ProviderRow): AiProvider => ({
  id: r.id,
  name: r.name,
  type: r.type as AiProvider["type"],
  baseUrl: r.base_url,
  apiKey: r.api_key ? "configured" : null,
  defaultModel: r.default_model,
  enabled: r.enabled === 1,
});

const SELECT_PROVIDER = "SELECT * FROM ai_providers";
const SELECT_PROVIDER_BY_ID = `${SELECT_PROVIDER} WHERE id = ?`;

function seedProviders(): void {
  const count = stmt<{ n: number }, []>("SELECT COUNT(*) AS n FROM ai_providers").get()!.n;
  if (count > 0) return;

  const ins = stmt<
    unknown,
    [string, string, string, string | null, string | null, string, number]
  >(
    `INSERT INTO ai_providers (id, name, type, base_url, api_key, default_model, enabled)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );

  // Local-first: Ollama needs no account, no key and no network egress.
  ins.run("local.ollama", "Ollama (local)", "ollama", "http://127.0.0.1:11434", null, "llama3.1", 1);
  ins.run("cloud.openai", "OpenAI", "openai-compatible", "https://api.openai.com/v1", null, "gpt-4o-mini", 0);
  ins.run("cloud.anthropic", "Anthropic", "anthropic", "https://api.anthropic.com/v1", null, "claude-3-5-sonnet-latest", 0);
  ins.run("cloud.google", "Google Gemini", "google", null, null, "gemini-1.5-flash", 0);
}

type ChatRow = {
  id: string;
  workspace_id: string | null;
  title: string;
  provider_id: string;
  model: string;
  created_at: number;
  updated_at: number;
};

export function registerAiHandlers(): void {
  seedProviders();

  registerIpc("ai:providers", () =>
    stmt<ProviderRow, []>(`${SELECT_PROVIDER} ORDER BY name`).all().map(toProvider),
  );

  registerIpc("ai:chats", () => {
    const chats = stmt<ChatRow, []>(
      "SELECT * FROM ai_chats ORDER BY updated_at DESC LIMIT 50",
    ).all();

    return chats.map((c) => ({
      id: c.id,
      workspaceId: c.workspace_id,
      title: c.title,
      providerId: c.provider_id,
      model: c.model,
      messages: stmt<
        { id: string; role: string; content: string; created_at: number },
        [string]
      >("SELECT * FROM ai_messages WHERE chat_id = ? ORDER BY created_at")
        .all(c.id)
        .map((m) => ({
          id: m.id,
          role: m.role as "user" | "assistant" | "system" | "tool",
          content: m.content,
          createdAt: fromTs(m.created_at),
        })),
      createdAt: fromTs(c.created_at),
      updatedAt: fromTs(c.updated_at),
    }));
  });

  registerIpc("ai:chat", async (_e, input) => {
    const row = stmt<ProviderRow, [string]>(SELECT_PROVIDER_BY_ID).get(input.providerId);
    if (!row) throw new Error(`Unknown AI provider: ${input.providerId}`);

    const cfg: ProviderConfig = {
      id: row.id,
      name: row.name,
      kind: row.type as ProviderConfig["kind"],
      baseUrl: row.base_url,
      apiKey: row.api_key ?? undefined,
      defaultModel: row.default_model,
    };

    const contextNote = input.context?.url
      ? [
          "You are the assistant built into a browser called Nexus.",
          `The user is currently looking at: ${input.context.title ?? "(untitled)"} (${input.context.url}).`,
          input.context.selection
            ? `They have selected this text: ${input.context.selection}`
            : null,
        ]
          .filter(Boolean)
          .join(" ")
      : null;

    const messages: Array<{
      role: "system" | "user" | "assistant" | "tool";
      content: string;
    }> = [
      ...(contextNote ? [{ role: "system" as const, content: contextNote }] : []),
      ...input.messages.map((m) => ({ role: m.role, content: m.content })),
    ];

    const completion = await createProvider(cfg).chat(messages, {
      model: input.model,
    });

    const chatId = persistExchange(input, completion.content);
    return { content: completion.content, chatId };
  });
}

/**
 * Record an exchange and return the chat it belongs to.
 *
 * The id is returned because the renderer has to keep it: without it, every
 * message starts a fresh chat and the history becomes a list of
 * one-message fragments the user cannot return to.
 */
function persistExchange(
  input: { chatId: string | null; providerId: string; model: string; messages: Array<{ role: string; content: string }> },
  reply: string,
): string {
  const now = toTs(new Date());
  const chatId = input.chatId ?? randomId("chat");

  if (!input.chatId) {
    const first = input.messages.find((m) => m.role === "user")?.content ?? "New chat";
    stmt<unknown, [string, string, string, string, number, number]>(
      `INSERT INTO ai_chats (id, workspace_id, title, provider_id, model, created_at, updated_at)
       VALUES (?, NULL, ?, ?, ?, ?, ?)`,
    ).run(chatId, first.slice(0, 60), input.providerId, input.model, now, now);
  }

  const insertMessage = stmt<
    unknown,
    [string, string, string, string, number]
  >(
    "INSERT INTO ai_messages (id, chat_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
  );

  const lastUser = [...input.messages].reverse().find((m) => m.role === "user");
  if (lastUser) {
    insertMessage.run(randomId("m"), chatId, "user", lastUser.content, now);
  }

  insertMessage.run(randomId("m"), chatId, "assistant", reply, toTs(new Date()));

  stmt<unknown, [number, string]>("UPDATE ai_chats SET updated_at = ? WHERE id = ?").run(
    toTs(new Date()),
    chatId,
  );

  return chatId;
}

/* ================================ themes ================================ */

type ThemeRow = {
  id: string;
  name: string;
  variant: string;
  author: string;
  description: string | null;
  tokens: string;
};

const toTheme = (r: ThemeRow): Theme =>
  ThemeSchema.parse({
    id: r.id,
    name: r.name,
    variant: r.variant,
    author: r.author,
    description: r.description,
    tokens: JSON.parse(r.tokens) as unknown,
  });

const SELECT_THEME = "SELECT * FROM themes";
const SELECT_THEME_BY_ID = `${SELECT_THEME} WHERE id = ?`;

export function registerThemeHandlers(): void {
  registerIpc("themes:list", () =>
    stmt<ThemeRow, []>(`${SELECT_THEME} ORDER BY name`).all().map(toTheme),
  );

  registerIpc("themes:apply", (_e, input) => {
    const row = stmt<ThemeRow, [string]>(SELECT_THEME_BY_ID).get(input.id);
    if (!row) throw new Error(`Unknown theme: ${input.id}`);
    return toTheme(row);
  });
}


/* ========================== Google account ========================== */

type AccountRow = {
  email: string;
  name: string | null;
  picture: string | null;
  access_token: string | null;
  refresh_token: string | null;
  expires_at: number;
};

/**
 * Tokens are encrypted at rest with AES-256-GCM under a key derived from a
 * per-install salt, so a copied database is not immediately usable.
 */
function accountKey(): Buffer {
  const { app } = require("electron") as typeof import("electron");
  const row = stmt<{ value: string }, []>(
    "SELECT value FROM settings WHERE key = 'token_salt'",
  ).get();
  const salt = row?.value ?? crypto.randomBytes(32).toString("hex");
  if (!row) {
    stmt<unknown, [string, string]>(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('token_salt', ?)",
    ).run("token_salt", salt);
  }
  return crypto.scryptSync(`${app.getPath("userData")}::${salt}`, "nexus-account", 32);
}

function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", accountKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `${iv.toString("base64")}.${cipher.getAuthTag().toString("base64")}.${enc.toString("base64")}`;
}

export function decrypt(blob: string): string {
  const [ivB, tagB, dataB] = blob.split(".");
  if (!ivB || !tagB || !dataB) throw new Error("Malformed token blob");
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    accountKey(),
    Buffer.from(ivB, "base64"),
  );
  decipher.setAuthTag(Buffer.from(tagB, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataB, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

const SELECT_ACCOUNT = "SELECT * FROM google_account WHERE id = 1";

export function registerGoogleHandlers(): void {
  getDb().exec(
    `CREATE TABLE IF NOT EXISTS google_account (
       id INTEGER PRIMARY KEY CHECK (id = 1),
       email TEXT, name TEXT, picture TEXT,
       access_token TEXT, refresh_token TEXT, expires_at INTEGER
     )`,
  );

  registerIpc("google:status", () => {
    const row = stmt<AccountRow, []>(SELECT_ACCOUNT).get();
    const signedOut = { signedIn: false, email: null, name: null, picture: null };
    if (!row?.access_token) return signedOut;
    if (row.expires_at && row.expires_at < Date.now()) return signedOut;

    // Prove the stored blob is actually decryptable with the current key;
    // a corrupted store must present as signed-out, not as a crash.
    try {
      decrypt(row.access_token);
    } catch {
      return signedOut;
    }

    return {
      signedIn: true,
      email: row.email,
      name: row.name,
      picture: row.picture,
    };
  });

  registerIpc("google:signOut", () => {
    stmt<unknown, []>("DELETE FROM google_account").run();
    return { signedIn: false, email: null, name: null, picture: null };
  });

  registerGoogleClientConfig();
}

/**
 * The OAuth client id.
 *
 * Re-exported from the auth service so there is exactly ONE answer to "what
 * client id is configured". Two implementations that read the same setting in
 * different orders would disagree about the answer, which is the kind of bug
 * that only shows up on somebody else's machine.
 */
export { googleClientId } from "../services/auth";

/**
 * Expose and accept the client id.
 *
 * This pair exists because of a concrete failure: the id was readable inside
 * the main process but was never published over IPC and could never be entered
 * from the UI, so a client id a user had genuinely configured was still
 * unreachable. It is also worth reporting WHERE the current value came from,
 * because an env var silently overriding what someone just typed in Settings is
 * otherwise impossible to diagnose.
 */
function registerGoogleClientConfig(): void {
  registerIpc("google:clientId", () => {
    const fromEnv = process.env.NEXUS_GOOGLE_CLIENT_ID ?? null;
    const fromSettings =
      stmt<{ value: string }, []>(
        "SELECT value FROM settings WHERE key = 'google_client_id'",
      ).get()?.value ?? null;

    const clientId = fromEnv ?? fromSettings;
    return {
      clientId,
      source: fromEnv ? ("env" as const) : fromSettings ? ("settings" as const) : ("unset" as const),
    };
  });

  registerIpc("google:setClientId", (_e, input) => {
    const id = input.clientId.trim();

    // Google client ids look like this. Validating the shape here turns a
    // confusing "invalid_client" from Google's servers into a clear local error.
    if (id && !/^\d+-[a-z0-9_-]+\.apps\.googleusercontent\.com$/i.test(id)) {
      throw new Error(
        "That does not look like a Google OAuth client id. It should look like " +
          "1234567890-abcdefghijklmnop.apps.googleusercontent.com — find it under " +
          "APIs & Services → Credentials in your Google Cloud project, in a client " +
          "of type “Desktop app”.",
      );
    }

    if (id) {
      stmt<unknown, [string]>(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('google_client_id', ?)",
      ).run(id);
    } else {
      stmt<unknown, [string]>("DELETE FROM settings WHERE key = ?").run("google_client_id");
    }

    return { clientId: id || null };
  });

  /*
   * The client secret, for a DESKTOP app client.
   *
   * A desktop client comes with a secret and the token endpoint will refuse
   * the exchange without it. A web client has none, and PKCE covers that case.
   * So it is optional - and stored encrypted, because it is a secret and has no
   * business sitting in plaintext.
   */
  registerIpc("google:setClientSecret", (_e, input) => {
    setGoogleClientSecret(input.clientSecret);
    return { configured: input.clientSecret.trim().length > 0 };
  });

  registerIpc("google:hasClientSecret", () => ({
    configured: googleClientSecret() !== null,
  }));

  /*
   * The redirect URI the client must be registered against.
   *
   * Google will only send the code to a URI that is registered EXACTLY, down to
   * the port. A user who guesses it wrong gets "redirect_uri_mismatch" and no
   * explanation, so it is published here to be copied rather than derived.
   */
  registerIpc("google:redirectUri", () => ({
    redirectUri: GOOGLE_REDIRECT_URI,
    where: "Google Cloud Console → your client → Authorized redirect URIs",
  }));
}

export type GoogleProfile = {
  email: string;
  name: string;
  picture: string | null;
};

/**
 * Exchange a Google ID token for a stored session. The renderer performs the
 * Google Identity Services popup; main verifies the audience before persisting.
 */
export async function completeGoogleSignIn(
  idToken: string,
  accessToken: string | null,
  profile: GoogleProfile,
): Promise<void> {
  const clientId = googleClientId();
  if (!clientId) {
    throw new Error(
      "Google sign-in is not configured. Set NEXUS_GOOGLE_CLIENT_ID to an OAuth 2.0 Web Client ID and add the nexus:// origin to its authorised JavaScript origins.",
    );
  }

  const res = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
  );
  const info = (await res.json()) as {
    aud?: string;
    email?: string;
    email_verified?: string;
  };

  if (info.aud !== clientId) {
    throw new Error("Google token audience does not match the configured client id");
  }
  if (info.email_verified !== "true") {
    throw new Error("Google reports this email address as unverified");
  }

  stmt<
    unknown,
    [string | null, string | null, string | null, string | null, number]
  >(
    `INSERT OR REPLACE INTO google_account (id, email, name, picture, access_token, refresh_token, expires_at)
     VALUES (1, ?, ?, ?, ?, NULL, ?)`,
  ).run(
    info.email ?? profile.email,
    profile.name,
    profile.picture,
    accessToken ? encrypt(accessToken) : null,
    Date.now() + 3_600_000,
  );
}
