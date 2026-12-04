//! Routage des liens d'un whiteboard sans bouger les boîtes (REQ-242, DEC-145) : pour chaque lien, les côtés
//! et le tracé (« Droit » ou « Coudé ») qui donnent le moins de défauts, jugés avec le même tracé et les mêmes
//! mesures que les avertissements de REQ-148 (`jdiag_trace.rs`, `jdiag_controle.rs`).

use super::jdiag::{self, COTES};
use super::jdiag_controle::{
    lien_longe_boite, lien_trop_pres_boite, liens_proches, rect, relation, Point, Rect, Relation,
    MARGE_BOITE,
};
use super::jdiag_trace::trace;
use serde_json::{json, Value};

const PASSES: usize = 10;

/// Un choix pour un lien : tracé coudé ou droit, côtés des deux bouts (ensemble) ou aucun.
#[derive(Clone, Copy, PartialEq)]
struct Choix {
    coude: bool,
    cotes: Option<(&'static str, &'static str)>,
}

/// Traits superposés, liens trop près, croisements, longueur : le plus petit gagne, dans cet ordre.
pub(crate) type Cout = (usize, usize, usize, f64);

fn meilleur(a: Cout, b: Cout) -> bool {
    (a.0, a.1, a.2) < (b.0, b.1, b.2) || ((a.0, a.1, a.2) == (b.0, b.1, b.2) && a.3 < b.3 - 1e-6)
}

fn cote(lien: &Value, cle: &str) -> Option<&'static str> {
    let c = lien.get(cle)?.as_str()?;
    COTES.into_iter().find(|n| *n == c)
}

/// Le choix du fichier ; un lien courbe part comme droit, un seul côté donné compte pour aucun.
fn depart(lien: &Value) -> Choix {
    Choix {
        coude: lien.get("route").and_then(Value::as_str) == Some("orthogonal"),
        cotes: cote(lien, "fromSide").zip(cote(lien, "toSide")),
    }
}

fn appliquer(lien: &mut Value, c: Choix) {
    let Some(o) = lien.as_object_mut() else {
        return;
    };
    for cle in ["fromSide", "toSide", "route"] {
        o.remove(cle);
    }
    if let Some((de, vers)) = c.cotes {
        o.insert("fromSide".into(), json!(de));
        o.insert("toSide".into(), json!(vers));
    }
    if c.coude {
        o.insert("route".into(), json!("orthogonal"));
    }
}

fn candidats() -> Vec<Choix> {
    // Sans côté, seul le choix du départ (un lien qui avait des côtés les garde : AC-242-1).
    let mut v = Vec::new();
    for coude in [false, true] {
        for de in COTES {
            for vers in COTES {
                v.push(Choix {
                    coude,
                    cotes: Some((de, vers)),
                });
            }
        }
    }
    v
}

/// Rectangle englobant (x min, y min, x max, y max) élargi de `MARGE_BOITE`.
fn englobant(t: &[Point]) -> Rect {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for p in t {
        x0 = x0.min(p.0);
        y0 = y0.min(p.1);
        x1 = x1.max(p.0);
        y1 = y1.max(p.1);
    }
    (
        x0 - MARGE_BOITE,
        y0 - MARGE_BOITE,
        x1 + MARGE_BOITE,
        y1 + MARGE_BOITE,
    )
}

fn se_touchent(a: Rect, b: Rect) -> bool {
    a.0 <= b.2 && b.0 <= a.2 && a.1 <= b.3 && b.1 <= a.3
}

/// Un autre lien : si le tracé mesuré vient avant lui dans la liste, son tracé, son rectangle englobant.
pub(crate) type Autre<'a> = (bool, &'a [Point], Rect);

