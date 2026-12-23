//! Détour d'un lien coudé autour des boîtes par des points de passage (REQ-242, REQ-243, DEC-147, DEC-185) : le
//! chemin en segments horizontaux et verticaux le moins coûteux d'une sortie de 16 px de la boîte de départ à une
//! entrée de 16 px de la boîte d'arrivée. Coût : la longueur, 50 px par coude, et une pénalité pour chaque trait
//! des autres liens suivi, croisé ou longé à moins de 16 px. Recherche A* sur une grille de lignes (bords des
//! boîtes à 16 px, milieux des passages étroits, points d'attache des deux boîtes, traits voisins à 16 px).
//! Les calculs se font en demi-pixels entiers : les points rendus sont des multiples de 0,5.

use super::jdiag::COTES;
use super::jdiag_controle::{contient, Point, Rect};
use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::ops::Index;

const DIRS: [(i64, i64); 4] = [(0, -1), (1, 0), (0, 1), (-1, 0)];
/// 16 px en demi-pixels : sortie, entrée et marge des boîtes.
const SORTIE: i64 = 32;
/// Un passage de moins de 32 px entre deux boîtes qui se font face a sa ligne au milieu.
const PASSAGE_ETROIT: i64 = 64;
/// Un coude compte pour 50 px de longueur.
const COUDE: i64 = 100;
/// Un trait à cette distance au plus de l'une des deux boîtes du lien a ses lignes dans la grille.
const VOISINAGE: i64 = 64;
/// La grille d'un détour ne dépasse pas les deux boîtes du lien de plus de cette distance.
const FENETRE: i64 = 400;
/// Pénalités : par demi-pixel commun avec un trait (en plus d'un croisement : un trait suivi, même peu, coûte le
/// plus), par demi-pixel à moins de 16 px d'un trait, par croisement.
const SUIT: i64 = 10;
const LONGE: i64 = 2;
const CROISE: i64 = 400;

/// Le meilleur coût trouvé pour chaque état de la recherche, et son prédécesseur : un tableau de places
/// (0 = état jamais vu) plutôt qu'une table de hachage, bien plus rapide.
struct Meilleurs {
    places: Vec<u32>,
    valeurs: Vec<(i64, usize)>,
}

impl Meilleurs {
    fn new(n: usize) -> Meilleurs {
        Meilleurs {
            places: vec![0; n],
            valeurs: Vec::new(),
        }
    }

    fn get(&self, etat: &usize) -> Option<&(i64, usize)> {
        match self.places[*etat] {
            0 => None,
            p => Some(&self.valeurs[p as usize - 1]),
        }
    }

    fn insert(&mut self, etat: usize, v: (i64, usize)) {
        match self.places[etat] {
            0 => {
                self.valeurs.push(v);
                self.places[etat] = self.valeurs.len() as u32;
            }
            p => self.valeurs[p as usize - 1] = v,
        }
    }
}

impl Index<&usize> for Meilleurs {
    type Output = (i64, usize);

    fn index(&self, etat: &usize) -> &(i64, usize) {
        self.get(etat).expect("état vu")
    }
}

/// La clé de file d'un état, en un seul entier pour des comparaisons rapides : coût estimé, longueur restante
/// (à égalité, le plus avancé d'abord), état. Le plus petit sort d'abord.
fn cle(f: i64, reste: i64, etat: usize) -> Reverse<u128> {
    Reverse(((f as u128) << 64) | ((reste as u128 & 0xFFFF_FFFF) << 32) | etat as u128)
}

type Pt = (i64, i64);
/// Un point d'attache offert à un détour : le rang du côté dans `COTES` et l'écart au milieu de ce côté.
pub(crate) type Attache = (usize, f64);

/// Un point d'attache dont la sortie ou l'entrée est permise : son côté, son écart, son connecteur, le point à
/// 16 px et ses indices dans la grille.
struct Bout {
    cote: usize,
    ecart: f64,
    c: Pt,
    e: Pt,
    ij: (usize, usize),
}
/// Un segment d'un autre lien.
type Trait = (Pt, Pt);
type Boite = [i64; 4]; // x0, y0, x1, y1

