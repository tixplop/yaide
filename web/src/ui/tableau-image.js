// C-018 « Image » (REQ-293, REQ-294) : lecture d'une image collée ou glissée, sa place dans la vue et sa taille par sa poignée.
const COTE_MIN = 8;
const MARGE = 24; // `--space-6` : autour d'une image réduite pour tenir dans la vue
export const TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
// Yaide n'ouvre pas un whiteboard de plus de 20 Mo (REQ-008).
export const TAILLE_MAX = 20 * 1024 * 1024;
export const REFUS_TAILLE = "Image non collée : le whiteboard dépasserait 20 Mo.";
export const REFUS_FORMAT = "Image non collée : ce format n'est pas pris en charge.";

// La CSP de Yaide n'autorise les images que de la page et en `data:` : pas d'adresse `blob:`. `null` si le blob ne se lit pas.
export const enAdresse = (blob) =>
  new Promise((resolve) => {
    const lecteur = new FileReader();
    lecteur.onload = () => resolve(lecteur.result);
    lecteur.onerror = () => resolve(null);
    lecteur.readAsDataURL(blob);
  });

// L'image décodée de `adresse`, ou `null`.
export function chargerImage(adresse) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = adresse;
  });
}

// `{ image, width, height }` (adresse `data:` et taille naturelle), ou `{ refus }` : le message à montrer.
export async function lireImage(blob) {
  if (!TYPES.includes(blob.type)) return { refus: REFUS_FORMAT };
  // Le base64 seul dépasse la limite : inutile de lire l'image.
  if (Math.ceil(blob.size / 3) * 4 > TAILLE_MAX) return { refus: REFUS_TAILLE };
  const image = await enAdresse(blob);
  const img = await chargerImage(image);
  if (!img?.naturalWidth || !img.naturalHeight) return { refus: REFUS_FORMAT };
  return { image, width: img.naturalWidth, height: img.naturalHeight };
}

// Centrée sur `centre` (point du dessin), sinon au centre de la vue ; à sa taille naturelle, réduite si besoin pour tenir dans la `zone` (à l'écran) avec sa marge : pixels entiers, 1 au moins.
export function placerImage({ width, height }, vue, zone, centre = { x: vue.x + zone.largeur / 2 / vue.zoom, y: vue.y + zone.hauteur / 2 / vue.zoom }) {
  const facteur = Math.min(1, (zone.largeur - 2 * MARGE) / vue.zoom / width, (zone.hauteur - 2 * MARGE) / vue.zoom / height);
  const [l, h] = [width, height].map((c) => Math.max(1, Math.round(c * facteur)));
  return {
    x: Math.round(centre.x - l / 2),
    y: Math.round(centre.y - h / 2),
    width: l,
    height: h,
  };
}

// Le déplacement (dx, dy) du coin, projeté sur la diagonale : proportions gardées, pixels entiers, aucun côté sous 8 px.
export function redimensionner({ width, height }, dx, dy) {
  const facteur = Math.max(1 + (dx * width + dy * height) / (width ** 2 + height ** 2), COTE_MIN / Math.min(width, height));
  return { width: Math.round(width * facteur), height: Math.round(height * facteur) };
}
