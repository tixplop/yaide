//! Avertissements de mise en page d'un whiteboard écrit par l'agent (REQ-148, DEC-097) : boîtes qui se
//! chevauchent, liens sur des boîtes, textes qui dépassent ; informations sur les liens qui se croisent ou se
//! superposent (REQ-259).
//! Les tailles de texte sont estimées : le serveur ne connaît pas la police du navigateur.

use super::jdiag_trace::{milieu, trace};
use serde_json::Value;

pub(crate) type Point = (f64, f64);
pub(crate) type Rect = (f64, f64, f64, f64); // x, y, largeur, hauteur

const MAX_LIGNES: usize = 50;

fn nombre(v: &Value, cle: &str) -> f64 {
    v.get(cle).and_then(Value::as_f64).unwrap_or(0.0)
}

fn texte<'a>(v: &'a Value, cle: &str) -> &'a str {
    v.get(cle).and_then(Value::as_str).unwrap_or("")
}

pub(crate) fn rect(b: &Value) -> Rect {
    (
        nombre(b, "x"),
        nombre(b, "y"),
        nombre(b, "width"),
        nombre(b, "height"),
    )
}

/// Taille de police et interligne de `textSize`.
fn taille(v: &Value) -> (f64, f64) {
    match texte(v, "textSize") {
        "small" => (11.0, 15.0),
        "large" => (18.0, 24.0),
        "xlarge" => (24.0, 30.0),
        _ => (13.0, 18.0),
    }
}

pub(crate) fn contient(a: Rect, b: Rect) -> bool {
    a.0 <= b.0 && a.1 <= b.1 && a.0 + a.2 >= b.0 + b.2 && a.1 + a.3 >= b.1 + b.3
}

pub(crate) fn chevauche(a: Rect, b: Rect) -> bool {
    a.0 < b.0 + b.2 && b.0 < a.0 + a.2 && a.1 < b.1 + b.3 && b.1 < a.1 + a.3
}

/// Le segment pénètre-t-il à l'intérieur du rectangle (bords exclus) ?
pub(crate) fn segment_dans(p: Point, q: Point, r: Rect) -> bool {
    let (mut t0, mut t1) = (0.0_f64, 1.0_f64);
    let d = (q.0 - p.0, q.1 - p.1);
    for (dir, debut, min, max) in [(d.0, p.0, r.0, r.0 + r.2), (d.1, p.1, r.1, r.1 + r.3)] {
        if dir.abs() < 1e-12 {
            if debut <= min || debut >= max {
                return false;
            }
        } else {
            let (a, b) = ((min - debut) / dir, (max - debut) / dir);
            t0 = t0.max(a.min(b));
            t1 = t1.min(a.max(b));
        }
    }
    if t0 > t1 {
        return false;
    }
    let t = (t0 + t1) / 2.0;
    let m = (p.0 + d.0 * t, p.1 + d.1 * t);
    let e = 1e-9;
    m.0 > r.0 + e && m.0 < r.0 + r.2 - e && m.1 > r.1 + e && m.1 < r.1 + r.3 - e
}

fn croise(a: (Point, Point), b: (Point, Point)) -> Option<Point> {
    let (r, s) = (
        (a.1 .0 - a.0 .0, a.1 .1 - a.0 .1),
        (b.1 .0 - b.0 .0, b.1 .1 - b.0 .1),
    );
    let den = r.0 * s.1 - r.1 * s.0;
    if den.abs() < 1e-9 {
        return None;
    }
    let (qp0, qp1) = (b.0 .0 - a.0 .0, b.0 .1 - a.0 .1);
    let t = (qp0 * s.1 - qp1 * s.0) / den;
    let u = (qp0 * r.1 - qp1 * r.0) / den;
    let ok = (0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&u);
    ok.then_some((a.0 .0 + r.0 * t, a.0 .1 + r.1 * t))
}

/// Position du segment `b` par rapport à la droite de `a` : (plus petite et plus grande distance de ses bouts
/// à cette droite, début et fin de sa projection sur `a`, comptés depuis le départ de `a`) ; `None` si `a` est un
/// point ou si un bout de `b` est à plus de `seuil`.
fn rapport(a: (Point, Point), b: (Point, Point), seuil: f64) -> Option<(f64, f64, f64, f64)> {
    let (dx, dy) = (a.1 .0 - a.0 .0, a.1 .1 - a.0 .1);
    let l = dx.hypot(dy);
    if l < 1e-9 {
        return None;
    }
    let (ux, uy) = (dx / l, dy / l);
    let dist = |p: Point| ((p.0 - a.0 .0) * uy - (p.1 - a.0 .1) * ux).abs();
    let (d0, d1) = (dist(b.0), dist(b.1));
    if d0.max(d1) > seuil {
        return None;
    }
    let proj = |p: Point| (p.0 - a.0 .0) * ux + (p.1 - a.0 .1) * uy;
    let (p, q) = (proj(b.0), proj(b.1));
    Some((
        d0.min(d1),
        d0.max(d1),
        0.0_f64.max(p.min(q)),
        l.min(p.max(q)),
    ))
}

/// Longueur que deux segments portés par la même droite ont en commun.
fn commun(a: (Point, Point), b: (Point, Point)) -> f64 {
    rapport(a, b, 0.02).map_or(0.0, |(_, _, debut, fin)| (fin - debut).max(0.0))
}

/// Relation de deux tracés : superposition (longueur commune) ou croisement.
pub(crate) enum Relation {
    Superpose(f64),
    Croise,
}

