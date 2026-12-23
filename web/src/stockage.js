// Petit magasin clé-valeur dans IndexedDB. Sans IndexedDB, lire rend undefined et écrire ne fait rien.
// La connexion reste ouverte : la transaction d'une écriture se crée alors dans le geste même, et aboutit si la page est rechargée aussitôt.
let ouverte = null; // la base, une fois ouverte
let ouverture = null; // une seule ouverture à la fois : les écritures qui l'attendent gardent leur ordre

function ouvrir() {
  ouverture ??= new Promise((resolu) => {
    if (typeof indexedDB === "undefined") return resolu(null);
    const demande = indexedDB.open("yaide", 1);
    demande.onupgradeneeded = () => demande.result.createObjectStore("cles");
    demande.onsuccess = () => {
      ouverte = demande.result;
      // Base supprimée ou fermée par le navigateur : la suivante la rouvre.
      const oublier = () => (ouverte = ouverture = null);
      ouverte.onversionchange = () => {
        ouverte.close();
        oublier();
      };
      ouverte.onclose = oublier;
      resolu(ouverte);
    };
    demande.onerror = () => {
      ouverture = null;
      resolu(null);
    };
  });
  return ouverture;
}

function transaction(mode, action) {
  const lancer = (base) =>
    new Promise((resolu) => {
      if (!base) return resolu(undefined);
      const t = base.transaction("cles", mode);
      const r = action(t.objectStore("cles"));
      t.oncomplete = () => resolu(r?.result);
      t.onerror = t.onabort = () => resolu(undefined);
      t.commit?.();
    });
  return ouverte ? lancer(ouverte) : ouvrir().then(lancer);
}

export const lire = (cle) => transaction("readonly", (m) => m.get(cle));
export const ecrire = (cle, valeur) => transaction("readwrite", (m) => m.put(valeur, cle));
