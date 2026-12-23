//! Tracé d'un lien de whiteboard à 100 %, tel que `geometrieLien(doc, lien, 1).entier` le donne dans
//! `web/src/ui/tableau-calculs.js` (REQ-148, DEC-097) : mêmes cas, mêmes arrondis. Les cas communs sont dans
//! `jdiag_traces.json`, lu aussi par `tableau-calculs.test.js`.

use serde_json::Value;

type Point = (f64, f64);

const SORTIE_MIN: f64 = 16.0;
const COURBE_MIN: f64 = 40.0;
const COTES: [&str; 4] = ["top", "right", "bottom", "left"];

#[derive(Clone, Copy)]
struct Boite<'a> {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    forme: &'a str,
}

fn boite(v: &Value) -> Option<Boite<'_>> {
    let n = |c: &str| v.get(c).and_then(Value::as_f64);
    Some(Boite {
        x: n("x")?,
        y: n("y")?,
        w: n("width")?,
        h: n("height")?,
        forme: v
            .get("shape")
            .and_then(Value::as_str)
            .unwrap_or("rectangle"),
    })
}

fn normale(cote: &str) -> Point {
    match cote {
        "top" => (0.0, -1.0),
        "right" => (1.0, 0.0),
        "bottom" => (0.0, 1.0),
        _ => (-1.0, 0.0),
    }
}

/// Arrondi à 2 décimales comme `toFixed(2)` : la moitié s'éloigne de zéro.
fn arrondi(n: f64) -> f64 {
    let r = ((n.abs() * 100.0) + 0.5).floor() / 100.0;
    if n < 0.0 && r != 0.0 {
        -r
    } else {
        r
    }
}

fn centre(b: &Boite) -> Point {
    (b.x + b.w / 2.0, b.y + b.h / 2.0)
}

/// Point où le rayon issu de (ox, oy) dans la direction (dx, dy) quitte la forme de `b` centrée en (ox, oy).
fn sortie(b: &Boite, ox: f64, oy: f64, dx: f64, dy: f64) -> Point {
    if dx == 0.0 && dy == 0.0 {
        return (ox, oy);
    }
    let t = match b.forme {
        "ellipse" | "dot" => 1.0 / (dx / (b.w / 2.0)).hypot(dy / (b.h / 2.0)),
        "diamond" => 1.0 / (dx.abs() / (b.w / 2.0) + dy.abs() / (b.h / 2.0)),
        _ => {
            let tx = if dx == 0.0 {
                f64::INFINITY
            } else {
                b.w / 2.0 / dx.abs()
            };
            let ty = if dy == 0.0 {
                f64::INFINITY
            } else {
                b.h / 2.0 / dy.abs()
            };
            tx.min(ty)
        }
    };
    (ox + dx * t, oy + dy * t)
}

fn extremites_fleche(de: &Boite, vers: &Boite, decalage: f64) -> (Point, Point) {
    let (ax, ay) = centre(de);
    let (vx, vy) = centre(vers);
    let (dx, dy) = (vx - ax, vy - ay);
    let l = dx.hypot(dy);
    let l = if l == 0.0 { 1.0 } else { l };
    let (ox, oy) = (-dy / l * decalage, dx / l * decalage);
    (
        sortie(de, ax + ox, ay + oy, dx, dy),
        sortie(vers, ax + dx + ox, ay + dy + oy, -dx, -dy),
    )
}

fn connecteur(b: &Boite, cote: &str) -> Point {
    let (mx, my) = centre(b);
    match cote {
        "top" => (mx, b.y),
        "right" => (b.x + b.w, my),
        "bottom" => (mx, b.y + b.h),
        _ => (b.x, my),
    }
}

fn connecteur_proche(b: &Boite, p: Point) -> &'static str {
    let dist = |c: &str| {
        let q = connecteur(b, c);
        (q.0 - p.0).hypot(q.1 - p.1)
    };
    COTES
        .iter()
        .copied()
        .reduce(|m, c| if dist(c) < dist(m) { c } else { m })
        .unwrap_or("top")
}

/// Le côté de la boîte `b` que touche un bout placé en `p`, sur l'un de ses connecteurs : celui d'un lien coudé ou
/// courbe sans côtés écrits.
pub(crate) fn cote_touche(b: &Value, p: Point) -> Option<&'static str> {
    Some(connecteur_proche(&boite(b)?, p))
}