/// Un tracé découpé en morceaux de 16 segments, chacun avec son rectangle englobant (x min, y min, x max, y max).
#[derive(Clone)]
pub(crate) struct Morceaux {
    segments: Vec<(Point, Point)>,
    rects: Vec<[f64; 4]>,
    boites: Vec<(usize, [f64; 4])>,
}

fn proche(r: [f64; 4], s: [f64; 4], marge: f64) -> bool {
    r[0] <= s[2] + marge && s[0] <= r[2] + marge && r[1] <= s[3] + marge && s[1] <= r[3] + marge
}

impl Morceaux {
    pub(crate) fn new(p: &[Point]) -> Morceaux {
        let segments = segments(p);
        let rects: Vec<[f64; 4]> = segments
            .iter()
            .map(|s| {
                [
                    s.0 .0.min(s.1 .0),
                    s.0 .1.min(s.1 .1),
                    s.0 .0.max(s.1 .0),
                    s.0 .1.max(s.1 .1),
                ]
            })
            .collect();
        let boites = (0..segments.len())
            .step_by(16)
            .map(|debut| {
                let mut r = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
                for q in &rects[debut..(debut + 16).min(rects.len())] {
                    r = [
                        r[0].min(q[0]),
                        r[1].min(q[1]),
                        r[2].max(q[2]),
                        r[3].max(q[3]),
                    ];
                }
                (debut, r)
            })
            .collect();
        Morceaux {
            segments,
            rects,
            boites,
        }
    }

    fn fin(&self, debut: usize) -> usize {
        (debut + 16).min(self.segments.len())
    }

    /// Appelle `f(x, y)` pour les couples (segment `x` de `self`, segment `y` de `autre`) qui peuvent être à `marge`
    /// ou moins l'un de l'autre (tous les autres en sont éloignés), `x` d'abord puis `y`, dans l'ordre des tracés ;
    /// s'arrête et rend `true` dès que `f` rend `true`.
    fn parcourir(
        &self,
        autre: &Morceaux,
        marge: f64,
        mut f: impl FnMut(&(Point, Point), &(Point, Point)) -> bool,
    ) -> bool {
        for (debut, r) in &self.boites {
            if !autre.boites.iter().any(|(_, s)| proche(*r, *s, marge)) {
                continue;
            }
            for i in *debut..self.fin(*debut) {
                for (d, s) in &autre.boites {
                    if !proche(self.rects[i], *s, marge) {
                        continue;
                    }
                    for j in *d..autre.fin(*d) {
                        if proche(self.rects[i], autre.rects[j], marge)
                            && f(&self.segments[i], &autre.segments[j])
                        {
                            return true;
                        }
                    }
                }
            }
        }
        false
    }
}

pub(crate) fn relation(a: &[Point], b: &[Point]) -> Option<Relation> {
    relation_morceaux(a, b, &Morceaux::new(a), &Morceaux::new(b))
}

fn relation_morceaux(a: &[Point], b: &[Point], ma: &Morceaux, mb: &Morceaux) -> Option<Relation> {
    let mut total = 0.0;
    ma.parcourir(mb, 0.05, |x, y| {
        total += commun(*x, *y);
        false
    });
    if total > 2.0 {
        return Some(Relation::Superpose(total));
    }
    let croise = ma.parcourir(mb, 0.05, |x, y| croise_hors_bouts(*x, *y, a, b).is_some());
    croise.then_some(Relation::Croise)
}

/// Défauts de deux tracés (`a` avant `b` dans la liste), chacun avec ses morceaux : (traits superposés, liens
/// trop près, croisements).
pub(crate) fn defauts_paire(
    (a, ma): (&[Point], &Morceaux),
    (b, mb): (&[Point], &Morceaux),
) -> (usize, usize, usize) {
    match relation_morceaux(a, b, ma, mb) {
        Some(Relation::Superpose(_)) => (1, 0, 0),
        Some(Relation::Croise) => (0, usize::from(liens_proches(ma, mb)), 1),
        None => (0, usize::from(liens_proches(ma, mb)), 0),
    }
}

/// Point où les segments `x` (de `a`) et `y` (de `b`) se coupent, hors des 2 px des bouts des deux tracés.
fn croise_hors_bouts(
    x: (Point, Point),
    y: (Point, Point),
    a: &[Point],
    b: &[Point],
) -> Option<Point> {
    let p = croise(x, y)?;
    [a.first(), a.last(), b.first(), b.last()]
        .iter()
        .flatten()
        .all(|e| (e.0 - p.0).hypot(e.1 - p.1) >= 2.0)
        .then_some(p)
}

fn segments(p: &[Point]) -> Vec<(Point, Point)> {
    p.windows(2).map(|w| (w[0], w[1])).collect()
}

/// Les points où deux tracés qui se croisent se coupent, dans l'ordre du tracé de `a`.
fn points_de_croisement(a: &[Point], b: &[Point]) -> Vec<Point> {
    let mut points: Vec<Point> = Vec::new();
    for x in segments(a) {
        let mut ici: Vec<Point> = segments(b)
            .into_iter()
            .filter_map(|y| croise_hors_bouts(x, y, a, b))
            .collect();
        let d = |p: &Point| (p.0 - x.0 .0).hypot(p.1 - x.0 .1);
        ici.sort_by(|p, q| d(p).total_cmp(&d(q)));
        for p in ici {
            if !points.iter().any(|q| (q.0 - p.0).hypot(q.1 - p.1) < 0.01) {
                points.push(p);
            }
        }
    }
    points
}