/// Coût du tracé `t` (lien de `de` vers `vers`) avec les boîtes, puis les autres liens. Mesure commune au
/// calcul et aux tests. Avec une `borne`, rend `None` dès que le coût partiel ne peut plus la battre (les
/// comptes ne font que croître) ; sans borne, rend toujours `Some`.
pub(crate) fn mesurer<'a>(
    t: &[Point],
    rects: &[Rect],
    de: usize,
    vers: usize,
    autres: impl Iterator<Item = Autre<'a>>,
    borne: Option<Cout>,
) -> Option<Cout> {
    let eng = englobant(t);
    let longueur = t
        .windows(2)
        .map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1))
        .sum();
    let mut cout: Cout = (0, 0, 0, longueur);
    let arret = |c: Cout| borne.is_some_and(|b| !meilleur(c, b));
    if arret(cout) {
        return None;
    }
    for (i, b) in rects.iter().enumerate() {
        if !se_touchent(eng, (b.0, b.1, b.0 + b.2, b.1 + b.3)) {
            continue;
        }
        cout.0 += usize::from(lien_longe_boite(t, rects, de, vers, i));
        cout.1 += usize::from(lien_trop_pres_boite(t, rects, de, vers, i));
        if arret(cout) {
            return None;
        }
    }
    for (avant, autre, eng_autre) in autres {
        if autre.len() < 2 || !se_touchent(eng, eng_autre) {
            continue;
        }
        let (s, p, c) = if avant {
            defauts_paire(t, autre)
        } else {
            defauts_paire(autre, t)
        };
        cout = (cout.0 + s, cout.1 + p, cout.2 + c, cout.3);
        if arret(cout) {
            return None;
        }
    }
    Some(cout)
}

/// Défauts de deux tracés (`a` avant `b` dans la liste) : (traits superposés, liens trop près, croisements).
pub(crate) fn defauts_paire(a: &[Point], b: &[Point]) -> (usize, usize, usize) {
    match relation(a, b) {
        Some(Relation::Superpose(_)) => (1, 0, 0),
        Some(Relation::Croise) => (0, usize::from(liens_proches(a, b)), 1),
        None => (0, usize::from(liens_proches(a, b)), 0),
    }
}

struct Calcul {
    rects: Vec<Rect>,
    traces: Vec<Vec<Point>>,
    englobants: Vec<Rect>,
}

impl Calcul {
    /// Le coût du lien `k` s'il prenait le tracé `t`, les autres liens fixes ; `None` s'il ne peut pas battre
    /// `borne` (le meilleur coût déjà trouvé pour ce lien, `None` pour le tracé courant).
    fn cout(
        &self,
        k: usize,
        t: &[Point],
        de: usize,
        vers: usize,
        borne: Option<Cout>,
    ) -> Option<Cout> {
        let autres = self
            .traces
            .iter()
            .zip(&self.englobants)
            .enumerate()
            .filter(|(j, _)| *j != k)
            .map(|(j, (autre, eng))| (k < j, autre.as_slice(), *eng));
        mesurer(t, &self.rects, de, vers, autres, borne)
    }
}