fn cotes_proches(a: &Boite, b: &Boite) -> (&'static str, &'static str) {
    let mut meilleur: Option<(&str, &str, f64)> = None;
    for de in COTES {
        for vers in COTES {
            let (p, q) = (connecteur(a, de), connecteur(b, vers));
            let d = (p.0 - q.0).hypot(p.1 - q.1);
            if meilleur.is_none_or(|m| d < m.2) {
                meilleur = Some((de, vers, d));
            }
        }
    }
    let m = meilleur.unwrap_or(("top", "top", 0.0));
    (m.0, m.1)
}

pub(crate) fn simplifier(points: Vec<Point>) -> Vec<Point> {
    let mut sans: Vec<Point> = Vec::new();
    for p in points {
        if sans.last() != Some(&p) {
            sans.push(p);
        }
    }
    let n = sans.len();
    (0..n)
        .filter(|&i| {
            if i == 0 || i == n - 1 {
                return true;
            }
            let (a, p, b) = (sans[i - 1], sans[i], sans[i + 1]);
            let aligne = (p.0 - a.0) * (b.1 - p.1) - (p.1 - a.1) * (b.0 - p.0) == 0.0;
            !(aligne && (p.0 - a.0) * (b.0 - p.0) + (p.1 - a.1) * (b.1 - p.1) > 0.0)
        })
        .map(|i| sans[i])
        .collect()
}

/// Un bout du lien : sa boîte et son côté.
type BoutBoite<'a> = Option<(&'a Boite<'a>, &'a str)>;

/// Un segment de moins de 16 px du dessin entre deux segments parallèles de même sens est une marche (REQ-245).
const MARCHE_MAX: f64 = 16.0;

fn vecteur(p: Point, q: Point) -> Point {
    (q.0 - p.0, q.1 - p.1)
}

fn norme(v: Point) -> f64 {
    v.0.hypot(v.1)
}

fn produit(u: Point, v: Point) -> f64 {
    u.0 * v.0 + u.1 * v.1
}

/// Distance du centre de `b` à son bord, dans le sens de `cote`, sur la droite décalée de `e` le long du côté.
fn profondeur_bord(b: &Boite, cote: &str, e: f64) -> f64 {
    let (long, large) = if cote == "left" || cote == "right" {
        (b.w / 2.0, b.h / 2.0)
    } else {
        (b.h / 2.0, b.w / 2.0)
    };
    match b.forme {
        "ellipse" | "dot" => long * (1.0 - (e / large).powi(2)).max(0.0).sqrt(),
        "diamond" => long * (1.0 - e.abs() / large).max(0.0),
        _ => long,
    }
}

/// Point d'attache d'un bout : le côté `cote` de `b`, à `ecart` px de son milieu (vers la droite ou le bas,
/// REQ-135, DEC-185), sur le bord de la forme. L'écart s'arrête à la moitié du côté ; sans écart, le milieu du côté
/// (`connecteur`).
fn point_attache(b: &Boite, cote: &str, ecart: f64) -> Point {
    if ecart == 0.0 {
        return connecteur(b, cote);
    }
    let horizontal = cote == "left" || cote == "right";
    let moitie = if horizontal { b.h } else { b.w } / 2.0;
    let e = ecart.min(moitie).max(-moitie);
    let (cx, cy) = centre(b);
    let n = normale(cote);
    let profondeur = profondeur_bord(b, cote, e);
    if horizontal {
        (cx + n.0 * profondeur, cy + e)
    } else {
        (cx + e, cy + n.1 * profondeur)
    }
}

/// Deux marches de bout : une seule droite sur la ligne du départ, l'arrivée glisse sur son côté jusqu'au bord de
/// la forme, si elle reste à moins d'un quart du côté de son milieu. `None` si la fusion n'a pas lieu.
fn glisser_arrivee(points: &[Point], depart: BoutBoite, arrivee: BoutBoite) -> Option<Vec<Point>> {
    let (b, cote) = arrivee?;
    let a = points[0];
    let sortie = vecteur(a, points[1]);
    if let Some((_, cote_depart)) = depart {
        if produit(sortie, normale(cote_depart)) <= 0.0 {
            return None;
        }
    }
    let horizontal = cote == "left" || cote == "right";
    if (sortie.1 == 0.0) != horizontal {
        return None;
    }
    let (cx, cy) = centre(b);
    let n = normale(cote);
    let fin = if horizontal {
        let e = a.1 - cy;
        if e.abs() >= b.h / 4.0 {
            return None;
        }
        (cx + n.0 * profondeur_bord(b, cote, e), a.1)
    } else {
        let e = a.0 - cx;
        if e.abs() >= b.w / 4.0 {
            return None;
        }
        (a.0, cy + n.1 * profondeur_bord(b, cote, e))
    };
    let v = vecteur(a, fin);
    (produit(v, sortie) > 0.0 && norme(v) >= SORTIE_MIN).then(|| vec![a, fin])
}