/// Les morceaux que deux tracés superposés ont en commun, dans l'ordre du tracé de `a`, ceux qui se touchent
/// réunis en un seul.
fn morceaux_communs(a: &[Point], b: &[Point]) -> Vec<(Point, Point)> {
    let sb = segments(b);
    let mut morceaux: Vec<(Point, Point)> = Vec::new();
    for x in segments(a) {
        let l = (x.1 .0 - x.0 .0).hypot(x.1 .1 - x.0 .1);
        let mut ici: Vec<(f64, f64)> = sb
            .iter()
            .filter_map(|y| rapport(x, *y, 0.02))
            .map(|(_, _, debut, fin)| (debut, fin))
            .filter(|(debut, fin)| fin - debut > 1e-9)
            .collect();
        ici.sort_by(|p, q| p.0.total_cmp(&q.0));
        let mut fusion: Vec<(f64, f64)> = Vec::new();
        for (debut, fin) in ici {
            match fusion.last_mut() {
                Some(dernier) if debut <= dernier.1 + 0.01 => dernier.1 = dernier.1.max(fin),
                _ => fusion.push((debut, fin)),
            }
        }
        let au = |t: f64| {
            (
                x.0 .0 + (x.1 .0 - x.0 .0) * t / l,
                x.0 .1 + (x.1 .1 - x.0 .1) * t / l,
            )
        };
        for (debut, fin) in fusion {
            let (de, vers) = (au(debut), au(fin));
            match morceaux.last_mut() {
                Some(dernier) if (dernier.1 .0 - de.0).hypot(dernier.1 .1 - de.1) < 0.01 => {
                    dernier.1 = vers
                }
                _ => morceaux.push((de, vers)),
            }
        }
    }
    morceaux
}

/// Le tracé entre-t-il dans le rectangle `r` réduit de 1 px ?
fn entre(trace: &[Point], r: Rect) -> bool {
    let r = (r.0 + 1.0, r.1 + 1.0, r.2 - 2.0, r.3 - 2.0);
    r.2 > 0.0 && r.3 > 0.0 && trace.windows(2).any(|w| segment_dans(w[0], w[1], r))
}

/// Le tracé d'un lien de `de` vers `vers` passe-t-il sur la boîte `i` (REQ-148) ? Sans effet pour les deux
/// boîtes du lien et pour celles qui contiennent l'une d'elles.
pub(crate) fn lien_sur_boite(
    trace: &[Point],
    rects: &[Rect],
    de: usize,
    vers: usize,
    i: usize,
) -> bool {
    if i == de || i == vers || contient(rects[i], rects[de]) || contient(rects[i], rects[vers]) {
        return false;
    }
    entre(trace, rects[i])
}

/// Distance sous laquelle un lien est « trop près » d'une boîte ou d'un autre lien (REQ-242, DEC-146).
pub(crate) const MARGE_BOITE: f64 = 16.0;

fn distance_point_segment(p: Point, a: Point, b: Point) -> f64 {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let l2 = dx * dx + dy * dy;
    let t = if l2 < 1e-18 {
        0.0
    } else {
        (((p.0 - a.0) * dx + (p.1 - a.1) * dy) / l2).clamp(0.0, 1.0)
    };
    (p.0 - (a.0 + dx * t)).hypot(p.1 - (a.1 + dy * t))
}

/// Distance exacte du segment `p`-`q` au rectangle plein (0 s'il le touche ou l'entre).
pub(crate) fn distance_segment_rect(p: Point, q: Point, r: Rect) -> f64 {
    let dedans = |m: Point| m.0 >= r.0 && m.0 <= r.0 + r.2 && m.1 >= r.1 && m.1 <= r.1 + r.3;
    if dedans(p) || dedans(q) || segment_dans(p, q, r) {
        return 0.0;
    }
    let coins = [
        (r.0, r.1),
        (r.0 + r.2, r.1),
        (r.0 + r.2, r.1 + r.3),
        (r.0, r.1 + r.3),
    ];
    let mut d = f64::MAX;
    for k in 0..4 {
        let (a, b) = (coins[k], coins[(k + 1) % 4]);
        if croise((p, q), (a, b)).is_some() {
            return 0.0;
        }
        d = d
            .min(distance_point_segment(p, a, b))
            .min(distance_point_segment(q, a, b))
            .min(distance_point_segment(a, p, q))
            .min(distance_point_segment(b, p, q));
    }
    d
}

/// Le rectangle englobant du segment `p`-`q` est-il à `marge` au plus de `r` ? Sinon le segment en est plus
/// loin : un test rapide avant les calculs de distance.
fn segment_a_portee(p: Point, q: Point, r: Rect, marge: f64) -> bool {
    p.0.min(q.0) <= r.0 + r.2 + marge
        && p.0.max(q.0) >= r.0 - marge
        && p.1.min(q.1) <= r.1 + r.3 + marge
        && p.1.max(q.1) >= r.1 - marge
}

/// Le tracé longe-t-il un bord de la boîte `i` (plus de 2 px en commun) ? Les deux boîtes du lien comptent ;
/// pas celles qui en contiennent une (un cadre).
pub(crate) fn lien_longe_boite(
    trace: &[Point],
    rects: &[Rect],
    de: usize,
    vers: usize,
    i: usize,
) -> bool {
    if i != de && i != vers && (contient(rects[i], rects[de]) || contient(rects[i], rects[vers])) {
        return false;
    }
    let r = rects[i];
    let coins = [
        (r.0, r.1),
        (r.0 + r.2, r.1),
        (r.0 + r.2, r.1 + r.3),
        (r.0, r.1 + r.3),
    ];
    let total: f64 = trace
        .windows(2)
        .filter(|w| segment_a_portee(w[0], w[1], r, 1.0))
        .flat_map(|w| (0..4).map(move |k| (w[0], w[1], k)))
        .map(|(p, q, k)| commun((p, q), (coins[k], coins[(k + 1) % 4])))
        .sum();
    total > 2.0
}

