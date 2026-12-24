import { vi } from "vitest";

// Sondage de vi.waitFor à 5 ms (50 ms par défaut) hors fausse horloge ; sous fausse horloge, l'appel passe tel quel.
const original = vi.waitFor.bind(vi);
vi.waitFor = (rappel, options) => {
  if (vi.isFakeTimers()) return original(rappel, options);
  const base = typeof options === "number" ? { timeout: options } : (options ?? {});
  return original(rappel, { interval: 5, ...base });
};

// Vitest 4 ne remet plus les vi.fn à zéro dans restoreAllMocks : on garde l'ancien comportement.
const restaurer = vi.restoreAllMocks.bind(vi);
vi.restoreAllMocks = () => {
  const r = restaurer();
  vi.resetAllMocks();
  return r;
};

// Un worker `vmThreads` garde les modules d'un fichier de test au suivant, avec leur état et sans les `vi.mock` du suivant : chaque fichier repart de modules neufs.
vi.resetModules();

// Le `document` passe aussi d'un fichier au suivant : les styles posés par le précédent fausseraient le compte du suivant.
globalThis.document?.head.replaceChildren(); // pas de `document` en environnement `node`