/// Route les liens du whiteboard (valide, tel que lu par `jdiag.rs`) : seuls `fromSide`, `toSide` et `route`
/// changent. Rend le whiteboard et le nombre de liens routés.
pub fn router(whiteboard: &Value) -> (Value, usize) {
    let vide = Vec::new();
    let boites = whiteboard["boxes"].as_array().unwrap_or(&vide);
    let mut liens = whiteboard["links"].as_array().unwrap_or(&vide).clone();
    let mut resultat = whiteboard.clone();
    if liens.is_empty() {
        return (resultat, 0);
    }
    let index = |l: &Value, cle: &str| boites.iter().position(|b| b.get("id") == l.get(cle));
    let mut actuel: Vec<Choix> = liens.iter().map(depart).collect();
    for (l, c) in liens.iter_mut().zip(&actuel) {
        appliquer(l, *c);
    }
    // `trace` ne regarde les autres liens que pour un lien inverse : on ne lui donne que celui-là.
    let inverses: Vec<Vec<Value>> = liens
        .iter()
        .map(|l| {
            liens
                .iter()
                .find(|m| m.get("from") == l.get("to") && m.get("to") == l.get("from"))
                .map(|m| json!({"from": m["from"], "to": m["to"]}))
                .into_iter()
                .collect()
        })
        .collect();
    let bouts: Vec<Option<(usize, usize)>> = liens
        .iter()
        .map(|l| index(l, "from").zip(index(l, "to")))
        .collect();
    let traces: Vec<Vec<Point>> = liens
        .iter()
        .zip(&inverses)
        .map(|(l, inv)| trace(boites, inv, l))
        .collect();
    let mut calcul = Calcul {
        rects: boites.iter().map(rect).collect(),
        englobants: traces.iter().map(|t| englobant(t)).collect(),
        traces,
    };
    let tous = candidats();
    for _ in 0..PASSES {
        let mut change = false;
        for k in 0..liens.len() {
            let Some((de, vers)) = bouts[k] else {
                continue;
            };
            let courant = calcul.traces[k].clone();
            let mut meilleur_cout = calcul.cout(k, &courant, de, vers, None).unwrap();
            let mut retenu = (actuel[k], courant);
            for c in tous.iter().filter(|c| **c != actuel[k]) {
                appliquer(&mut liens[k], *c);
                let t = trace(boites, &inverses[k], &liens[k]);
                if t.len() < 2 {
                    continue;
                }
                let Some(cout) = calcul.cout(k, &t, de, vers, Some(meilleur_cout)) else {
                    continue;
                };
                if meilleur(cout, meilleur_cout) {
                    meilleur_cout = cout;
                    retenu = (*c, t);
                }
            }
            appliquer(&mut liens[k], retenu.0);
            if retenu.0 != actuel[k] {
                actuel[k] = retenu.0;
                calcul.englobants[k] = englobant(&retenu.1);
                calcul.traces[k] = retenu.1;
                change = true;
            }
        }
        if !change {
            break;
        }
    }
    let n = liens.len();
    resultat["links"] = Value::Array(liens);
    (resultat, n)
}

/// Texte d'un fichier `.jdiag` → le whiteboard valide, tel que `jdiag.rs` le lit.
pub fn lire_whiteboard(texte: &str) -> Result<Value, String> {
    let relu = jdiag::relire(texte)?;
    serde_json::from_str(&relu).map_err(|_| "The file is not valid JSON.".to_string())
}

/// Texte d'un fichier `.jdiag` → le texte routé, tel que Yaide l'écrit, et le nombre de liens routés.
/// Le refus est celui de la lecture du whiteboard.
pub fn router_texte(texte: &str) -> Result<(String, usize), String> {
    let (route, n) = router(&lire_whiteboard(texte)?);
    jdiag::en_texte(&route).map(|(t, _)| (t, n))
}

#[cfg(test)]
pub(crate) mod tests {
    #![allow(non_snake_case)]
    use super::*;
    use crate::agent::jdiag_controle::avertissements;
    use std::time::Instant;

    pub(crate) fn b(id: &str, x: i64, y: i64, w: i64, h: i64) -> Value {
        json!({"id": id, "x": x, "y": y, "width": w, "height": h, "text": ""})
    }

    fn l(id: &str, de: &str, vers: &str, extra: Value) -> Value {
        let mut v = json!({"id": id, "from": de, "to": vers});
        for (k, x) in extra.as_object().unwrap() {
            v[k] = x.clone();
        }
        v
    }

    /// Le whiteboard tel que `jdiag.rs` le lit (valeurs par défaut absentes).
    pub(crate) fn wb(boites: Vec<Value>, liens: Vec<Value>, extra: Value) -> Value {
        let mut v = json!({"version": 1, "boxes": boites, "links": liens});
        for (k, x) in extra.as_object().unwrap() {
            v[k] = x.clone();
        }
        let (t, _) = jdiag::en_texte(&v).unwrap();
        serde_json::from_str(&t).unwrap()
    }

