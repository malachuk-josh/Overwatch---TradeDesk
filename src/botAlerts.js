// The bots' price alerts live on the account; your own live on this device. This joins the two.

/**
 * Local alerts brought in line with the account's list: new bot alerts are added, ones no longer on
 * the account are dropped, and yours are never touched. A bot alert that already fired here stays fired.
 * Returns the same array when nothing changed.
 */
export function mergeBotAlerts(local, remote, dismissed = new Set()) {
  const wanted = remote.filter((a) => a?.id && !dismissed.has(a.id));
  const ids = new Set(wanted.map((a) => a.id));
  const kept = local.filter((a) => !a.account || ids.has(a.id));
  const have = new Set(kept.map((a) => a.id));
  const added = wanted.filter((a) => !have.has(a.id)).map((a) => ({ ...a, account: true, triggered: false }));
  return added.length || kept.length !== local.length ? [...kept, ...added] : local;
}