/// Retire une marche de `points` (polyligne coudée), ou `None` s'il n'y en a plus à retirer.
fn retirer_une_marche(
    points: &[Point],
    depart: BoutBoite,
    arrivee: BoutBoite,
) -> Option<Vec<Point>> {
    let n = points.len().checked_sub(1)?;
    let s = |i: usize| vecteur(points[i], points[i + 1]);
    for i in 1..n.saturating_sub(1) {
        let (g, m, d) = (s(i - 1), s(i), s(i + 1));
        let horizontale = m.1 == 0.0;
        if norme(m) == 0.0 || norme(m) >= MARCHE_MAX || (!horizontale && m.0 != 0.0) {
            continue;
        }
        if g.0 * d.1 - g.1 * d.0 != 0.0 || produit(g, d) <= 0.0 || produit(g, m) != 0.0 {
            continue;
        }
        if n == 3 {
            if let Some(glisse) = glisser_arrivee(points, depart, arrivee) {
                return Some(glisse);
            }
            continue;
        }
        // Un segment de bout ne bouge pas ; entre deux segments intérieurs, le plus court s'aligne sur le plus long.
        let gauche = i > 1 && (i + 1 > n - 2 || norme(g) <= norme(d));
        let j = if gauche { i - 2 } else { i + 2 };
        let voisin = s(j);
        let nouveau = (voisin.0 + m.0, voisin.1 + m.1);
        if produit(nouveau, voisin) <= 0.0
            || ((j == 0 || j == n - 1) && norme(nouveau) < SORTIE_MIN)
        {
            continue;
        }
        let mut p = points.to_vec();
        let (mobiles, cible) = if gauche {
            ([i - 1, i], p[i + 1])
        } else {
            ([i + 1, i + 2], p[i])
        };
        for k in mobiles {
            if horizontale {
                p[k].0 = cible.0;
            } else {
                p[k].1 = cible.1;
            }
        }
        return Some(simplifier(p));
    }
    None
}

/// Fusion des marches d'un tracé coudé (REQ-245, DEC-148), la même que `fusionnerMarches` de
/// `tableau-calculs.js` : une marche est un segment de moins de 16 px entre deux segments parallèles de même sens
/// (un demi-tour n'en est pas une). Un segment intérieur s'aligne sur un segment qui touche une boîte, le plus court
/// sur le plus long entre deux intérieurs ; seuls les deux segments de bout ne font qu'une droite sur la ligne du
/// départ. Rien ne laisse une sortie ou une entrée de moins de 16 px ni un segment à rebours. Sans la boîte
/// d'arrivée, le glissement n'a pas lieu.
fn fusionner(points: Vec<Point>, depart: BoutBoite, arrivee: BoutBoite) -> Vec<Point> {
    let mut p = points;
    for _ in 0..p.len() {
        match retirer_une_marche(&p, depart, arrivee) {
            Some(suite) => p = suite,
            None => break,
        }
    }
    p
}

/// La fusion des marches sans glissement des bouts : le tracé d'un détour du routage (REQ-245) garde ses deux bouts
/// sur leurs connecteurs. `points` : les deux bouts et les points de passage.
pub(crate) fn fusionner_marches(points: Vec<Point>) -> Vec<Point> {
    fusionner(points, None, None)
}

