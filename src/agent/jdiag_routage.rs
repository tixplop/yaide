//! Routage des liens d'un whiteboard sans bouger les boîtes (REQ-242, DEC-145) : pour chaque lien, les côtés
//! et le tracé (« Droit », « Coudé » ou « Courbe », gardé sauf défaut, DEC-158) qui donnent le moins de défauts, jugés avec le même tracé et les mêmes
//! mesures que les avertissements de REQ-148 (`jdiag_trace.rs`, `jdiag_controle.rs`).

use super::jdiag::{self, COTES};
use super::jdiag_controle::{
    defauts_paire, lien_longe_boite, lien_sur_boite, lien_trop_pres_boite, rect, Point, Rect,
    MARGE_BOITE,
};
use super::jdiag_detour::Grille;
use super::jdiag_trace::{fusionner_marches, trace};
use serde_json::{json, Value};
use std::collections::HashSet;

const PASSES: usize = 10;

/// Un candidat d'un lien : son choix, son tracé, ses défauts avec les boîtes (sur une boîte, traits superposés,
/// trop près).
#[derive(Clone)]
struct Candidat {
    choix: Choix,
    trace: Vec<Point>,
    boites: (usize, usize, usize),
    eng: Rect,
}

/// Le tracé d'un lien (REQ-135).
#[derive(Clone, Copy, PartialEq)]
enum Trace {
    Droit,
    Coude,
    Courbe,
}

/// Un choix pour un lien : tracé, côtés des deux bouts (ensemble) ou aucun, points (de passage d'un lien coudé,
/// ou point ajusté d'une courbe, aux quatre côtés).
#[derive(Clone, PartialEq)]
struct Choix {
    tracer: Trace,
    cotes: Option<(&'static str, &'static str)>,
    points: Vec<Point>,
}

/// Sur une boîte, traits superposés, trop près d'une boîte, trop près d'un autre lien, tracé changé,
/// croisements, longueur, coudes : le plus petit gagne, dans cet ordre.
pub(crate) type Cout = (usize, usize, usize, usize, usize, usize, f64, usize);

fn meilleur(a: Cout, b: Cout) -> bool {
    let (ca, cb) = (
        (a.0, a.1, a.2, a.3, a.4, a.5),
        (b.0, b.1, b.2, b.3, b.4, b.5),
    );
    ca < cb || (ca == cb && (a.6 < b.6 - 1e-6 || ((a.6 - b.6).abs() <= 1e-6 && a.7 < b.7)))
}

fn cote(lien: &Value, cle: &str) -> Option<&'static str> {
    let c = lien.get(cle)?.as_str()?;
    COTES.into_iter().find(|n| *n == c)
}

/// Le choix du fichier, un seul côté donné compte pour aucun.
fn depart(lien: &Value) -> Choix {
    let tracer = match lien.get("route").and_then(Value::as_str) {
        Some("orthogonal") => Trace::Coude,
        Some("curved") => Trace::Courbe,
        _ => Trace::Droit,
    };
    let cotes = cote(lien, "fromSide").zip(cote(lien, "toSide"));
    let points = lien
        .get("points")
        .and_then(Value::as_array)
        .filter(|_| {
            tracer != Trace::Droit && cotes.is_some_and(|(a, b)| a != "center" && b != "center")
        })
        .into_iter()
        .flatten()
        .filter_map(|p| Some((p.get(0)?.as_f64()?, p.get(1)?.as_f64()?)))
        .collect();
    Choix {
        tracer,
        cotes,
        points,
    }
}

/// Un nombre du fichier : entier quand il l'est.
fn nombre(v: f64) -> Value {
    if v.fract() == 0.0 {
        json!(v as i64)
    } else {
        json!(v)
    }
}

fn appliquer(lien: &mut Value, c: &Choix) {
    let Some(o) = lien.as_object_mut() else {
        return;
    };
    for cle in ["fromSide", "toSide", "route", "points"] {
        o.remove(cle);
    }
    if let Some((de, vers)) = c.cotes {
        o.insert("fromSide".into(), json!(de));
        o.insert("toSide".into(), json!(vers));
    }
    if c.tracer != Trace::Droit {
        let route = if c.tracer == Trace::Coude {
            "orthogonal"
        } else {
            "curved"
        };
        o.insert("route".into(), json!(route));
        if !c.points.is_empty() {
            let paires = c.points.iter().map(|p| json!([nombre(p.0), nombre(p.1)]));
            o.insert("points".into(), Value::Array(paires.collect()));
        }
    }
}

/// Les candidats d'un lien : son tracé d'origine, puis le tracé coudé, avec chacun des côtés.
fn choix_possibles(origine: Trace) -> Vec<Choix> {
    // Sans côté, seul le choix du départ (un lien qui avait des côtés les garde : AC-242-1).
    let mut v = Vec::new();
    let formes = if origine == Trace::Coude {
        vec![Trace::Coude]
    } else {
        vec![origine, Trace::Coude]
    };
    for tracer in formes {
        for de in COTES {
            for vers in COTES {
                v.push(Choix {
                    tracer,
                    cotes: Some((de, vers)),
                    points: Vec::new(),
                });
            }
        }
    }
    v
}

