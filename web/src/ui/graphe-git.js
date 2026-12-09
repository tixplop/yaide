// Graphe des révisions (REQ-275, DEC-169) : placement en voies, calculé dans la page, et dessin SVG d'une ligne.
const VOIES_MAX = 8;
const PAS = 12;
const HAUTEUR = 22;
const MILIEU = 11;
const SVG = "http://www.w3.org/2000/svg";

/**
 * `commits` : `[{ id, parents }]`, du plus récent au plus ancien (ordre topologique).
 * Rend, pour chaque ligne, `{ colonne, entrants, traversantes, sortants }` : la voie du point, les voies qui arrivent
 * au point par le haut, celles qui passent tout droit, celles qui partent du point vers la ligne suivante
 * (une par parent : une fusion en a deux).
 */
export function voies(commits) {
  const attendus = [];
  return commits.map(({ id, parents }) => {
    const entrants = [];
    attendus.forEach((h, k) => {
      if (h === id) entrants.push(k);
    });
    const traversantes = [];
    attendus.forEach((h, k) => {
      if (h !== null && h !== id) traversantes.push(k);
    });
    let colonne = entrants[0] ?? attendus.indexOf(null);
    if (colonne < 0) colonne = attendus.length;
    for (const k of entrants) attendus[k] = null;
    const sortants = [];
    parents.forEach((p, i) => {
      let k = attendus.indexOf(p);
      if (k < 0) {
        k = i === 0 ? colonne : attendus.indexOf(null);
        if (k < 0) k = attendus.length;
        attendus[k] = p;
      }
      if (!sortants.includes(k)) sortants.push(k);
    });
    while (attendus.length && attendus.at(-1) === null) attendus.pop();
    return { colonne, entrants, traversantes, sortants };
  });
}

const x = (voie) => 6 + PAS * Math.min(voie, VOIES_MAX - 1);

function trait(d, svg) {
  const p = document.createElementNS(SVG, "path");
  p.setAttribute("d", d);
  svg.append(p);
}

// Trait vertical, ou courbe de Bézier dans la hauteur de la ligne quand les deux bouts ne sont pas sur la même voie.
function relier(svg, x1, y1, x2, y2) {
  const m = (y1 + y2) / 2;
  trait(x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}C${x1} ${m} ${x2} ${m} ${x2} ${y2}`, svg);
}

/** Dessin d'une ligne : `<svg aria-hidden="true">` de 96 px de large, un point (anneau pour HEAD) et ses traits. */
export function dessinerVoie(voie, { head = false } = {}) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "ya-graphe");
  svg.setAttribute("width", String(PAS * VOIES_MAX));
  svg.setAttribute("height", String(HAUTEUR));
  svg.setAttribute("viewBox", `0 0 ${PAS * VOIES_MAX} ${HAUTEUR}`);
  svg.setAttribute("aria-hidden", "true");
  const xp = x(voie.colonne);
  const bord = head ? 4 : 0;
  for (const k of voie.traversantes) relier(svg, x(k), 0, x(k), HAUTEUR);
  for (const k of voie.entrants) relier(svg, x(k), 0, xp, MILIEU - bord);
  for (const k of voie.sortants) relier(svg, xp, MILIEU + bord, x(k), HAUTEUR);
  const point = document.createElementNS(SVG, "circle");
  point.setAttribute("cx", String(xp));
  point.setAttribute("cy", String(MILIEU));
  point.setAttribute("class", head ? "ya-graphe-head" : "ya-graphe-point");
  point.setAttribute("r", head ? "4" : "3.5");
  svg.append(point);
  return svg;
}
