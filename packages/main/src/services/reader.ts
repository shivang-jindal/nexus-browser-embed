/**
 * Reader mode.
 *
 * Pulls the main article out of a page so it can be re-rendered in Nexus's own
 * distraction-free surface. This is a compact readability heuristic rather than
 * a full port of Mozilla's Readability: it scores block elements on text
 * density and link density, then returns the best-scoring subtree's text.
 *
 * The extraction runs inside the page, so it must be a single self-contained
 * expression - Electron's executeJavaScript does not accept a function with
 * closure scope.
 */

export type Article = {
  title: string;
  byline: string | null;
  siteName: string | null;
  text: string;
  wordCount: number;
  url: string;
  readable: boolean;
};

const EXTRACTOR = `(() => {
  const MIN_WORDS = 250;

  const strip = (node) => {
    const clone = node.cloneNode(true);
    clone.querySelectorAll(
      'script,style,noscript,iframe,svg,form,button,nav,aside,footer,header,nav,[role="navigation"],[aria-hidden="true"]'
    ).forEach((n) => n.remove());
    return clone;
  };

  const textOf = (node) => (strip(node).innerText || '').trim();

  // Score every paragraph-ish container, then roll the score up to ancestors.
  const candidates = new Map();
  const blocks = document.querySelectorAll('article, main, section, div, td');
  for (const el of blocks) {
    const text = textOf(el);
    if (text.length < 200) continue;
    const words = text.split(/\\s+/).filter(Boolean).length;
    if (words < 40) continue;

    const links = el.querySelectorAll('a').length;
    const linkChars = Array.from(el.querySelectorAll('a'))
      .reduce((n, a) => n + (a.innerText || '').trim().length, 0);
    const linkDensity = text.length ? linkChars / text.length : 1;
    const paragraphs = el.querySelectorAll('p').length;

    // Classic readability signals: lots of prose, few links, several blocks.
    let score = words * (1 - Math.min(linkDensity, 1));
    score += paragraphs * 12;
    if (/article|main|content|post|entry|story|body/i.test(el.className || '')) score *= 1.25;

    candidates.set(el, score);
  }

  let best = null;
  let bestScore = 0;
  for (const [el, score] of candidates) {
    if (score > bestScore) {
      best = el;
      bestScore = score;
    }
  }

  const root = best || document.body;
  const text = textOf(root);
  const wordCount = text.split(/\\s+/).filter(Boolean).length;

  const byline =
    document.querySelector('[rel="author"], .byline, .author, address')?.innerText?.trim() ||
    document.querySelector('meta[name="author"]')?.getAttribute('content') ||
    null;

  return JSON.stringify({
    title: (document.querySelector('h1')?.innerText || document.title || '').trim(),
    byline: byline ? byline.slice(0, 200) : null,
    siteName: location.hostname.replace(/^www\\./, ''),
    text: text.slice(0, 200000),
    wordCount,
    url: location.href,
    readable: wordCount >= MIN_WORDS,
  });
})()`;

/**
 * Best-effort article extraction. Returns a non-readable placeholder for pages
 * that are too sparse, rather than throwing - the UI decides what to do.
 */
export async function extractArticle(wc: Electron.WebContents | null): Promise<Article> {
  const empty: Article = {
    title: "",
    byline: null,
    siteName: null,
    text: "",
    wordCount: 0,
    url: "",
    readable: false,
  };
  if (!wc) return empty;

  try {
    const raw = (await wc.executeJavaScript(EXTRACTOR, true)) as string;
    const parsed = JSON.parse(raw) as Article;
    return { ...empty, ...parsed };
  } catch {
    return { ...empty, url: wc.getURL() };
  }
}

/** Injection script that strips page chrome in place, for a "quick reader". */
const IN_PLACE_STYLE = `(() => {
  let style = document.getElementById('nx-reader-style');
  if (!style) {
    style = document.createElement('style');
    style.id = 'nx-reader-style';
    document.head.appendChild(style);
  }
  style.textContent = \`
    header,nav,aside,footer,[role="navigation"],[role="banner"],[role="complementary"],
    .sidebar,.nav,.menu,.advert,.ad,.ads,.cookie,.newsletter,.social,.share,
    .related,.comments,#comments,.popup,.modal,.subscribe,.paywall
    { display: none !important; }
    body { max-width: 46rem !important; margin: 0 auto !important;
           padding: 2rem 1.25rem !important; line-height: 1.7 !important;
           font-size: 18px !important; }
    img,video,figure { max-width: 100% !important; height: auto !important; }
  \`;
  return true;
})()`;

const CLEAR_STYLE = `(() => {
  const s = document.getElementById('nx-reader-style');
  if (s) s.remove();
  return true;
})()`;

export async function applyReaderStyles(wc: Electron.WebContents | null): Promise<boolean> {
  if (!wc) return false;
  try {
    await wc.executeJavaScript(IN_PLACE_STYLE, true);
    return true;
  } catch {
    return false;
  }
}

export async function clearReaderStyles(wc: Electron.WebContents | null): Promise<boolean> {
  if (!wc) return false;
  try {
    await wc.executeJavaScript(CLEAR_STYLE, true);
    return true;
  } catch {
    return false;
  }
}