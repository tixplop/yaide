//! Dessin SVG des graphiques à axes (REQ-270, DEC-165) : 800 × 500, fond blanc.
//! Les secteurs (`pie`, `donut`) sont dans `secteurs.rs`.

use super::axes::{nombre_court, Axe};
use super::{Donnees, SerieDonnees, Type};

const LARGEUR: f64 = 800.0;
const HAUTEUR: f64 = 500.0;
pub const PALETTE: [&str; 10] = [
    "#4e79a7", "#f28e2b", "#e15759", "#76b7b2", "#59a14f", "#edc948", "#b07aa1", "#ff9da7",
    "#9c755f", "#bab0ac",
];
const POLICE: &str = "Noto Sans SC, sans-serif";

pub(super) struct Zone {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

pub(super) fn echapper(t: &str) -> String {
    t.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub(super) fn texte(
    out: &mut String,
    x: f64,
    y: f64,
    ancre: &str,
    taille: u32,
    classe: &str,
    contenu: &str,
) {
    out.push_str(&format!(
        "<text class=\"{classe}\" x=\"{x:.1}\" y=\"{y:.1}\" text-anchor=\"{ancre}\" font-size=\"{taille}\" fill=\"#222222\">{}</text>",
        echapper(contenu)
    ));
}

fn ligne(out: &mut String, x0: f64, y0: f64, x1: f64, y1: f64, couleur: &str) {
    out.push_str(&format!(
        "<line x1=\"{x0:.1}\" y1=\"{y0:.1}\" x2=\"{x1:.1}\" y2=\"{y1:.1}\" stroke=\"{couleur}\" stroke-width=\"1\"/>"
    ));
}

fn rectangle(out: &mut String, x: f64, y: f64, l: f64, h: f64, couleur: &str, valeur: f64) {
    out.push_str(&format!(
        "<rect class=\"barre\" x=\"{x:.1}\" y=\"{y:.1}\" width=\"{l:.1}\" height=\"{h:.1}\" fill=\"{couleur}\" data-valeur=\"{}\"/>",
        nombre_court(valeur)
    ));
}

/// Morceaux continus d'une série : une valeur absente coupe la courbe.
fn morceaux(points: &[Option<(f64, f64)>]) -> Vec<Vec<(f64, f64)>> {
    let mut res: Vec<Vec<(f64, f64)>> = Vec::new();
    let mut courant = Vec::new();
    for p in points {
        match p {
            Some(p) => courant.push(*p),
            None if !courant.is_empty() => res.push(std::mem::take(&mut courant)),
            None => {}
        }
    }
    if !courant.is_empty() {
        res.push(courant);
    }
    res
}

fn plage(valeurs: impl Iterator<Item = f64>) -> (f64, f64) {
    valeurs.fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), v| {
        (a.min(v), b.max(v))
    })
}

/// Sturges : ⌈log₂ n⌉ + 1 classes.
fn classes_sturges(n: usize) -> usize {
    if n <= 1 {
        1
    } else {
        (n as f64).log2().ceil() as usize + 1
    }
}

fn graduations_valeurs(out: &mut String, axe: &Axe, z: &Zone, horizontal: bool) {
    for g in axe.graduations() {
        let e = axe.etiquette(g);
        if horizontal {
            let x = axe.position(g, z.x0, z.x1);
            ligne(out, x, z.y0, x, z.y1, "#e3e3e3");
            texte(out, x, z.y1 + 18.0, "middle", 12, "graduation", &e);
        } else {
            let y = axe.position(g, z.y1, z.y0);
            ligne(out, z.x0, y, z.x1, y, "#e3e3e3");
            texte(out, z.x0 - 8.0, y + 4.0, "end", 12, "graduation", &e);
        }
    }
}

