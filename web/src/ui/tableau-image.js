// C-018 « Image » (REQ-293) : la taille d'une image redimensionnée par sa poignée.
const COTE_MIN = 8;

// Le déplacement (dx, dy) du coin, projeté sur la diagonale : proportions gardées, pixels entiers, aucun côté sous 8 px.
export function redimensionner({ width, height }, dx, dy) {
  const facteur = Math.max(1 + (dx * width + dy * height) / (width ** 2 + height ** 2), COTE_MIN / Math.min(width, height));
  return { width: Math.round(width * facteur), height: Math.round(height * facteur) };
}
