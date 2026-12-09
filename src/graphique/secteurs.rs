//! Dessin SVG de `pie` et `donut` (REQ-270, DEC-165) : une série, pourcentage sur chaque part.

use super::svg::{texte, Zone, PALETTE};
use super::Donnees;
use super::Type;
use std::f64::consts::PI;

/// Noms de la légende : les catégories (« Part n » sans catégorie).
pub(super) fn noms_des_parts(d: &Donnees) -> Vec<String> {
    let n = d.series[0].valeurs.len();
    (0..n)
        .map(|i| match d.categories.get(i) {
            Some(c) => c.clone(),
            None => format!("Part {}", i + 1),
        })
        .collect()
}

fn point(cx: f64, cy: f64, r: f64, a: f64) -> (f64, f64) {
    (cx + r * a.sin(), cy - r * a.cos())
}

pub(super) fn dessiner(out: &mut String, d: &Donnees, z: &Zone) {
    let valeurs: Vec<f64> = d.series[0]
        .valeurs
        .iter()
        .map(|v| v.unwrap_or(0.0).max(0.0))
        .collect();
    let total: f64 = valeurs.iter().sum();
    if total <= 0.0 {
        return;
    }
    let (cx, cy) = ((z.x0 + z.x1) / 2.0, (z.y0 + z.y1) / 2.0);
    let r = ((z.x1 - z.x0).min(z.y1 - z.y0) / 2.0 - 30.0).max(10.0);
    let trou = if d.type_ == Type::Donut {
        r * 0.55
    } else {
        0.0
    };
    let mut debut = 0.0;
    for (i, v) in valeurs.iter().enumerate() {
        if *v <= 0.0 {
            continue;
        }
        let part = v / total;
        // Un cercle plein ne se trace pas en un seul arc : on s'arrête un peu avant.
        let fin = debut + part.min(0.9999) * 2.0 * PI;
        let grand = if fin - debut > PI { 1 } else { 0 };
        let (x0, y0) = point(cx, cy, r, debut);
        let (x1, y1) = point(cx, cy, r, fin);
        let mut dd = format!("M{x0:.1} {y0:.1} A{r:.1} {r:.1} 0 {grand} 1 {x1:.1} {y1:.1}");
        if trou > 0.0 {
            let (x2, y2) = point(cx, cy, trou, fin);
            let (x3, y3) = point(cx, cy, trou, debut);
            dd.push_str(&format!(
                " L{x2:.1} {y2:.1} A{trou:.1} {trou:.1} 0 {grand} 0 {x3:.1} {y3:.1} Z"
            ));
        } else {
            dd.push_str(&format!(" L{cx:.1} {cy:.1} Z"));
        }
        out.push_str(&format!(
            "<path class=\"part\" d=\"{dd}\" fill=\"{}\" stroke=\"#ffffff\" stroke-width=\"1\" data-valeur=\"{}\"/>",
            PALETTE[i % PALETTE.len()],
            super::axes::nombre_court(*v)
        ));
        let milieu = (debut + fin) / 2.0;
        let (tx, ty) = point(cx, cy, r + 8.0, milieu);
        let ancre = if milieu.sin() >= 0.0 { "start" } else { "end" };
        let ty = ty - 8.0 * milieu.cos() + 4.0;
        texte(
            out,
            tx,
            ty,
            ancre,
            12,
            "pourcentage",
            &format!("{:.0} %", part * 100.0),
        );
        debut = fin;
    }
}