/// Le tracé est-il trop près de la boîte `i` ? Pour une boîte du lien : il y entre (rectangle réduit de 1 px),
/// sauf si l'une contient l'autre ; pour une autre : il passe à moins de `MARGE_BOITE` ou dessus, sauf cadre.
pub(crate) fn lien_trop_pres_boite(
    trace: &[Point],
    rects: &[Rect],
    de: usize,
    vers: usize,
    i: usize,
) -> bool {
    let (a, b) = (rects[de], rects[vers]);
    if i == de || i == vers {
        if contient(a, b) || contient(b, a) {
            return false;
        }
        return entre(trace, rects[i]);
    }
    if contient(rects[i], a) || contient(rects[i], b) {
        return false;
    }
    trace.windows(2).any(|w| {
        segment_a_portee(w[0], w[1], rects[i], MARGE_BOITE)
            && distance_segment_rect(w[0], w[1], rects[i]) < MARGE_BOITE
    })
}

/// Deux tracés ont-ils des segments parallèles à moins de `MARGE_BOITE` (et à plus de 0,02 px) l'un de
/// l'autre, sur plus de 2 px de longueur commune projetée ?
fn liens_proches(a: &Morceaux, b: &Morceaux) -> bool {
    let mut total = 0.0;
    a.parcourir(b, MARGE_BOITE + 0.5, |x, y| {
        let d = (x.1 .0 - x.0 .0, x.1 .1 - x.0 .1);
        let e = (y.1 .0 - y.0 .0, y.1 .1 - y.0 .1);
        let croix = d.0 * e.1 - d.1 * e.0;
        if croix * croix > 1e-12 * (d.0 * d.0 + d.1 * d.1) * (e.0 * e.0 + e.1 * e.1) {
            return false;
        }
        if let Some((pres, loin, debut, fin)) = rapport(*x, *y, MARGE_BOITE) {
            if loin - pres < 1e-6 && pres > 0.02 && pres < MARGE_BOITE {
                total += (fin - debut).max(0.0);
            }
        }
        false
    });
    total > 2.0
}

/// Nombre de lignes du texte une fois reparti dans `n` caractères par ligne (retour glouton aux espaces).
fn lignes(texte: &str, n: usize) -> usize {
    if texte.is_empty() {
        return 0;
    }
    let n = n.max(1);
    let mut total = 0;
    for ligne in texte.split('\n') {
        total += 1;
        let mut cur = 0;
        for mot in ligne.split(' ').filter(|m| !m.is_empty()) {
            let l = mot.chars().count();
            if cur > 0 && cur + 1 + l <= n {
                cur += 1 + l;
                continue;
            }
            if cur > 0 {
                total += 1;
            }
            let morceaux = l.div_ceil(n);
            total += morceaux - 1;
            cur = l - (morceaux - 1) * n;
        }
    }
    total
}

/// Rectangle estimé du texte d'un lien, au milieu de son tracé `t` ; `None` sans texte.
pub(crate) fn rect_texte(lien: &Value, t: &[Point]) -> Option<Rect> {
    let s = texte(lien, "text");
    if s.is_empty() || t.len() < 2 {
        return None;
    }
    let (police, interligne) = taille(lien);
    let large =
        s.split('\n').map(|x| x.chars().count()).max().unwrap_or(0) as f64 * 0.6 * police + 8.0;
    let haut = s.split('\n').count() as f64 * interligne + 4.0;
    let c = milieu(t);
    Some((c.0 - large / 2.0, c.1 - haut / 2.0, large, haut))
}

/// Le texte `r` d'un lien passe-t-il sur la boîte `b` ? Pas sur une boîte qui le contient tout entier.
pub(crate) fn texte_couvre_boite(r: Rect, b: Rect) -> bool {
    chevauche(r, b) && !contient(b, r)
}

