//! Détour d'un lien coudé autour des boîtes par des points de passage (REQ-242, REQ-243, DEC-147) : le plus
//! court chemin en segments horizontaux et verticaux d'une sortie de 16 px de la boîte de départ à une entrée
//! de 16 px de la boîte d'arrivée, puis, à longueur égale, celui qui a le moins de coudes. Recherche A* sur
//! une grille de lignes (bords des boîtes à 16 px, milieux des passages étroits, connecteurs des deux boîtes).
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

/// Le meilleur coût trouvé pour chaque état de la recherche, et son prédécesseur : un tableau de places
/// (0 = état jamais vu) plutôt qu'une table de hachage, bien plus rapide.
struct Meilleurs {
    places: Vec<u32>,
    valeurs: Vec<(Cout, usize)>,
}

impl Meilleurs {
    fn new(n: usize) -> Meilleurs {
        Meilleurs {
            places: vec![0; n],
            valeurs: Vec::new(),
        }
    }

    fn get(&self, etat: &usize) -> Option<&(Cout, usize)> {
        match self.places[*etat] {
            0 => None,
            p => Some(&self.valeurs[p as usize - 1]),
        }
    }

    fn insert(&mut self, etat: usize, v: (Cout, usize)) {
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
    type Output = (Cout, usize);

    fn index(&self, etat: &usize) -> &(Cout, usize) {
        self.get(etat).expect("état vu")
    }
}

/// La clé de file d'un état, en un seul entier pour des comparaisons rapides : longueur estimée, coudes,
/// longueur restante (à égalité, le plus avancé d'abord), état. Le plus petit sort d'abord.
fn cle(f: i64, coudes: u32, reste: i64, etat: usize) -> Reverse<u128> {
    Reverse(
        ((f as u128) << 96)
            | (u128::from(coudes & 0xFF_FFFF) << 72)
            | ((reste as u128 & 0xFF_FFFF_FFFF) << 32)
            | etat as u128,
    )
}

type Pt = (i64, i64);
/// Un côté d'une boîte : son connecteur, le point à 16 px, ses indices dans la grille ; absent si le segment
/// de sortie ou d'entrée est interdit.
type Bout = Option<(Pt, Pt, (usize, usize))>;
type Boite = [i64; 4]; // x0, y0, x1, y1
type Cout = (i64, u32); // longueur, coudes

fn demi(v: f64) -> i64 {
    (v * 2.0).round() as i64
}

fn boite(r: Rect) -> Boite {
    [demi(r.0), demi(r.1), demi(r.0 + r.2), demi(r.1 + r.3)]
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

    /// Le détour du lien de la boîte `de` vers la boîte `vers` : côtés de départ et d'arrivée, points de passage.
    /// D'abord avec les boîtes élargies de 16 px, puis sans, puis aucun détour.
    pub(crate) fn detour(
        &self,
        de: usize,
        vers: usize,
    ) -> Option<(&'static str, &'static str, Vec<Point>)> {
        if de == vers {
            return None;
        }
        [SORTIE, 0]
            .into_iter()
            .find_map(|marge| self.chercher(de, vers, marge))
    }

    /// Une boîte est un cadre du lien (REQ-148) si elle contient une des boîtes du lien, ou si c'est une
    /// boîte du lien qui contient l'autre : ce n'est pas un obstacle.
    fn cadre(&self, i: usize, de: usize, vers: usize) -> bool {
        let r = &self.rects;
        if i == de {
            contient(r[de], r[vers])
        } else if i == vers {
            contient(r[vers], r[de])
        } else {
            contient(r[i], r[de]) || contient(r[i], r[vers])
        }
    }

    fn chercher(
        &self,
        de: usize,
        vers: usize,
        marge: i64,
    ) -> Option<(&'static str, &'static str, Vec<Point>)> {
        // Les lignes des connecteurs des deux boîtes s'ajoutent à celles du routage.
        let (mut xs, mut ys) = (self.xs.clone(), self.ys.clone());
        if marge == 0 {
            xs.retain(|x| self.etroits_x.binary_search(x).is_err());
            ys.retain(|y| self.etroits_y.binary_search(y).is_err());
        }
        for i in [de, vers] {
            let b = self.boites[i];
            xs.extend([(b[0] + b[2]) / 2, b[0] - SORTIE, b[2] + SORTIE]);
            ys.extend([(b[1] + b[3]) / 2, b[1] - SORTIE, b[3] + SORTIE]);
        }
        let (xs, ys) = (trier(xs), trier(ys));
        let obstacles: Vec<usize> = (0..self.boites.len())
            .filter(|i| !self.cadre(*i, de, vers))
            .collect();
        let interdits = Interdits::new(&xs, &ys, obstacles.iter().map(|i| self.boites[*i]), marge);
        let libre = |p: (i64, i64), q: (i64, i64), propre: usize| {
            obstacles
                .iter()
                .filter(|i| **i != propre)
                .all(|i| !touche(p, q, self.boites[*i], marge))
        };
        // Pour chaque côté : connecteur, point à 16 px, indices dans la grille ; None si le segment de sortie
        // ou d'entrée est interdit.
        let bout = |i: usize| -> [Bout; 4] {
            let b = self.boites[i];
            let (cx, cy) = ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
            let conn = [(cx, b[1]), (b[2], cy), (cx, b[3]), (b[0], cy)];
            std::array::from_fn(|s| {
                let c = conn[s];
                let e = (c.0 + DIRS[s].0 * SORTIE, c.1 + DIRS[s].1 * SORTIE);
                let (ix, iy) = (xs.binary_search(&e.0).ok()?, ys.binary_search(&e.1).ok()?);
                libre(c, e, i).then_some((c, e, (ix, iy)))
            })
        };
        let (departs, arrivees) = (bout(de), bout(vers));
        let cibles: Vec<(usize, Pt, (usize, usize))> = arrivees
            .iter()
            .enumerate()
            .filter_map(|(t, a)| a.map(|(_, e, ij)| (t, e, ij)))
            .collect();
        if cibles.is_empty() {
            return None;
        }
        let nx = xs.len();
        let h = |i: usize, j: usize| {
            cibles
                .iter()
                .map(|(_, e, _)| (xs[i] - e.0).abs() + (ys[j] - e.1).abs())
                .min()
                .unwrap_or(0)
                + SORTIE
        };
        let id = |i: usize, j: usize, d: usize| (j * nx + i) * 4 + d;
        let n_etats = nx * ys.len() * 4;
        let mut meilleur = Meilleurs::new(n_etats + 4);
        let mut tas: BinaryHeap<Reverse<u128>> = BinaryHeap::new();
        for (s, d) in departs.iter().enumerate() {
            if let Some((_, _, (i, j))) = d {
                meilleur.insert(id(*i, *j, s), ((SORTIE, 0), usize::MAX));
                tas.push(cle(SORTIE + h(*i, *j), 0, h(*i, *j), id(*i, *j, s)));
            }
        }
        while let Some(Reverse(k)) = tas.pop() {
            let (f, coudes, etat) = (
                (k >> 96) as i64,
                (k >> 72) as u32 & 0xFF_FFFF,
                k as u32 as usize,
            );
            let ((long, c), _) = meilleur[&etat];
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
            if (long + h(i, j), c) != (f, coudes) {
                continue; // une entrée périmée
            }
            if let Some((t, _, _)) = cibles.iter().find(|(_, _, ij)| *ij == (i, j)) {
                // Arrivée : on entre dans la boîte, en continuant tout droit ou en tournant ; jamais en reculant.
                if d != *t {
                    let total = (long + SORTIE, c + u32::from(d != (t + 2) % 4));
                    let fin = n_etats + t;
                    if meilleur.get(&fin).is_none_or(|(m, _)| total < *m) {
                        meilleur.insert(fin, (total, etat));
                        tas.push(cle(total.0, total.1, 0, fin));
                    }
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
                if interdits.arete(i, j, i2, j2) {
                    continue;
                }
                let pas = (xs[i2] - xs[i]).abs() + (ys[j2] - ys[j]).abs();
                let g = (long + pas, c + u32::from(nd != d));
                let suivant = id(i2, j2, nd);
                if meilleur.get(&suivant).is_none_or(|(m, _)| g < *m) {
                    meilleur.insert(suivant, (g, etat));
                    let reste = h(i2, j2);
                    tas.push(cle(g.0 + reste, g.1, reste, suivant));
                }
            }
        }
        None
    }

    /// Les côtés et les points de passage du chemin qui finit à l'état `fin`.
    fn chemin(
        &self,
        meilleur: &Meilleurs,
        fin: usize,
        xs: &[i64],
        ys: &[i64],
        n_etats: usize,
        (departs, arrivees): (&[Bout; 4], &[Bout; 4]),
    ) -> (&'static str, &'static str, Vec<Point>) {
        let nx = xs.len();
        let cote_vers = fin - n_etats;
        let mut etats = Vec::new();
        let mut e = meilleur[&fin].1;
        while e != usize::MAX {
            etats.push(e);
            e = meilleur[&e].1;
        }
        etats.reverse();
        let cote_de = etats[0] % 4;
        let mut ligne: Vec<(i64, i64)> = vec![departs[cote_de].unwrap().0];
        ligne.extend(etats.iter().map(|e| {
            let noeud = e / 4;
            (xs[noeud % nx], ys[noeud / nx])
        }));
        ligne.push(arrivees[cote_vers].unwrap().0);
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
        (COTES[cote_de], COTES[cote_vers], points)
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
