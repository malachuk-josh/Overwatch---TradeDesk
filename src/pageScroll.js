/**
 * Scrolling a page by voice. The section names are read off the screen itself, so a new card can be
 * asked for as soon as it has a title.
 */
const HEADS = ".card-title, .collapsible-header, .today-k > b, section.card h3";

const panes = () => [...document.querySelectorAll(".split-pane-body")];
const pageOn = (right) => panes()[right ? 1 : 0] || document.querySelector("main.bd-main");
const shown = (el) => el.getClientRects().length > 0;
const plain = (s) => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();

const titleOf = (el) => {
  const from = el.matches(".collapsible-header") ? el.querySelector("span") : el;
  return [...(from?.childNodes || [])].filter((n) => !/^(SMALL|BUTTON)$/.test(n.nodeName)).map((n) => n.textContent).join("").replace(/\s+/g, " ").trim().slice(0, 60);
};
const heads = (right) => [...(pageOn(right)?.querySelectorAll(HEADS) || [])].filter(shown).map((el) => ({ el, title: titleOf(el) })).filter((h) => h.title);

/** The titles on one side of the screen, top to bottom. */
export const sectionsOn = (right = false) => [...new Set(heads(right).map((h) => h.title))].slice(0, 25);

/** The title that best fits what was asked for: the same words, then one inside the other, then most words shared. "" when none do. */
export function matchSection(asked, titles) {
  const want = plain(asked);
  if (!want) return "";
  const all = titles.map((title) => ({ title, p: plain(title) }));
  const near = all.find((t) => t.p === want) || all.find((t) => t.p.includes(want)) || all.find((t) => t.p && want.includes(t.p));
  if (near) return near.title;
  const words = want.split(" ").filter((w) => w.length > 3);
  const best = all.map((t) => ({ ...t, n: words.filter((w) => t.p.split(" ").includes(w)).length })).sort((a, b) => b.n - a.n)[0];
  return best?.n ? best.title : "";
}

/** Scroll to a section, opening it if it's folded, or up, down, to the top or to the bottom. False when the section isn't there. */
export function scrollPage({ section, to, right = false }) {
  const page = pageOn(right);
  if (!page) return false;
  // In split view each side scrolls by itself; otherwise the whole page does, under the pinned header.
  const inPane = page.matches(".split-pane-body");
  const box = inPane ? page : document.scrollingElement;
  const pinned = inPane ? 0 : document.querySelector(".bd-topbar")?.offsetHeight || 0;
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  if (!section) {
    const step = (box.clientHeight - pinned) * 0.8;
    box.scrollTo({ top: { top: 0, bottom: box.scrollHeight, up: box.scrollTop - step, down: box.scrollTop + step }[to], behavior });
    return true;
  }
  const all = heads(right);
  const title = matchSection(section, all.map((h) => h.title));
  const head = all.find((h) => h.title === title)?.el;
  if (!head) return false;
  const fold = head.closest("[aria-expanded]") || head.querySelector("[aria-expanded]");
  if (fold?.getAttribute("aria-expanded") === "false") fold.click();
  const edge = inPane ? page.getBoundingClientRect().top : pinned;
  box.scrollTo({ top: box.scrollTop + (head.closest(".card") || head).getBoundingClientRect().top - edge - 10, behavior });
  return true;
}

/** The side the mouse is over, for a scroll that names none. */
export const pointedRight = () => Boolean(panes()[1]?.closest(".split-pane").matches(":hover"));
