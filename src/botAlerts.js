// The bots' price alerts live on the account; your own live on this device. This joins the two.

/**
 * Local alerts brought in line with the account's list: new bot alerts are added, ones no longer on
 * the account are dropped, and yours are never touched. A bot alert that already fired here stays until you clear it.
 * Returns the same array when nothing changed.
 */
export function mergeBotAlerts(local, remote, dismissed = new Set()) {
  const wanted = remote.filter((a) => a?.id && !dismissed.has(a.id));
  const ids = new Set(wanted.map((a) => a.id));
  const kept = local.filter((a) => !a.account || a.triggered || ids.has(a.id));
  const have = new Set(kept.map((a) => a.id));
  const added = wanted.filter((a) => !have.has(a.id)).map((a) => ({ ...a, account: true, triggered: false }));
  return added.length || kept.length !== local.length ? [...kept, ...added] : local;
}

/** Symbols with an alert still waiting. Anything that isn't a plain ticker is left out, because the server refuses it. */
export const alertSymbols = (alerts) => [...new Set(alerts.filter((a) => !a.triggered && /^[A-Z][A-Z0-9.-]{0,11}$/.test(a.symbol)).map((a) => a.symbol))];

/** Which way price has to cross a level. "" until there's a price: a guess would fire straight away. */
export const alertSide = (level, price) => (price > 0 ? (level >= price ? "above" : "below") : "");
