// Moteur de calcul des classeurs (REQ-262, REQ-263, DEC-162) : chargement du bundle `classeur.js` et de son `.wasm`, commun à l'onglet, au dessin markdown et aux exports.
import { chargerScript } from "./charger-script.js";

let promesse = null;

/** Rend `{ Model }` du moteur ; la promesse est partagée et remise à zéro après un échec. */
export function chargerMoteur() {
  if (promesse) return promesse;
  promesse = (async () => {
    const moteur = window.yaideClasseur ?? (await chargerScript("/classeur.js", "yaideClasseur"));
    await moteur.init({ module_or_path: "/classeur.wasm" });
    return moteur;
  })().catch((e) => {
    promesse = null;
    throw e;
  });
  return promesse;
}

/** Ouvre des octets `.xlsx` : un modèle IronCalc dont les valeurs sont calculées. */
export async function ouvrirClasseur(octets, nom = "classeur") {
  const { Model } = await chargerMoteur();
  return Model.fromXlsx(octets, nom, "en", "UTC", "en");
}

/** Lit un classeur par la route du serveur : `{ modele, elements, version }` ; `modele` vaut `null` si le fichier est illisible (422). Les autres erreurs lèvent. */
export async function lireClasseur(chemin) {
  const r = await fetch(`/api/classeur?chemin=${encodeURIComponent(chemin)}`);
  if (r.status === 422) return { modele: null, elements: 0, version: null };
  if (!r.ok) throw new Error(`Lecture de ${chemin} impossible (${r.status}).`);
  const octets = new Uint8Array(await r.arrayBuffer());
  return {
    modele: await ouvrirClasseur(octets, chemin.split("/").pop()),
    elements: Number(r.headers.get("x-elements") ?? 0),
    version: r.headers.get("x-version"),
  };
}

/** Octets en base64, par morceaux (un grand tableau ne passe pas d'un coup à `String.fromCharCode`). */
export function enBase64(octets) {
  let binaire = "";
  for (let i = 0; i < octets.length; i += 0x8000) binaire += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  return btoa(binaire);
}

export const depuisBase64 = (texte) => Uint8Array.from(atob(texte), (c) => c.charCodeAt(0));