fn demi(v: f64) -> i64 {
    (v * 2.0).round() as i64
}

fn boite(r: Rect) -> Boite {
    [demi(r.0), demi(r.1), demi(r.0 + r.2), demi(r.1 + r.3)]
}

/// Un détour trouvé : côtés et écarts des deux bouts, points de passage.
#[derive(Clone)]
pub(crate) struct Detour {
    pub(crate) cotes: (&'static str, &'static str),
    pub(crate) ecarts: (f64, f64),
    pub(crate) points: Vec<Point>,
}

/// La boîte `i` est-elle un cadre du lien de `de` vers `vers` (REQ-148) : elle contient une des boîtes du lien, ou
/// c'est une boîte du lien qui contient l'autre.
pub(crate) fn cadre(rects: &[Rect], i: usize, de: usize, vers: usize) -> bool {
    if i == de {
        contient(rects[de], rects[vers])
    } else if i == vers {
        contient(rects[vers], rects[de])
    } else {
        contient(rects[i], rects[de]) || contient(rects[i], rects[vers])
    }
}

/// Les lignes de la grille communes à tous les liens d'un routage, et les boîtes.
pub(crate) struct Grille {
    rects: Vec<Rect>,
    boites: Vec<Boite>,
    xs: Vec<i64>,
    ys: Vec<i64>,
    /// Lignes à 16 px d'une boîte qui tombent dans un passage étroit : sans marge, seul le milieu du passage sert.
    etroits_x: Vec<i64>,
    etroits_y: Vec<i64>,
}

/// La pénalité du segment horizontal ou vertical `p`-`q` face au segment `s` d'un autre lien. Un croisement
/// au bout bas ou gauche du segment ne compte pas, au bout haut ou droit oui : une seule fois le long d'un chemin.
fn penalite(p: Pt, q: Pt, s: Trait) -> i64 {
    let couche = p.1 == q.1;
    let (a, b) = s;
    // Les coordonnées le long du segment `p`-`q` et en travers.
    let axes = |v: Pt| if couche { (v.0, v.1) } else { (v.1, v.0) };
    let ((p0, t), (q0, _), (a0, a1), (b0, b1)) = (axes(p), axes(q), axes(a), axes(b));
    let (bas, haut) = (p0.min(q0), p0.max(q0));
    if a1 == b1 {
        // Parallèles.
        let commun = haut.min(a0.max(b0)) - bas.max(a0.min(b0));
        match (t - a1).abs() {
            _ if commun <= 0 => 0,
            0 => CROISE + commun * SUIT,
            d if d < SORTIE => commun * LONGE,
            _ => 0,
        }
    } else if a0 == b0 {
        // Perpendiculaires.
        let croise = bas < a0 && a0 <= haut && a1.min(b1) < t && t < a1.max(b1);
        i64::from(croise) * CROISE
    } else {
        // Un trait en biais : seuls les croisements comptent.
        if t <= a1.min(b1) || t >= a1.max(b1) {
            return 0;
        }
        let x = a0 as f64 + (b0 - a0) as f64 * (t - a1) as f64 / (b1 - a1) as f64;
        i64::from((bas as f64) < x && x <= haut as f64) * CROISE
    }
}

/// Les pénalités des arêtes de la grille, rangées comme celles d'`Interdits`.
struct Penalites {
    nx: usize,
    horizontales: Vec<i64>,
    verticales: Vec<i64>,
}