/// Avertissements de mise en page du whiteboard (valide, tel qu'écrit), une ligne `- …` chacun, au plus 50 puis
/// `- and <n> more.`.
pub fn avertissements(whiteboard: &Value) -> Vec<String> {
    let vide = Vec::new();
    let boites = whiteboard["boxes"].as_array().unwrap_or(&vide);
    let liens = whiteboard["links"].as_array().unwrap_or(&vide);
    let id = |v: &Value| texte(v, "id").to_string();
    let rects: Vec<Rect> = boites.iter().map(rect).collect();
    let mut m: Vec<String> = Vec::new();

    for i in 0..boites.len() {
        for j in i + 1..boites.len() {
            let (a, b) = (rects[i], rects[j]);
            if chevauche(a, b) && !contient(a, b) && !contient(b, a) {
                m.push(format!(
                    "- Boxes {} and {} overlap.",
                    id(&boites[i]),
                    id(&boites[j])
                ));
            }
        }
    }

    let traces: Vec<Vec<Point>> = liens.iter().map(|l| trace(boites, liens, l)).collect();
    let index = |cle: &str, l: &Value| boites.iter().position(|b| texte(b, "id") == texte(l, cle));
    for (k, l) in liens.iter().enumerate() {
        let (Some(de), Some(vers)) = (index("from", l), index("to", l)) else {
            continue;
        };
        for (i, b) in boites.iter().enumerate() {
            if lien_sur_boite(&traces[k], &rects, de, vers, i) {
                m.push(format!(
                    "- Link {} ({} → {}) passes over box {}.",
                    id(l),
                    id(&boites[de]),
                    id(&boites[vers]),
                    id(b)
                ));
            }
        }
    }

    let textes: Vec<Option<Rect>> = liens
        .iter()
        .zip(&traces)
        .map(|(l, t)| rect_texte(l, t))
        .collect();
    for (i, l) in liens.iter().enumerate() {
        let Some(r) = textes[i] else { continue };
        for (j, b) in boites.iter().enumerate() {
            if texte_couvre_boite(r, rects[j]) {
                m.push(format!("- Text of link {} overlaps box {}.", id(l), id(b)));
            }
        }
        for j in i + 1..liens.len() {
            if textes[j].is_some_and(|s| chevauche(r, s)) {
                m.push(format!(
                    "- Texts of links {} and {} overlap.",
                    id(l),
                    id(&liens[j])
                ));
            }
        }
    }

    for (b, &(_, _, w, h)) in boites.iter().zip(&rects) {
        let forme = texte(b, "shape");
        // Une image ne montre aucun texte, et l'agent n'en met pas (REQ-293).
        if forme == "image" {
            continue;
        }
        if matches!(forme, "dot" | "bar") {
            if !texte(b, "text").is_empty() {
                let nom = if forme == "dot" { "a dot" } else { "a bar" };
                m.push(format!("- Box {}: {nom} shows no text.", id(b)));
            }
            continue;
        }
        let symbole = !matches!(
            forme,
            "" | "rectangle" | "rounded" | "ellipse" | "diamond" | "note" | "text"
        );
        let r = match forme {
            "ellipse" => (1.0 - 0.5_f64.sqrt()) / 2.0,
            "diamond" => 0.25,
            _ => 0.0,
        };
        let (police, interligne) = taille(b);
        let large = w * (1.0 - 2.0 * r) - 16.0;
        // Un symbole : bande des deux cinquièmes du bas, sans marge en hauteur.
        let haut = if symbole {
            0.4 * h
        } else {
            h * (1.0 - 2.0 * r) - 12.0
        };
        let n = ((large / (0.6 * police) + 1e-9).floor().max(1.0)) as usize;
        let total = lignes(texte(b, "text"), n);
        let tient = (((haut / interligne) + 1e-9).floor().max(0.0)) as usize;
        if total > tient {
            let conseil = if symbole {
                (total as f64 * interligne / 0.4 - 1e-9).ceil()
            } else {
                ((total as f64 * interligne + 12.0) / (1.0 - 2.0 * r) - 1e-9).ceil()
            };
            m.push(format!(
                "- Box {}: text overflows ({total} lines, {tient} fit); a height of {conseil} would fit it.",
                id(b)
            ));
        }
    }

    limiter(m)
}

/// Au plus 50 lignes, puis `- and <n> more.`.
fn limiter(mut m: Vec<String>) -> Vec<String> {
    if m.len() > MAX_LIGNES {
        let reste = m.len() - MAX_LIGNES;
        m.truncate(MAX_LIGNES);
        m.push(format!("- and {reste} more."));
    }
    m
}

fn pt(p: Point) -> String {
    format!("({}, {})", p.0.round() as i64, p.1.round() as i64)
}

/// Informations sur les liens qui se croisent ou se superposent (REQ-259), une ligne `- …` par paire, dans
/// l'ordre du fichier, au plus 50 puis `- and <n> more.`. Mêmes tracés et mêmes mesures que les avertissements.
pub fn informations(whiteboard: &Value) -> Vec<String> {
    let vide = Vec::new();
    let boites = whiteboard["boxes"].as_array().unwrap_or(&vide);
    let liens = whiteboard["links"].as_array().unwrap_or(&vide);
    let traces: Vec<Vec<Point>> = liens.iter().map(|l| trace(boites, liens, l)).collect();
    let nom = |l: &Value| {
        format!(
            "{} ({} → {})",
            texte(l, "id"),
            texte(l, "from"),
            texte(l, "to")
        )
    };
    let mut m = Vec::new();
    for i in 0..liens.len() {
        for j in i + 1..liens.len() {
            let (a, b) = (&traces[i], &traces[j]);
            let qui = format!("- Links {} and {}", nom(&liens[i]), nom(&liens[j]));
            match relation(a, b) {
                Some(Relation::Superpose(n)) => {
                    let morceaux: Vec<String> = morceaux_communs(a, b)
                        .into_iter()
                        .map(|(de, vers)| format!("from {} to {}", pt(de), pt(vers)))
                        .collect();
                    m.push(format!(
                        "{qui} overlap on {} px, {}.",
                        n.round() as i64,
                        morceaux.join(", ")
                    ));
                }
                Some(Relation::Croise) => {
                    let points: Vec<String> =
                        points_de_croisement(a, b).into_iter().map(pt).collect();
                    m.push(format!("{qui} cross at {}.", points.join(", ")));
                }
                None => {}
            }
        }
    }
    limiter(m)
}

