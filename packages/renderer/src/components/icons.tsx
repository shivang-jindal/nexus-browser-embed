import type { ReactNode, SVGProps } from "react";

/**
 * The chrome icon set.
 *
 * Inline SVG rather than a glyph font: a font's symbols depend on whatever is
 * installed on the machine, so the same character renders as a different
 * picture on every OS - and several of the glyphs this replaces (🔒, ⚿, ⛨)
 * fell back to colour emoji on Windows, which cannot be themed at all.
 *
 * Every icon is drawn on the same 16px grid with the same 1.5px round stroke,
 * so a row of them reads as one family. `currentColor` means a button's own
 * colour, hover state and disabled state style its icon for free.
 */

export type IconProps = Omit<SVGProps<SVGSVGElement>, "children"> & {
  /** Square size in pixels. Tailwind classes can still override it. */
  size?: number;
};

function Icon({
  size = 16,
  strokeWidth = 1.5,
  children,
  ...rest
}: IconProps & { children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

const glyph = (children: ReactNode) =>
  function IconGlyph(props: IconProps) {
    return <Icon {...props}>{children}</Icon>;
  };

/* ------------------------------ navigation ------------------------------ */

export const IconBack = glyph(
  <>
    <path d="M13 8H3.5" />
    <path d="M7 3.5 3.5 8 7 12.5" />
  </>,
);

export const IconForward = glyph(
  <>
    <path d="M3 8h9.5" />
    <path d="M9 3.5 12.5 8 9 12.5" />
  </>,
);

export const IconReload = glyph(
  <>
    <path d="M3.2 8a4.8 4.8 0 0 1 8.1-3.5" />
    <path d="M11.8 1.8v3h-3" />
    <path d="M12.8 8a4.8 4.8 0 0 1-8.1 3.5" />
    <path d="M4.2 14.2v-3h3" />
  </>,
);

export const IconChevronUp = glyph(<path d="m4 10 4-4 4 4" />);

export const IconChevronDown = glyph(<path d="m4 6 4 4 4-4" />);

export const IconChevronLeft = glyph(<path d="m10 4-4 4 4 4" />);

export const IconChevronRight = glyph(<path d="m6 4 4 4-4 4" />);

/* ------------------------------- security ------------------------------- */

export const IconLock = glyph(
  <>
    <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
  </>,
);

export const IconWarning = glyph(
  <>
    <path d="M6.9 2.9a1.3 1.3 0 0 1 2.2 0l4.9 8.5a1.3 1.3 0 0 1-1.1 2H3.1a1.3 1.3 0 0 1-1.1-2Z" />
    <path d="M8 6v3.2" />
    <path d="M8 11.4h.01" />
  </>,
);

export const IconDiamond = glyph(<path d="M8 2.4 13.6 8 8 13.6 2.4 8Z" />);

export const IconShield = glyph(
  <path d="M8 2.2 13 4v3.6c0 3-2.1 5.3-5 6.2-2.9-.9-5-3.2-5-6.2V4Z" />,
);

export const IconShieldCheck = glyph(
  <>
    <path d="M8 2.2 13 4v3.6c0 3-2.1 5.3-5 6.2-2.9-.9-5-3.2-5-6.2V4Z" />
    <path d="m5.7 7.9 1.6 1.6 3-3.2" />
  </>,
);

export const IconKey = glyph(
  <>
    <circle cx="5.6" cy="10.4" r="2.6" />
    <path d="m7.5 8.5 5.3-5.3" />
    <path d="m10.6 5.4 1.8 1.8" />
    <path d="m9.2 6.8 1.8 1.8" />
  </>,
);

/* -------------------------------- chrome -------------------------------- */

export const IconClose = glyph(<path d="m4.5 4.5 7 7M11.5 4.5l-7 7" />);

export const IconPlus = glyph(<path d="M8 3.5v9M3.5 8h9" />);

export const IconMinus = glyph(<path d="M3.5 8h9" />);

export const IconSearch = glyph(
  <>
    <circle cx="6.8" cy="6.8" r="4" />
    <path d="m9.8 9.8 3.5 3.5" />
  </>,
);

export const IconPanelLeft = glyph(
  <>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="M6.2 3v10" />
  </>,
);

export const IconPanelCollapse = glyph(
  <>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="M6.2 3v10" />
    <path d="M11 6.2 9.2 8l1.8 1.8" />
  </>,
);

export const IconGrid = glyph(
  <>
    <rect x="2.7" y="2.7" width="4.6" height="4.6" rx="1" />
    <rect x="8.7" y="2.7" width="4.6" height="4.6" rx="1" />
    <rect x="2.7" y="8.7" width="4.6" height="4.6" rx="1" />
    <rect x="8.7" y="8.7" width="4.6" height="4.6" rx="1" />
  </>,
);

export const IconNewWindow = glyph(
  <>
    <rect x="2.7" y="2.7" width="10.6" height="10.6" rx="1.5" />
    <path d="M8 5.6v4.8M5.6 8h4.8" />
  </>,
);

export const IconMaximize = glyph(
  <rect x="3" y="3" width="10" height="10" rx="1.5" />,
);

export const IconRestore = glyph(
  <>
    <rect x="2.7" y="5.3" width="8" height="8" rx="1" />
    <path d="M5.5 5.3V3.9a1.2 1.2 0 0 1 1.2-1.2h5.6a1.2 1.2 0 0 1 1.2 1.2v5.6a1.2 1.2 0 0 1-1.2 1.2h-1.4" />
  </>,
);

/* ---------------------------- tab indicators ---------------------------- */

export const IconMoon = glyph(
  <path d="M14 8.5A6 6 0 1 1 7.5 2 4.7 4.7 0 0 0 14 8.5Z" />,
);

export const IconPower = glyph(
  <>
    <path d="M8 2v6" />
    <path d="M5 4a5 5 0 1 0 6 0" />
  </>,
);

export const IconVolume = glyph(
  <>
    <path d="M8 3.2v9.6L5 10.5H2.8v-5H5Z" />
    <path d="M10.4 5.8a3 3 0 0 1 0 4.4" />
    <path d="M12.3 4.3a5.5 5.5 0 0 1 0 7.4" />
  </>,
);

export const IconVolumeMuted = glyph(
  <>
    <path d="M8 3.2v9.6L5 10.5H2.8v-5H5Z" />
    <path d="m10.5 6 3 4M13.5 6l-3 4" />
  </>,
);

/* -------------------------------- launcher ------------------------------ */

export const IconHome = glyph(
  <>
    <path d="M2.8 7.6 8 3l5.2 4.6" />
    <path d="M4.4 6.9V13h7.2V6.9" />
  </>,
);

export const IconClock = glyph(
  <>
    <circle cx="8" cy="8" r="5.4" />
    <path d="M8 4.8V8l2.2 1.4" />
  </>,
);

export const IconBookmark = glyph(<path d="M4.2 2.8h7.6v10.9L8 11.2l-3.8 2.5Z" />);

export const IconDownload = glyph(
  <>
    <path d="M8 2.5v7.2" />
    <path d="M5 6.8 8 9.8l3-3" />
    <path d="M3.2 13h9.6" />
  </>,
);

export const IconPalette = glyph(
  <>
    <path d="M8 2.5a5.5 5.5 0 1 0 0 11c.8 0 1.3-.6 1.3-1.3 0-.4-.1-.6-.3-.9-.2-.2-.3-.5-.3-.8 0-.6.5-1.1 1.1-1.1h1.2c1.4 0 2.5-1.1 2.5-2.5C13.5 4.2 11 2.5 8 2.5Z" />
    <circle cx="5.6" cy="5.8" r=".7" fill="currentColor" stroke="none" />
    <circle cx="4.8" cy="8.8" r=".7" fill="currentColor" stroke="none" />
    <circle cx="7.2" cy="4.2" r=".7" fill="currentColor" stroke="none" />
  </>,
);

export const IconLayout = glyph(
  <>
    <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
    <path d="M6.6 2.5v11" />
  </>,
);

export const IconPlug = glyph(
  <>
    <path d="M6 2v3M10 2v3" />
    <path d="M4.5 5h7v2.5a3.5 3.5 0 0 1-7 0Z" />
    <path d="M8 11v3" />
  </>,
);

export const IconSparkle = glyph(
  <>
    <path d="M8 2.2c.5 2.7 1.6 3.8 4.3 4.3-2.7.5-3.8 1.6-4.3 4.3-.5-2.7-1.6-3.8-4.3-4.3 2.7-.5 3.8-1.6 4.3-4.3Z" />
    <path d="M12.3 10.8c.2 1 .6 1.4 1.6 1.6-1 .2-1.4.6-1.6 1.6-.2-1-.6-1.4-1.6-1.6 1-.2 1.4-.6 1.6-1.6Z" />
  </>,
);

export const IconUsers = glyph(
  <>
    <circle cx="6" cy="6" r="2.2" />
    <path d="M2.5 13c.4-2.2 1.8-3.4 3.5-3.4s3.1 1.2 3.5 3.4" />
    <circle cx="11.2" cy="6.4" r="1.7" />
    <path d="M10.4 9.8c1.6.1 2.7 1.2 3.1 3.2" />
  </>,
);

export const IconGlobe = glyph(
  <>
    <circle cx="8" cy="8" r="5.4" />
    <path d="M2.6 8h10.8" />
    <path d="M8 2.6c1.5 1.5 2.3 3.3 2.3 5.4S9.5 11.9 8 13.4C6.5 11.9 5.7 10.1 5.7 8S6.5 4.1 8 2.6Z" />
  </>,
);

export const IconSliders = glyph(
  <>
    <path d="M3 5.5h4.2M11.8 5.5H13M3 10.5h1.2M7.8 10.5H13" />
    <circle cx="9.2" cy="5.5" r="1.8" />
    <circle cx="6" cy="10.5" r="1.8" />
  </>,
);

export const IconCompass = glyph(
  <>
    <circle cx="8" cy="8" r="5.4" />
    <path d="m9.9 6.1-1.2 2.6-2.6 1.2 1.2-2.6Z" />
  </>,
);

export const IconBag = glyph(
  <>
    <path d="M3.8 5.5h8.4l-.7 7.3H4.5Z" />
    <path d="M6.2 5.5V4.3a1.8 1.8 0 0 1 3.6 0v1.2" />
  </>,
);

export const IconGauge = glyph(
  <>
    <path d="M2.7 11.3a5.6 5.6 0 1 1 10.6 0" />
    <path d="m8 10.6 2.6-3.3" />
    <circle cx="8" cy="10.8" r=".9" fill="currentColor" stroke="none" />
  </>,
);

export const IconEnter = glyph(
  <>
    <path d="M12.8 4v4.6H4.2" />
    <path d="M6.4 6.4 4.2 8.6l2.2 2.2" />
  </>,
);