/// Étiquettes de catégories réparties en `n` bandes égales (en colonnes ou en lignes).
fn etiquettes_categories(out: &mut String, d: &Donnees, n: usize, z: &Zone, vertical: bool) {
    let longueur = if vertical { z.y1 - z.y0 } else { z.x1 - z.x0 };
    let saut = ((n as f64 * if vertical { 20.0 } else { 60.0 } / longueur).ceil() as usize).max(1);
    for i in (0..n).step_by(saut) {
        let nom = match d.categories.get(i) {
            Some(c) => c.clone(),
            None => (i + 1).to_string(),
        };
        let c = (i as f64 + 0.5) / n as f64;
        if vertical {
            texte(
                out,
                z.x0 - 8.0,
                z.y0 + c * longueur + 4.0,
                "end",
                12,
                "graduation",
                &nom,
            );
        } else {
            texte(
                out,
                z.x0 + c * longueur,
                z.y1 + 18.0,
                "middle",
                12,
                "graduation",
                &nom,
            );
        }
    }
}

fn cadre(out: &mut String, z: &Zone) {
    ligne(out, z.x0, z.y1, z.x1, z.y1, "#666666");
    ligne(out, z.x0, z.y0, z.x0, z.y1, "#666666");
}

/// Légende : une pastille et un nom par entrée, couleurs de la palette dans l'ordre.
pub(super) fn legende<S: AsRef<str>>(out: &mut String, noms: &[S], z: &Zone) {
    out.push_str("<g class=\"legende\">");
    for (i, nom) in noms.iter().enumerate() {
        let y = z.y0 + 6.0 + i as f64 * 22.0;
        let x = z.x1 + 24.0;
        out.push_str(&format!(
            "<rect class=\"pastille\" x=\"{x:.1}\" y=\"{y:.1}\" width=\"12\" height=\"12\" fill=\"{}\"/>",
            PALETTE[i % PALETTE.len()]
        ));
        texte(
            out,
            x + 18.0,
            y + 11.0,
            "start",
            12,
            "legende-texte",
            nom.as_ref(),
        );
    }
    out.push_str("</g>");
}

/// Dessine le graphique.
pub fn dessiner(d: &Donnees) -> String {
    let z = Zone {
        x0: 75.0,
        y0: if d.titre.is_some() { 55.0 } else { 25.0 },
        x1: LARGEUR - if d.legende { 170.0 } else { 30.0 },
        y1: HAUTEUR - if d.x_label.is_some() { 60.0 } else { 40.0 },
    };
    let mut out = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"800\" height=\"500\" viewBox=\"0 0 800 500\" font-family=\"{POLICE}\">\
<rect width=\"800\" height=\"500\" fill=\"#ffffff\"/>"
    );
    if let Some(t) = &d.titre {
        texte(&mut out, LARGEUR / 2.0, 32.0, "middle", 20, "titre", t);
    }
    if let Some(l) = &d.x_label {
        texte(
            &mut out,
            (z.x0 + z.x1) / 2.0,
            HAUTEUR - 16.0,
            "middle",
            14,
            "libelle-x",
            l,
        );
    }
    if let Some(l) = &d.y_label {
        let y = (z.y0 + z.y1) / 2.0;
        out.push_str(&format!("<g transform=\"rotate(-90 20 {y:.1})\">"));
        texte(&mut out, 20.0, y, "middle", 14, "libelle-y", l);
        out.push_str("</g>");
    }
    match d.type_ {
        Type::Line | Type::Scatter | Type::Area => nuage(&mut out, d, &z),
        Type::Bar | Type::StackedBar | Type::Barh => barres(&mut out, d, &z),
        Type::Histogram => histogramme(&mut out, d, &z),
        Type::Pie | Type::Donut => super::secteurs::dessiner(&mut out, d, &z),
    }
    if d.legende {
        if matches!(d.type_, Type::Pie | Type::Donut) {
            legende(&mut out, &super::secteurs::noms_des_parts(d), &z);
        } else {
            let noms: Vec<&str> = d.series.iter().map(|s| s.nom.as_str()).collect();
            legende(&mut out, &noms, &z);
        }
    }
    out.push_str("</svg>");
    out
}

fn nombre_de_points(d: &Donnees) -> usize {
    let plus_longue = d.series.iter().map(|s| s.valeurs.len()).max().unwrap_or(0);
    d.categories.len().max(plus_longue).max(1)
}