    fn lien_a_defaut(avert: &[String], mot: &str) -> bool {
        avert.iter().any(|m| m.contains(mot))
    }

    /// Traits superposés, liens trop près, croisements : les mesures de `Calcul::cout` sur tous les liens.
    pub(crate) fn defauts(w: &Value) -> (usize, usize, usize) {
        let boites = w["boxes"].as_array().unwrap();
        let liens = w["links"].as_array().unwrap();
        let rects: Vec<Rect> = boites.iter().map(rect).collect();
        let traces: Vec<Vec<Point>> = liens.iter().map(|l| trace(boites, liens, l)).collect();
        let (mut sup, mut pres, mut cro) = (0, 0, 0);
        for (k, l) in liens.iter().enumerate() {
            let pos = |c: &str| boites.iter().position(|b| b["id"] == l[c]).unwrap();
            let suivants =
                (k + 1..liens.len()).map(|j| (true, traces[j].as_slice(), englobant(&traces[j])));
            let (s, p, c, _) =
                mesurer(&traces[k], &rects, pos("from"), pos("to"), suivants, None).unwrap();
            sup += s;
            pres += p;
            cro += c;
        }
        (sup, pres, cro)
    }

    fn routes_et_cotes_ok(w: &Value) {
        for l in w["links"].as_array().unwrap() {
            assert!(l["fromSide"].is_string() && l["toSide"].is_string(), "{l}");
            let r = l.get("route").and_then(Value::as_str);
            assert!(r.is_none() || r == Some("orthogonal"), "{l}");
        }
    }

    #[test]
    fn REQ242_AC1_liens_superposes_routes_sans_toucher_aux_boites() {
        let cotes = json!({"route": "orthogonal", "fromSide": "bottom", "toSide": "top"});
        let boites = vec![
            b("b1", 200, 0, 160, 80),
            b("b2", 0, 200, 160, 80),
            b("b3", 400, 200, 160, 80),
        ];
        let mut l1 = l("l1", "b1", "b2", cotes.clone());
        l1["color"] = json!("red");
        l1["text"] = json!("oui");
        let w = wb(boites, vec![l1, l("l2", "b1", "b3", cotes)], json!({}));
        assert!(lien_a_defaut(&avertissements(&w), "overlap on"));
        let (r, n) = router(&w);
        assert_eq!(n, 2);
        let a = avertissements(&r);
        assert!(
            !lien_a_defaut(&a, "overlap on") && !lien_a_defaut(&a, "cross"),
            "{a:?}"
        );
        assert_eq!(r["boxes"], w["boxes"]);
        routes_et_cotes_ok(&r);
        assert_eq!(r["links"][0]["color"], "red");
        assert_eq!(r["links"][0]["text"], "oui");
    }

    #[test]
    fn REQ242_AC2_lien_qui_passe_sur_une_boite_est_contourne() {
        let boites = vec![
            b("b1", 40, 80, 160, 80),
            b("b2", 500, 80, 160, 80),
            b("b3", 260, 90, 80, 40),
        ];
        let w = wb(boites, vec![l("l1", "b1", "b2", json!({}))], json!({}));
        assert!(lien_a_defaut(&avertissements(&w), "passes over box"));
        let (r, _) = router(&w);
        assert!(
            !lien_a_defaut(&avertissements(&r), "passes over box"),
            "{r}"
        );
        assert_eq!(r["boxes"], w["boxes"]);
    }

    #[test]
    fn REQ242_AC3_quatre_liens_du_centre_sans_defaut() {
        let boites = vec![
            b("b1", 300, 300, 160, 80),
            b("b2", 300, 100, 160, 80),
            b("b3", 300, 500, 160, 80),
            b("b4", 40, 300, 160, 80),
            b("b5", 560, 300, 160, 80),
        ];
        let cotes = json!({"route": "orthogonal", "fromSide": "right", "toSide": "left"});
        let liens = (2..=5)
            .map(|i| {
                l(
                    &format!("l{}", i - 1),
                    "b1",
                    &format!("b{i}"),
                    cotes.clone(),
                )
            })
            .collect();
        let w = wb(boites, liens, json!({}));
        assert_ne!(defauts(&w), (0, 0, 0));
        let (r, _) = router(&w);
        assert_eq!(defauts(&r), (0, 0, 0), "{r}");
        assert!(avertissements(&r).is_empty());
    }