impl Penalites {
    fn new(xs: &[i64], ys: &[i64], traits: &[Trait]) -> Penalites {
        let (nx, ny) = (xs.len(), ys.len());
        let mut r = Penalites {
            nx,
            horizontales: vec![0; nx.saturating_sub(1) * ny],
            verticales: vec![0; nx * ny.saturating_sub(1)],
        };
        // Les nœuds de `v` de `bas` à `haut`.
        let entre = |v: &[i64], bas: i64, haut: i64| {
            v.partition_point(|&x| x < bas)..v.partition_point(|&x| x <= haut)
        };
        // Les arêtes de `v` qui peuvent toucher l'étendue de `bas` à `haut`.
        let aretes = |v: &[i64], bas: i64, haut: i64| {
            let n = entre(v, bas, haut);
            n.start.saturating_sub(1)..n.end.min(v.len() - 1)
        };
        for &s @ (a, b) in traits {
            let (x0, x1) = (a.0.min(b.0), a.0.max(b.0));
            let (y0, y1) = (a.1.min(b.1), a.1.max(b.1));
            if x0 != x1 && y0 != y1 {
                // Un trait en biais : une arête par ligne traversée, là où il la coupe.
                let en = |u: i64, (u0, v0): Pt, (u1, v1): Pt| {
                    v0 as f64 + (v1 - v0) as f64 * (u - u0) as f64 / (u1 - u0) as f64
                };
                for j in entre(ys, y0, y1) {
                    let x = en(ys[j], (a.1, a.0), (b.1, b.0));
                    let i = xs.partition_point(|&v| (v as f64) < x);
                    if i > 0 && i < nx {
                        r.horizontales[j * (nx - 1) + i - 1] +=
                            penalite((xs[i - 1], ys[j]), (xs[i], ys[j]), s);
                    }
                }
                for i in entre(xs, x0, x1) {
                    let y = en(xs[i], a, b);
                    let j = ys.partition_point(|&v| (v as f64) < y);
                    if j > 0 && j < ny {
                        r.verticales[(j - 1) * nx + i] +=
                            penalite((xs[i], ys[j - 1]), (xs[i], ys[j]), s);
                    }
                }
                continue;
            }
            for j in entre(ys, y0 - SORTIE, y1 + SORTIE) {
                for i in aretes(xs, x0 - SORTIE, x1 + SORTIE) {
                    r.horizontales[j * (nx - 1) + i] +=
                        penalite((xs[i], ys[j]), (xs[i + 1], ys[j]), s);
                }
            }
            for i in entre(xs, x0 - SORTIE, x1 + SORTIE) {
                for j in aretes(ys, y0 - SORTIE, y1 + SORTIE) {
                    r.verticales[j * nx + i] += penalite((xs[i], ys[j]), (xs[i], ys[j + 1]), s);
                }
            }
        }
        r
    }

    /// La pénalité de l'arête entre deux nœuds voisins.
    fn arete(&self, i: usize, j: usize, i2: usize, j2: usize) -> i64 {
        if j == j2 {
            self.horizontales[j * (self.nx - 1) + i.min(i2)]
        } else {
            self.verticales[j.min(j2) * self.nx + i]
        }
    }
}

/// Les obstacles d'une recherche : leurs cases de grille interdites.
struct Interdits {
    nx: usize,
    horizontaux: Vec<bool>, // arête (i, j) → (i + 1, j)
    verticaux: Vec<bool>,   // arête (i, j) → (i, j + 1)
}

fn trier(mut v: Vec<i64>) -> Vec<i64> {
    v.sort_unstable();
    v.dedup();
    v
}

/// Un segment horizontal ou vertical entre-t-il dans la boîte `b` élargie de `marge` ? Avec une marge, un
/// segment à `marge` tout juste est permis ; sans marge, toucher la boîte suffit à l'interdire.
fn touche(p: (i64, i64), q: (i64, i64), b: Boite, marge: i64) -> bool {
    let (x0, x1) = (p.0.min(q.0), p.0.max(q.0));
    let (y0, y1) = (p.1.min(q.1), p.1.max(q.1));
    let (bx0, by0, bx1, by1) = (b[0] - marge, b[1] - marge, b[2] + marge, b[3] + marge);
    if marge > 0 {
        x1 > bx0 && x0 < bx1 && y1 > by0 && y0 < by1
    } else {
        x1 >= bx0 && x0 <= bx1 && y1 >= by0 && y0 <= by1
    }
}