/// `line`, `scatter` et `area`.
fn nuage(out: &mut String, d: &Donnees, z: &Zone) {
    let n = nombre_de_points(d);
    let (mut ymin, mut ymax) = plage(
        d.series
            .iter()
            .flat_map(|s| s.valeurs.iter().flatten().copied()),
    );
    if d.type_ == Type::Area {
        ymin = ymin.min(0.0);
        ymax = ymax.max(0.0);
    }
    let ay = Axe::nouveau(ymin, ymax, 6);
    // Abscisses de la série si elle en a (fonction), sinon celles du graphique.
    let abscisse = |s: &SerieDonnees, i: usize| -> f64 {
        match s.abscisses.as_ref().or(d.abscisses.as_ref()) {
            Some(a) => a.get(i).copied().unwrap_or(i as f64 + 1.0),
            None => i as f64,
        }
    };
    let numerique = d.abscisses.is_some() || d.series.iter().any(|s| s.abscisses.is_some());
    let ax = numerique.then(|| {
        let (a, b) = plage(d.series.iter().flat_map(|s| {
            let abscisse = &abscisse;
            (0..s
                .valeurs
                .len()
                .max(d.abscisses.as_ref().map_or(0, Vec::len))
                .max(1))
                .map(move |i| abscisse(s, i))
        }));
        Axe::nouveau(a, b, 8)
    });
    let px = |s: &SerieDonnees, i: usize| match &ax {
        Some(ax) => ax.position(abscisse(s, i), z.x0, z.x1),
        None => z.x0 + (i as f64 + 0.5) / n as f64 * (z.x1 - z.x0),
    };
    graduations_valeurs(out, &ay, z, false);
    match &ax {
        Some(ax) => {
            for g in ax.graduations() {
                let x = ax.position(g, z.x0, z.x1);
                ligne(out, x, z.y1, x, z.y1 + 4.0, "#666666");
                texte(
                    out,
                    x,
                    z.y1 + 18.0,
                    "middle",
                    12,
                    "graduation",
                    &ax.etiquette(g),
                );
            }
        }
        None => etiquettes_categories(out, d, n, z, false),
    }
    cadre(out, z);
    let base = ay.position(ay.min.max(0.0).min(ay.max), z.y1, z.y0);
    for (k, s) in d.series.iter().enumerate() {
        let c = PALETTE[k % PALETTE.len()];
        let pts: Vec<Option<(f64, f64)>> = s
            .valeurs
            .iter()
            .enumerate()
            .map(|(i, v)| v.map(|v| (px(s, i), ay.position(v, z.y1, z.y0))))
            .collect();
        if d.type_ != Type::Scatter {
            for m in morceaux(&pts) {
                let chemin: Vec<String> = m
                    .iter()
                    .enumerate()
                    .map(|(j, (x, y))| format!("{}{x:.1} {y:.1}", if j == 0 { "M" } else { "L" }))
                    .collect();
                let mut dd = chemin.join(" ");
                if d.type_ == Type::Area {
                    dd.push_str(&format!(
                        " L{:.1} {base:.1} L{:.1} {base:.1} Z",
                        m[m.len() - 1].0,
                        m[0].0
                    ));
                    out.push_str(&format!(
                        "<path class=\"aire\" d=\"{dd}\" fill=\"{c}\" fill-opacity=\"0.4\" stroke=\"{c}\" stroke-width=\"2\"/>"
                    ));
                } else {
                    out.push_str(&format!(
                        "<path class=\"courbe\" d=\"{dd}\" fill=\"none\" stroke=\"{c}\" stroke-width=\"2\"/>"
                    ));
                }
            }
        }
        if d.type_ != Type::Area {
            let r = if d.type_ == Type::Scatter { 4.0 } else { 3.0 };
            for (x, y) in pts.iter().flatten() {
                out.push_str(&format!(
                    "<circle class=\"point\" cx=\"{x:.1}\" cy=\"{y:.1}\" r=\"{r}\" fill=\"{c}\"/>"
                ));
            }
        }
    }
}

