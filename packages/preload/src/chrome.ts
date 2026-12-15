import { api, expose } from "./api";

/*
 * Chrome preload.
 *
 * Used ONLY by the browser's own UI shell (tab strip, omnibox, sidebar), which
 * is never web content. It is deliberately unconditional so the shell works
 * regardless of whether it was loaded from the Vite dev server (http:) or from
 * the packaged bundle (file:).
 *
 * Never attach this file to a WebContentsView that renders remote pages.
 */
expose(api);