impl Grille {
    pub(crate) fn new(rects: &[Rect]) -> Grille {
        let boites: Vec<Boite> = rects.iter().map(|r| boite(*r)).collect();
        let (mut xs, mut ys) = (Vec::new(), Vec::new());
        let (mut etroits_x, mut etroits_y) = (Vec::new(), Vec::new());
        for b in &boites {
            xs.extend([b[0] - SORTIE, b[2] + SORTIE]);
            ys.extend([b[1] - SORTIE, b[3] + SORTIE]);
        }
        for (i, a) in boites.iter().enumerate() {
            for c in &boites[i + 1..] {
                let (g, h) = (
                    passage(a[0], a[2], c[0], c[2]),
                    passage(a[1], a[3], c[1], c[3]),
                );
                // Face à face : leurs étendues se recouvrent sur l'autre axe.
                if let Some(m) = g.filter(|_| a[1].max(c[1]) < a[3].min(c[3])) {
                    xs.push(m);
                    let (gauche, droite) = if a[2] <= c[0] { (a, c) } else { (c, a) };
                    etroits_x.extend([gauche[2] + SORTIE, droite[0] - SORTIE]);
                }
                if let Some(m) = h.filter(|_| a[0].max(c[0]) < a[2].min(c[2])) {
                    ys.push(m);
                    let (haut, bas) = if a[3] <= c[1] { (a, c) } else { (c, a) };
                    etroits_y.extend([haut[3] + SORTIE, bas[1] - SORTIE]);
                }
            }
        }
        Grille {
            rects: rects.to_vec(),
            boites,
            xs: trier(xs),
            ys: trier(ys),
            etroits_x: trier(etroits_x),
            etroits_y: trier(etroits_y),
        }
    }

    /// Le détour du lien de la boîte `de` vers la boîte `vers` : côtés et écarts de départ et d'arrivée, points de
    /// passage. `attaches` : les points d'attache offerts au départ puis à l'arrivée ;
    /// `traces` : les tracés des autres liens. D'abord avec les boîtes élargies de 16 px, autour des deux boîtes
    /// du lien puis partout, ensuite sans les élargir, puis aucun. `degagement` : au départ puis à l'arrivée, la
    /// distance aux boîtes que demande le coude de bout (0 : aucune) ; sans chemin qui la donne, la même recherche
    /// sans elle (DEC-188).
    pub(crate) fn detour(
        &self,
        de: usize,
        vers: usize,
        attaches: &[Vec<Attache>; 2],
        degagement: [f64; 2],
        traces: &[&[Point]],
    ) -> Option<Detour> {
        if de == vers {
            return None;
        }
        let pt = |p: &Point| (demi(p.0), demi(p.1));
        let traits: Vec<Trait> = traces
            .iter()
            .flat_map(|t| t.windows(2))
            .map(|w| (pt(&w[0]), pt(&w[1])))
            .filter(|(a, b)| a != b)
            .collect();
        let voulu = degagement.map(demi);
        [Some(voulu), (voulu != [0; 2]).then_some([0; 2])]
            .into_iter()
            .flatten()
            .find_map(|d| {
                [(SORTIE, true), (SORTIE, false), (0, false)]
                    .into_iter()
                    .find_map(|essai| self.chercher(de, vers, essai, attaches, d, &traits))
            })
    }