/// Le tracé du lien pour les mesures : une courbe (201 points) n'en garde qu'un sur quatre, ce qui change les mesures
/// de moins d'un demi-pixel et accélère le calcul d'autant.
fn trace_mesure(boites: &[Value], liens: &[Value], lien: &Value) -> Vec<Point> {
    let t = trace(boites, liens, lien);
    if lien.get("route").and_then(Value::as_str) == Some("curved") && t.len() > 10 {
        let dernier = t.len() - 1;
        let mut v: Vec<Point> = t.iter().step_by(4).copied().collect();
        if !dernier.is_multiple_of(4) {
            v.push(t[dernier]);
        }
        return v;
    }
    t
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

/// Sur une boîte, traits superposés, liens trop près : les défauts du tracé `t` avec les boîtes.
fn cout_boites(t: &[Point], rects: &[Rect], de: usize, vers: usize) -> (usize, usize, usize) {
    let eng = englobant(t);
    let mut c = (0, 0, 0);
    for (i, b) in rects.iter().enumerate() {
        if !se_touchent(eng, (b.0, b.1, b.0 + b.2, b.1 + b.3)) {
            continue;
        }
        let (sur, pres) = sur_ou_pres_boite(t, rects, de, vers, i);
        c.0 += usize::from(sur);
        c.1 += usize::from(lien_longe_boite(t, rects, de, vers, i));
        c.2 += usize::from(pres);
    }
    c
}

/// Coût du tracé `t` (lien de `de` vers `vers`) avec les boîtes, puis les autres liens. Mesure commune au
/// calcul et aux tests. Avec une `borne`, rend `None` dès que le coût partiel ne peut plus la battre (les
/// comptes ne font que croître) ; sans borne, rend toujours `Some`. Les défauts avec les boîtes (`boites`)
/// peuvent être donnés s'ils sont déjà connus : les boîtes ne bougent pas pendant le routage.
#[allow(clippy::too_many_arguments)]
pub(crate) fn mesurer<'a>(
    t: &[Point],
    rects: &[Rect],
    de: usize,
    vers: usize,
    boites: Option<(usize, usize, usize)>,
    change: usize,
    autres: impl Iterator<Item = Autre<'a>>,
    borne: Option<Cout>,
) -> Option<Cout> {
    let eng = englobant(t);
    let longueur = t
        .windows(2)
        .map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1))
        .sum();
    let (sur, sup, pres) = boites.unwrap_or_else(|| cout_boites(t, rects, de, vers));
    let mut cout: Cout = (
        sur,
        sup,
        pres,
        0,
        change,
        0,
        longueur,
        t.len().saturating_sub(2),
    );
    let arret = |c: Cout| borne.is_some_and(|b| !meilleur(c, b));
    if arret(cout) {
        return None;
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
        cout = (
            cout.0,
            cout.1 + s,
            cout.2,
            cout.3 + p,
            cout.4,
            cout.5 + c,
            cout.6,
            cout.7,
        );
        if arret(cout) {
            return None;
        }
    }
    Some(cout)
}

/// Le tracé est-il sur la boîte `i` (il y entre ; pour une boîte du lien, entrer dedans suffit), ou seulement
/// trop près d'elle (à moins de 16 px, sans entrer) ? « Sur » exclut « près ».
fn sur_ou_pres_boite(
    t: &[Point],
    rects: &[Rect],
    de: usize,
    vers: usize,
    i: usize,
) -> (bool, bool) {
    if !lien_trop_pres_boite(t, rects, de, vers, i) {
        return (false, false);
    }
    let sur = i == de || i == vers || lien_sur_boite(t, rects, de, vers, i);
    (sur, !sur)
}

/// Les points de passage d'un détour de tracé `t` (de `de` vers `vers`) sans ses marches (REQ-245), s'il en a et si
/// le tracé fusionné ne passe sur aucune boîte et reste à 16 px au moins de celles qu'il ne relie pas.
fn detour_sans_marche(t: &[Point], rects: &[Rect], de: usize, vers: usize) -> Option<Vec<Point>> {
    let fusion = fusionner_marches(t.to_vec());
    if fusion.len() < 3 || fusion.len() >= t.len() {
        return None;
    }
    let (sur, _, pres) = cout_boites(&fusion, rects, de, vers);
    (sur == 0 && pres == 0).then(|| fusion[1..fusion.len() - 1].to_vec())
}

struct Calcul {
    rects: Vec<Rect>,
    traces: Vec<Vec<Point>>,
    englobants: Vec<Rect>,
}

impl Calcul {
    /// Le coût du lien `k` s'il prenait le tracé `t`, les autres liens fixes ; `None` s'il ne peut pas battre
    /// `borne` (le meilleur coût déjà trouvé pour ce lien, `None` pour le tracé courant). `boites` : ses défauts
    /// avec les boîtes s'ils sont déjà connus ; `change` : 1 si le tracé n'est pas celui d'origine du lien.
    #[allow(clippy::too_many_arguments)]
    fn cout(
        &self,
        k: usize,
        t: &[Point],
        de: usize,
        vers: usize,
        borne: Option<Cout>,
        boites: Option<(usize, usize, usize)>,
        change: usize,
    ) -> Option<Cout> {
        let autres = self
            .traces
            .iter()
            .zip(&self.englobants)
            .enumerate()
            .filter(|(j, _)| *j != k)
            .map(|(j, (autre, eng))| (k < j, autre.as_slice(), *eng));
        mesurer(t, &self.rects, de, vers, boites, change, autres, borne)
    }

