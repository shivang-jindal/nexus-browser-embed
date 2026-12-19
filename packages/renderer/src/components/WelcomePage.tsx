import { useCallback, useEffect, useState } from "react";
import { nexus } from "../lib/api";
import { patchSettings, useSettingsSnapshot } from "../lib/settings";
import { WALLPAPERS, type Theme } from "@nexus/shared/types/browser";

/**
 * First-run setup.
 *
 * Four short steps, each of which writes real settings - this is not a tutorial
 * carousel. Everything can be changed later, and the whole flow is skippable,
 * because a setup wizard that insists on being finished is worse than no
 * wizard at all.
 *
 * The page does not navigate away on finish: setup is also reachable from
 * Settings, and being able to come back to it is the point.
 */

type Step = "welcome" | "theme" | "wallpaper" | "search" | "profile";

const ORDER: Step[] = ["welcome", "theme", "wallpaper", "search", "profile"];

const AVATARS = ["◈", "▲", "◆", "⬢", "✦", "❖", "⌬", "⬣"];

export function WelcomePage() {
  const s = useSettingsSnapshot();
  const [step, setStep] = useState<Step>("welcome");
  const [themes, setThemes] = useState<Theme[]>([]);
  const [engines, setEngines] = useState<
    Array<{ id: string; name: string; urlTemplate: string }>
  >([]);
  const [profileName, setProfileName] = useState("");
  const [avatar, setAvatar] = useState(AVATARS[0]!);

  useEffect(() => {
    void nexus.themes.list().then(setThemes).catch(() => {});
    void nexus.search.engines().then(setEngines).catch(() => {});
  }, []);

  const idx = ORDER.indexOf(step);

  const finish = useCallback(async () => {
    await patchSettings({ onboarded: true });
    // Back to where a browser normally starts.
    await nexus.tabs.navigate({ tabId: "", url: "nexus://newtab" }).catch(() => {});
  }, []);

  return (
    <div className="nx-onboard min-h-screen">
      <div className="mx-auto flex min-h-screen max-w-2xl flex-col px-6 py-10">
        <header className="mb-8 flex items-center gap-3">
          <span className="nx-wire-notch grid h-11 w-11 place-items-center rounded-lg bg-accent/15 text-[18px] font-bold text-accent">
            N
          </span>
          <div>
            <h1 className="nx-gradient-text-3 text-[19px] font-bold">Nexus</h1>
            <p className="text-[11.5px] text-fg-muted">
              Step {idx + 1} of {ORDER.length}
            </p>
          </div>
        </header>

        {/* Progress rail. */}
        <div className="mb-8 flex gap-1.5" aria-hidden>
          {ORDER.map((k, i) => (
            <span
              key={k}
              className="h-1 flex-1 rounded-full transition-colors"
              style={{
                background:
                  i <= idx ? "rgb(var(--nx-accent))" : "rgb(var(--nx-border))",
              }}
            />
          ))}
        </div>

        <main className="flex-1">
          {step === "welcome" && (
            <section>
              <h2 className="mb-2 text-[24px] font-bold leading-tight">
                A browser that keeps
                <br />
                <span className="nx-gradient-text-3">its secrets</span>
              </h2>
              <p className="max-w-lg text-[13px] leading-relaxed text-fg-muted">
                Everything Nexus stores for you is encrypted with a key held by
                your operating system, and every permission is denied until you
                say otherwise. Four short steps and you are done - all of it
                changeable later.
              </p>
              <ul className="mt-6 space-y-2 text-[12.5px]">
                {[
                  "Encrypted vault, OS keychain backed",
                  "No permission granted without asking",
                  "Every site blocked until you allow it",
                ].map((t) => (
                  <li key={t} className="flex items-start gap-2">
                    <span className="mt-[3px] text-accent">▸</span>
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {step === "theme" && (
            <section>
              <h2 className="mb-1 text-[17px] font-semibold">Pick an identity</h2>
              <p className="mb-4 text-[12px] text-fg-muted">
                Dark and light identities, all shipped. Change it whenever you
                like.
              </p>
              <div className="space-y-2">
                {themes.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => void patchSettings({ themeId: t.id })}
                    aria-pressed={s?.themeId === t.id}
                    className="nx-frame flex w-full items-center gap-3 px-3 py-2.5 text-left"
                    style={
                      s?.themeId === t.id
                        ? { borderColor: "rgb(var(--nx-accent))" }
                        : undefined
                    }
                  >
                    <span className="flex shrink-0 gap-1">
                      {(["bg", "accent", "accent2", "fg"] as const).map((k) => (
                        <span
                          key={k}
                          className="h-6 w-2 rounded-sm"
                          style={{
                            background: `rgb(${t.tokens[k]})`,
                            boxShadow:
                              k === "accent" || k === "accent2"
                                ? `0 0 10px rgb(${t.tokens[k]} / 0.7)`
                                : undefined,
                          }}
                        />
                      ))}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium">{t.name}</span>
                      <span className="block truncate text-[11px] text-fg-muted">
                        {t.description ?? t.variant}
                      </span>
                    </span>
                    {s?.themeId === t.id && (
                      <span className="shrink-0 text-[11px] text-accent">✓</span>
                    )}
                  </button>
                ))}
              </div>
            </section>
          )}

          {step === "wallpaper" && (
            <section>
              <h2 className="mb-1 text-[17px] font-semibold">Set the background</h2>
              <p className="mb-4 text-[12px] text-fg-muted">
                Drawn from the theme&apos;s own accent colours. Turn on reduced motion if
                animation bothers you - it can be changed later.
              </p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {WALLPAPERS.map((w) => (
                  <button
                    key={w.id}
                    onClick={() => void patchSettings({ wallpaper: w.id })}
                    aria-pressed={s?.wallpaper === w.id}
                    className="nx-frame overflow-hidden"
                    style={
                      s?.wallpaper === w.id
                        ? { borderColor: "rgb(var(--nx-accent))" }
                        : undefined
                    }
                  >
                    <div className={`nx-backdrop nx-wp-${w.id} static h-14 w-full`} aria-hidden>
                      <span className="nx-aurora nx-aurora-a" />
                      <span className="nx-aurora nx-aurora-b" />
                      <span className="nx-gridfield" />
                      <span className="nx-wp-traces" />
                      <span className="nx-wp-rain" />
                      <span className="nx-wp-pulse" />
                    </div>
                    <span className="block px-2 py-1.5 text-[11.5px]">{w.name}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {step === "search" && (
            <section>
              <h2 className="mb-1 text-[17px] font-semibold">Where should it search?</h2>
              <p className="mb-4 text-[12px] text-fg-muted">
                Add your own from Settings later.
              </p>
              <div className="space-y-1.5">
                {engines.map((e) => (
                  <button
                    key={e.id}
                    onClick={() => void patchSettings({ searchEngine: e.id })}
                    aria-pressed={s?.searchEngine === e.id}
                    className="nx-frame flex w-full items-center gap-3 px-3 py-2.5 text-left"
                    style={
                      s?.searchEngine === e.id
                        ? { borderColor: "rgb(var(--nx-accent))" }
                        : undefined
                    }
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px]">{e.name}</span>
                      <span className="block truncate font-mono text-[10.5px] text-fg-muted">
                        {e.urlTemplate}
                      </span>
                    </span>
                    {s?.searchEngine === e.id && (
                      <span className="shrink-0 text-[11px] text-accent">✓</span>
                    )}
                  </button>
                ))}
              </div>
            </section>
          )}

          {step === "profile" && (
            <section>
              <h2 className="mb-1 text-[17px] font-semibold">Name your profile</h2>
              <p className="mb-4 text-[12px] text-fg-muted">
                A profile holds its own cookies, passwords, history and
                workspaces. You can add more later.
              </p>

              <div className="mb-4 flex items-center gap-3">
                <span
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-[20px] font-bold text-black"
                  style={{ background: "rgb(var(--nx-accent))" }}
                  aria-hidden
                >
                  {avatar}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {AVATARS.map((a) => (
                    <button
                      key={a}
                      onClick={() => {
                        setAvatar(a);
                        void patchSettings({ avatarGlyph: a });
                      }}
                      aria-pressed={avatar === a}
                      aria-label={`Avatar ${a}`}
                      className="nx-btn nx-btn-ghost h-8 w-8 text-[14px]"
                      style={
                        avatar === a
                          ? { boxShadow: "var(--nx-shadow-glow)" }
                          : undefined
                      }
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>

              <input
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="Personal"
                aria-label="Profile name"
                className="nx-field h-11 w-full px-3 text-[14px]"
              />
            </section>
          )}
        </main>

        <footer className="mt-8 flex items-center justify-between gap-3 border-t border-border/40 pt-5">
          <button
            onClick={() => void finish()}
            className="nx-btn nx-btn-ghost px-3 py-2 text-[12px]"
          >
            Skip setup
          </button>

          <div className="flex gap-2">
            {idx > 0 && (
              <button
                onClick={() => setStep(ORDER[idx - 1]!)}
                className="nx-btn nx-btn-ghost px-4 py-2 text-[12.5px]"
              >
                Back
              </button>
            )}
            {idx < ORDER.length - 1 ? (
              <button
                onClick={() => setStep(ORDER[idx + 1]!)}
                className="nx-btn nx-btn-primary px-5 py-2 text-[12.5px]"
              >
                Continue
              </button>
            ) : (
              <button
                onClick={async () => {
                  const name = profileName.trim();
                  if (name) {
                    // Renaming rather than creating: setup happens on the
                    // profile already in use, and replacing it would strand
                    // the user in a fresh, empty profile.
                    const rows = await nexus.profiles.list().catch(() => []);
                    const active = rows.find((p) => p.isDefault) ?? rows[0];
                    if (active) {
                      await nexus.profiles
                        .update({ id: active.id, patch: { name } })
                        .catch(() => {});
                    }
                  }
                  await finish();
                }}
                className="nx-btn nx-btn-primary px-5 py-2 text-[12.5px]"
              >
                Start browsing
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}