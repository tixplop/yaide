// Aides de test communes au glisser-déposer et aux images : jsdom n'a ni `dataTransfer` ni décodage d'image.
import { vi } from "vitest";

export function fauxTransfert() {
  return { donnees: {}, effectAllowed: "", dropEffect: "", setData(t, v) { this.donnees[t] = v; }, setDragImage: vi.fn() };
}

export function evt(type, cible, { dt = fauxTransfert(), ...proprietes } = {}) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  e.dataTransfer = dt;
  for (const [nom, value] of Object.entries(proprietes)) Object.defineProperty(e, nom, { value });
  cible.dispatchEvent(e);
  return e;
}

// Un événement de pointeur, avec `pointerId`, que jsdom ne pose pas.
export function ptr(cible, type, x, y) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  Object.defineProperty(e, "pointerId", { value: 1 });
  cible.dispatchEvent(e);
}

// Le décodage du navigateur, absent de jsdom : `width` à 0, l'image ne se lit pas.
export function simulerDecodage(width = 400, height = 200) {
  const decodees = [];
  vi.stubGlobal("Image", class {
    set src(adresse) {
      decodees.push(adresse);
      queueMicrotask(() => {
        if (!width) return this.onerror();
        Object.assign(this, { naturalWidth: width, naturalHeight: height });
        this.onload();
      });
    }
  });
  return decodees;
}