/// Les blocs ajoutés au résultat de `whiteboard_write` et de `whiteboard_layout` : les avertissements, puis les
/// informations sur les liens ; chacun est omis s'il est vide.
pub fn bloc(whiteboard: &Value) -> String {
    let mut s = String::new();
    let m = avertissements(whiteboard);
    if !m.is_empty() {
        s += &format!(
            "\nLayout warnings (estimated sizes; the file was written):\n{}",
            m.join("\n")
        );
    }
    let m = informations(whiteboard);
    if !m.is_empty() {
        s += &format!(
            "\nLink crossings and overlaps (information only, not errors):\n{}",
            m.join("\n")
        );
    }
    s
}

#[cfg(test)]
mod tests {
    #![allow(non_snake_case)]
    use super::*;
    use serde_json::json;

    fn b(id: &str, x: i64, y: i64, w: i64, h: i64) -> Value {
        json!({"id": id, "x": x, "y": y, "width": w, "height": h, "text": ""})
    }

    fn l(id: &str, de: &str, vers: &str) -> Value {
        json!({"id": id, "from": de, "to": vers})
    }

    fn wb(boites: Vec<Value>, liens: Vec<Value>) -> Value {
        json!({"version": 1, "boxes": boites, "links": liens})
    }

    fn deux(b2: (i64, i64)) -> Vec<Value> {
        vec![b("b1", 40, 80, 160, 80), b("b2", b2.0, b2.1, 160, 80)]
    }

    #[test]
    fn REQ148_AC1_boites_qui_se_chevauchent() {
        let a = |b2| avertissements(&wb(deux(b2), vec![l("l1", "b1", "b2")]));
        assert_eq!(a((150, 100)), ["- Boxes b1 and b2 overlap."]);
        assert!(a((200, 80)).is_empty());
        let mut v = deux((300, 80));
        v.push(b("b3", 60, 100, 40, 30));
        assert!(avertissements(&wb(v, vec![])).is_empty());
    }

    #[test]
    fn REQ148_AC2_lien_sur_une_boite() {
        let mut v = vec![b("b1", 40, 80, 160, 80), b("b2", 500, 80, 160, 80)];
        let lien = vec![l("l1", "b1", "b2")];
        v.push(b("b3", 260, 90, 80, 40));
        let attendu = ["- Link l1 (b1 → b2) passes over box b3."];
        assert_eq!(avertissements(&wb(v.clone(), lien.clone())), attendu);
        let mut avec_cadre = v.clone();
        avec_cadre.push(b("b0", 0, 0, 800, 300));
        assert_eq!(avertissements(&wb(avec_cadre, lien.clone())), attendu);
        v[2] = b("b3", 260, 200, 80, 40);
        assert!(avertissements(&wb(v.clone(), lien)).is_empty());
        v[2] = b("b3", 300, 300, 80, 40);
        let mut cotes = l("l1", "b1", "b2");
        cotes["fromSide"] = json!("bottom");
        cotes["toSide"] = json!("bottom");
        cotes["route"] = json!("orthogonal");
        assert!(avertissements(&wb(v.clone(), vec![cotes.clone()])).is_empty());
        cotes["route"] = json!("curved");
        assert_eq!(avertissements(&wb(v, vec![cotes])), attendu);
    }

    #[test]
    fn REQ148_AC3_REQ259_AC1_liens_qui_se_croisent_ou_se_superposent() {
        let v = vec![
            b("b1", 0, 0, 160, 80),
            b("b2", 300, 200, 160, 80),
            b("b3", 300, 0, 160, 80),
            b("b4", 0, 200, 160, 80),
        ];
        let r = avertissements(&wb(
            v.clone(),
            vec![l("l1", "b1", "b2"), l("l2", "b3", "b4")],
        ));
        assert!(r.is_empty(), "{r:?}");
        let i = informations(&wb(
            v.clone(),
            vec![l("l1", "b1", "b2"), l("l2", "b3", "b4")],
        ));
        assert_eq!(
            i,
            ["- Links l1 (b1 → b2) and l2 (b3 → b4) cross at (230, 140)."]
        );
        let v = vec![
            b("b1", 200, 0, 160, 80),
            b("b2", 0, 200, 160, 80),
            b("b3", 400, 200, 160, 80),
        ];
        let coude = |id, vers| json!({"id": id, "from": "b1", "to": vers, "fromSide": "bottom", "toSide": "top", "route": "orthogonal"});
        let r = avertissements(&wb(v.clone(), vec![coude("l1", "b2"), coude("l2", "b3")]));
        assert!(r.is_empty(), "{r:?}");
        let i = informations(&wb(v.clone(), vec![coude("l1", "b2"), coude("l2", "b3")]));
        assert_eq!(
            i,
            ["- Links l1 (b1 → b2) and l2 (b1 → b3) overlap on 60 px, from (280, 80) to (280, 140)."]
        );
        let droit = |id, vers| json!({"id": id, "from": "b1", "to": vers, "fromSide": "bottom", "toSide": "top"});
        let w = wb(v, vec![droit("l1", "b2"), droit("l2", "b3")]);
        assert!(avertissements(&w).is_empty());
        assert!(informations(&w).is_empty());
        assert_eq!(bloc(&w), "");
    }

