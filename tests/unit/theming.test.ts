import { beforeEach, describe, expect, it } from "vitest";
import {
  ACCENT_PRESETS,
  DEFAULT_SETTINGS,
  HexColorSchema,
  NEXUS_OBSIDIAN_TOKENS,
  SettingsSchema,
  SHIPPED_THEMES,
  ThemeSchema,
  ThemeTokenSchema,
  type Theme,
} from "../../packages/shared/src/types/browser";
import { SettingsUpdateInputSchema } from "../../packages/shared/src/types/nexus-api";
import {
  applyAccentOverride,
  applyTheme,
  hexToRgbTriplet,
  rgbTripletToHex,
  themeCssVars,
} from "../../packages/renderer/src/lib/theme";

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

/** A shipped theme as the Theme the main process serves. */
function themeFrom(id: string): Theme {
  const shipped = SHIPPED_THEMES.find((t) => t.id === id);
  if (!shipped) throw new Error(`No shipped theme ${id}`);
  return ThemeSchema.parse({
    id: shipped.id,
    name: shipped.name,
    variant: shipped.variant,
    author: "Nexus",
    description: shipped.description,
    tokens: shipped.tokens,
  });
}

/**
 * The smallest thing applyTheme() talks to.
 *
 * jsdom is not a dependency of this project and pulling one in for two
 * property writes would be a heavy answer: the engine only needs
 * documentElement.style and documentElement.dataset, so the test provides
 * exactly those and asserts on what was written.
 */
function installDocument(): {
  vars: Map<string, string>;
  root: {
    style: {
      setProperty(name: string, value: string): void;
      getPropertyValue(name: string): string;
      colorScheme: string;
    };
    dataset: Record<string, string>;
  };
} {
  const vars = new Map<string, string>();
  const root = {
    style: {
      setProperty: (name: string, value: string): void => {
        vars.set(name, value);
      },
      getPropertyValue: (name: string): string => vars.get(name) ?? "",
      colorScheme: "",
    },
    dataset: {} as Record<string, string>,
  };
  (globalThis as unknown as { document: unknown }).document = {
    documentElement: root,
  };
  return { vars, root };
}

