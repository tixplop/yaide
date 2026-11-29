import { vi } from "vitest";

// Sondage de vi.waitFor à 5 ms (50 ms par défaut) hors fausse horloge ; sous fausse horloge, l'appel passe tel quel.
const original = vi.waitFor.bind(vi);
vi.waitFor = (rappel, options) => {
  if (vi.isFakeTimers()) return original(rappel, options);
  const base = typeof options === "number" ? { timeout: options } : (options ?? {});
  return original(rappel, { interval: 5, ...base });
};