/// `bar`, `stacked_bar` et `barh` : une bande par catégorie.
fn barres(out: &mut String, d: &Donnees, z: &Zone) {
    let n = nombre_de_points(d);
    let empile = d.type_ == Type::StackedBar;
    let horizontal = d.type_ == Type::Barh;
    let m = d.series.len();
    // Bornes de l'axe des valeurs : les barres partent de zéro.
    let (mut vmin, mut vmax) = (0.0f64, 0.0f64);
    for i in 0..n {
        let (mut pos, mut neg) = (0.0, 0.0);
        for s in &d.series {
            let v = s.valeurs.get(i).copied().flatten().unwrap_or(0.0);
            if empile {
                if v >= 0.0 {
                    pos += v
                } else {
                    neg += v
                }
            } else {
                vmin = vmin.min(v);
                vmax = vmax.max(v);
            }
        }
        vmin = vmin.min(neg);
        vmax = vmax.max(pos);
    }
    let av = Axe::nouveau(vmin, vmax, 6);
    graduations_valeurs(out, &av, z, horizontal);
    etiquettes_categories(out, d, n, z, horizontal);
    cadre(out, z);
    let (debut, fin) = if horizontal {
        (z.x0, z.x1)
    } else {
        (z.y1, z.y0)
    };
    let longueur_bande = if horizontal { z.y1 - z.y0 } else { z.x1 - z.x0 } / n as f64;
    let epaisseur = longueur_bande * 0.8 / if empile { 1.0 } else { m as f64 };
    for i in 0..n {
        let (mut pos, mut neg) = (0.0, 0.0);
        for (k, s) in d.series.iter().enumerate() {
            let Some(v) = s.valeurs.get(i).copied().flatten() else {
                continue;
            };
            let (a, b) = if empile {
                let base = if v >= 0.0 { &mut pos } else { &mut neg };
                let r = (*base, *base + v);
                *base += v;
                r
            } else {
                (0.0, v)
            };
            let (pa, pb) = (av.position(a, debut, fin), av.position(b, debut, fin));
            let bande0 = if horizontal { z.y0 } else { z.x0 } + i as f64 * longueur_bande;
            let decalage =
                bande0 + longueur_bande * 0.1 + if empile { 0.0 } else { k as f64 * epaisseur };
            let c = PALETTE[k % PALETTE.len()];
            let (lo, hi) = (pa.min(pb), pa.max(pb));
            if horizontal {
                rectangle(out, lo, decalage, hi - lo, epaisseur, c, v);
            } else {
                rectangle(out, decalage, lo, epaisseur, hi - lo, c, v);
            }
        }
    }
}