    fn chercher(
        &self,
        de: usize,
        vers: usize,
        (marge, autour): (i64, bool),
        attaches: &[Vec<Attache>; 2],
        degagement: [i64; 2],
        traits: &[Trait],
    ) -> Option<Detour> {
        // Les lignes des points d'attache des deux boîtes, celles des traits voisins et celles des dégagements
        // s'ajoutent à celles du routage.
        let (mut xs, mut ys) = (self.xs.clone(), self.ys.clone());
        if marge == 0 {
            xs.retain(|x| self.etroits_x.binary_search(x).is_err());
            ys.retain(|y| self.etroits_y.binary_search(y).is_err());
        }
        // Le connecteur d'un point d'attache : celui de son côté, déplacé de son écart le long du côté.
        let connecteur = |i: usize, (cote, ecart): Attache| -> Pt {
            let b = self.boites[i];
            let (cx, cy) = ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
            let e = demi(ecart);
            [
                (cx + e, b[1]),
                (b[2], cy + e),
                (cx + e, b[3]),
                (b[0], cy + e),
            ][cote]
        };
        for (rang, i) in [de, vers].into_iter().enumerate() {
            let b = self.boites[i];
            xs.extend([b[0] - SORTIE, b[2] + SORTIE]);
            ys.extend([b[1] - SORTIE, b[3] + SORTIE]);
            for a in &attaches[rang] {
                let c = connecteur(i, *a);
                if a.0 % 2 == 0 {
                    xs.push(c.0);
                } else {
                    ys.push(c.1);
                }
            }
        }
        let obstacles: Vec<usize> = (0..self.boites.len())
            .filter(|i| !cadre(&self.rects, *i, de, vers))
            .collect();
        // La distance, depuis le connecteur `c` du côté `cote`, du premier point de sa droite de sortie à `d` au moins de
        // toutes les boîtes.
        let premier_loin = |c: Pt, cote: usize, d: i64| {
            let (dx, dy) = DIRS[cote];
            // L'axe de la sortie dans une boîte (0 en x, 1 en y), son sens et les coordonnées de `c`.
            let (axe, sens, depuis, travers) = if dx == 0 {
                (1, dy, c.1, c.0)
            } else {
                (0, dx, c.0, c.1)
            };
            let mut long = d;
            loop {
                let ici = depuis + sens * long;
                let gene = obstacles.iter().map(|i| self.boites[*i]).find(|b| {
                    travers > b[1 - axe] - d
                        && travers < b[3 - axe] + d
                        && ici > b[axe] - d
                        && ici < b[axe + 2] + d
                });
                let Some(b) = gene else {
                    return long;
                };
                let apres = if sens > 0 { b[axe + 2] + d } else { b[axe] - d };
                long = (apres - depuis) * sens;
            }
        };
        // La ligne de ce point s'ajoute : le coude de bout s'y place.
        for (rang, i) in [de, vers].into_iter().enumerate() {
            let d = degagement[rang];
            for &(cote, ecart) in attaches[rang].iter().filter(|_| d > 0) {
                let c = connecteur(i, (cote, ecart));
                let long = premier_loin(c, cote, d);
                if cote % 2 == 0 {
                    ys.push(c.1 + DIRS[cote].1 * long);
                } else {
                    xs.push(c.0 + DIRS[cote].0 * long);
                }
            }
        }
        let voisin = |s: Trait| {
            [de, vers].iter().any(|i| {
                let b = self.boites[*i];
                touche(s.0, s.1, b, VOISINAGE)
            })
        };
        for &(a, b) in traits.iter().filter(|s| voisin(**s)) {
            if a.0 == b.0 {
                xs.extend([a.0 - SORTIE, a.0 + SORTIE]);
            } else if a.1 == b.1 {
                ys.extend([a.1 - SORTIE, a.1 + SORTIE]);
            }
        }
        // La recherche reste d'abord autour des deux boîtes, ce qui borne le calcul.
        if autour {
            let (a, b) = (self.boites[de], self.boites[vers]);
            xs.retain(|x| (a[0].min(b[0]) - FENETRE..=a[2].max(b[2]) + FENETRE).contains(x));
            ys.retain(|y| (a[1].min(b[1]) - FENETRE..=a[3].max(b[3]) + FENETRE).contains(y));
        }
        let (xs, ys) = (trier(xs), trier(ys));
        let interdits = Interdits::new(&xs, &ys, obstacles.iter().map(|i| self.boites[*i]), marge);
        let libre = |p: (i64, i64), q: (i64, i64), propre: usize| {
            obstacles
                .iter()
                .filter(|i| **i != propre)
                .all(|i| !touche(p, q, self.boites[*i], marge))
        };
        // Le point `p` est-il à `d` au moins de toutes les boîtes ?
        let loin = |p: Pt, d: i64| {
            obstacles.iter().all(|i| {
                let b = self.boites[*i];
                let dx = (b[0] - p.0).max(p.0 - b[2]).max(0);
                let dy = (b[1] - p.1).max(p.1 - b[3]).max(0);
                dx * dx + dy * dy >= d * d
            })
        };
        // Les points d'attache dont le segment de sortie ou d'entrée est permis : de 16 px, ou, avec un dégagement,
        // jusqu'au premier point assez loin de toutes les boîtes, par où passe tout chemin qui tourne assez loin.
        let bouts = |rang: usize, i: usize| -> Vec<Bout> {
            attaches[rang]
                .iter()
                .filter_map(|&(cote, ecart)| {
                    let c = connecteur(i, (cote, ecart));
                    let d = degagement[rang];
                    let long = if d == 0 {
                        SORTIE
                    } else {
                        premier_loin(c, cote, d)
                    };
                    let e = (c.0 + DIRS[cote].0 * long, c.1 + DIRS[cote].1 * long);
                    let ij = (xs.binary_search(&e.0).ok()?, ys.binary_search(&e.1).ok()?);
                    libre(c, e, i).then_some(Bout {
                        cote,
                        ecart,
                        c,
                        e,
                        ij,
                    })
                })
                .collect()
        };
        let (departs, arrivees) = (bouts(0, de), bouts(1, vers));
        if arrivees.is_empty() {
            return None;
        }
        let nx = xs.len();
        let longueur = |b: &Bout| (b.e.0 - b.c.0).abs() + (b.e.1 - b.c.1).abs();
        // Les virages interdits à chaque nœud trop près d'une boîte, sur la droite d'un point d'attache : au départ,
        // quitter la direction `d` de la sortie (bit `d`) ; à l'arrivée, prendre la direction `d` de l'entrée (bit
        // `4 + d`). Le premier et le dernier coude sont ainsi assez loin de toutes les boîtes.
        let mut virages = vec![0u8; nx * ys.len()];
        for (rang, bouts) in [&departs, &arrivees].into_iter().enumerate() {
            let d = degagement[rang];
            for b in bouts.iter().filter(|_| d > 0) {
                let (dx, dy) = DIRS[b.cote];
                let bit = if rang == 0 {
                    b.cote
                } else {
                    4 + (b.cote + 2) % 4
                };
                // Les nœuds de la droite, depuis celui de la sortie ou de l'entrée.
                let mut noeud = Some(b.ij);
                while let Some((i, j)) = noeud.filter(|&(i, j)| i < nx && j < ys.len()) {
                    if !loin((xs[i], ys[j]), d) {
                        virages[j * nx + i] |= 1 << bit;
                    }
                    noeud = i
                        .checked_add_signed(dx as isize)
                        .zip(j.checked_add_signed(dy as isize));
                }
            }
        }
        // L'estimation du coût restant, calculée une fois par nœud et par axe de direction : la distance, et les coudes
        // encore obligatoires (aucun sur la ligne de l'entrée et dans son axe, 2 dans son axe hors de sa ligne, 1 sinon).
        let mut estimations: Vec<i64> = vec![-1; nx * ys.len() * 2];
        let mut h = |i: usize, j: usize, d: usize| {
            let e = &mut estimations[(j * nx + i) * 2 + d % 2];
            if *e < 0 {
                *e = arrivees
                    .iter()
                    .map(|a| {
                        let ligne = if a.cote % 2 == 0 {
                            xs[i] == a.e.0
                        } else {
                            ys[j] == a.e.1
                        };
                        let coudes = match (d % 2 == a.cote % 2, ligne) {
                            (true, true) => 0,
                            (true, false) => 2,
                            (false, _) => 1,
                        };
                        (xs[i] - a.e.0).abs() + (ys[j] - a.e.1).abs() + longueur(a) + coudes * COUDE
                    })
                    .min()
                    .unwrap_or(0);
            }
            *e
        };
        let penalites = Penalites::new(&xs, &ys, traits);
        // La pénalité d'une sortie ou d'une entrée.
        let au_bout = |b: &Bout| traits.iter().map(|s| penalite(b.c, b.e, *s)).sum::<i64>();
        let id = |i: usize, j: usize, d: usize| (j * nx + i) * 4 + d;
        let n_etats = nx * ys.len() * 4;
        let mut meilleur = Meilleurs::new(n_etats + arrivees.len());
        let mut tas: BinaryHeap<Reverse<u128>> = BinaryHeap::new();
        for d in &departs {
            let ((i, j), g) = (d.ij, longueur(d) + au_bout(d));
            meilleur.insert(id(i, j, d.cote), (g, usize::MAX));
            tas.push(cle(g + h(i, j, d.cote), h(i, j, d.cote), id(i, j, d.cote)));
        }
        while let Some(Reverse(k)) = tas.pop() {
            let (f, etat) = ((k >> 64) as i64, k as u32 as usize);
            let (long, _) = meilleur[&etat];
            if etat >= n_etats {
                return Some(self.chemin(
                    &meilleur,
                    etat,
                    &xs,
                    &ys,
                    n_etats,
                    (&departs, &arrivees),
                ));
            }
            let (d, noeud) = (etat % 4, etat / 4);
            let (i, j) = (noeud % nx, noeud / nx);
            if long + h(i, j, d) != f {
                continue; // une entrée périmée
            }
            // Arrivée : on entre dans la boîte, en continuant tout droit ou en tournant ; jamais en reculant.
            for (rang, a) in arrivees.iter().enumerate() {
                if a.ij != (i, j) || d == a.cote {
                    continue;
                }
                let coude = i64::from(d != (a.cote + 2) % 4) * COUDE;
                let total = long + longueur(a) + coude + au_bout(a);
                let fin = n_etats + rang;
                if meilleur.get(&fin).is_none_or(|(m, _)| total < *m) {
                    meilleur.insert(fin, (total, etat));
                    tas.push(cle(total, 0, fin));
                }
            }
            for nd in [d, (d + 1) % 4, (d + 3) % 4] {
                let (i2, j2) = match nd {
                    0 if j > 0 => (i, j - 1),
                    1 if i + 1 < nx => (i + 1, j),
                    2 if j + 1 < ys.len() => (i, j + 1),
                    3 if i > 0 => (i - 1, j),
                    _ => continue,
                };
                let virage = nd != d && virages[noeud] & (1 << d | 1 << (4 + nd)) != 0;
                if virage || interdits.arete(i, j, i2, j2) {
                    continue;
                }
                let pas = (xs[i2] - xs[i]).abs() + (ys[j2] - ys[j]).abs();
                let g = long + pas + i64::from(nd != d) * COUDE + penalites.arete(i, j, i2, j2);
                let suivant = id(i2, j2, nd);
                if meilleur.get(&suivant).is_none_or(|(m, _)| g < *m) {
                    meilleur.insert(suivant, (g, etat));
                    let reste = h(i2, j2, nd);
                    tas.push(cle(g + reste, reste, suivant));
                }
            }
        }
        None
    }