    #[test]
    fn REQ259_AC2_plusieurs_points_morceaux_et_limite() {
        // Deux tracés qui se coupent en deux points, dans l'ordre du tracé du premier.
        let a = [(0.0, 0.0), (100.0, 0.0), (100.0, 100.0)];
        let c = [(50.0, -50.0), (50.0, 50.0), (150.0, 50.0), (150.0, 200.0)];
        assert_eq!(points_de_croisement(&a, &c), [(50.0, 0.0), (100.0, 50.0)]);
        assert_eq!(pt((50.4, -0.3)), "(50, 0)");
        // Deux liens qui se coupent en deux points : une seule ligne.
        let cote = |id: &str, de: &str, vers: &str| json!({"id": id, "from": de, "to": vers, "route": "orthogonal", "fromSide": "bottom", "toSide": "bottom"});
        let v = vec![
            b("b1", 0, 0, 160, 200),
            b("b2", 300, 0, 160, 200),
            b("b3", -200, 190, 40, 40),
            b("b4", 600, 190, 40, 40),
        ];
        let w = wb(v, vec![cote("l1", "b1", "b2"), l("l2", "b3", "b4")]);
        assert_eq!(
            informations(&w),
            ["- Links l1 (b1 → b2) and l2 (b3 → b4) cross at (80, 210), (380, 210)."]
        );
        // Deux morceaux communs séparés : une seule ligne.
        let v = vec![b("b1", 0, 0, 160, 80), b("b2", 400, 200, 160, 80)];
        let mut l1 = json!({"id": "l1", "from": "b1", "to": "b2", "route": "orthogonal", "fromSide": "right", "toSide": "left"});
        let mut l2 = l1.clone();
        l2["id"] = json!("l2");
        l2["points"] = json!([[280, 40], [280, 100], [320, 100], [320, 240]]);
        l1["points"] = json!([[280, 40], [280, 240]]);
        assert_eq!(
            informations(&wb(v, vec![l1, l2])),
            ["- Links l1 (b1 → b2) and l2 (b1 → b2) overlap on 260 px, from (160, 40) to (280, 100), from (320, 240) to (400, 240)."]
        );
        // Deux morceaux communs séparés, dans l'ordre du premier tracé.
        let a = [(0.0, 0.0), (100.0, 0.0)];
        let c = [
            (10.0, 0.0),
            (30.0, 0.0),
            (30.0, 5.0),
            (60.0, 5.0),
            (60.0, 0.0),
            (80.0, 0.0),
        ];
        let m = morceaux_communs(&a, &c);
        assert_eq!(m, [((10.0, 0.0), (30.0, 0.0)), ((60.0, 0.0), (80.0, 0.0))]);
        // Des morceaux qui se touchent n'en font qu'un.
        let d = [
            (10.0, 0.0),
            (30.0, 0.0),
            (30.0, 5.0),
            (30.0, 0.0),
            (50.0, 0.0),
        ];
        assert_eq!(morceaux_communs(&a, &d), [((10.0, 0.0), (50.0, 0.0))]);
        // 60 paires : 50 lignes, puis « and 10 more ».
        let (mut boites, mut liens) = (Vec::new(), Vec::new());
        for k in 0..60 {
            let y = k * 1000;
            boites.push(b(&format!("a{k}"), 0, y, 160, 80));
            boites.push(b(&format!("b{k}"), 300, y + 200, 160, 80));
            boites.push(b(&format!("c{k}"), 300, y, 160, 80));
            boites.push(b(&format!("d{k}"), 0, y + 200, 160, 80));
            liens.push(l(&format!("p{k}"), &format!("a{k}"), &format!("b{k}")));
            liens.push(l(&format!("q{k}"), &format!("c{k}"), &format!("d{k}")));
        }
        let i = informations(&wb(boites, liens));
        assert_eq!(i.len(), 51, "{i:?}");
        assert_eq!(
            i[0],
            "- Links p0 (a0 → b0) and q0 (c0 → d0) cross at (230, 140)."
        );
        assert_eq!(i[50], "- and 10 more.");
    }

    #[test]
    fn REQ148_AC4_texte_des_liens() {
        let avec = |t: &str| {
            let mut lien = l("l1", "b1", "b2");
            lien["text"] = json!(t);
            avertissements(&wb(deux((300, 80)), vec![lien]))
        };
        assert!(avec("mail").is_empty());
        assert_eq!(
            avec("un texte assez long"),
            [
                "- Text of link l1 overlaps box b1.",
                "- Text of link l1 overlaps box b2."
            ]
        );
        let v = vec![
            b("b1", 0, 0, 20, 20),
            b("b2", 400, 0, 20, 20),
            b("b3", 0, 6, 20, 20),
            b("b4", 400, 6, 20, 20),
        ];
        let (mut l1, mut l2) = (l("l1", "b1", "b2"), l("l2", "b3", "b4"));
        l1["text"] = json!("bonjour");
        l2["text"] = json!("bonsoir");
        let r = avertissements(&wb(v, vec![l1, l2]));
        assert!(
            r.contains(&"- Texts of links l1 and l2 overlap.".to_string()),
            "{r:?}"
        );
    }

    fn texte(w: i64, h: i64, t: &str, extra: Value) -> Vec<String> {
        let mut bo = json!({"id": "b1", "x": 0, "y": 0, "width": w, "height": h, "text": t});
        bo.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        avertissements(&wb(vec![bo], vec![]))
    }

    #[test]
    fn REQ149_AC7_texte_des_symboles() {
        let sym = json!({"shape": "database"});
        assert_eq!(
            texte(100, 100, "a\nb\nc", sym.clone()),
            ["- Box b1: text overflows (3 lines, 2 fit); a height of 135 would fit it."]
        );
        assert!(texte(100, 100, "a\nb", sym.clone()).is_empty());
        // Une boîte ordinaire de même taille n'est pas touchée.
        assert!(texte(100, 100, "a\nb\nc", json!({})).is_empty());
    }

