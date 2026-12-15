import React from "react";
import { createRoot } from "react-dom/client";
import { Chrome } from "./components/Chrome";
import { initTheme } from "./lib/theme";
import "./styles/theme.css";
import "./styles/components.css";

async function boot(): Promise<void> {
  /*
    Pause the ambient animation when nobody is looking.

    A tab the user has switched away from is still a live renderer process,
    and the drifting backdrop was animating at full rate behind it. The
    animation is pure decoration, so stopping it when the page is hidden
    costs nothing visually and gives the whole machine the cycles back.

    This is the difference between a browser that is expensive because you
    are using it and one that is expensive because you left a tab open.
  */
  const markVisibility = (): void => {
    document.documentElement.classList.toggle("nx-idle", document.hidden);
  };
  markVisibility();
  document.addEventListener("visibilitychange", markVisibility);

  // Theme first so the very first paint is already brand-correct.
  try {
    await initTheme();
  } catch {
    /* fall back to the CSS defaults in theme.css */
  }

  const el = document.getElementById("root");
  if (!el) throw new Error("#root missing");
  document.getElementById("boot")?.remove();

  createRoot(el).render(
    <React.StrictMode>
      <Chrome />
    </React.StrictMode>,
  );
}

void boot();