fn points_coudes(a: Point, b: Point, n1: Point, n2: Point) -> Vec<Point> {
    let m = SORTIE_MIN;
    let horiz1 = n1.0 != 0.0;
    let produit = n1.0 * n2.0 + n1.1 * n2.1;
    let ecart = (b.0 - a.0) * n1.0 + (b.1 - a.1) * n1.1;
    let p1 = (a.0 + n1.0 * m, a.1 + n1.1 * m);
    let p2 = (b.0 + n2.0 * m, b.1 + n2.1 * m);
    if produit == -1.0 {
        if ecart >= 2.0 * m {
            let (mx, my) = ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0);
            return if horiz1 {
                vec![a, (mx, a.1), (mx, b.1), b]
            } else {
                vec![a, (a.0, my), (b.0, my), b]
            };
        }
        let (mx, my) = ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0);
        return if horiz1 {
            vec![a, p1, (p1.0, my), (p2.0, my), p2, b]
        } else {
            vec![a, p1, (mx, p1.1), (mx, p2.1), p2, b]
        };
    }
    if produit == 1.0 {
        return if horiz1 {
            let x = if n1.0 > 0.0 {
                a.0.max(b.0) + m
            } else {
                a.0.min(b.0) - m
            };
            vec![a, (x, a.1), (x, b.1), b]
        } else {
            let y = if n1.1 > 0.0 {
                a.1.max(b.1) + m
            } else {
                a.1.min(b.1) - m
            };
            vec![a, (a.0, y), (b.0, y), b]
        };
    }
    let coin = if horiz1 { (b.0, a.1) } else { (a.0, b.1) };
    let sortie_ok = (coin.0 - a.0) * n1.0 + (coin.1 - a.1) * n1.1 >= m;
    let entree_ok = (b.0 - coin.0) * -n2.0 + (b.1 - coin.1) * -n2.1 >= m;
    if sortie_ok && entree_ok {
        return vec![a, coin, b];
    }
    let milieu = if horiz1 { (p1.0, p2.1) } else { (p2.0, p1.1) };
    vec![a, p1, milieu, p2, b]
}

/// Les points de passage `points` d'un lien (REQ-132, DEC-148).
fn passages_json(lien: &Value) -> Vec<Point> {
    lien.get("points")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|p| Some((p.get(0)?.as_f64()?, p.get(1)?.as_f64()?)))
        .collect()
}

