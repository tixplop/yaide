// Image `![[nom]]`, whiteboard `![[nom.jdiag]]`, kanban `![[nom.jkbn]]` ou classeur `![[calc.xlsx:Stats]]` d'un document markdown (REQ-175, REQ-179, REQ-261, REQ-266) : quel fichier du projet la balise désigne.

const FORMATS = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg|jdiag|jkbn|xlsx|ods)$/i;
const SCHEMA = /^[a-z][a-z0-9+.-]*:/i;

// Chemin sans `.` ni `..` ; les `..` de tête restent (document d'un autre worktree).
function normaliser(chemin) {
  const sortie = [];
  for (const s of chemin.split("/")) {
    if (s === "" || s === ".") continue;
    if (s === ".." && sortie.length && sortie.at(-1) !== "..") sortie.pop();
    else sortie.push(s);
  }
  return sortie.join("/");
}

/** `calc.xlsx:Stats:A1` → `{ fichier: "calc.xlsx", suite: ":Stats:A1" }` : pour un classeur, la suite (après `#` ou `:`) n'est pas dans le nom du fichier. */
export function separerNom(nom) {
  const m = /^(.*?\.(?:xlsx|ods))([#:].*)$/is.exec(String(nom).trim());
  return m ? { fichier: m[1], suite: m[2] } : { fichier: String(nom).trim(), suite: "" };
}

/**
 * Chemin du fichier désigné par `nom`, ou null (balise laissée en texte).
 * `chemins` : liste des fichiers du projet, ou null tant qu'elle manque.
 */
export function resoudreImage(nom, document, chemins) {
  if (String(nom).includes("|")) return null;
  const ecrit = separerNom(nom).fichier;
  if (!ecrit || ecrit.includes("|") || ecrit.startsWith("//") || SCHEMA.test(ecrit) || !FORMATS.test(ecrit)) return null;
  const dossier = String(document ?? "").split("/").slice(0, -1).join("/");
  const voisin = normaliser(dossier ? `${dossier}/${ecrit}` : ecrit);
  if (!voisin || voisin.startsWith("/")) return null;
  if (String(document ?? "").startsWith("../")) return voisin; // autre worktree : son dossier seulement, le serveur dira s'il existe
  if (!chemins) return null;
  if (chemins.includes(voisin)) return voisin;
  // Un classeur écrit `CALC.XLSX` désigne `calc.xlsx` (REQ-266) : la casse n'y compte pas, exact d'abord.
  const classeur = /\.(xlsx|ods)$/i.test(ecrit);
  const minuscules = (t) => t.toLowerCase();
  const casse = classeur ? chemins.find((c) => minuscules(c) === minuscules(voisin)) : null;
  if (casse) return casse;
  if (ecrit.split("/").includes("..")) return null;
  const sans = ecrit.replace(/^(\.\/)+/, "");
  const egal = classeur ? (c) => minuscules(c) === minuscules(sans) || minuscules(c).endsWith("/" + minuscules(sans)) : (c) => c === sans || c.endsWith("/" + sans);
  const trouves = chemins.filter(egal);
  trouves.sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  return trouves[0] ?? null;
}

/** Charge l'image `src` à part (classe `ya-image-md`) : `apres(img)` au chargement, `echec()` sinon (REQ-175, REQ-281). */
export function chargerImage(src, apres, echec) {
  const neuve = new Image();
  neuve.className = "ya-image-md";
  neuve.draggable = false;
  neuve.onload = () => apres(neuve);
  neuve.onerror = echec;
  neuve.src = src;
}