    /// Le meilleur choix du lien `k` parmi `lot` et son choix `actuel`, les autres liens fixes.
    fn meilleur_choix(
        &self,
        k: usize,
        de: usize,
        vers: usize,
        lot: &[Candidat],
        actuel: &Choix,
        origine: Trace,
    ) -> (Choix, Vec<Point>) {
        let diff = |c: &Choix| usize::from(c.tracer != origine);
        let courant = &self.traces[k];
        let mut meilleur_cout = self
            .cout(k, courant, de, vers, None, None, diff(actuel))
            .unwrap();
        let mut retenu = (actuel.clone(), courant.clone());
        // Une courbe au point ajusté à la main (REQ-244) le garde avec ses côtés ; elle ne change que pour un
        // candidat qui a moins de défauts, pas pour un plus court.
        let au_point = actuel.tracer == Trace::Courbe && !actuel.points.is_empty();
        let meme_courbe = |c: &Choix| {
            c.tracer == Trace::Courbe && actuel.tracer == Trace::Courbe && c.cotes == actuel.cotes
        };
        for c in lot
            .iter()
            .filter(|c| c.choix != *actuel && !meme_courbe(&c.choix))
        {
            let Some(cout) = self.cout(
                k,
                &c.trace,
                de,
                vers,
                Some(meilleur_cout),
                Some(c.boites),
                diff(&c.choix),
            ) else {
                continue;
            };
            let defauts = |c: Cout| (c.0, c.1, c.2, c.3);
            let mieux = if au_point {
                defauts(cout) < defauts(meilleur_cout)
            } else {
                meilleur(cout, meilleur_cout)
            };
            if mieux {
                meilleur_cout = cout;
                retenu = (c.choix.clone(), c.trace.clone());
            }
        }
        retenu
    }
}

/// Route les liens du whiteboard (valide, tel que lu par `jdiag.rs`) : seuls `fromSide`, `toSide` et `route`
/// changent. Rend le whiteboard et le nombre de liens routés.
pub fn router(whiteboard: &Value) -> (Value, usize) {
    router_selection(whiteboard, None)
}

/// Les liens d'une sélection d'`id` : ceux dont l'`id` est choisi et ceux dont un bout est une boîte choisie.
/// `None` ou une sélection vide : tous les liens.
pub(crate) fn liens_choisis(liens: &[Value], selection: Option<&HashSet<String>>) -> Vec<bool> {
    match selection.filter(|s| !s.is_empty()) {
        None => vec![true; liens.len()],
        Some(s) => liens
            .iter()
            .map(|l| {
                ["id", "from", "to"]
                    .iter()
                    .any(|c| l[c].as_str().is_some_and(|v| s.contains(v)))
            })
            .collect(),
    }
}