    #[test]
    fn REQ156_AC6_texte_d_un_point_ou_d_une_barre() {
        assert_eq!(
            texte(16, 16, "A", json!({"shape": "dot"})),
            ["- Box b1: a dot shows no text."]
        );
        assert_eq!(
            texte(120, 8, "A", json!({"shape": "bar"})),
            ["- Box b1: a bar shows no text."]
        );
        // Sans texte : rien ; pas de contrôle du dépassement.
        assert!(texte(16, 16, "", json!({"shape": "dot"})).is_empty());
        assert!(texte(120, 8, "", json!({"shape": "bar"})).is_empty());
        // Les cinq symboles gardent le contrôle des symboles.
        assert_eq!(
            texte(100, 100, "a\nb\nc", json!({"shape": "sad"})),
            ["- Box b1: text overflows (3 lines, 2 fit); a height of 135 would fit it."]
        );
    }

    #[test]
    fn REQ150_AC7_position_sans_effet_sur_les_avertissements() {
        let avec = json!({"valign": "bottom", "align": "right"});
        assert_eq!(
            texte(160, 80, "a\nb\nc\nd", avec.clone()),
            texte(160, 80, "a\nb\nc\nd", json!({}))
        );
        assert_eq!(
            texte(160, 80, "a\nb\nc\nd", avec),
            ["- Box b1: text overflows (4 lines, 3 fit); a height of 84 would fit it."]
        );
        assert!(texte(160, 80, "a\nb", json!({"valign": "top", "align": "left"})).is_empty());
    }

    #[test]
    fn REQ148_AC5_texte_des_boites() {
        let nul = json!({});
        assert_eq!(
            texte(160, 80, "a\nb\nc\nd", nul.clone()),
            ["- Box b1: text overflows (4 lines, 3 fit); a height of 84 would fit it."]
        );
        let long = "un deux trois quatre cinq six sept huit neuf dix onze douze";
        assert_eq!(texte(160, 80, long, nul.clone()).len(), 1);
        assert!(texte(160, 100, long, nul.clone()).is_empty());
        let rond = json!({"shape": "ellipse"});
        assert!(texte(100, 100, "a\nb\nc", rond.clone()).is_empty());
        assert_eq!(
            texte(100, 100, "a\nb\nc\nd", rond),
            ["- Box b1: text overflows (4 lines, 3 fit); a height of 119 would fit it."]
        );
        let grand = json!({"textSize": "xlarge"});
        assert!(texte(160, 80, "a\nb", grand.clone()).is_empty());
        assert_eq!(texte(160, 80, "a\nb\nc", grand).len(), 1);
        assert!(texte(160, 80, "", nul.clone()).is_empty());
        // Un mot plus long qu'une ligne est coupé : 40 caractères à 18 par ligne = 3 lignes.
        assert!(texte(160, 80, &"x".repeat(54), nul.clone()).is_empty());
        assert_eq!(texte(160, 80, &"x".repeat(55), nul).len(), 1);
    }

    #[test]
    fn REQ148_AC6_limite_et_ordre() {
        let mut boites = Vec::new();
        for i in 0..60 {
            boites.push(json!({"id": format!("b{i}"), "x": 0, "y": i * 200, "width": 160, "height": 80, "text": "a\nb\nc\nd"}));
        }
        let r = avertissements(&wb(boites, vec![]));
        assert_eq!(r.len(), 51);
        assert!(r[0].starts_with("- Box b0: text overflows"));
        assert_eq!(r[50], "- and 10 more.");
        // Ordre : boîtes, liens sur des boîtes, liens entre eux, textes des liens, textes des boîtes.
        let mut v = vec![
            b("b1", 0, 0, 160, 80),
            b("b2", 100, 40, 160, 80),
            b("b3", 600, 0, 160, 80),
            b("b4", 300, 30, 80, 40),
            b("b5", 500, 300, 50, 50),
            b("b6", 500, -200, 50, 50),
        ];
        v[0]["text"] = json!("a\nb\nc\nd");
        let mut l1 = l("l1", "b1", "b3");
        l1["text"] = json!("un texte assez long");
        let r = avertissements(&wb(v, vec![l1, l("l2", "b5", "b6")]));
        let pos = |s: &str| {
            r.iter()
                .position(|x| x.contains(s))
                .unwrap_or_else(|| panic!("{s}: {r:?}"))
        };
        assert!(pos("Boxes b1 and b2") < pos("passes over box b4"));
        assert!(pos("passes over box b4") < pos("Text of link l1"));
        assert!(pos("Text of link l1") < pos("Box b1: text"));
    }

    #[test]
    fn REQ293_AC11_image_sans_avertissement_de_texte_mais_comptee_comme_boite() {
        let image = |x: i64| json!({"id": "b1", "x": x, "y": 0, "width": 16, "height": 16, "text": "a\nb\nc\nd", "shape": "image", "image": "data:image/png;base64,AAAA"});
        assert!(avertissements(&wb(vec![image(0)], vec![])).is_empty());
        let r = avertissements(&wb(vec![image(0), b("b2", 8, 8, 160, 80)], vec![]));
        assert_eq!(r, ["- Boxes b1 and b2 overlap."]);
        let r = avertissements(&wb(
            vec![
                image(200),
                b("b2", 0, -32, 160, 80),
                b("b3", 400, -32, 160, 80),
            ],
            vec![l("l1", "b2", "b3")],
        ));
        assert_eq!(r, ["- Link l1 (b2 → b3) passes over box b1."]);
    }
}