/** WCAG 2.x relative luminance of an "R G B" triplet. */
function luminance(triplet: string): number {
  const channels = triplet.split(" ").map(Number);
  const [r, g, b] = channels as [number, number, number];
  const lin = (c: number): number => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio between two "R G B" triplets. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

beforeEach(() => {
  installDocument();
  // Clear any override left in the module's state by the previous test.
  applyAccentOverride("");
});

/* ------------------------------------------------------------------ *
 * Shipped themes
 * ------------------------------------------------------------------ */

describe("shipped themes", () => {
  it("fills every token in the schema", () => {
    const required = Object.keys(ThemeTokenSchema.shape);
    expect(required.length).toBeGreaterThanOrEqual(22);

    for (const theme of SHIPPED_THEMES) {
      for (const key of required) {
        expect(
          (theme.tokens as Record<string, string>)[key],
          `${theme.id}.${key} is empty`,
        ).toBeTruthy();
      }
      expect(() => themeFrom(theme.id), theme.id).not.toThrow();
    }
  });

  it("has unique ids and ships both variants", () => {
    const ids = SHIPPED_THEMES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);

    const light = SHIPPED_THEMES.filter((t) => t.variant === "light").map(
      (t) => t.id,
    );
    expect(light).toEqual(
      expect.arrayContaining(["nexus-daylight", "nexus-paper"]),
    );
    expect(SHIPPED_THEMES.some((t) => t.variant === "dark")).toBe(true);
  });

  it("keeps text at 4.5:1 or better on every surface", () => {
    // fg and fgMuted are body text; the semantic colours and the accent are
    // used as text (labels, status lines, headings) too.
    const foregrounds = [
      "fg",
      "fgMuted",
      "accent",
      "success",
      "warning",
      "danger",
    ] as const;
    const backgrounds = ["bg", "surface", "surface2"] as const;

    for (const theme of SHIPPED_THEMES) {
      for (const fg of foregrounds) {
        for (const bg of backgrounds) {
          const ratio = contrast(theme.tokens[fg], theme.tokens[bg]);
          expect(
            ratio,
            `${theme.id}: ${fg} on ${bg} = ${ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("keeps the accent usable as a control colour (3:1)", () => {
    // Focus rings, active borders and primary buttons are drawn with the
    // accent, so it is the non-text control colour and owes 3:1 against
    // every surface it can sit on.
    for (const theme of SHIPPED_THEMES) {
      for (const bg of ["bg", "surface", "surface2"] as const) {
        const ratio = contrast(theme.tokens.accent, theme.tokens[bg]);
        expect(
          ratio,
          `${theme.id}: accent on ${bg} = ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("rejects a malformed colour token", () => {
    const base = {
      id: "broken",
      name: "Broken",
      variant: "dark" as const,
      author: "Nexus",
      description: null,
    };
    const hex = { ...NEXUS_OBSIDIAN_TOKENS, accent: "#00e676" };
    expect(() =>
      ThemeSchema.parse({ ...base, tokens: hex }),
    ).toThrow(/R G B/);

    const outOfRange = { ...NEXUS_OBSIDIAN_TOKENS, accent: "300 0 0" };
    expect(() =>
      ThemeSchema.parse({ ...base, tokens: outOfRange }),
    ).toThrow(/R G B/);
  });
});

/* ------------------------------------------------------------------ *
 * Token -> CSS variable mapping
 * ------------------------------------------------------------------ */

describe("themeCssVars", () => {
  it("maps every token onto a --nx-* property", () => {
    const required = Object.keys(ThemeTokenSchema.shape);
    const vars = themeCssVars(themeFrom("nexus-daylight"));

    for (const key of required) {
      const prop = `--nx-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
      expect(vars[prop], prop).toBeTruthy();
    }
    // The 22 schema tokens plus the derived readable-muted colour.
    expect(Object.keys(vars).length).toBe(required.length + 1);
  });

  it("derives a muted-readable colour no weaker than muted text", () => {
    for (const theme of SHIPPED_THEMES) {
      const vars = themeCssVars(themeFrom(theme.id));
      const readable = vars["--nx-fg-muted-readable"]!;
      expect(readable, theme.id).toBeTruthy();
      for (const bg of ["bg", "surface", "surface2"] as const) {
        expect(
          contrast(readable, vars[`--nx-${bg}`]!),
          `${theme.id}: readable muted on ${bg}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

/* ------------------------------------------------------------------ *
 * applyTheme
 * ------------------------------------------------------------------ */

describe("applyTheme", () => {
  it("applies a dark theme and its variant metadata", () => {
    const { root, vars } = installDocument();
    applyTheme(themeFrom("nexus-obsidian"));

    expect(root.dataset.theme).toBe("nexus-obsidian");
    expect(root.dataset.variant).toBe("dark");
    expect(root.style.colorScheme).toBe("dark");
    expect(vars.get("--nx-bg")).toBe("10 10 10");
    expect(vars.get("--nx-radius-md")).toBe("10px");
  });

  it("applies a light theme and its variant metadata", () => {
    const { root, vars } = installDocument();
    const theme = themeFrom("nexus-daylight");
    applyTheme(theme);

    expect(root.dataset.theme).toBe("nexus-daylight");
    expect(root.dataset.variant).toBe("light");
    expect(root.style.colorScheme).toBe("light");
    expect(vars.get("--nx-bg")).toBe(theme.tokens.bg);
  });

  it("repaints every token when the theme changes", () => {
    const { vars } = installDocument();
    const dark = themeFrom("nexus-apex");
    const light = themeFrom("nexus-paper");

    applyTheme(dark);
    expect(vars.get("--nx-bg")).toBe(dark.tokens.bg);

    applyTheme(light);
    expect(vars.get("--nx-bg")).toBe(light.tokens.bg);
    expect(vars.get("--nx-fg")).toBe(light.tokens.fg);
  });
});

/* ------------------------------------------------------------------ *
 * Accent override
 * ------------------------------------------------------------------ */

describe("accent override", () => {
  it("converts between hex and RGB triplets", () => {
    expect(hexToRgbTriplet("#00e676")).toBe("0 230 118");
    expect(hexToRgbTriplet("#4F8CFF")).toBe("79 140 255");
    expect(hexToRgbTriplet("#ffffff")).toBe("255 255 255");
    expect(rgbTripletToHex("0 230 118")).toBe("#00e676");
    expect(rgbTripletToHex("79 140 255")).toBe("#4f8cff");

    for (const bad of [
      "",
      "00e676",
      "#abc",
      "#12345",
      "#1234567",
      "red",
      "#gggggg",
      "0 230 118",
    ]) {
      expect(hexToRgbTriplet(bad), bad).toBeNull();
    }
    expect(rgbTripletToHex("300 0 0")).toBeNull();
  });

  it("accepts presets and the empty value, and rejects anything else", () => {
    for (const preset of ACCENT_PRESETS) {
      expect(HexColorSchema.safeParse(preset.hex).success, preset.hex).toBe(
        true,
      );
      expect(
        SettingsSchema.shape.accentColor.safeParse(preset.hex).success,
        preset.hex,
      ).toBe(true);
    }

    // Empty is the "no override" value.
    expect(SettingsSchema.shape.accentColor.safeParse("").success).toBe(true);

    for (const bad of [
      "green",
      "#abc",
      "00e676",
      "#00e6766",
      "#gggggg",
      "rgb(0, 230, 118)",
    ]) {
      expect(
        SettingsSchema.shape.accentColor.safeParse(bad).success,
        bad,
      ).toBe(false);
    }
  });

  it("overrides the accent and glow, then resets to the theme", () => {
    const { root, vars } = installDocument();
    const theme = themeFrom("nexus-daylight");
    applyTheme(theme);

    applyAccentOverride("#4f8cff");
    expect(vars.get("--nx-accent")).toBe("79 140 255");
    expect(vars.get("--nx-shadow-glow")).toContain("79 140 255");
    expect(root.dataset.accent).toBe("custom");

    applyAccentOverride("");
    expect(vars.get("--nx-accent")).toBe(theme.tokens.accent);
    expect(vars.get("--nx-shadow-glow")).toBe(theme.tokens.shadowGlow);
    expect(root.dataset.accent).toBe("theme");
  });

  it("survives a theme switch and ignores invalid values", () => {
    const { vars } = installDocument();
    applyTheme(themeFrom("nexus-paper"));
    applyAccentOverride("#22d3ee");

    // The override is a preference, not a property of one theme.
    applyTheme(themeFrom("nexus-obsidian"));
    expect(vars.get("--nx-accent")).toBe("34 211 238");

    // A value that slipped past the IPC layer must not reach the CSS.
    applyAccentOverride("#zzzzzz");
    expect(vars.get("--nx-accent")).toBe(
      themeFrom("nexus-obsidian").tokens.accent,
    );
  });
});

/* ------------------------------------------------------------------ *
 * Persistence
 * ------------------------------------------------------------------ */

describe("settings persistence", () => {
  it("round-trips an accent through the stored JSON envelope", () => {
    // What bootstrap does: JSON.stringify into the settings row, then parse
    // and merge over defaults on read.
    const stored = JSON.stringify({
      ...DEFAULT_SETTINGS,
      accentColor: "#4f8cff",
      themeId: "nexus-paper",
    });
    const restored = SettingsSchema.parse({
      ...DEFAULT_SETTINGS,
      ...(JSON.parse(stored) as object),
    });

    expect(restored.accentColor).toBe("#4f8cff");
    expect(restored.themeId).toBe("nexus-paper");
  });

  it("starts with no override and validates update patches", () => {
    expect(DEFAULT_SETTINGS.accentColor).toBe("");

    const ok = SettingsUpdateInputSchema.parse({
      patch: { accentColor: "#a78bfa" },
    });
    expect(ok.patch.accentColor).toBe("#a78bfa");

    expect(() =>
      SettingsUpdateInputSchema.parse({ patch: { accentColor: "purple" } }),
    ).toThrow();
  });
});