    /// Les côtés, les écarts et les points de passage du chemin qui finit à l'état `fin`.
    fn chemin(
        &self,
        meilleur: &Meilleurs,
        fin: usize,
        xs: &[i64],
        ys: &[i64],
        n_etats: usize,
        (departs, arrivees): (&[Bout], &[Bout]),
    ) -> Detour {
        let nx = xs.len();
        let arrivee = &arrivees[fin - n_etats];
        let mut etats = Vec::new();
        let mut e = meilleur[&fin].1;
        while e != usize::MAX {
            etats.push(e);
            e = meilleur[&e].1;
        }
        etats.reverse();
        let premier = (etats[0] / 4 % nx, etats[0] / 4 / nx);
        let depart = departs
            .iter()
            .find(|d| d.cote == etats[0] % 4 && d.ij == premier)
            .expect("départ de la recherche");
        let mut ligne: Vec<(i64, i64)> = vec![depart.c];
        ligne.extend(etats.iter().map(|e| {
            let noeud = e / 4;
            (xs[noeud % nx], ys[noeud / nx])
        }));
        ligne.push(arrivee.c);
        // Sans les points alignés : il ne reste que les coins.
        let mut coins: Vec<(i64, i64)> = Vec::new();
        for (k, p) in ligne.iter().enumerate() {
            if k > 0 && k + 1 < ligne.len() {
                let (a, b) = (ligne[k - 1], ligne[k + 1]);
                if (p.0 - a.0) * (b.1 - p.1) - (p.1 - a.1) * (b.0 - p.0) == 0 {
                    continue;
                }
            }
            coins.push(*p);
        }
        let mut points: Vec<Point> = coins[1..coins.len() - 1]
            .iter()
            .map(|p| (p.0 as f64 / 2.0, p.1 as f64 / 2.0))
            .collect();
        if points.is_empty() {
            // Un tracé tout droit : les deux points à 16 px des bouts gardent le lien « à points ».
            let (a, b) = (etats[0] / 4, etats[etats.len() - 1] / 4);
            points = [a, b]
                .iter()
                .map(|n| (xs[n % nx] as f64 / 2.0, ys[n / nx] as f64 / 2.0))
                .collect();
        }
        Detour {
            cotes: (COTES[depart.cote], COTES[arrivee.cote]),
            ecarts: (depart.ecart, arrivee.ecart),
            points,
        }
    }
}