/// Tracé complet du lien `lien` à 100 % : la polyligne (droit, coudé), ou la courbe de Bézier échantillonnée en
/// 200 segments (201 points), les coordonnées arrondies à 0,01 comme le dessin. Vide si une boîte manque.
/// `boites` et `liens` sont les objets JSON validés par `jdiag.rs` (valeurs par défaut non écrites).
pub fn trace(boites: &[Value], liens: &[Value], lien: &Value) -> Vec<(f64, f64)> {
    let cherche = |cle: &str| {
        let id = lien.get(cle)?;
        boites
            .iter()
            .find(|b| b.get("id") == Some(id))
            .and_then(boite)
    };
    let (Some(de), Some(vers)) = (cherche("from"), cherche("to")) else {
        return Vec::new();
    };
    let route = lien
        .get("route")
        .and_then(Value::as_str)
        .unwrap_or("direct");
    let cote = |c: &str| {
        lien.get(c)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
    };
    let (from_side, to_side) = (cote("fromSide"), cote("toSide"));
    let ecart = |c: &str| lien.get(c).and_then(Value::as_f64).unwrap_or(0.0);
    let (ecart_de, ecart_vers) = (ecart("fromOffset"), ecart("toOffset"));
    let sans_cote = matches!(
        (from_side, to_side),
        (Some("center"), Some("center")) | (None, _) | (_, None)
    );
    type Bout = (Point, Option<&'static str>);
    let nom = |s: &str| COTES.iter().copied().find(|c| *c == s).unwrap_or("left");
    let (depart, arrivee): (Bout, Bout) = if sans_cote && route == "direct" {
        let inverse = liens
            .iter()
            .any(|l| l.get("from") == lien.get("to") && l.get("to") == lien.get("from"));
        let (d, a) = extremites_fleche(&de, &vers, if inverse { 4.0 } else { 0.0 });
        ((d, None), (a, None))
    } else if sans_cote {
        let (cd, cv) = cotes_proches(&de, &vers);
        (
            (connecteur(&de, cd), Some(cd)),
            (connecteur(&vers, cv), Some(cv)),
        )
    } else {
        let (fs, ts) = (from_side.unwrap_or("left"), to_side.unwrap_or("left"));
        if fs == "center" || ts == "center" {
            let centre_de = fs == "center";
            let (fixe, boite_c, cote_fixe, ecart_fixe) = if centre_de {
                (&vers, &de, nom(ts), ecart_vers)
            } else {
                (&de, &vers, nom(fs), ecart_de)
            };
            let point_fixe = point_attache(fixe, cote_fixe, ecart_fixe);
            let bout: Bout = if route == "direct" {
                let (cx, cy) = centre(boite_c);
                (
                    sortie(boite_c, cx, cy, point_fixe.0 - cx, point_fixe.1 - cy),
                    None,
                )
            } else {
                let proche = connecteur_proche(boite_c, point_fixe);
                (connecteur(boite_c, proche), Some(proche))
            };
            let autre: Bout = (point_fixe, Some(cote_fixe));
            if centre_de {
                (bout, autre)
            } else {
                (autre, bout)
            }
        } else {
            (
                (point_attache(&de, nom(fs), ecart_de), Some(nom(fs))),
                (point_attache(&vers, nom(ts), ecart_vers), Some(nom(ts))),
            )
        }
    };
    let (a, b) = (depart.0, arrivee.0);
    let sens = if b.0 < a.0 { -1.0 } else { 1.0 };
    let n1 = depart.1.map_or((sens, 0.0), normale);
    let n2 = arrivee.1.map_or((-sens, 0.0), normale);
    let rond = |p: Point| (arrondi(p.0), arrondi(p.1));
    if route == "curved" {
        let k = COURBE_MIN.max((b.0 - a.0).hypot(b.1 - a.1) / 2.0);
        let (mut c1, mut c2) = (
            (a.0 + n1.0 * k, a.1 + n1.1 * k),
            (b.0 + n2.0 * k, b.1 + n2.1 * k),
        );
        let quatre = |c: Option<&str>| matches!(c, Some("top" | "right" | "bottom" | "left"));
        if let (true, [m]) = (
            quatre(from_side) && quatre(to_side),
            passages_json(lien).as_slice(),
        ) {
            // Décaler c1 et c2 de (m - B(0,5)) / 0,75 amène le milieu de la courbe en m.
            let dx = (m.0 - (a.0 + 3.0 * c1.0 + 3.0 * c2.0 + b.0) / 8.0) / 0.75;
            let dy = (m.1 - (a.1 + 3.0 * c1.1 + 3.0 * c2.1 + b.1) / 8.0) / 0.75;
            (c1, c2) = ((c1.0 + dx, c1.1 + dy), (c2.0 + dx, c2.1 + dy));
        }
        let (p0, p1, p2, p3) = (rond(a), rond(c1), rond(c2), rond(b));
        return (0..=200)
            .map(|i| {
                let u = i as f64 / 200.0;
                let k = 1.0 - u;
                let (w0, w1, w2, w3) = (k * k * k, 3.0 * k * k * u, 3.0 * k * u * u, u * u * u);
                (
                    w0 * p0.0 + w1 * p1.0 + w2 * p2.0 + w3 * p3.0,
                    w0 * p0.1 + w1 * p1.1 + w2 * p2.1 + w3 * p3.1,
                )
            })
            .collect();
    }
    let passages = passages_json(lien);
    let quatre = |c: Option<&str>| matches!(c, Some("top" | "right" | "bottom" | "left"));
    let points =
        if route == "orthogonal" && quatre(from_side) && quatre(to_side) && !passages.is_empty() {
            std::iter::once(a).chain(passages).chain([b]).collect()
        } else if route == "orthogonal" {
            fusionner(
                simplifier(points_coudes(a, b, n1, n2)),
                depart.1.map(|c| (&de, c)),
                // Une arrivée écartée du milieu reste au point choisi : elle ne glisse pas (DEC-185).
                arrivee.1.filter(|_| ecart_vers == 0.0).map(|c| (&vers, c)),
            )
        } else {
            vec![a, b]
        };
    points.into_iter().map(rond).collect()
}

/// Point à mi-longueur d'une polyligne, comme `milieuTrace`.
pub fn milieu(points: &[(f64, f64)]) -> (f64, f64) {
    if points.len() < 2 {
        return points.first().copied().unwrap_or((0.0, 0.0));
    }
    let longueurs: Vec<f64> = points
        .windows(2)
        .map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1))
        .collect();
    let mut reste = longueurs.iter().sum::<f64>() / 2.0;
    for (i, l) in longueurs.iter().enumerate() {
        if reste <= *l || i == longueurs.len() - 1 {
            let k = if *l == 0.0 { 0.0 } else { reste / l };
            return (
                points[i].0 + (points[i + 1].0 - points[i].0) * k,
                points[i].1 + (points[i + 1].1 - points[i].1) * k,
            );
        }
        reste -= l;
    }
    points[0]
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn proche(a: (f64, f64), b: (f64, f64), nom: &str) {
        assert!(
            (a.0 - b.0).abs() <= 0.01 && (a.1 - b.1).abs() <= 0.01,
            "{nom} : {a:?} au lieu de {b:?}"
        );
    }

    fn paire(v: &Value) -> (f64, f64) {
        (v[0].as_f64().unwrap(), v[1].as_f64().unwrap())
    }

    #[test]
    fn req149_ac5_lien_droit_vers_un_symbole_comme_un_rectangle() {
        let fin = json!({"id": "b2", "x": 0, "y": 0, "width": 100, "height": 100, "text": ""});
        let mut nuage = fin.clone();
        nuage["id"] = json!("b1");
        nuage["x"] = json!(300);
        nuage["shape"] = json!("cloud");
        let mut rect = nuage.clone();
        rect.as_object_mut().unwrap().remove("shape");
        let lien = json!({"id": "l1", "from": "b2", "to": "b1"});
        let avec = trace(&[fin.clone(), nuage], std::slice::from_ref(&lien), &lien);
        let sans = trace(&[fin, rect], std::slice::from_ref(&lien), &lien);
        assert_eq!(avec.len(), 2);
        assert_eq!(avec, sans);
        proche(avec[1], (300.0, 50.0), "bord gauche de la boîte");
    }

    #[test]
    fn req156_ac5_lien_vers_un_point_ou_une_barre() {
        let fin = json!({"id": "b2", "x": 0, "y": 0, "width": 100, "height": 100, "text": ""});
        let point = json!({"id": "b1", "x": 300, "y": 30, "width": 40, "height": 40, "text": "", "shape": "dot"});
        let lien = json!({"id": "l1", "from": "b2", "to": "b1"});
        let t = trace(&[fin.clone(), point], std::slice::from_ref(&lien), &lien);
        // Centres (50, 50) et (320, 50) : le rayon horizontal touche le cercle en x = 300.
        assert_eq!(t.len(), 2);
        assert!((t[1].0 - 300.0).abs() <= 1.0 && (t[1].1 - 50.0).abs() <= 1.0);
        // En diagonale, le bord est celui du cercle, non celui du carré.
        let diag = json!({"id": "b1", "x": 300, "y": 230, "width": 40, "height": 40, "text": "", "shape": "dot"});
        let t = trace(&[fin.clone(), diag], std::slice::from_ref(&lien), &lien);
        let (cx, cy) = (320.0, 250.0);
        let r = (t[1].0 - cx).hypot(t[1].1 - cy);
        assert!((r - 20.0).abs() <= 1.0, "rayon {r}");
        // Une barre : le rectangle.
        let barre = json!({"id": "b1", "x": 300, "y": 230, "width": 120, "height": 8, "text": "", "shape": "bar"});
        let t = trace(&[fin.clone(), barre], std::slice::from_ref(&lien), &lien);
        assert!((t[1].1 - 230.0).abs() <= 1.0, "{t:?}");
        // fromSide right d'un point : milieu du côté droit.
        let point = json!({"id": "b2", "x": 0, "y": 0, "width": 16, "height": 16, "text": "", "shape": "dot"});
        let cible =
            json!({"id": "b1", "x": 300, "y": -42, "width": 100, "height": 100, "text": ""});
        let lien =
            json!({"id": "l1", "from": "b2", "to": "b1", "fromSide": "right", "toSide": "left"});
        let t = trace(&[point, cible], std::slice::from_ref(&lien), &lien);
        proche(t[0], (16.0, 8.0), "milieu du côté droit");
    }

    /// Les cas communs de `jdiag_traces.json` dont le nom contient `nom`.
    fn cas_communs(nom: &str) -> Vec<Value> {
        let mut cas: Vec<Value> = serde_json::from_str(include_str!("jdiag_traces.json")).unwrap();
        cas.retain(|c| c["nom"].as_str().unwrap().contains(nom));
        cas
    }

    /// Un cas commun : le tracé est celui que le cas donne (ses points, ou les bouts de sa courbe). Rend ce tracé.
    fn meme_trace(c: &Value) -> Vec<Point> {
        let nom = c["nom"].as_str().unwrap();
        let liens = c["links"].as_array().unwrap();
        let lien = liens.iter().find(|l| l["id"] == c["lien"]).unwrap();
        let t = trace(c["boxes"].as_array().unwrap(), liens, lien);
        if let Some(attendu) = c.get("points") {
            let attendu = attendu.as_array().unwrap();
            assert_eq!(t.len(), attendu.len(), "{nom}");
            for (p, q) in t.iter().zip(attendu) {
                proche(*p, paire(q), nom);
            }
        } else {
            assert_eq!(t.len(), 201, "{nom}");
            proche(t[0], paire(&c["courbe"][0]), nom);
            proche(t[200], paire(&c["courbe"][3]), nom);
        }
        t
    }

    #[test]
    fn req148_ac2_ac3_cas_communs_avec_le_javascript() {
        let cas = cas_communs("");
        assert!(cas.len() >= 20);
        for c in &cas {
            let nom = c["nom"].as_str().unwrap();
            let t = meme_trace(c);
            if c.get("points").is_none() {
                // Le milieu du paramètre d'une courbe, d'après ses quatre points.
                let [p0, p1, p2, p3] = [0, 1, 2, 3].map(|i| paire(&c["courbe"][i]));
                proche(
                    t[100],
                    (
                        (p0.0 + 3.0 * p1.0 + 3.0 * p2.0 + p3.0) / 8.0,
                        (p0.1 + 3.0 * p1.1 + 3.0 * p2.1 + p3.1) / 8.0,
                    ),
                    nom,
                );
            }
            proche(milieu(&t), paire(&c["milieu"]), nom);
        }
    }

    fn lien_coude(b: Value, extra: Value) -> (Vec<Value>, Value) {
        let a = json!({"id": "a", "x": 0, "y": 0, "width": 160, "height": 80, "text": ""});
        let mut b = b;
        b["id"] = json!("b");
        b["width"] = b.get("width").cloned().unwrap_or(json!(160));
        b["height"] = b.get("height").cloned().unwrap_or(json!(80));
        let mut lien = json!({"id": "l1", "from": "a", "to": "b", "fromSide": "right", "toSide": "left", "route": "orthogonal"});
        for (k, v) in extra.as_object().into_iter().flatten() {
            lien[k] = v.clone();
        }
        (vec![a, b], lien)
    }

    fn trace_coude(b: Value, extra: Value) -> Vec<Point> {
        let (boites, lien) = lien_coude(b, extra);
        trace(&boites, std::slice::from_ref(&lien), &lien)
    }

    #[test]
    fn req244_ac4_courbe_a_un_point_passe_par_ce_point_a_mi_parametre() {
        let (boites, mut lien) = lien_coude(
            json!({"x": 400, "y": 300}),
            json!({"route": "curved", "fromSide": "bottom", "toSide": "bottom"}),
        );
        let sans = trace(&boites, std::slice::from_ref(&lien), &lien);
        lien["points"] = json!([[240, 500]]);
        let t = trace(&boites, std::slice::from_ref(&lien), &lien);
        assert_eq!(t.len(), 201);
        proche(t[100], (240.0, 500.0), "milieu du paramètre");
        assert_ne!(t[100], sans[100]);
        // Deux points, ou un côté au centre : ignorés.
        lien["points"] = json!([[240, 500], [1, 2]]);
        assert_eq!(trace(&boites, std::slice::from_ref(&lien), &lien), sans);
        lien["points"] = json!([[240, 500]]);
        lien["toSide"] = json!("center");
        let centre = trace(&boites, std::slice::from_ref(&lien), &lien);
        lien["points"] = json!([]);
        assert_eq!(centre, trace(&boites, std::slice::from_ref(&lien), &lien));
    }

    #[test]
    fn req245_ac1_boites_presque_alignees_une_seule_droite_sinon_la_marche_reste() {
        let t = trace_coude(json!({"x": 400, "y": 6}), json!({}));
        assert_eq!(t, [(160.0, 40.0), (400.0, 40.0)]);
        let t = trace_coude(json!({"x": 400, "y": 30}), json!({}));
        assert_eq!(
            t,
            [(160.0, 40.0), (280.0, 40.0), (280.0, 70.0), (400.0, 70.0)]
        );
    }

    #[test]
    fn req245_ac2_cote_court_garde_la_marche_et_le_cercle_est_touche_a_1_px() {
        let t = trace_coude(json!({"x": 400, "y": 38, "height": 24}), json!({}));
        assert_eq!(
            t,
            [(160.0, 40.0), (280.0, 40.0), (280.0, 50.0), (400.0, 50.0)]
        );
        let t = trace_coude(json!({"x": 400, "y": 6, "shape": "ellipse"}), json!({}));
        assert_eq!(t.len(), 2, "{t:?}");
        assert_eq!((t[0], t[1].1), ((160.0, 40.0), 40.0));
        let ecart = ((t[1].0 - 480.0) / 80.0).powi(2) + ((t[1].1 - 46.0) / 40.0).powi(2);
        assert!((ecart - 1.0).abs() < 0.02, "{t:?}");
    }

    #[test]
    fn req245_ac3_les_cas_communs_de_la_fusion_sont_dans_jdiag_traces_json() {
        let fusion = cas_communs("REQ-245");
        assert_eq!(fusion.len(), 4);
        for c in &fusion {
            meme_trace(c);
        }
    }

    #[test]
    fn req245_ac4_fusion_pure_segments_interieurs_demi_tour_et_refus() {
        let f = |p: &[Point]| fusionner_marches(p.to_vec());
        // Un segment intérieur s'aligne sur le segment de bout.
        assert_eq!(
            f(&[
                (0.0, 0.0),
                (0.0, 50.0),
                (10.0, 50.0),
                (10.0, 100.0),
                (60.0, 100.0),
                (60.0, 140.0)
            ]),
            [(0.0, 0.0), (0.0, 100.0), (60.0, 100.0), (60.0, 140.0)]
        );
        // Entre deux intérieurs, le plus court s'aligne sur le plus long.
        assert_eq!(
            f(&[
                (0.0, 0.0),
                (0.0, 40.0),
                (60.0, 40.0),
                (60.0, 50.0),
                (200.0, 50.0),
                (200.0, 300.0)
            ]),
            [(0.0, 0.0), (0.0, 50.0), (200.0, 50.0), (200.0, 300.0)]
        );
        // Un demi-tour n'est pas une marche.
        let demi_tour = [
            (0.0, 0.0),
            (40.0, 0.0),
            (40.0, 10.0),
            (20.0, 10.0),
            (20.0, 60.0),
            (0.0, 60.0),
        ];
        assert_eq!(f(&demi_tour), demi_tour);
        // Une sortie de moins de 16 px : pas de fusion.
        let court = [
            (0.0, 0.0),
            (16.0, 0.0),
            (16.0, 50.0),
            (6.0, 50.0),
            (6.0, 90.0),
            (30.0, 90.0),
        ];
        assert_eq!(f(&court), court);
    }

    #[test]
    fn req245_ac5_lien_a_points_dessine_tel_quel_marche_comprise() {
        let t = trace_coude(
            json!({"x": 400, "y": 6}),
            json!({"points": [[280, 40], [280, 46]]}),
        );
        assert_eq!(
            t,
            [(160.0, 40.0), (280.0, 40.0), (280.0, 46.0), (400.0, 46.0)]
        );
    }

    #[test]
    fn req135_ac11_bout_ecarte_du_milieu_cas_communs_avec_le_javascript() {
        let ecartes = cas_communs("REQ-135");
        assert_eq!(ecartes.len(), 14);
        for c in &ecartes {
            meme_trace(c);
        }
    }

    #[test]
    fn req148_ac2_boite_absente_donne_un_trace_vide() {
        let boites = [json!({"id": "a", "x": 0, "y": 0, "width": 10, "height": 10})];
        let lien = json!({"id": "l", "from": "a", "to": "z"});
        assert!(trace(&boites, std::slice::from_ref(&lien), &lien).is_empty());
    }

    #[test]
    fn req135_ac9_lien_a_points_en_segments_droits_du_haut_au_haut() {
        let boites = [
            json!({"id": "b1", "x": 0, "y": 0, "width": 160, "height": 80, "text": ""}),
            json!({"id": "b2", "x": 480, "y": 0, "width": 160, "height": 80, "text": ""}),
        ];
        let mut lien = json!({"id": "l1", "from": "b1", "to": "b2", "fromSide": "top", "toSide": "top", "route": "orthogonal", "points": [[80, -56], [560, -56]]});
        let t = trace(&boites, std::slice::from_ref(&lien), &lien);
        assert_eq!(
            t,
            [(80.0, 0.0), (80.0, -56.0), (560.0, -56.0), (560.0, 0.0)]
        );
        proche(milieu(&t), (320.0, -56.0), "milieu");
        // Un lien droit ignore les points.
        lien["route"] = json!("direct");
        let t = trace(&boites, std::slice::from_ref(&lien), &lien);
        assert_eq!(t.len(), 2);
    }
}
