// Icône de l'onglet (REQ-250) : le symbole yaide, glyphe blanc, sur un fond propre au projet.

/** Teinte 0-359 : FNV-1a 32 bits des octets UTF-8 du chemin, modulo 360. */
function teinte(chemin) {
  let h = 0x811c9dc5;
  for (const o of new TextEncoder().encode(chemin)) h = Math.imul(h ^ o, 0x01000193) >>> 0;
  return h % 360;
}

/** `hsl(h, 65 %, 35 %)` du chemin, en `#rrggbb` minuscules. */
export function couleurCalculee(chemin) {
  const h = teinte(chemin);
  const s = 0.65;
  const l = 0.35;
  const a = s * Math.min(l, 1 - l);
  const canal = (n) => {
    const k = (n + h / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return "#" + [0, 8, 4].map((n) => Math.round(canal(n) * 255).toString(16).padStart(2, "0")).join("");
}

/** SVG de l'icône ; seul le `fill` du `rect` change. */
export function svgIcone(fond) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${fond}"/><path d="M19 17 32 37M45 17 27 50" fill="none" stroke="#ffffff" stroke-width="6.5" stroke-linecap="round"/><circle cx="45" cy="47" r="3.5" fill="#ffffff"/></svg>`;
}

/** Remplace l'icône de l'onglet (`link[rel="icon"]`) ; sans fond : le bleu de la connexion. */
export function poserIcone(fond = "#0078d4") {
  const lien = document.querySelector('link[rel="icon"]');
  if (lien) lien.href = "data:image/svg+xml," + encodeURIComponent(svgIcone(fond));
}