    #[test]
    fn REQ242_AC4_fleche_modele_courbe_vide_et_idempotence() {
        let boites = vec![b("b1", 0, 0, 160, 80), b("b2", 400, 0, 160, 80)];
        let extra = json!({"model": "deux boîtes", "arrows": [
            {"id": "a1", "x1": 10, "y1": 300, "x2": 200, "y2": 320}]});
        let w = wb(
            boites.clone(),
            vec![l("l1", "b1", "b2", json!({"route": "curved"}))],
            extra,
        );
        assert_eq!(w["links"][0]["route"], "curved");
        let (r, _) = router(&w);
        assert_eq!(r["arrows"], w["arrows"]);
        assert_eq!(r["model"], w["model"]);
        let route = r["links"][0].get("route").and_then(Value::as_str);
        assert!(route.is_none() || route == Some("orthogonal"));
        // Sans lien : le texte ne change pas.
        let sans = jdiag::en_texte(&wb(boites, vec![], json!({}))).unwrap().0;
        assert_eq!(router_texte(&sans).unwrap(), (sans.clone(), 0));
        // Déjà routé : rien ne change.
        let un = router_texte(&jdiag::en_texte(&w).unwrap().0).unwrap().0;
        assert_eq!(router_texte(&un).unwrap(), (un.clone(), 1));
        assert_eq!(
            router_texte("not json").unwrap_err(),
            "The file is not valid JSON."
        );
    }

    /// Chaque tracé commence sur le contour de sa boîte de départ et finit sur celui de sa boîte d'arrivée.
    pub(crate) fn bouts_sur_contour(w: &Value) {
        let boites = w["boxes"].as_array().unwrap();
        let liens = w["links"].as_array().unwrap();
        let sur = |p: Point, r: Rect| {
            let (dx, dy) = (
                (p.0 - r.0).min(r.0 + r.2 - p.0),
                (p.1 - r.1).min(r.1 + r.3 - p.1),
            );
            let dedans = p.0 >= r.0 - 0.5
                && p.0 <= r.0 + r.2 + 0.5
                && p.1 >= r.1 - 0.5
                && p.1 <= r.1 + r.3 + 0.5;
            dedans && (dx.abs() < 0.5 || dy.abs() < 0.5)
        };
        for l in liens {
            let t = trace(boites, liens, l);
            let boite = |c: &str| rect(boites.iter().find(|b| b["id"] == l[c]).unwrap());
            assert!(sur(t[0], boite("from")), "{l} {t:?}");
            assert!(sur(*t.last().unwrap(), boite("to")), "{l} {t:?}");
        }
    }

