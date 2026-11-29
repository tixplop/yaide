// Chargement à la demande d'un bundle à part (`mermaid.js`, `pdf.js`, `guide.js`) : une seule balise `<script>` par adresse, promesse partagée.
const promesses = new Map();

/** Rend ce que le script pose dans `window[globale]`. Un échec retire la balise et remet la promesse à zéro, pour réessayer. */
export function chargerScript(src, globale) {
  if (promesses.has(src)) return promesses.get(src);
  const promesse = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve(window[globale]);
    s.onerror = () => {
      s.remove();
      promesses.delete(src);
      reject(new Error(`${src} n'a pas pu être chargé`));
    };
    document.head.append(s);
  });
  promesses.set(src, promesse);
  return promesse;
}
