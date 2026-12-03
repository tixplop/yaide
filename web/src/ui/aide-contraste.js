import { readFileSync } from "node:fs";

// Aide de test : rapports de contraste (WCAG) de paires de tokens `[avant-plan, fond]`, `{ sombre, clair }`.
export function rapports(paires) {
  const tk = readFileSync("web/src/ui/tokens.css", "utf8");
  const jetons = (bloc) => Object.fromEntries([...bloc.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
  const sombre = jetons(tk.slice(tk.indexOf(":root"), tk.indexOf('[data-theme="light"]')));
  const clair = { ...sombre, ...jetons(tk.slice(tk.indexOf('[data-theme="light"]'))) };
  const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  return paires.map(([a, b]) => ({ paire: `${a}|${b}`, sombre: ratio(sombre[a], sombre[b]), clair: ratio(clair[a], clair[b]) }));
}