/// Milieu du passage entre deux boîtes sur un axe (bords `a0..a1` et `b0..b1`), s'il fait moins de 32 px.
fn passage(a0: i64, a1: i64, b0: i64, b1: i64) -> Option<i64> {
    let (bas, haut) = if a1 <= b0 {
        (a1, b0)
    } else if b1 <= a0 {
        (b1, a0)
    } else {
        return None;
    };
    (haut > bas && haut - bas < PASSAGE_ETROIT).then_some((bas + haut) / 2)
}

impl Interdits {
    fn new(
        xs: &[i64],
        ys: &[i64],
        obstacles: impl Iterator<Item = Boite>,
        marge: i64,
    ) -> Interdits {
        let (nx, ny) = (xs.len(), ys.len());
        let mut r = Interdits {
            nx,
            horizontaux: vec![false; nx.saturating_sub(1) * ny],
            verticaux: vec![false; nx * ny.saturating_sub(1)],
        };
        // Avec une marge, l'intérieur seul est interdit ; sans marge, le bord aussi.
        let ouvert = marge > 0;
        let apres = |v: &[i64], b: i64| v.partition_point(|&x| if ouvert { x <= b } else { x < b });
        let jusqua =
            |v: &[i64], b: i64| v.partition_point(|&x| if ouvert { x < b } else { x <= b });
        for o in obstacles {
            let (x0, y0, x1, y1) = (o[0] - marge, o[1] - marge, o[2] + marge, o[3] + marge);
            // Arêtes horizontales : lignes y dans la boîte, arêtes qui recouvrent son étendue en x.
            let (i0, i1) = (apres(xs, x0).saturating_sub(1), jusqua(xs, x1));
            for j in apres(ys, y0)..jusqua(ys, y1) {
                for i in i0..i1.min(nx - 1) {
                    r.horizontaux[j * (nx - 1) + i] = true;
                }
            }
            let (j0, j1) = (apres(ys, y0).saturating_sub(1), jusqua(ys, y1));
            for i in apres(xs, x0)..jusqua(xs, x1) {
                for j in j0..j1.min(ny - 1) {
                    r.verticaux[j * nx + i] = true;
                }
            }
        }
        r
    }

    /// L'arête entre deux nœuds voisins est-elle interdite ?
    fn arete(&self, i: usize, j: usize, i2: usize, j2: usize) -> bool {
        if j == j2 {
            self.horizontaux[j * (self.nx - 1) + i.min(i2)]
        } else {
            self.verticaux[j.min(j2) * self.nx + i]
        }
    }
}