/// `histogram` : classes de même largeur (Sturges), séries côte à côte.
fn histogramme(out: &mut String, d: &Donnees, z: &Zone) {
    let valides: Vec<Vec<f64>> = d
        .series
        .iter()
        .map(|s| s.valeurs.iter().flatten().copied().collect())
        .collect();
    let (mut lo, mut hi) = plage(valides.iter().flatten().copied());
    if !lo.is_finite() {
        (lo, hi) = (0.0, 1.0);
    } else if lo == hi {
        (lo, hi) = (lo - 0.5, hi + 0.5);
    }
    let k = classes_sturges(valides.iter().map(Vec::len).max().unwrap_or(0));
    let largeur = (hi - lo) / k as f64;
    let comptes: Vec<Vec<usize>> = valides
        .iter()
        .map(|vs| {
            let mut c = vec![0; k];
            for v in vs {
                c[(((v - lo) / largeur) as usize).min(k - 1)] += 1;
            }
            c
        })
        .collect();
    let max = comptes.iter().flatten().copied().max().unwrap_or(0);
    let ay = Axe::nouveau(0.0, max as f64, 6);
    graduations_valeurs(out, &ay, z, false);
    let ax = Axe {
        min: lo,
        max: hi,
        pas: largeur,
    };
    let saut = (k * 55 / (z.x1 - z.x0) as usize) + 1;
    for j in (0..=k).step_by(saut) {
        let x = z.x0 + j as f64 / k as f64 * (z.x1 - z.x0);
        ligne(out, x, z.y1, x, z.y1 + 4.0, "#666666");
        texte(
            out,
            x,
            z.y1 + 18.0,
            "middle",
            12,
            "graduation",
            &nombre_court(ax.min + j as f64 * largeur),
        );
    }
    cadre(out, z);
    let bande = (z.x1 - z.x0) / k as f64;
    let m = d.series.len();
    let epaisseur = bande * 0.9 / m as f64;
    for (s, cs) in comptes.iter().enumerate() {
        for (j, c) in cs.iter().enumerate() {
            let y = ay.position(*c as f64, z.y1, z.y0);
            let x = z.x0 + j as f64 * bande + bande * 0.05 + s as f64 * epaisseur;
            rectangle(
                out,
                x,
                y,
                epaisseur,
                z.y1 - y,
                PALETTE[s % PALETTE.len()],
                *c as f64,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graphique::{resoudre, Parametres};
    use serde_json::{json, Value};
    use std::path::Path;

    fn svg(p: Value) -> String {
        let p: Parametres = serde_json::from_value(p).unwrap();
        dessiner(&resoudre(Path::new("."), &p).unwrap())
    }

    fn base(type_: &str) -> Value {
        json!({
            "type": type_,
            "categories": ["jan", "fév", "mar"],
            "series": [
                {"name": "Ventes", "values": [10, 20, 15]},
                {"name": "Coûts", "values": [8, 12, 9]}
            ]
        })
    }

    /// Valeurs de l'attribut `attr` de chaque balise qui commence par `debut`.
    fn attrs(s: &str, debut: &str, attr: &str) -> Vec<String> {
        let cle = format!(" {attr}=\"");
        s.split(debut)
            .skip(1)
            .filter_map(|b| {
                let b = &b[..b.find('>')?];
                let i = b.find(&cle)? + cle.len();
                Some(b[i..i + b[i..].find('"')?].to_string())
            })
            .collect()
    }

    #[test]
    fn req271_ac3_chaque_serie_a_ses_abscisses() {
        let s = svg(json!({"type": "line", "legend": false, "series": [
            {"function": "x", "from": 0, "to": 10},
            {"function": "x", "from": 100, "to": 110}
        ]}));
        let cx = nombres(&s, "<circle class=\"point\"", "cx");
        assert_eq!(cx.len(), 400);
        assert!(
            cx[199] < 100.0 + 75.0 && cx[0] < cx[199],
            "première série à gauche"
        );
        assert!(
            cx[200] > cx[199] && cx[200] > 600.0,
            "seconde série à droite"
        );
    }

    fn nombres(s: &str, debut: &str, attr: &str) -> Vec<f64> {
        attrs(s, debut, attr)
            .iter()
            .map(|v| v.parse().unwrap())
            .collect()
    }

    #[test]
    fn req270_ac1_deux_trace_categories_et_legende_dans_l_ordre() {
        let s = svg(base("line"));
        assert!(s.starts_with("<svg") && s.ends_with("</svg>"));
        assert!(s.contains("width=\"800\" height=\"500\""));
        let traces = attrs(&s, "<path class=\"courbe\"", "stroke");
        assert_eq!(traces.len(), 2);
        assert_ne!(traces[0], traces[1]);
        for c in ["jan", "fév", "mar"] {
            assert!(s.contains(&format!(">{c}</text>")), "{c}");
        }
        let (v, c) = (s.find(">Ventes<").unwrap(), s.find(">Coûts<").unwrap());
        assert!(s.find("class=\"legende\"").unwrap() < v && v < c);
        let pastilles = attrs(&s, "<rect class=\"pastille\"", "fill");
        assert_eq!(pastilles, traces);
        let s = svg(json!({"type": "line", "legend": false, "series": base("line")["series"]}));
        assert!(!s.contains("Ventes") && !s.contains("Coûts"));
        assert!(!s.contains("legende"));
    }

    #[test]
    fn req270_ac1_titre_libelles_et_texte_echappe() {
        let mut p = base("bar");
        p["title"] = json!("Bilan <A&B>");
        p["x_label"] = json!("Mois");
        p["y_label"] = json!("Euros");
        let s = svg(p);
        assert!(s.contains(">Bilan &lt;A&amp;B&gt;<"));
        assert!(s.contains(">Mois<") && s.contains(">Euros<"));
    }

    #[test]
    fn req270_ac3_histogramme_16_valeurs_5_classes() {
        let vals: Vec<i32> = (1..=16).collect();
        let s = svg(json!({"type": "histogram", "series": [{"values": vals}]}));
        let l = nombres(&s, "<rect class=\"barre\"", "width");
        let x = nombres(&s, "<rect class=\"barre\"", "x");
        let h = nombres(&s, "<rect class=\"barre\"", "data-valeur");
        assert_eq!(l.len(), 5);
        assert!(l.iter().all(|w| (w - l[0]).abs() < 0.11));
        assert!(x.windows(2).all(|w| w[1] > w[0]));
        assert_eq!(h.iter().sum::<f64>(), 16.0);
        // les hauteurs en pixels suivent les comptes
        let hp = nombres(&s, "<rect class=\"barre\"", "height");
        let unite = hp[0] / h[0];
        assert!(hp.iter().zip(&h).all(|(p, c)| (p - c * unite).abs() < 0.2));
    }

    #[test]
    fn req270_ac3_histogramme_deux_series_cote_a_cote() {
        let s = svg(
            json!({"type": "histogram", "series": [{"values": [1, 2, 3, 4]}, {"values": [2, 3, 4, 9]}]}),
        );
        let x = nombres(&s, "<rect class=\"barre\"", "x");
        assert_eq!(x.len(), 2 * 3);
        assert_eq!(
            attrs(&s, "<rect class=\"barre\"", "fill")
                .iter()
                .filter(|c| *c == PALETTE[1])
                .count(),
            3
        );
    }

    #[test]
    fn req270_ac3_valeur_absente_coupe_la_courbe() {
        let s = svg(json!({"type": "line", "series": [{"values": [1, 2, "x", 4, 5]}]}));
        assert_eq!(attrs(&s, "<path class=\"courbe\"", "d").len(), 2);
        assert_eq!(attrs(&s, "<circle class=\"point\"", "cx").len(), 4);
        let s = svg(json!({"type": "line", "series": [{"values": [1, 2, 3]}]}));
        assert_eq!(attrs(&s, "<path class=\"courbe\"", "d").len(), 1);
        let s = svg(json!({"type": "area", "series": [{"values": [1, null, 3, 4]}]}));
        assert_eq!(attrs(&s, "<path class=\"aire\"", "d").len(), 2);
    }

    #[test]
    fn req270_ac3_categories_numeriques_a_l_echelle() {
        for t in ["line", "scatter"] {
            let s = svg(
                json!({"type": t, "categories": [1, 2, 10], "series": [{"values": [5, 6, 7]}]}),
            );
            let cx = nombres(&s, "<circle class=\"point\"", "cx");
            assert_eq!(cx.len(), 3);
            let (d12, d210) = (cx[1] - cx[0], cx[2] - cx[1]);
            assert!((d210 - 8.0 * d12).abs() <= 1.0, "{t}: {d12} {d210}");
        }
        // non numériques : intervalles égaux
        let s = svg(
            json!({"type": "line", "categories": ["a", "b", "c"], "series": [{"values": [5, 6, 7]}]}),
        );
        let cx = nombres(&s, "<circle class=\"point\"", "cx");
        assert!(((cx[2] - cx[1]) - (cx[1] - cx[0])).abs() <= 0.2);
    }

    #[test]
    fn barres_rectangles_empiles_et_horizontaux() {
        let s = svg(base("bar"));
        assert_eq!(attrs(&s, "<rect class=\"barre\"", "x").len(), 6);
        let s = svg(base("barh"));
        let l = nombres(&s, "<rect class=\"barre\"", "width");
        let h = nombres(&s, "<rect class=\"barre\"", "height");
        assert_eq!(l.len(), 6);
        assert!(l.iter().zip(&h).all(|(l, h)| l > h));
        let s = svg(base("stacked_bar"));
        let y = nombres(&s, "<rect class=\"barre\"", "y");
        let h = nombres(&s, "<rect class=\"barre\"", "height");
        assert_eq!(y.len(), 6);
        // « Coûts » (indices 1, 3, 5) est posé sur « Ventes » (0, 2, 4)
        for i in 0..3 {
            let (v, c) = (2 * i, 2 * i + 1);
            assert!((y[c] + h[c] - y[v]).abs() < 0.2, "{i}");
        }
    }

    #[test]
    fn les_sept_types_a_axes() {
        for t in [
            "line",
            "scatter",
            "area",
            "bar",
            "barh",
            "stacked_bar",
            "histogram",
        ] {
            let s = svg(base(t));
            assert!(s.contains("fill=\"#ffffff\""), "{t}");
        }
    }

    #[test]
    fn req270_ac2_secteurs_trois_parts_et_pourcentages() {
        let mut p = base("pie");
        p["series"] = json!([base("pie")["series"][0].clone()]);
        let s = svg(p);
        assert_eq!(attrs(&s, "<path class=\"part\"", "d").len(), 3);
        let fills = attrs(&s, "<path class=\"part\"", "fill");
        assert_eq!(fills, PALETTE[..3]);
        for t in ["22 %", "44 %", "33 %"] {
            assert!(s.contains(&format!(">{t}</text>")), "{t}");
        }
        // légende : les catégories, pas les séries
        let (a, b, c) = (
            s.find(">jan<").unwrap(),
            s.find(">fév<").unwrap(),
            s.find(">mar<").unwrap(),
        );
        assert!(s.find("class=\"legende\"").unwrap() < a && a < b && b < c);
        assert!(!s.contains("Ventes"));
        assert!(!svg(json!({"type": "pie", "legend": false, "categories": ["a"], "series": [{"values": [1]}]})).contains("legende"));
    }

    #[test]
    fn req270_ac2_anneau_avec_trou_au_centre() {
        let serie = json!([base("donut")["series"][0].clone()]);
        let p = json!({"type": "donut", "categories": ["a", "b", "c"], "series": serie});
        let s = svg(p);
        let d = attrs(&s, "<path class=\"part\"", "d");
        assert_eq!(d.len(), 3);
        // deux arcs de rayons différents par part, et aucun segment vers le centre
        for dd in &d {
            let rayons: Vec<&str> = dd
                .split('A')
                .skip(1)
                .map(|a| a.split(' ').next().unwrap())
                .collect();
            assert_eq!(rayons.len(), 2, "{dd}");
            assert!(rayons[1].parse::<f64>().unwrap() < rayons[0].parse::<f64>().unwrap());
        }
        let pie = svg(json!({"type": "pie", "series": serie}));
        assert!(attrs(&pie, "<path class=\"part\"", "d")
            .iter()
            .all(|dd| dd.matches('A').count() == 1));
        assert!(!s.contains(">Part 1<") && s.contains(">a<"));
    }

    #[test]
    fn secteurs_cas_limites() {
        // une seule part : 100 %, cercle plein ; valeur absente ou nulle : pas de part
        let s = svg(json!({"type": "pie", "series": [{"values": [5]}]}));
        assert_eq!(attrs(&s, "<path class=\"part\"", "d").len(), 1);
        assert!(s.contains(">100 %<") && s.contains(">Part 1<"));
        let s = svg(json!({"type": "donut", "series": [{"values": [1, "x", 0, 3]}]}));
        assert_eq!(attrs(&s, "<path class=\"part\"", "d").len(), 2);
        let s = svg(json!({"type": "pie", "series": [{"values": [0, 0]}]}));
        assert!(s.ends_with("</svg>") && !s.contains("class=\"part\""));
    }

    #[test]
    fn cas_limites_sans_valeur() {
        for t in ["line", "bar", "histogram", "stacked_bar", "area"] {
            let s = svg(json!({"type": t, "series": [{"values": []}, {"values": [null, "x"]}]}));
            assert!(s.ends_with("</svg>"), "{t}");
        }
    }
}
