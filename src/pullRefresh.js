// Pull down from the top of the page to reload the app (phones). A reload fetches everything again
// and picks up a new release. Pure decisions live here; the hook in App.jsx wires the touch events.

export const PULL_TRIGGER = 70; // px of indicator travel that commits to a reload
const MAX_PULL = 110;

/** Touches that must never start a pull: anything inside a layer, a form control or a drag surface. */
export const NO_PULL = "[role=dialog],.overlay,.drawer,.sheet,.talk-layer,.cmdk,input,textarea,select,.no-pull";

/** How far the indicator has travelled for a finger that moved (dx, dy) from where it went down. */
export function pullDistance(dx, dy) {
  // Mostly-sideways moves are chip rows and carousels, not a pull.
  if (dy <= 0 || Math.abs(dx) > dy) return 0;
  return Math.min(MAX_PULL, dy * 0.5);
}