/// Comme `router`, limité aux liens de la `selection` (REQ-242) : les autres liens gardent leur texte, mais
/// leurs tracés comptent dans les mesures ; toutes les boîtes restent des obstacles.
pub fn router_selection(whiteboard: &Value, selection: Option<&HashSet<String>>) -> (Value, usize) {
    let vide = Vec::new();
    let boites = whiteboard["boxes"].as_array().unwrap_or(&vide);
    let mut liens = whiteboard["links"].as_array().unwrap_or(&vide).clone();
    let mut resultat = whiteboard.clone();
    if liens.is_empty() {
        return (resultat, 0);
    }
    let choisi = liens_choisis(&liens, selection);
    let n = choisi.iter().filter(|c| **c).count();
    if n == 0 {
        return (resultat, 0);
    }
    let index = |l: &Value, cle: &str| boites.iter().position(|b| b.get("id") == l.get(cle));
    let mut actuel: Vec<Choix> = liens.iter().map(depart).collect();
    for ((l, c), _) in liens
        .iter_mut()
        .zip(&actuel)
        .zip(&choisi)
        .filter(|(_, ch)| **ch)
    {
        appliquer(l, c);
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
        .zip(&choisi)
        .map(|(l, ch)| index(l, "from").zip(index(l, "to")).filter(|_| *ch))
        .collect();
    let traces: Vec<Vec<Point>> = liens
        .iter()
        .zip(&inverses)
        .map(|(l, inv)| trace_mesure(boites, inv, l))
        .collect();
    let mut calcul = Calcul {
        rects: boites.iter().map(rect).collect(),
        englobants: traces.iter().map(|t| englobant(t)).collect(),
        traces,
    };
    let origine: Vec<Trace> = actuel.iter().map(|c| c.tracer).collect();
    // Les boîtes ne bougent pas : le tracé de chaque candidat d'un lien est calculé une fois, avec ses défauts
    // avec les boîtes. Le détour d'un lien dont aucun candidat habituel n'évite les boîtes s'y ajoute, calculé
    // aussi une fois, avant les passes.
    let grille = Grille::new(&calcul.rects);
    let mut candidats: Vec<Vec<Candidat>> = vec![Vec::new(); liens.len()];
    let mut detour_calcule = vec![false; liens.len()];
    let nouveau = |k: usize, c: Choix, liens: &mut [Value], rects: &[Rect], de, vers| {
        appliquer(&mut liens[k], &c);
        let t = trace_mesure(boites, &inverses[k], &liens[k]);
        if t.len() < 2 {
            return None;
        }
        let mut candidat = Candidat {
            boites: cout_boites(&t, rects, de, vers),
            eng: englobant(&t),
            trace: t,
            choix: c,
        };
        let marches = (candidat.choix.tracer == Trace::Coude)
            .then(|| detour_sans_marche(&candidat.trace, rects, de, vers))
            .flatten();
        if let Some(points) = marches {
            let mut choix = candidat.choix.clone();
            choix.points = points;
            appliquer(&mut liens[k], &choix);
            let t = trace_mesure(boites, &inverses[k], &liens[k]);
            candidat = Candidat {
                boites: cout_boites(&t, rects, de, vers),
                eng: englobant(&t),
                trace: t,
                choix,
            };
        }
        Some(candidat)
    };
    let detour = |de, vers| {
        grille.detour(de, vers).map(|(cd, cv, points)| Choix {
            tracer: Trace::Coude,
            cotes: Some((cd, cv)),
            points,
        })
    };
    for k in 0..liens.len() {
        let Some((de, vers)) = bouts[k] else {
            continue;
        };
        let rects = &calcul.rects;
        let lot: Vec<Candidat> = choix_possibles(origine[k])
            .into_iter()
            .filter_map(|c| nouveau(k, c, &mut liens, rects, de, vers))
            .collect();
        candidats[k] = lot;
        if !candidats[k]
            .iter()
            .any(|c| c.boites.0 == 0 && c.boites.2 == 0)
        {
            detour_calcule[k] = true;
            let c = detour(de, vers).and_then(|c| nouveau(k, c, &mut liens, rects, de, vers));
            candidats[k].extend(c);
        }
        appliquer(&mut liens[k], &actuel[k]);
    }
    // Après les passes, un lien qui a encore un défaut avec une boîte (les candidats habituels qui les évitent
    // gênent d'autres liens) reçoit son détour s'il n'en a pas, et les passes reprennent.
    // Un lien ne se réexamine que si un autre a changé là où un de ses candidats peut passer.
    let mut a_revoir = vec![true; liens.len()];
    loop {
        for _ in 0..PASSES {
            let mut change = false;
            for k in 0..liens.len() {
                let Some((de, vers)) = bouts[k] else {
                    continue;
                };
                if !std::mem::take(&mut a_revoir[k]) {
                    continue;
                }
                let retenu =
                    calcul.meilleur_choix(k, de, vers, &candidats[k], &actuel[k], origine[k]);
                appliquer(&mut liens[k], &retenu.0);
                if retenu.0 != actuel[k] {
                    actuel[k] = retenu.0;
                    let avant = calcul.englobants[k];
                    calcul.englobants[k] = englobant(&retenu.1);
                    calcul.traces[k] = retenu.1;
                    for (j, lot) in candidats.iter().enumerate() {
                        let touche = |e: Rect| {
                            se_touchent(calcul.englobants[j], e)
                                || lot.iter().any(|c| se_touchent(c.eng, e))
                        };
                        if j != k && (touche(avant) || touche(calcul.englobants[k])) {
                            a_revoir[j] = true;
                        }
                    }
                    change = true;
                }
            }
            if !change {
                break;
            }
        }
        let mut ajoute = false;
        for k in 0..liens.len() {
            let Some((de, vers)) = bouts[k] else {
                continue;
            };
            let (sur, _, pres) = cout_boites(&calcul.traces[k], &calcul.rects, de, vers);
            if detour_calcule[k] || (sur == 0 && pres == 0) {
                continue;
            }
            detour_calcule[k] = true;
            let rects = &calcul.rects;
            let c = detour(de, vers).and_then(|c| nouveau(k, c, &mut liens, rects, de, vers));
            ajoute |= c.is_some();
            a_revoir[k] |= c.is_some();
            candidats[k].extend(c);
            appliquer(&mut liens[k], &actuel[k]);
        }
        if !ajoute {
            break;
        }
    }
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
    router_texte_selection(texte, None)
}

/// Comme `router_texte`, limité aux liens de la sélection.
pub fn router_texte_selection(
    texte: &str,
    selection: Option<&HashSet<String>>,
) -> Result<(String, usize), String> {
    let (route, n) = router_selection(&lire_whiteboard(texte)?, selection);
    jdiag::en_texte(&route).map(|(t, _)| (t, n))
}

#[cfg(test)]
pub(crate) mod tests {
    #![allow(non_snake_case)]
    use super::*;
    use crate::agent::jdiag_controle::{avertissements, informations};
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

    /// Sur une boîte, traits superposés, trop près d'une boîte, trop près d'un autre lien, croisements : les
    /// mesures de `Calcul::cout` sur tous les liens.
    fn defauts_detail(w: &Value) -> (usize, usize, usize, usize, usize) {
        let boites = w["boxes"].as_array().unwrap();
        let liens = w["links"].as_array().unwrap();
        let rects: Vec<Rect> = boites.iter().map(rect).collect();
        let traces: Vec<Vec<Point>> = liens.iter().map(|l| trace(boites, liens, l)).collect();
        let (mut sur, mut sup, mut pres, mut pres_liens, mut cro) = (0, 0, 0, 0, 0);
        for (k, l) in liens.iter().enumerate() {
            let pos = |c: &str| boites.iter().position(|b| b["id"] == l[c]).unwrap();
            let suivants =
                (k + 1..liens.len()).map(|j| (true, traces[j].as_slice(), englobant(&traces[j])));
            let (o, s, p, p2, _, c, _, _) = mesurer(
                &traces[k],
                &rects,
                pos("from"),
                pos("to"),
                None,
                0,
                suivants,
                None,
            )
            .unwrap();
            sur += o;
            sup += s;
            pres += p;
            pres_liens += p2;
            cro += c;
        }
        (sur, sup, pres, pres_liens, cro)
    }

    /// Sur une boîte, traits superposés, liens trop près (d'une boîte ou d'un autre lien), croisements.
    pub(crate) fn defauts(w: &Value) -> (usize, usize, usize, usize) {
        let (sur, sup, pres, pres_liens, cro) = defauts_detail(w);
        (sur, sup, pres + pres_liens, cro)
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
        assert!(lien_a_defaut(&informations(&w), "overlap on"));
        let (r, n) = router(&w);
        assert_eq!(n, 2);
        let a = informations(&r);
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
    fn REQ242_AC17_routage_limite_a_la_selection() {
        let w = wb(
            vec![
                b("A", 40, 80, 160, 80),
                b("B", 500, 80, 160, 80),
                b("M", 260, 90, 80, 40),
                b("C", 40, 480, 160, 80),
                b("D", 500, 480, 160, 80),
                b("N", 260, 490, 80, 40),
            ],
            vec![l("l1", "A", "B", json!({})), l("l2", "C", "D", json!({}))],
            json!({}),
        );
        let sel = |ids: &[&str]| -> HashSet<String> { ids.iter().map(|s| s.to_string()).collect() };
        let (r, n) = router_selection(&w, Some(&sel(&["A"])));
        assert_eq!(n, 1);
        assert_eq!(r["boxes"], w["boxes"]);
        assert_eq!(r["links"][1], w["links"][1]);
        assert_ne!(r["links"][0], w["links"][0], "{r}");
        let a = avertissements(&r);
        assert!(
            !a.iter().any(|m| m.contains("passes over box \"M\"")),
            "{a:?}"
        );
        assert!(
            a.iter().any(|m| m.contains("passes over box")),
            "l2 reste sur N : {a:?}"
        );
        let (r, n) = router_selection(&w, Some(&sel(&["l2"])));
        assert_eq!(n, 1);
        assert_eq!(r["links"][0], w["links"][0]);
        assert_ne!(r["links"][1], w["links"][1]);
        let (r, n) = router_selection(&w, Some(&sel(&["M"])));
        assert_eq!((n, &r), (0, &w));
        let (r, n) = router_selection(&w, None);
        assert_eq!(n, 2);
        assert_eq!(r, router(&w).0);
        let (r, n) = router_selection(&w, Some(&HashSet::new()));
        assert_eq!((n, r), (2, router(&w).0));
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
        assert_ne!(defauts(&w), (0, 0, 0, 0));
        let (r, _) = router(&w);
        assert_eq!(defauts(&r), (0, 0, 0, 0), "{r}");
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
        assert_eq!(r["links"][0]["route"], "curved");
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
        assert!(d.1 > 0 && d.2 > 0, "{d:?}");
        let (r, _) = router(&w);
        let d = defauts(&r);
        assert_eq!((d.0, d.1, d.2), (0, 0, 0), "{r}");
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
        assert!(defauts(&w).2 > 0);
        let (r, _) = router(&w);
        assert_eq!(defauts(&r).2, 0, "{r}");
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
        assert_eq!(defauts(&w), (0, 0, 0, 0));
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

    /// `nl` liens entre deux boîtes distinctes parmi `nb`, au tracé tiré par `route`, côtés au hasard.
    fn liens_au_hasard(
        a: &mut Alea,
        nb: usize,
        nl: usize,
        route: impl Fn(&mut Alea) -> Option<&'static str>,
    ) -> Vec<Value> {
        (0..nl)
            .map(|i| {
                let de = a.suivant(nb as u64);
                let vers = (de + 1 + a.suivant(nb as u64 - 1)) % nb as u64;
                let mut extra = json!({});
                if let Some(r) = route(a) {
                    extra["route"] = json!(r);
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
            .collect()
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
        let liens = liens_au_hasard(a, nb, nl, |a| (a.suivant(2) == 0).then_some("orthogonal"));
        wb(boites, liens, json!({}))
    }

    /// Nombre de liens (entre deux boîtes distinctes) dont le tracé a un défaut avec une boîte :
    /// `defaut(tracé, boîtes, de, vers, i)` pour une boîte `i`.
    fn liens_avec_defaut(
        w: &Value,
        defaut: impl Fn(&[Point], &[Rect], usize, usize, usize) -> bool,
    ) -> usize {
        let boites = w["boxes"].as_array().unwrap();
        let liens = w["links"].as_array().unwrap();
        let rects: Vec<Rect> = boites.iter().map(rect).collect();
        let pos = |l: &Value, c: &str| boites.iter().position(|b| b["id"] == l[c]).unwrap();
        liens
            .iter()
            .filter(|l| pos(l, "from") != pos(l, "to"))
            .filter(|l| {
                let (de, vers) = (pos(l, "from"), pos(l, "to"));
                let t = trace(boites, liens, l);
                (0..rects.len()).any(|i| defaut(&t, &rects, de, vers, i))
            })
            .count()
    }

    /// Nombre de liens dont le tracé passe sur une boîte.
    pub(crate) fn liens_sur_une_boite(w: &Value) -> usize {
        liens_avec_defaut(w, lien_sur_boite)
    }

    /// Nombre de liens qui passent à moins de 16 px d'une boîte qu'ils ne relient pas.
    pub(crate) fn liens_trop_pres_d_une_boite(w: &Value) -> usize {
        liens_avec_defaut(w, |t, rects, de, vers, i| {
            i != de && i != vers && lien_trop_pres_boite(t, rects, de, vers, i)
        })
    }

    /// Les tracés coudés commencent et finissent sur le contour de leurs boîtes. Un tracé droit entre deux
    /// centres est décalé de 4 px si le lien inverse existe : il n'est pas jugé.
    pub(crate) fn bouts_des_coudes(w: &Value) {
        let mut coudes = w.clone();
        coudes["links"]
            .as_array_mut()
            .unwrap()
            .retain(|l| l["route"] == "orthogonal");
        bouts_sur_contour(&coudes);
    }

    #[test]
    fn REQ242_AC13_lien_droit_derriere_une_boite_la_contourne_par_le_haut() {
        let boites = vec![
            b("A", 0, 0, 160, 80),
            b("B", 480, 0, 160, 80),
            b("C", 240, -40, 160, 240),
        ];
        let w = wb(boites, vec![l("l1", "A", "B", json!({}))], json!({}));
        let (r, n) = router(&w);
        assert_eq!(n, 1);
        let lien = &r["links"][0];
        assert_eq!(lien["route"], "orthogonal");
        assert!(!lien["points"].as_array().unwrap().is_empty(), "{r}");
        let liens = r["links"].as_array().unwrap();
        let t = trace(r["boxes"].as_array().unwrap(), liens, lien);
        let haut = t.iter().map(|p| p.1).fold(f64::MAX, f64::min);
        assert_eq!(haut, -56.0, "{t:?}");
        assert_eq!(defauts(&r), (0, 0, 0, 0), "{t:?}");
        assert_eq!(liens_sur_une_boite(&r), 0);
        assert!(avertissements(&r).is_empty(), "{:?}", avertissements(&r));
        assert_eq!(r["boxes"], w["boxes"]);
        // Routé encore une fois : rien ne change.
        assert_eq!(router(&r).0, r);
    }

    /// Les défauts du lien `k` de `w` avec les boîtes et les autres liens fixes (sur une boîte, traits
    /// superposés, trop près d'une boîte, trop près d'un autre lien), mesurés sur les tracés du calcul
    /// (`trace_mesure`).
    fn defauts_du_lien(w: &Value, k: usize) -> (usize, usize, usize, usize) {
        let boites = w["boxes"].as_array().unwrap();
        let liens = w["links"].as_array().unwrap();
        let rects: Vec<Rect> = boites.iter().map(rect).collect();
        let traces: Vec<Vec<Point>> = liens
            .iter()
            .map(|l| trace_mesure(boites, liens, l))
            .collect();
        let pos = |c: &str| boites.iter().position(|b| b["id"] == liens[k][c]).unwrap();
        let autres = traces
            .iter()
            .enumerate()
            .filter(|(j, _)| *j != k)
            .map(|(j, t)| (k < j, t.as_slice(), englobant(t)));
        let c = mesurer(
            &traces[k],
            &rects,
            pos("from"),
            pos("to"),
            None,
            0,
            autres,
            None,
        )
        .unwrap();
        (c.0, c.1, c.2, c.3)
    }

    #[test]
    fn REQ242_AC19_chaque_lien_garde_son_trace_droit_coude_ou_courbe() {
        let boites = vec![
            b("A", 0, 0, 160, 80),
            b("B", 400, 0, 160, 80),
            b("C", 0, 300, 160, 80),
            b("D", 400, 300, 160, 80),
            b("E", 0, 600, 160, 80),
            b("F", 400, 600, 160, 80),
        ];
        let liens = vec![
            l("l1", "A", "B", json!({})),
            l(
                "l2",
                "C",
                "D",
                json!({"route": "orthogonal", "fromSide": "bottom", "toSide": "bottom"}),
            ),
            l("l3", "E", "F", json!({"route": "curved"})),
        ];
        let (r, _) = router(&wb(boites, liens, json!({})));
        let (l1, l2, l3) = (&r["links"][0], &r["links"][1], &r["links"][2]);
        assert!(
            l1.get("route").is_none() && l1.get("points").is_none(),
            "{l1}"
        );
        assert_eq!(l2["route"], "orthogonal");
        assert_eq!(l3["route"], "curved");
        assert!(l3.get("points").is_none(), "{l3}");
        assert_eq!(liens_sur_une_boite(&r), 0);
        // 50 whiteboards serrés : un lien droit ou courbe qui devient coudé avait plus de défauts avec son
        // tracé et chacun des côtés ; aucun lien ne devient courbe.
        let mut a = Alea(0x9E3779B97F4A7C15);
        for _ in 0..50 {
            let nb = 5 + a.suivant(26) as usize;
            let nl = 5 + a.suivant(36) as usize;
            let w = serre(&mut a, nb, nl);
            let (r, _) = router(&w);
            for (k, lien) in w["links"].as_array().unwrap().iter().enumerate() {
                let avant = lien.get("route").and_then(Value::as_str);
                let apres = r["links"][k].get("route").and_then(Value::as_str);
                assert!(apres != Some("curved") || avant == Some("curved"), "{lien}");
                if avant == apres || apres != Some("orthogonal") {
                    continue;
                }
                let obtenu = defauts_du_lien(&r, k);
                for de in COTES {
                    for vers in COTES {
                        let mut essai = r.clone();
                        let e = essai["links"][k].as_object_mut().unwrap();
                        e.remove("points");
                        e.remove("route");
                        if let Some(rt) = avant {
                            e.insert("route".into(), json!(rt));
                        }
                        e.insert("fromSide".into(), json!(de));
                        e.insert("toSide".into(), json!(vers));
                        assert!(
                            defauts_du_lien(&essai, k) > obtenu,
                            "{lien} {de} {vers} {:?} {:?} {}",
                            defauts_du_lien(&essai, k),
                            obtenu,
                            r["links"][k]
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn REQ242_AC20_une_courbe_reste_courbe_sauf_si_une_boite_l_enferme() {
        let (a, c, bb) = (
            b("A", 0, 0, 160, 80),
            b("C", 240, -40, 160, 240),
            b("B", 480, 0, 160, 80),
        );
        let w = wb(
            vec![a, bb, c],
            vec![l("l1", "A", "B", json!({"route": "curved"}))],
            json!({}),
        );
        let (r, _) = router(&w);
        let lien = &r["links"][0];
        assert_eq!(lien["route"], "curved");
        assert!(
            lien["fromSide"].is_string() && lien["toSide"].is_string(),
            "{lien}"
        );
        assert!(lien.get("points").is_none(), "{lien}");
        assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
        // « A » enfermée : le lien devient coudé et traverse le passage à y = 50.
        let boites = vec![
            b("A", 0, 0, 160, 80),
            b("h", -60, -60, 280, 40),
            b("g", -60, 100, 280, 40),
            b("d", -60, -20, 40, 120),
            b("e", 200, -20, 40, 60),
            b("f", 200, 60, 40, 40),
            b("B", 0, 300, 160, 80),
        ];
        let w = wb(
            boites,
            vec![l("l1", "A", "B", json!({"route": "curved"}))],
            json!({}),
        );
        let (r, _) = router(&w);
        let liens = r["links"].as_array().unwrap();
        assert_eq!(liens[0]["route"], "orthogonal");
        let t = trace(r["boxes"].as_array().unwrap(), liens, &liens[0]);
        assert!(
            t.windows(2).any(|s| s[0].1 == 50.0
                && s[1].1 == 50.0
                && s[0].0.min(s[1].0) <= 200.0
                && s[0].0.max(s[1].0) >= 240.0),
            "{t:?}"
        );
        // Une courbe au point ajusté à la main, sans défaut : rien ne change.
        let w = wb(
            vec![b("A", 0, 0, 160, 80), b("B", 400, 0, 160, 80)],
            vec![l(
                "l1",
                "A",
                "B",
                json!({"route": "curved", "fromSide": "right", "toSide": "left", "points": [[280, -60]]}),
            )],
            json!({}),
        );
        assert_eq!(w["links"][0]["points"], json!([[280, -60]]));
        assert_eq!(router(&w).0, w);
    }

    #[test]
    fn REQ242_AC14_boite_enfermee_sort_par_le_passage_de_20_px() {
        let boites = vec![
            b("A", 0, 0, 160, 80),
            b("h", -60, -60, 280, 40),
            b("g", -60, 100, 280, 40),
            b("d", -60, -20, 40, 120),
            b("e", 200, -20, 40, 60),
            b("f", 200, 60, 40, 40),
            b("B", 400, 300, 160, 80),
        ];
        let w = wb(boites, vec![l("l1", "A", "B", json!({}))], json!({}));
        let (r, _) = router(&w);
        let liens = r["links"].as_array().unwrap();
        let t = trace(r["boxes"].as_array().unwrap(), liens, &liens[0]);
        // Un segment horizontal à y = 50 traverse tout le passage entre « e » (jusqu'à 40) et « f » (dès 60).
        assert!(
            t.windows(2).any(|s| s[0].1 == 50.0
                && s[1].1 == 50.0
                && s[0].0.min(s[1].0) <= 200.0
                && s[0].0.max(s[1].0) >= 240.0),
            "{t:?}"
        );
        assert_eq!(liens_sur_une_boite(&r), 0, "{t:?}");
        assert_eq!(defauts(&r).0, 0);
        bouts_sur_contour(&r);
    }

    /// `nb` boîtes de tailles variées à 8 px au moins les unes des autres, `nl` liens droits, coudés ou courbes.
    fn serre(a: &mut Alea, nb: usize, nl: usize) -> Value {
        let mut rects: Vec<(i64, i64, i64, i64)> = Vec::new();
        while rects.len() < nb {
            let (w, h) = (60 + a.suivant(120) as i64, 40 + a.suivant(80) as i64);
            let (x, y) = (a.suivant(1400) as i64, a.suivant(1000) as i64);
            let libre = rects.iter().all(|r| {
                x + w + 8 <= r.0 || r.0 + r.2 + 8 <= x || y + h + 8 <= r.1 || r.1 + r.3 + 8 <= y
            });
            if libre {
                rects.push((x, y, w, h));
            }
        }
        let boites = rects
            .iter()
            .enumerate()
            .map(|(i, r)| b(&format!("b{}", i + 1), r.0, r.1, r.2, r.3))
            .collect();
        let liens = liens_au_hasard(a, nb, nl, |a| match a.suivant(3) {
            0 => Some("orthogonal"),
            1 => Some("curved"),
            _ => None,
        });
        wb(boites, liens, json!({}))
    }

    #[test]
    fn REQ242_AC15_cinquante_whiteboards_serres_aucun_lien_sur_une_boite_et_idempotent() {
        let mut a = Alea(0x9E3779B97F4A7C15);
        for _ in 0..50 {
            let nb = 5 + a.suivant(26) as usize;
            let nl = 5 + a.suivant(36) as usize;
            let w = serre(&mut a, nb, nl);
            let (r, _) = router(&w);
            assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
            for l in r["links"].as_array().unwrap() {
                if l.get("route").and_then(Value::as_str) == Some("orthogonal") {
                    let t = trace(
                        r["boxes"].as_array().unwrap(),
                        r["links"].as_array().unwrap(),
                        l,
                    );
                    assert!(
                        t.windows(2).all(|s| s[0].0 == s[1].0 || s[0].1 == s[1].1),
                        "{l} {t:?}"
                    );
                }
            }
            bouts_des_coudes(&r);
            assert_eq!(router(&r).0, r);
        }
    }

    #[test]
    fn REQ245_AC4_cinquante_whiteboards_serres_routes_sans_marche_sauf_sur_une_boite() {
        let mut a = Alea(0x9E3779B97F4A7C15);
        let mut avec_points = 0;
        for _ in 0..50 {
            let nb = 5 + a.suivant(26) as usize;
            let nl = 5 + a.suivant(36) as usize;
            let w = serre(&mut a, nb, nl);
            let (r, _) = router(&w);
            let boites = r["boxes"].as_array().unwrap();
            let liens = r["links"].as_array().unwrap();
            let rects: Vec<Rect> = boites.iter().map(rect).collect();
            let pos = |l: &Value, c: &str| boites.iter().position(|b| b["id"] == l[c]).unwrap();
            for l in liens
                .iter()
                .filter(|l| l.get("route").and_then(Value::as_str) == Some("orthogonal"))
            {
                avec_points += usize::from(l.get("points").is_some());
                let (de, vers) = (pos(l, "from"), pos(l, "to"));
                let t = trace(boites, liens, l);
                let f = fusionner_marches(t.clone());
                let defaut = |t: &[Point]| {
                    (0..rects.len()).any(|i| {
                        lien_sur_boite(t, &rects, de, vers, i)
                            || (i != de
                                && i != vers
                                && lien_trop_pres_boite(t, &rects, de, vers, i))
                    })
                };
                assert!(f == t || defaut(&f), "marche restante {l} {t:?}");
            }
            assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
            assert_eq!(router(&r).0, r);
        }
        assert!(avec_points > 0);
    }

    #[test]
    fn REQ245_AC4_detour_sans_marche_sauf_si_la_retirer_touche_une_boite() {
        let rects: Vec<Rect> = vec![
            (0.0, 0.0, 160.0, 80.0),
            (400.0, 0.0, 160.0, 80.0),
            (200.0, -300.0, 100.0, 334.0),
        ];
        // Marche de 10 px, boîte « C » à 50 px au-dessus du tracé aligné : la marche part.
        let libre = [
            (160.0, 40.0),
            (184.0, 40.0),
            (184.0, 50.0),
            (384.0, 50.0),
            (384.0, 340.0),
            (400.0, 340.0),
        ];
        let autre: Vec<Rect> = vec![rects[0], rects[1], (200.0, -300.0, 100.0, 300.0)];
        assert_eq!(
            detour_sans_marche(&libre, &autre, 0, 1),
            Some(vec![(384.0, 40.0), (384.0, 340.0)])
        );
        // « C » descend jusqu'à 34 : le tracé aligné (y = 40) passerait à 6 px d'elle, la marche reste.
        assert_eq!(detour_sans_marche(&libre, &rects, 0, 1), None);
    }

    /// Les défauts de `w` dans l'ordre des priorités (sur une boîte, superposés, trop près d'une boîte, trop près
    /// d'un autre lien, tracé gardé, croisements) ; « tracé gardé » : le nombre de liens dont `route` n'est plus
    /// celle de `depart`.
    fn ordre(w: &Value, depart: &Value) -> (usize, usize, usize, usize, usize, usize) {
        let (sur, sup, pres, pres_liens, cro) = defauts_detail(w);
        let routes = |v: &Value| -> Vec<Option<String>> {
            let liens = v["links"].as_array().unwrap();
            liens
                .iter()
                .map(|l| l.get("route").and_then(Value::as_str).map(String::from))
                .collect()
        };
        let changes = routes(w)
            .iter()
            .zip(routes(depart))
            .filter(|(a, b)| **a != *b)
            .count();
        (sur, sup, pres, pres_liens, changes, cro)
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
                ordre(&r, &w) <= ordre(&w, &w),
                "{:?} > {:?}",
                ordre(&r, &w),
                ordre(&w, &w)
            );
            assert_eq!(r["boxes"], w["boxes"]);
        }
        let grand = aleatoire(&mut a, 100, 150);
        let debut = Instant::now();
        let (r, _) = router(&grand);
        let duree = debut.elapsed();
        assert!(duree.as_secs_f64() < 2.0, "{duree:?}");
        assert!(ordre(&r, &grand) <= ordre(&grand, &grand));
    }
}