    #[test]
    fn REQ242_AC12_liens_aeres_sans_trait_superpose_ni_lien_trop_pres() {
        let boites = vec![
            b("A", 0, 0, 160, 80),
            b("B", 240, 0, 160, 80),
            b("C", 480, 0, 160, 80),
        ];
        let w = wb(
            boites.clone(),
            vec![
                l(
                    "l1",
                    "A",
                    "C",
                    json!({"fromSide": "bottom", "toSide": "bottom"}),
                ),
                l("l2", "A", "B", json!({"fromSide": "top", "toSide": "top"})),
                l(
                    "l3",
                    "B",
                    "C",
                    json!({"fromSide": "top", "toSide": "center"}),
                ),
            ],
            json!({}),
        );
        let d = defauts(&w);
        assert!(d.0 > 0 && d.1 > 0, "{d:?}");
        let (r, _) = router(&w);
        let d = defauts(&r);
        assert_eq!((d.0, d.1), (0, 0), "{r}");
        assert_eq!(r["boxes"], w["boxes"]);
        bouts_sur_contour(&r);
        // Deux liens coudés parallèles à 8 px.
        let w = wb(
            vec![
                b("A", 0, 0, 160, 80),
                b("B", 400, 0, 160, 80),
                b("C", 0, 120, 160, 80),
                b("D", 400, 120, 160, 80),
            ],
            vec![
                l(
                    "l1",
                    "A",
                    "B",
                    json!({"route": "orthogonal", "fromSide": "bottom", "toSide": "bottom"}),
                ),
                l(
                    "l2",
                    "C",
                    "D",
                    json!({"route": "orthogonal", "fromSide": "top", "toSide": "top"}),
                ),
            ],
            json!({}),
        );
        assert!(defauts(&w).1 > 0);
        let (r, _) = router(&w);
        assert_eq!(defauts(&r).1, 0, "{r}");
        bouts_sur_contour(&r);
        // Mesure : à 16 px tout juste de « B », le lien coudé de A à C n'est pas trop près.
        let w = wb(
            boites,
            vec![l(
                "l1",
                "A",
                "C",
                json!({"route": "orthogonal", "fromSide": "bottom", "toSide": "bottom"}),
            )],
            json!({}),
        );
        assert_eq!(defauts(&w), (0, 0, 0));
    }

    pub(crate) struct Alea(pub(crate) u64);
    impl Alea {
        pub(crate) fn suivant(&mut self, n: u64) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0 % n
        }
    }

    /// `nb` boîtes sur une grille (jamais de chevauchement), `nl` liens droits ou coudés, côtés au hasard.
    fn aleatoire(a: &mut Alea, nb: usize, nl: usize) -> Value {
        let colonnes = (nb as f64).sqrt().ceil() as u64;
        let boites: Vec<Value> = (0..nb as u64)
            .map(|i| {
                let (x, y) = (
                    i % colonnes * 240 + a.suivant(60),
                    i / colonnes * 160 + a.suivant(60),
                );
                b(&format!("b{}", i + 1), x as i64, y as i64, 160, 80)
            })
            .collect();
        let liens = (0..nl)
            .map(|i| {
                let de = a.suivant(nb as u64);
                let vers = (de + 1 + a.suivant(nb as u64 - 1)) % nb as u64;
                let mut extra = json!({});
                if a.suivant(2) == 0 {
                    extra["route"] = json!("orthogonal");
                }
                if a.suivant(3) > 0 {
                    extra["fromSide"] = json!(COTES[a.suivant(5) as usize]);
                    extra["toSide"] = json!(COTES[a.suivant(5) as usize]);
                }
                l(
                    &format!("l{}", i + 1),
                    &format!("b{}", de + 1),
                    &format!("b{}", vers + 1),
                    extra,
                )
            })
            .collect();
        wb(boites, liens, json!({}))
    }

    #[test]
    fn REQ242_AC5_jamais_pire_que_le_depart_et_100_boites_en_moins_de_2_s() {
        let mut a = Alea(0x2545F4914F6CDD1D);
        for _ in 0..50 {
            let nb = 5 + a.suivant(26) as usize;
            let nl = 5 + a.suivant(36) as usize;
            let w = aleatoire(&mut a, nb, nl);
            let (r, n) = router(&w);
            assert_eq!(n, nl);
            assert!(
                defauts(&r) <= defauts(&w),
                "{:?} > {:?}",
                defauts(&r),
                defauts(&w)
            );
            assert_eq!(r["boxes"], w["boxes"]);
        }
        let grand = aleatoire(&mut a, 100, 150);
        let debut = Instant::now();
        let (r, _) = router(&grand);
        let duree = debut.elapsed();
        assert!(duree.as_secs_f64() < 2.0, "{duree:?}");
        assert!(defauts(&r) <= defauts(&grand));
    }
}
