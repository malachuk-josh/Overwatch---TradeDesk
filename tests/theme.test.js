import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pickSettings } from "../api/user/settings.js";
import { THEMES, layoutTheme, savedTheme, saveTheme, themeClass } from "../src/theme.js";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const store = (o = {}) => ({ getItem: (k) => o[k] ?? null, setItem: (k, v) => { o[k] = v; } });
const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

describe("themes", () => {
  it("keeps a choice saved before there were three", () => {
    expect(savedTheme(store())).toBe("");
    expect(savedTheme(store({ "overwatch:light": "1" }))).toBe("light");
    expect(savedTheme(store({ "overwatch:light": "0" }))).toBe("dark");
    const s = store({ "overwatch:light": "1" });
    saveTheme(s, "graphite");
    expect(savedTheme(s)).toBe("graphite");
    expect(layoutTheme({ lightMode: true })).toBe("light");
    expect(layoutTheme({ theme: "graphite", lightMode: true })).toBe("graphite");
    expect(layoutTheme({ theme: "neon" })).toBe("");
  });

  it("saves the theme to the account, and only a real one", () => {
    expect(pickSettings({ layout: { theme: "graphite" } }).layout.theme).toBe("graphite");
    expect(pickSettings({ layout: { theme: "neon" } }).layout.theme).toBe(null);
  });

  it("styles every part of the page that carries its own theme class", () => {
    for (const { id } of THEMES.filter((t) => themeClass(t.id))) {
      for (const root of [".bd-root", ".bd-bottom-nav", ".talk-layer", ".sheet-wrap"]) expect(css).toMatch(new RegExp(`\\${root}\\.${id}[,{]`));
    }
  });

  it("keeps Graphite's text readable on its surfaces", () => {
    const block = css.slice(css.indexOf(".sheet-wrap.graphite{"));
    const t = Object.fromEntries([...block.slice(0, block.indexOf("}")).matchAll(/--([\w-]+):(#[0-9A-F]{6})/g)].map((m) => [m[1], m[2]]));
    for (const bg of ["ink", "panel", "panel2"]) for (const fg of ["text", "muted", "faint", "brass", "bull", "bear", "info"]) expect(contrast(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThan(4.5);
    expect(contrast(t["on-accent"], t.brass)).toBeGreaterThan(4.5);
  });
});
