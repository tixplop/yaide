//! Routage des liens d'un whiteboard sans bouger les boîtes (REQ-242, DEC-145, DEC-185) : pour chaque lien, les
//! côtés et le tracé (« Droit », « Coudé » ou « Courbe », gardé sauf défaut, DEC-158) qui donnent le moins de
//! défauts, puis les places des bouts le long des côtés (`jdiag_repartition.rs`), jugés avec le même tracé et les
//! mêmes mesures que les avertissements de REQ-148 (`jdiag_trace.rs`, `jdiag_controle.rs`).

use super::jdiag::{self, COTES};
use super::jdiag_controle::{
    chevauche, defauts_paire, distance_segment_rect, lien_longe_boite, lien_sur_boite,
    lien_trop_pres_boite, rect, rect_texte, texte_couvre_boite, Morceaux, Point, Rect, MARGE_BOITE,
};
use super::jdiag_detour::{cadre, Attache, Detour, Grille};
use super::jdiag_repartition::{limite, places, suivre, Bout};
use super::jdiag_trace::{cote_touche, fusionner_marches, simplifier, trace};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

const PASSES: usize = 10;
/// Jusqu'à ce nombre de liens dans le whiteboard, choisis ou non, les détours contournent aussi les autres liens
/// et le routage est repris sur son résultat jusqu'à ne plus rien changer ; au-delà, ils ne contournent que les
/// boîtes, pour que le calcul reste rapide (AC-242-29, DEC-185).
const LIENS_DETOURS: usize = 60;
/// Reprises d'un routage sur son résultat, au plus.
const REPRISES: usize = 8;
/// Chaque coude compte pour 50 px de plus dans la longueur (REQ-242).
const COUDE: f64 = 50.0;
/// Chaque pixel qui manque à la distance aérée d'une pointe compte pour 4 px de plus dans la longueur (REQ-242).
const MANQUE: f64 = 4.0;

/// Les comptes de `Cout`, dans l'ordre de priorité de REQ-242.
const SUR: usize = 0;
const SUPERPOSES: usize = 1;
/// Les derniers coudes trop près d'un objet, 0 à 2 par lien (`coudes_trop_pres`).
const COUDES_PRES: usize = 2;
const TEXTES: usize = 3;
const CROISEMENTS: usize = 4;
const PRES_BOITE: usize = 5;
const PRES_LIEN: usize = 6;
const CHANGE: usize = 7;
const MEME_POINT: usize = 8;
/// Les premiers comptes, ceux des défauts : un résultat n'en a jamais plus que le départ.
const DEFAUTS: usize = 7;

/// Sur une boîte, traits superposés, derniers coudes trop près, textes couverts, croisements, trop près d'une boîte,
/// trop près d'un autre lien, tracé changé, bouts au même point, puis longueur (coudes et manque à la distance aérée
/// compris) : le plus petit gagne, dans cet ordre.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct Cout {
    comptes: [usize; 9],
    longueur: f64,
}

impl Cout {
    /// Les comptes qui permettent à un lien de changer de tracé : un croisement ou un texte couvert n'y est pas.
    fn genants(&self) -> [usize; 4] {
        [SUR, SUPERPOSES, PRES_BOITE, PRES_LIEN].map(|i| self.comptes[i])
    }
}

fn meilleur(a: Cout, b: Cout) -> bool {
    a.comptes < b.comptes || (a.comptes == b.comptes && a.longueur < b.longueur - 1e-6)
}

/// Le tracé mesuré d'un lien, son texte estimé, leur rectangle englobant, la longueur et les défauts avec les boîtes.
#[derive(Clone)]
pub(crate) struct Mesure {
    trace: Vec<Point>,
    morceaux: Morceaux,
    texte: Option<Rect>,
    eng: Rect,
    longueur: f64,
    sur: usize,
    superposes: usize,
    pres: usize,
    coudes_pres: usize,
    manque: f64,
    textes: usize,
    /// Le tracé d'une flèche libre : ses bouts ne comptent pas dans « au même point ».
    fleche: bool,
}

impl Mesure {
    fn new(t: Vec<Point>, lien: &Value, rects: &[Rect], (de, vers): (usize, usize)) -> Mesure {
        let (sur, superposes, pres) = cout_boites(&t, rects, de, vers);
        let texte = rect_texte(lien, &t);
        let textes = texte.map_or(0, |r| {
            rects.iter().filter(|b| texte_couvre_boite(r, **b)).count()
        });
        let mut eng = englobant(&t);
        if let Some(r) = texte {
            eng = (
                eng.0.min(r.0),
                eng.1.min(r.1),
                eng.2.max(r.0 + r.2),
                eng.3.max(r.1 + r.3),
            );
        }
        let droite: f64 = t
            .windows(2)
            .map(|w| (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1))
            .sum();
        let coudes = match lien.get("route").and_then(Value::as_str) {
            Some("orthogonal") => t.len().saturating_sub(2),
            _ => 0,
        };
        let coudes_pres = match coudes {
            0 => 0,
            _ => coudes_trop_pres(&t, rects, de, vers, degagement(lien)),
        };
        let manque = match coudes {
            0 => 0.0,
            _ => manque_aisance(&t, degagement(lien)),
        };
        Mesure {
            coudes_pres,
            manque,
            longueur: droite + COUDE * coudes as f64 + MANQUE * manque,
            morceaux: Morceaux::new(&t),
            trace: t,
            texte,
            eng,
            sur,
            superposes,
            pres,
            textes,
            fleche: false,
        }
    }

    /// La mesure fixe d'une flèche libre, de (`x1`, `y1`) à (`x2`, `y2`), sans texte ni défaut avec les boîtes.
    fn fleche_libre(f: &Value) -> Mesure {
        let point = |x: &str, y: &str| {
            let lire = |cle: &str| f.get(cle).and_then(Value::as_f64).unwrap_or(0.0);
            (lire(x), lire(y))
        };
        let t = vec![point("x1", "y1"), point("x2", "y2")];
        Mesure {
            fleche: true,
            ..Mesure::new(t, &Value::Null, &[], (0, 0))
        }
    }
}

/// Un candidat d'un lien : son choix et sa mesure.
#[derive(Clone)]
struct Candidat {
    choix: Choix,
    mesure: Mesure,
}

/// Le tracé d'un lien (REQ-135).
#[derive(Clone, Copy, PartialEq)]
enum Trace {
    Droit,
    Coude,
    Courbe,
}

/// Un choix pour un lien : tracé, côtés des deux bouts (ensemble) ou aucun, écarts des bouts au milieu de leur
/// côté, points (de passage d'un lien coudé, ou point ajusté d'une courbe, aux quatre côtés).
#[derive(Clone, PartialEq)]
struct Choix {
    tracer: Trace,
    cotes: Option<(&'static str, &'static str)>,
    ecarts: (f64, f64),
    points: Vec<Point>,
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
    let ecart = |cle: &str, cote: Option<&str>| {
        cote.filter(|c| *c != "center")
            .and_then(|_| lien.get(cle).and_then(Value::as_f64))
            .unwrap_or(0.0)
    };
    let ecarts = (
        ecart("fromOffset", cotes.map(|c| c.0)),
        ecart("toOffset", cotes.map(|c| c.1)),
    );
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
        ecarts,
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
    for cle in [
        "fromSide",
        "toSide",
        "fromOffset",
        "toOffset",
        "route",
        "points",
    ] {
        o.remove(cle);
    }
    if let Some((de, vers)) = c.cotes {
        o.insert("fromSide".into(), json!(de));
        o.insert("toSide".into(), json!(vers));
        for (cle, cote, ecart) in [
            ("fromOffset", de, c.ecarts.0),
            ("toOffset", vers, c.ecarts.1),
        ] {
            if ecart != 0.0 && cote != "center" {
                o.insert(cle.into(), nombre(ecart));
            }
        }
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
                    ecarts: (0.0, 0.0),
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

/// Le nombre de paires de bouts, un de chaque tracé, au même point.
fn bouts_confondus(a: &[Point], b: &[Point]) -> usize {
    let bouts = |t: &[Point]| [t[0], t[t.len() - 1]];
    let autres = bouts(b);
    bouts(a)
        .iter()
        .flat_map(|p| autres.iter().map(move |q| (p.0 - q.0).hypot(p.1 - q.1)))
        .filter(|d| *d < 0.5)
        .count()
}

/// Coût d'un lien mesuré avec les boîtes, puis les autres liens (avec : la mesure vient avant l'autre dans la
/// liste). Mesure commune au calcul et aux tests. Avec une `borne`, rend `None` dès que le coût partiel ne peut
/// plus la battre (les comptes ne font que croître) ; sans borne, rend toujours `Some`.
pub(crate) fn mesurer<'a>(
    m: &Mesure,
    change: usize,
    autres: impl Iterator<Item = (bool, &'a Mesure)>,
    borne: Option<Cout>,
) -> Option<Cout> {
    let mut cout = Cout {
        longueur: m.longueur,
        ..Cout::default()
    };
    cout.comptes[SUR] = m.sur;
    cout.comptes[SUPERPOSES] = m.superposes;
    cout.comptes[COUDES_PRES] = m.coudes_pres;
    cout.comptes[TEXTES] = m.textes;
    cout.comptes[PRES_BOITE] = m.pres;
    cout.comptes[CHANGE] = change;
    let arret = |c: Cout| borne.is_some_and(|b| !meilleur(c, b));
    if arret(cout) {
        return None;
    }
    for (avant, autre) in autres {
        if autre.trace.len() < 2 || !se_touchent(m.eng, autre.eng) {
            continue;
        }
        let (ici, la) = (
            (m.trace.as_slice(), &m.morceaux),
            (autre.trace.as_slice(), &autre.morceaux),
        );
        let (superposes, pres, croisements) = if avant {
            defauts_paire(ici, la)
        } else {
            defauts_paire(la, ici)
        };
        let texte = m
            .texte
            .zip(autre.texte)
            .is_some_and(|(a, b)| chevauche(a, b));
        cout.comptes[SUPERPOSES] += superposes;
        cout.comptes[TEXTES] += usize::from(texte);
        cout.comptes[CROISEMENTS] += croisements;
        cout.comptes[PRES_LIEN] += pres;
        if !autre.fleche {
            cout.comptes[MEME_POINT] += bouts_confondus(&m.trace, &autre.trace);
        }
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

/// La distance aux boîtes que demande le coude le plus proche du départ, puis de l'arrivée : deux longueurs de la
/// pointe de ce bout (10, 14 ou 18 px selon l'épaisseur), 0 sans pointe (REQ-242, DEC-188).
fn degagement(lien: &Value) -> [f64; 2] {
    let voulu = match lien.get("weight").and_then(Value::as_str) {
        Some("medium") => 28.0,
        Some("thick") => 36.0,
        _ => 20.0,
    };
    let (depart, arrivee) = match lien.get("ends").and_then(Value::as_str) {
        Some("none") => (false, false),
        Some("start") => (true, false),
        Some("both") => (true, true),
        _ => (false, true),
    };
    [depart, arrivee].map(|pointe| if pointe { voulu } else { 0.0 })
}

/// Ce qui manque, en px, aux segments de bout du tracé coudé `t` (qui a un coude) pour atteindre la distance
/// aérée, deux fois le `degagement` de chaque bout (DEC-190).
fn manque_aisance(t: &[Point], degagement: [f64; 2]) -> f64 {
    let n = t.len();
    [(t[0], t[1]), (t[n - 1], t[n - 2])]
        .into_iter()
        .zip(degagement)
        .map(|((bout, coude), voulu)| {
            (2.0 * voulu - (coude.0 - bout.0).hypot(coude.1 - bout.1)).max(0.0)
        })
        .sum()
}

/// La distance du point `p` à la boîte `r`.
fn distance_coude(p: Point, r: Rect) -> f64 {
    distance_segment_rect(p, p, r)
}

/// Le nombre de bouts du tracé coudé `t` (0 à 2) dont le coude le plus proche est à moins de son `degagement`
/// d'une boîte, cadres à part.
fn coudes_trop_pres(
    t: &[Point],
    rects: &[Rect],
    de: usize,
    vers: usize,
    degagement: [f64; 2],
) -> usize {
    if t.len() < 3 {
        return 0;
    }
    [t[1], t[t.len() - 2]]
        .into_iter()
        .zip(degagement)
        .filter(|&(coude, voulu)| {
            (0..rects.len()).any(|i| {
                distance_coude(coude, rects[i]) < voulu - 1e-6 && !cadre(rects, i, de, vers)
            })
        })
        .count()
}

/// Allonge à `voulu` px de sa boîte `boite` le segment d'arrivée du tracé coudé `t`, en décalant le segment qui le
/// précède ; sans segment à décaler (un seul coude), ou si le départ n'a plus sa sortie de 16 px, `t` ne change pas.
fn allonger_arrivee(t: &mut [Point], boite: Rect, voulu: f64) {
    let n = t.len();
    if n < 4 {
        return;
    }
    let (coude, bout) = (t[n - 2], t[n - 1]);
    let manque = voulu - distance_coude(coude, boite);
    let long = (coude.0 - bout.0).hypot(coude.1 - bout.1);
    if manque <= 0.0 || long == 0.0 {
        return;
    }
    let vers_dehors = ((coude.0 - bout.0) / long, (coude.1 - bout.1) / long);
    let decale = |p: Point| (p.0 + vers_dehors.0 * manque, p.1 + vers_dehors.1 * manque);
    let avant = decale(t[n - 3]);
    if n == 4 {
        let (dx, dy) = (t[1].0 - t[0].0, t[1].1 - t[0].1);
        let sortie = ((avant.0 - t[0].0) * dx + (avant.1 - t[0].1) * dy) / dx.hypot(dy);
        if sortie < MARGE_BOITE {
            return;
        }
    }
    t[n - 3] = avant;
    t[n - 2] = decale(coude);
}

/// Les points de passage d'un détour de tracé `t` (de `de` vers `vers`) sans ses marches (REQ-245), s'il en a et si
/// le tracé fusionné ne passe sur aucune boîte, reste à 16 px au moins de celles qu'il ne relie pas et n'a pas plus
/// de coudes trop près (`degagement`) que `t`.
fn detour_sans_marche(
    t: &[Point],
    rects: &[Rect],
    de: usize,
    vers: usize,
    degagement: [f64; 2],
) -> Option<Vec<Point>> {
    let fusion = fusionner_marches(t.to_vec());
    if fusion.len() < 3 || fusion.len() >= t.len() {
        return None;
    }
    let (sur, _, pres) = cout_boites(&fusion, rects, de, vers);
    let trop_pres = |t: &[Point]| coudes_trop_pres(t, rects, de, vers, degagement);
    (sur == 0 && pres == 0 && trop_pres(&fusion) <= trop_pres(t))
        .then(|| fusion[1..fusion.len() - 1].to_vec())
}

/// Les détours déjà cherchés d'un whiteboard, par leurs données : les reprises en redemandent beaucoup à
/// l'identique, et la recherche est le plus gros du calcul.
type Detours = HashMap<(usize, usize, Vec<u64>), Option<Detour>>;

/// Les données d'un détour, hors des boîtes, qui ne bougent pas.
fn cle_detour(attaches: &[Vec<Attache>; 2], degagement: [f64; 2], autres: &[&[Point]]) -> Vec<u64> {
    let mut cle = degagement.map(f64::to_bits).to_vec();
    for bout in attaches {
        cle.push(bout.len() as u64);
        cle.extend(bout.iter().flat_map(|a| [a.0 as u64, a.1.to_bits()]));
    }
    for t in autres {
        cle.push(t.len() as u64);
        cle.extend(t.iter().flat_map(|p| [p.0.to_bits(), p.1.to_bits()]));
    }
    cle
}

struct Calcul<'a> {
    detours: &'a mut Detours,
    boites: &'a [Value],
    rects: Vec<Rect>,
    liens: Vec<Value>,
    /// Le lien inverse de chaque lien, s'il y en a un : `trace` ne regarde les autres liens que pour lui.
    inverses: Vec<Vec<Value>>,
    /// Les boîtes de départ et d'arrivée de chaque lien.
    extremes: Vec<(usize, usize)>,
    /// Les liens à router : les autres gardent leur texte.
    choisi: Vec<bool>,
    mesures: Vec<Mesure>,
    /// Les flèches libres, à part : les indices de `mesures` sont ceux des liens.
    fleches: Vec<Mesure>,
}

impl Calcul<'_> {
    /// Écrit le choix `c` dans le lien `k` et le mesure.
    fn essayer(&mut self, k: usize, c: &Choix) -> Mesure {
        appliquer(&mut self.liens[k], c);
        self.mesure(k)
    }

    fn mesure(&self, k: usize) -> Mesure {
        let t = trace_mesure(self.boites, &self.inverses[k], &self.liens[k]);
        Mesure::new(t, &self.liens[k], &self.rects, self.extremes[k])
    }

    /// Le candidat du choix `c` pour le lien `k`, ses points sans doublon ni marche ; `None` sans tracé.
    fn candidat(&mut self, k: usize, mut c: Choix) -> Option<Candidat> {
        let mut mesure = self.essayer(k, &c);
        if mesure.trace.len() < 2 {
            return None;
        }
        let (de, vers) = self.extremes[k];
        // Des points qui ont suivi un bout peuvent se retrouver au même endroit ou alignés.
        if c.tracer == Trace::Coude && !c.points.is_empty() {
            let net = simplifier(mesure.trace.clone());
            if net.len() > 2 && net.len() < mesure.trace.len() {
                c.points = net[1..net.len() - 1].to_vec();
                mesure = self.essayer(k, &c);
            }
        }
        let marches = (c.tracer == Trace::Coude)
            .then(|| {
                let voulu = degagement(&self.liens[k]);
                detour_sans_marche(&mesure.trace, &self.rects, de, vers, voulu)
            })
            .flatten();
        if let Some(points) = marches {
            c.points = points;
            mesure = self.essayer(k, &c);
        }
        Some(Candidat { choix: c, mesure })
    }

    /// Les essais allongés du candidat `c` du lien `k` : à 1, 1,5 et 2 fois le `degagement` s'il a un coude trop
    /// près, à 1,5 et 2 fois s'il lui manque seulement la distance aérée, aucun sinon. `allonges` change le lien `k` :
    /// l'appelant y remet son choix.
    fn allonges(&mut self, k: usize, c: &Candidat) -> Vec<Candidat> {
        let facteurs: &[f64] = if c.mesure.coudes_pres > 0 {
            &[1.0, 1.5, 2.0]
        } else if c.mesure.manque > 0.0 {
            &[1.5, 2.0]
        } else {
            &[]
        };
        facteurs
            .iter()
            .filter_map(|f| self.allonge(k, c, *f))
            .collect()
    }

    /// Le candidat coudé `c` du lien `k` avec ses segments de bout allongés à `facteur` fois le `degagement`,
    /// écrits en points ; `None` si le tracé ne s'allonge pas ainsi.
    fn allonge(&mut self, k: usize, c: &Candidat, facteur: f64) -> Option<Candidat> {
        // Sans deux côtés autres que le centre, des points ne sont pas relus (`depart`).
        let cotes = c.choix.cotes?;
        if c.choix.tracer != Trace::Coude || cotes.0 == "center" || cotes.1 == "center" {
            return None;
        }
        let (de, vers) = self.extremes[k];
        let [voulu_depart, voulu_arrivee] = degagement(&self.liens[k]).map(|d| d * facteur);
        let mut t = c.mesure.trace.clone();
        allonger_arrivee(&mut t, self.rects[vers], voulu_arrivee);
        t.reverse();
        allonger_arrivee(&mut t, self.rects[de], voulu_depart);
        t.reverse();
        if t == c.mesure.trace {
            return None;
        }
        let points = t[1..t.len() - 1].to_vec();
        self.candidat(
            k,
            Choix {
                points,
                ..c.choix.clone()
            },
        )
    }

    /// Le coût du lien `k` s'il prenait la mesure `m`, les autres liens fixes ; `None` s'il ne peut pas battre
    /// `borne` (le meilleur coût déjà trouvé pour ce lien). `change` : 1 si le tracé n'est pas celui d'origine.
    fn cout(&self, k: usize, m: &Mesure, change: usize, borne: Option<Cout>) -> Option<Cout> {
        let autres = self
            .mesures
            .iter()
            .chain(&self.fleches)
            .enumerate()
            .filter(|(j, _)| *j != k)
            .map(|(j, autre)| (k < j, autre));
        mesurer(m, change, autres, borne)
    }

    /// Le lien `k` a-t-il un défaut avec une boîte ou avec un autre lien ?
    fn gene(&self, k: usize) -> bool {
        self.cout(k, &self.mesures[k], 0, None).is_some_and(|c| {
            [
                SUR,
                SUPERPOSES,
                COUDES_PRES,
                CROISEMENTS,
                PRES_BOITE,
                PRES_LIEN,
            ]
            .iter()
            .any(|i| c.comptes[*i] > 0)
        })
    }

    /// Les points d'attache offerts au détour du lien `k` sur la boîte de départ (ou d'arrivée) : sur le côté
    /// qu'il a, son écart ; sur les autres, le milieu, ou, si un autre lien y touche la boîte à moins de 16 px,
    /// la place libre la plus proche de chaque côté du milieu.
    fn attaches(&self, k: usize, arrivee: bool, c: &Choix) -> Vec<Attache> {
        let (de, vers) = self.extremes[k];
        let (x, y, w, h) = self.rects[if arrivee { vers } else { de }];
        let ecrit = c.cotes.map(|c| if arrivee { c.1 } else { c.0 });
        let bouts: Vec<Point> = (0..self.mesures.len())
            .filter(|j| *j != k)
            .flat_map(|j| {
                let t = &self.mesures[j].trace;
                [t.first(), t.last()]
            })
            .flatten()
            .copied()
            .collect();
        let mut r = Vec::new();
        for (s, cote) in COTES[..4].iter().enumerate() {
            if ecrit == Some(*cote) {
                let ecart = if arrivee { c.ecarts.1 } else { c.ecarts.0 };
                r.push((s, ecart));
                continue;
            }
            // Le milieu du côté, la coordonnée qu'il fixe et sa longueur.
            let (milieu, fixe, longueur) = match s {
                0 => (x + w / 2.0, y, w),
                1 => (y + h / 2.0, x + w, h),
                2 => (x + w / 2.0, y + h, w),
                _ => (y + h / 2.0, x, h),
            };
            let pris: Vec<f64> = bouts
                .iter()
                .map(|p| if s % 2 == 0 { (p.0, p.1) } else { (p.1, p.0) })
                .filter(|p| (p.1 - fixe).abs() < 0.5)
                .map(|p| p.0 - milieu)
                .collect();
            let libre = |e: f64| pris.iter().all(|p| (p - e).abs() >= MARGE_BOITE);
            if libre(0.0) {
                r.push((s, 0.0));
                continue;
            }
            for sens in [-1.0, 1.0] {
                let place = (1..)
                    .map(|n| sens * MARGE_BOITE * f64::from(n))
                    .take_while(|e| e.abs() <= limite(longueur))
                    .find(|e| libre(*e));
                r.extend(place.map(|e| (s, e)));
            }
        }
        r
    }

    /// Le détour du lien `k` parmi les tracés coudés ou droits des autres liens ; `actuel` reste appliqué.
    /// Sans `entre_liens`, le détour ne contourne que les boîtes, depuis le milieu des côtés.
    fn detour(
        &mut self,
        grille: &Grille,
        k: usize,
        actuel: &[Choix],
        entre_liens: bool,
    ) -> Option<Candidat> {
        let attaches = [false, true].map(|arrivee| {
            if entre_liens {
                self.attaches(k, arrivee, &actuel[k])
            } else {
                (0..4).map(|s| (s, 0.0)).collect()
            }
        });
        let fleches = self.fleches.iter().filter(|_| entre_liens);
        let autres: Vec<&[Point]> = (0..self.mesures.len())
            .filter(|j| entre_liens && *j != k && actuel[*j].tracer != Trace::Courbe)
            .map(|j| &self.mesures[j])
            .chain(fleches)
            .map(|m| m.trace.as_slice())
            .collect();
        let (de, vers) = self.extremes[k];
        let voulu = degagement(&self.liens[k]);
        let d = self
            .detours
            .entry((de, vers, cle_detour(&attaches, voulu, &autres)))
            .or_insert_with(|| grille.detour(de, vers, &attaches, voulu, &autres))
            .clone()?;
        let choix = Choix {
            tracer: Trace::Coude,
            cotes: Some(d.cotes),
            ecarts: d.ecarts,
            points: d.points,
        };
        let candidat = self.candidat(k, choix);
        appliquer(&mut self.liens[k], &actuel[k]);
        candidat
    }

    /// Le coût de l'ensemble des liens `lot`, entre eux et avec les autres (chaque paire une fois).
    fn total(&self, lot: &[bool]) -> Cout {
        let mut total = Cout::default();
        for (k, m) in self.mesures.iter().enumerate().filter(|(k, _)| lot[*k]) {
            let autres = self
                .mesures
                .iter()
                .chain(&self.fleches)
                .enumerate()
                .filter(|(j, _)| *j != k && (lot.get(*j) != Some(&true) || *j > k))
                .map(|(j, autre)| (k < j, autre));
            if let Some(c) = mesurer(m, 0, autres, None) {
                for (t, v) in total.comptes.iter_mut().zip(c.comptes) {
                    *t += v;
                }
                total.longueur += c.longueur;
            }
        }
        total
    }

    /// Le meilleur candidat du lien `k` parmi `lot`, les autres liens fixes ; `None` s'il garde son choix
    /// `actuel`. Le meilleur d'un autre tracé que `origine` ne l'emporte que si tous ceux du tracé d'origine sont
    /// plus gênés que lui : seul ce meilleur est jugé, pour qu'un second routage (où ce tracé est l'origine) le
    /// garde.
    fn meilleur_choix(
        &self,
        k: usize,
        lot: &[Candidat],
        actuel: &Choix,
        origine: Trace,
    ) -> Option<Candidat> {
        let change = |c: &Choix| usize::from(c.tracer != origine);
        let courant = self.cout(k, &self.mesures[k], change(actuel), None)?;
        // Le meilleur du tracé d'origine, puis le meilleur d'un autre tracé : son coût, et le candidat s'il n'est
        // pas le choix actuel.
        let mut meilleurs: [(Cout, Option<&Candidat>); 2] = [(
            Cout {
                comptes: [usize::MAX; 9],
                longueur: f64::MAX,
            },
            None,
        ); 2];
        meilleurs[change(actuel)].0 = courant;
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
            let groupe = change(&c.choix);
            // Un autre tracé ne sert que s'il bat aussi le tracé d'origine, dont les candidats passent d'abord.
            let mut borne = meilleurs[groupe].0;
            if groupe == 1 && meilleur(meilleurs[0].0, borne) {
                borne = meilleurs[0].0;
            }
            let Some(cout) = self.cout(k, &c.mesure, groupe, Some(borne)) else {
                continue;
            };
            if !au_point || cout.genants() < courant.genants() {
                meilleurs[groupe] = (cout, Some(c));
            }
        }
        let [garde, autre] = meilleurs;
        let autre_admis = meilleur(autre.0, garde.0) && {
            let seuil = autre.0.genants();
            let aussi_peu_gene = |m: &Mesure| {
                // Les défauts avec les boîtes suffisent souvent à écarter un candidat sans le mesurer.
                [m.sur, m.superposes, m.pres, 0] <= seuil
                    && self
                        .cout(k, m, 0, None)
                        .is_some_and(|c| c.genants() <= seuil)
            };
            !(change(actuel) == 0 && courant.genants() <= seuil)
                && !lot
                    .iter()
                    .filter(|c| c.choix.tracer == origine)
                    .any(|c| aussi_peu_gene(&c.mesure))
        };
        let retenu = if autre_admis { autre } else { garde };
        retenu.1.cloned()
    }

    /// Répartit les bouts de chaque côté qui en porte au moins deux (REQ-242) : tout le côté à la fois, retenu
    /// seulement si le coût de l'ensemble baisse. Rend vrai si un lien a changé.
    fn repartir(&mut self, actuel: &mut [Choix]) -> bool {
        let mut change = false;
        for i in 0..self.rects.len() {
            for cote in &COTES[..4] {
                change |= self.repartir_cote(i, cote, actuel);
            }
        }
        change
    }

    /// Le côté que touche un bout du lien `k` (son arrivée, ou son départ) : le côté écrit ; pour un lien coudé ou
    /// courbe sans côté ou au centre, celui de son tracé. `None` pour un lien droit sans côté ou au centre.
    fn cote_du_bout(&self, k: usize, arrivee: bool, c: &Choix) -> Option<&'static str> {
        let ecrit = c.cotes.map(|c| if arrivee { c.1 } else { c.0 });
        if ecrit.is_some_and(|c| c != "center") {
            return ecrit;
        }
        let t = &self.mesures[k].trace;
        let (de, vers) = self.extremes[k];
        let (boite, p) = if arrivee {
            (vers, t.last()?)
        } else {
            (de, t.first()?)
        };
        (c.tracer != Trace::Droit)
            .then(|| cote_touche(&self.boites[boite], *p))
            .flatten()
    }

    fn repartir_cote(&mut self, i: usize, cote: &str, actuel: &mut [Choix]) -> bool {
        // Les bouts de ce côté : lien, et s'il s'agit de son arrivée.
        let sur_le_cote: Vec<(usize, bool)> = (0..self.liens.len())
            .flat_map(|k| [(k, false), (k, true)])
            .filter(|&(k, arrivee)| {
                let (de, vers) = self.extremes[k];
                let boite = if arrivee { vers } else { de };
                boite == i
                    && self.mesures[k].trace.len() >= 2
                    && self.cote_du_bout(k, arrivee, &actuel[k]) == Some(cote)
            })
            .collect();
        // Un bout au centre d'un lien dont l'autre côté est écrit ne bouge pas : un écart n'y compte pas.
        let mobile = |k: usize, arrivee: bool| {
            self.choisi[k]
                && actuel[k].cotes.is_none_or(|c| {
                    c == ("center", "center") || (if arrivee { c.1 } else { c.0 }) != "center"
                })
        };
        if sur_le_cote.len() < 2 || !sur_le_cote.iter().any(|&(k, a)| mobile(k, a)) {
            return false;
        }
        // Un côté gauche ou droit se parcourt en y, un côté haut ou bas en x.
        let en_x = cote == "top" || cote == "bottom";
        let (x, y, w, h) = self.rects[i];
        let (milieu, longueur) = if en_x {
            (x + w / 2.0, w)
        } else {
            (y + h / 2.0, h)
        };
        let le_long = |p: Point| if en_x { p.0 } else { p.1 };
        // Dans l'ordre des autres bouts le long du côté, ce qui évite les croisements.
        let mut bouts: Vec<(f64, usize, bool, f64)> = sur_le_cote
            .iter()
            .map(|&(k, arrivee)| {
                let t = &self.mesures[k].trace;
                let (ici, autre) = (t[0], t[t.len() - 1]);
                let (ici, autre) = if arrivee { (autre, ici) } else { (ici, autre) };
                (le_long(autre), k, arrivee, le_long(ici))
            })
            .collect();
        bouts.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        let voulus: Vec<Bout> = bouts
            .iter()
            .map(|&(autre, k, arrivee, ici)| {
                // En face de l'autre bout, le lien est tout droit ; sinon au plus près du milieu.
                let face = autre - milieu;
                Bout {
                    prefere: if face.abs() <= limite(longueur) {
                        face
                    } else {
                        0.0
                    },
                    fixe: (!mobile(k, arrivee)).then_some(ici - milieu),
                }
            })
            .collect();
        let mut nouveaux: Vec<(usize, Choix)> = Vec::new();
        for (&(_, k, arrivee, ici), place) in bouts.iter().zip(places(longueur, &voulus)) {
            if !mobile(k, arrivee) || (milieu + place - ici).abs() < 0.01 {
                continue;
            }
            let rang = nouveaux.iter().position(|n| n.0 == k).unwrap_or_else(|| {
                nouveaux.push((k, actuel[k].clone()));
                nouveaux.len() - 1
            });
            let c = &mut nouveaux[rang].1;
            // Un écart ne compte qu'avec des côtés : ceux du tracé s'écrivent avec lui.
            if c.cotes.is_none_or(|c| c == ("center", "center")) {
                c.cotes = self
                    .cote_du_bout(k, false, &actuel[k])
                    .zip(self.cote_du_bout(k, true, &actuel[k]));
            }
            if arrivee {
                c.ecarts.1 = place;
            } else {
                c.ecarts.0 = place;
            }
            if c.tracer == Trace::Coude && !c.points.is_empty() {
                suivre(&mut c.points, en_x, ici, milieu + place, arrivee);
            }
        }
        if nouveaux.is_empty() {
            return false;
        }
        let mut lot = vec![false; self.liens.len()];
        for (k, _) in &nouveaux {
            lot[*k] = true;
        }
        let avant = self.total(&lot);
        let anciennes: Vec<Mesure> = nouveaux.iter().map(|n| self.mesures[n.0].clone()).collect();
        for (k, c) in &mut nouveaux {
            // Les points qui ont suivi un bout peuvent faire une marche : elle est retirée (REQ-245).
            if let Some(candidat) = self.candidat(*k, c.clone()) {
                self.mesures[*k] = candidat.mesure;
                *c = candidat.choix;
            }
        }
        if meilleur(self.total(&lot), avant) {
            for (k, c) in nouveaux {
                actuel[k] = c;
            }
            return true;
        }
        for ((k, _), m) in nouveaux.iter().zip(anciennes) {
            appliquer(&mut self.liens[*k], &actuel[*k]);
            self.mesures[*k] = m;
        }
        false
    }

    /// Un lien ne se réexamine que si un autre a changé là où un de ses candidats peut passer : marque ceux que le
    /// lien `k`, passé du rectangle `avant` au sien, concerne.
    fn marquer(&self, k: usize, avant: Rect, candidats: &[Vec<Candidat>], a_revoir: &mut [bool]) {
        let apres = self.mesures[k].eng;
        for (j, lot) in candidats.iter().enumerate() {
            let touche = |e: Rect| {
                se_touchent(self.mesures[j].eng, e)
                    || lot.iter().any(|c| se_touchent(c.mesure.eng, e))
            };
            if j != k && (touche(avant) || touche(apres)) {
                a_revoir[j] = true;
            }
        }
    }
}

/// Route les liens du whiteboard (valide, tel que lu par `jdiag.rs`) : seuls `fromSide`, `toSide`, `fromOffset`,
/// `toOffset`, `route` et `points` changent. Rend le whiteboard et le nombre de liens routés.
pub fn router(whiteboard: &Value) -> (Value, usize) {
    router_selection(whiteboard, None)
}

/// Les liens d'une sélection d'`id` : ceux dont l'`id` est choisi, ceux dont un bout est une boîte choisie et ceux
/// dont le tracé passe sur une boîte choisie. `None` ou une sélection vide : tous les liens.
fn liens_choisis(whiteboard: &Value, selection: Option<&HashSet<String>>) -> Vec<bool> {
    let vide = Vec::new();
    let boites = whiteboard["boxes"].as_array().unwrap_or(&vide);
    let liens = whiteboard["links"].as_array().unwrap_or(&vide);
    let Some(s) = selection.filter(|s| !s.is_empty()) else {
        return vec![true; liens.len()];
    };
    let choisi = |v: &Value| v.as_str().is_some_and(|v| s.contains(v));
    let rects: Vec<Rect> = boites.iter().map(rect).collect();
    liens
        .iter()
        .map(|l| {
            if ["id", "from", "to"].iter().any(|c| choisi(&l[*c])) {
                return true;
            }
            let (de, vers) = extremes(boites, l);
            let t = trace(boites, liens, l);
            (0..boites.len())
                .any(|i| choisi(&boites[i]["id"]) && lien_sur_boite(&t, &rects, de, vers, i))
        })
        .collect()
}

/// Les boîtes de départ et d'arrivée du lien `l` : un whiteboard valide, elles existent.
fn extremes(boites: &[Value], l: &Value) -> (usize, usize) {
    let index = |cle: &str| boites.iter().position(|b| b.get("id") == l.get(cle));
    (index("from").unwrap_or(0), index("to").unwrap_or(0))
}

/// Comme `router`, limité aux liens de la `selection` (REQ-242) : les autres liens gardent leur texte, mais
/// leurs tracés comptent dans les mesures ; toutes les boîtes restent des obstacles.
pub fn router_selection(whiteboard: &Value, selection: Option<&HashSet<String>>) -> (Value, usize) {
    let entre_liens = whiteboard["links"]
        .as_array()
        .is_some_and(|l| l.len() <= LIENS_DETOURS);
    let mut detours = Detours::new();
    // Relevé une fois, sur le whiteboard reçu : un lien écarté de la boîte choisie reste du lot aux reprises.
    let choisi = liens_choisis(whiteboard, selection);
    let (premier, n) = router_une_fois(whiteboard, &choisi, entre_liens, &mut detours);
    if !entre_liens {
        return (premier, n);
    }
    // Un second routage ne doit rien changer (AC-242-4) : le premier reprend son résultat jusqu'à en revoir un.
    let mut vus = vec![premier];
    for _ in 0..REPRISES {
        let suite = router_une_fois(&vus[vus.len() - 1], &choisi, entre_liens, &mut detours).0;
        if let Some(i) = vus.iter().position(|v| *v == suite) {
            // Un résultat stable, ou un cycle : toujours le même de ses membres, d'où qu'on y entre.
            vus.drain(..i);
            let choisi = vus.into_iter().min_by_key(Value::to_string);
            return (choisi.unwrap_or(suite), n);
        }
        vus.push(suite);
    }
    (vus.swap_remove(vus.len() - 1), n)
}

/// Un routage des liens `choisi` ; `entre_liens` : un lien gêné par un autre lien reçoit aussi un détour.
fn router_une_fois(
    whiteboard: &Value,
    choisi: &[bool],
    entre_liens: bool,
    detours: &mut Detours,
) -> (Value, usize) {
    let vide = Vec::new();
    let boites = whiteboard["boxes"].as_array().unwrap_or(&vide);
    let mut liens = whiteboard["links"].as_array().unwrap_or(&vide).clone();
    let mut resultat = whiteboard.clone();
    if liens.is_empty() {
        return (resultat, 0);
    }
    let choisi = choisi.to_vec();
    let n = choisi.iter().filter(|c| **c).count();
    if n == 0 {
        return (resultat, 0);
    }
    let mut actuel: Vec<Choix> = liens.iter().map(depart).collect();
    for ((l, c), _) in liens
        .iter_mut()
        .zip(&actuel)
        .zip(&choisi)
        .filter(|(_, ch)| **ch)
    {
        appliquer(l, c);
    }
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
    let extremes: Vec<(usize, usize)> = liens.iter().map(|l| extremes(boites, l)).collect();
    let rects: Vec<Rect> = boites.iter().map(rect).collect();
    let au_depart = liens.clone();
    let mut calcul = Calcul {
        detours,
        boites,
        rects,
        liens,
        inverses,
        extremes,
        choisi,
        mesures: Vec::new(),
        fleches: whiteboard["arrows"]
            .as_array()
            .unwrap_or(&vide)
            .iter()
            .map(Mesure::fleche_libre)
            .collect(),
    };
    calcul.mesures = (0..calcul.liens.len()).map(|k| calcul.mesure(k)).collect();
    let cout_depart = calcul.total(&calcul.choisi);
    let origine: Vec<Trace> = actuel.iter().map(|c| c.tracer).collect();
    // Les boîtes ne bougent pas : chaque candidat d'un lien est mesuré une fois. Le détour d'un lien dont aucun
    // candidat habituel n'évite les boîtes s'y ajoute, avant les passes.
    let grille = Grille::new(&calcul.rects);
    let liens_a_router: Vec<usize> = (0..calcul.liens.len())
        .filter(|k| calcul.choisi[*k])
        .collect();
    let mut candidats: Vec<Vec<Candidat>> = vec![Vec::new(); calcul.liens.len()];
    let mut detour_calcule = vec![false; calcul.liens.len()];
    for &k in &liens_a_router {
        candidats[k] = choix_possibles(origine[k])
            .into_iter()
            .filter_map(|c| calcul.candidat(k, c))
            .collect();
        let allonges: Vec<Candidat> = candidats[k]
            .iter()
            .flat_map(|c| calcul.allonges(k, c))
            .collect();
        candidats[k].extend(allonges);
        if !candidats[k]
            .iter()
            .any(|c| c.mesure.sur == 0 && c.mesure.pres == 0 && c.mesure.coudes_pres == 0)
        {
            detour_calcule[k] = true;
            let c = calcul.detour(&grille, k, &actuel, entre_liens);
            if let Some(c) = c {
                let allonges = calcul.allonges(k, &c);
                candidats[k].push(c);
                candidats[k].extend(allonges);
            }
        }
        appliquer(&mut calcul.liens[k], &actuel[k]);
        // Le tracé d'origine d'abord, les moins gênés par les boîtes en tête : le coût à battre baisse vite.
        candidats[k].sort_by(|a, b| {
            let rang = |c: &Candidat| {
                (
                    c.choix.tracer != origine[k],
                    c.mesure.sur,
                    c.mesure.superposes,
                    c.mesure.coudes_pres,
                    c.mesure.textes,
                    c.mesure.pres,
                )
            };
            rang(a)
                .cmp(&rang(b))
                .then(a.mesure.longueur.total_cmp(&b.mesure.longueur))
        });
    }
    // Les liens qui partent d'un même point se séparent avant de chercher un autre côté.
    calcul.repartir(&mut actuel);
    // Après les passes, les bouts sont répartis le long des côtés, et un lien qui a encore un défaut avec une
    // boîte ou un autre lien reçoit un détour entre les tracés de ce moment ; les passes reprennent, jusqu'à ce
    // qu'aucun détour nouveau n'en sorte.
    let mut a_revoir = vec![true; calcul.liens.len()];
    for _ in 0..PASSES {
        for _ in 0..PASSES {
            let mut change = false;
            for &k in &liens_a_router {
                if !std::mem::take(&mut a_revoir[k]) {
                    continue;
                }
                let Some(retenu) = calcul.meilleur_choix(k, &candidats[k], &actuel[k], origine[k])
                else {
                    continue;
                };
                appliquer(&mut calcul.liens[k], &retenu.choix);
                actuel[k] = retenu.choix;
                let avant = calcul.mesures[k].eng;
                calcul.mesures[k] = retenu.mesure;
                calcul.marquer(k, avant, &candidats, &mut a_revoir);
                change = true;
            }
            if !change {
                break;
            }
        }
        let mut encore = calcul.repartir(&mut actuel);
        if encore {
            a_revoir.fill(true);
        }
        for &k in &liens_a_router {
            // Un détour en place se revoit aussi : ses voisins partis, un plus court peut s'offrir.
            let a_calculer = if entre_liens {
                !actuel[k].points.is_empty() || calcul.gene(k)
            } else {
                let m = &calcul.mesures[k];
                !detour_calcule[k] && (m.sur > 0 || m.pres > 0 || m.coudes_pres > 0)
            };
            if !a_calculer {
                continue;
            }
            detour_calcule[k] = true;
            let Some(c) = calcul.detour(&grille, k, &actuel, entre_liens) else {
                continue;
            };
            let mut lot = calcul.allonges(k, &c);
            appliquer(&mut calcul.liens[k], &actuel[k]);
            lot.push(c);
            for c in lot {
                if candidats[k].iter().all(|d| d.choix != c.choix) {
                    candidats[k].push(c);
                    a_revoir[k] = true;
                    encore = true;
                }
            }
        }
        if !encore {
            break;
        }
    }
    // Jamais plus de défauts que le départ.
    let pire = calcul.total(&calcul.choisi).comptes[..DEFAUTS] > cout_depart.comptes[..DEFAUTS];
    resultat["links"] = Value::Array(if pire { au_depart } else { calcul.liens });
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
    use crate::agent::jdiag_trace::milieu;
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

    /// La mesure du lien `l` de `w`, telle que le calcul la prend.
    fn mesure_lien(
        w: &Value,
        l: &Value,
        tracer: fn(&[Value], &[Value], &Value) -> Vec<Point>,
    ) -> Mesure {
        let boites = w["boxes"].as_array().unwrap();
        let liens = w["links"].as_array().unwrap();
        let rects: Vec<Rect> = boites.iter().map(rect).collect();
        let pos = |c: &str| boites.iter().position(|b| b["id"] == l[c]).unwrap();
        Mesure::new(
            tracer(boites, liens, l),
            l,
            &rects,
            (pos("from"), pos("to")),
        )
    }

    fn mesures(w: &Value, tracer: fn(&[Value], &[Value], &Value) -> Vec<Point>) -> Vec<Mesure> {
        let liens = w["links"].as_array().unwrap();
        liens.iter().map(|l| mesure_lien(w, l, tracer)).collect()
    }

    /// Les comptes de `mesurer` sur tous les liens (sur une boîte, traits superposés, derniers coudes trop près,
    /// textes couverts, croisements, trop près d'une boîte, trop près d'un autre lien), chaque paire comptée une fois.
    fn defauts_detail(w: &Value) -> [usize; DEFAUTS] {
        let m = mesures(w, trace);
        let mut total = [0; DEFAUTS];
        for (k, x) in m.iter().enumerate() {
            let suivants = m[k + 1..].iter().map(|y| (true, y));
            let c = mesurer(x, 0, suivants, None).unwrap();
            for (t, v) in total.iter_mut().zip(c.comptes) {
                *t += v;
            }
        }
        total
    }

    /// Sur une boîte, traits superposés, liens trop près (d'une boîte ou d'un autre lien), croisements.
    pub(crate) fn defauts(w: &Value) -> (usize, usize, usize, usize) {
        let d = defauts_detail(w);
        (
            d[SUR],
            d[SUPERPOSES],
            d[PRES_BOITE] + d[PRES_LIEN],
            d[CROISEMENTS],
        )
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
                b("Z", 40, 800, 160, 80),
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
        // « M », sur laquelle « l1 » passe, seule choisie : comme « A ».
        let avec_a = router_selection(&w, Some(&sel(&["A"])));
        assert_eq!(router_selection(&w, Some(&sel(&["M"]))), avec_a);
        let (r, n) = router_selection(&w, Some(&sel(&["Z"])));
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
        let mut liens = liens_au_hasard(a, nb, nl, |a| (a.suivant(2) == 0).then_some("orthogonal"));
        // Un lien sur trois a un texte : le compte des textes couverts entre dans « jamais pire ».
        for lien in liens.iter_mut().step_by(3) {
            lien["text"] = json!("un texte assez long");
        }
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

    /// Les défauts du lien `k` mesuré par `m`, les autres liens (`tous`) fixes : sur une boîte, traits superposés,
    /// trop près d'une boîte, trop près d'un autre lien.
    fn defauts_du_lien(tous: &[Mesure], k: usize, m: &Mesure) -> [usize; 4] {
        let autres = tous
            .iter()
            .enumerate()
            .filter(|(j, _)| *j != k)
            .map(|(j, y)| (k < j, y));
        mesurer(m, 0, autres, None).unwrap().genants()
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
            let tous = mesures(&r, trace_mesure);
            for (k, lien) in w["links"].as_array().unwrap().iter().enumerate() {
                let avant = lien.get("route").and_then(Value::as_str);
                let apres = r["links"][k].get("route").and_then(Value::as_str);
                assert!(apres != Some("curved") || avant == Some("curved"), "{lien}");
                if avant == apres || apres != Some("orthogonal") {
                    continue;
                }
                let obtenu = defauts_du_lien(&tous, k, &tous[k]);
                for de in COTES {
                    for vers in COTES {
                        let mut essai = r["links"][k].clone();
                        let e = essai.as_object_mut().unwrap();
                        e.remove("points");
                        e.remove("fromOffset");
                        e.remove("toOffset");
                        e.remove("route");
                        if let Some(rt) = avant {
                            e.insert("route".into(), json!(rt));
                        }
                        e.insert("fromSide".into(), json!(de));
                        e.insert("toSide".into(), json!(vers));
                        let defauts =
                            defauts_du_lien(&tous, k, &mesure_lien(&r, &essai, trace_mesure));
                        assert!(
                            defauts > obtenu,
                            "{lien} {de} {vers} {defauts:?} {obtenu:?} {}",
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

    /// Les objets d'AC-242-14 : « A » enfermée, un seul passage de 20 px vers « B ».
    fn boite_enfermee() -> Vec<Value> {
        vec![
            b("A", 0, 0, 160, 80),
            b("h", -60, -60, 280, 40),
            b("g", -60, 100, 280, 40),
            b("d", -60, -20, 40, 120),
            b("e", 200, -20, 40, 60),
            b("f", 200, 60, 40, 40),
            b("B", 400, 300, 160, 80),
        ]
    }

    /// Un segment horizontal à y = 50 traverse tout le passage entre « e » (jusqu'à 40) et « f » (dès 60).
    fn traverse_le_passage(t: &[Point]) -> bool {
        t.windows(2).any(|s| {
            s[0].1 == 50.0
                && s[1].1 == 50.0
                && s[0].0.min(s[1].0) <= 200.0
                && s[0].0.max(s[1].0) >= 240.0
        })
    }

    #[test]
    fn REQ242_AC14_boite_enfermee_sort_par_le_passage_de_20_px() {
        let w = wb(
            boite_enfermee(),
            vec![l("l1", "A", "B", json!({}))],
            json!({}),
        );
        let (r, _) = router(&w);
        let t = traces(&r).swap_remove(0);
        assert!(traverse_le_passage(&t), "{t:?}");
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

    /// La distance du premier et du dernier coude du tracé `t` à la plus proche des boîtes `rects`, où l'appelant ne
    /// met aucun cadre du lien.
    fn coudes_de_bout(t: &[Point], rects: &[Rect]) -> (f64, f64) {
        let loin = |p: Point| {
            rects
                .iter()
                .map(|r| {
                    let dx = (r.0 - p.0).max(p.0 - r.0 - r.2).max(0.0);
                    let dy = (r.1 - p.1).max(p.1 - r.1 - r.3).max(0.0);
                    dx.hypot(dy)
                })
                .fold(f64::MAX, f64::min)
        };
        assert!(t.len() > 2, "{t:?}");
        (loin(t[1]), loin(t[t.len() - 2]))
    }

    /// La longueur du premier et du dernier segment du tracé `t`.
    fn segments_de_bout(t: &[Point]) -> (f64, f64) {
        let long = |a: Point, b: Point| (a.0 - b.0).hypot(a.1 - b.1);
        (long(t[0], t[1]), long(t[t.len() - 1], t[t.len() - 2]))
    }

    /// Le lien `k` de `w`, à pointe d'arrivée et à deux coudes au moins : `None` s'il n'en est pas un, sinon s'il a
    /// un dernier segment de moins de 40 px qu'on pourrait allonger à 40 px sans plus de défauts.
    fn dernier_segment_a_ecarter(w: &Value, tous: &[Mesure], k: usize) -> Option<bool> {
        let lien = &w["links"][k];
        let t = &tous[k].trace;
        if lien.get("route").and_then(Value::as_str) != Some("orthogonal")
            || degagement(lien)[1] == 0.0
            || t.len() < 4
        {
            return None;
        }
        if segments_de_bout(t).1 >= 40.0 - 1e-6 {
            return Some(false);
        }
        let boites = w["boxes"].as_array().unwrap();
        let rects: Vec<Rect> = boites.iter().map(rect).collect();
        let pos = |c: &str| boites.iter().position(|b| b["id"] == lien[c]).unwrap();
        let (de, vers) = (pos("from"), pos("to"));
        let mut long = t.clone();
        allonger_arrivee(&mut long, rects[vers], 40.0);
        if long == *t {
            return Some(false);
        }
        let comptes = |m: &Mesure| {
            let autres = tous
                .iter()
                .enumerate()
                .filter(|(j, _)| *j != k)
                .map(|(j, y)| (k < j, y));
            mesurer(m, 0, autres, None).unwrap().comptes[..DEFAUTS].to_vec()
        };
        let allonge = Mesure::new(long, lien, &rects, (de, vers));
        Some(comptes(&allonge) <= comptes(&tous[k]))
    }

    /// Les mêmes 50 whiteboards (même graine) servent REQ-242 AC15, AC37 et AC40 et REQ-245 AC4 : chacun est tiré et routé
    /// une fois.
    #[test]
    fn REQ242_AC15_AC37_AC40_REQ245_AC4_cinquante_whiteboards_serres_routes_une_fois() {
        let mut a = Alea(0x9E3779B97F4A7C15);
        let mut avec_points = 0;
        let (mut juges, mut a_ecarter) = (0, 0);
        for _ in 0..50 {
            let nb = 5 + a.suivant(26) as usize;
            let nl = 5 + a.suivant(36) as usize;
            let w = serre(&mut a, nb, nl);
            let (r, _) = router(&w);
            assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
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
                assert!(
                    t.windows(2).all(|s| s[0].0 == s[1].0 || s[0].1 == s[1].1),
                    "{l} {t:?}"
                );
                let f = fusionner_marches(t.clone());
                let defaut = |t: &[Point]| {
                    (0..rects.len()).any(|i| {
                        lien_sur_boite(t, &rects, de, vers, i)
                            || (i != de
                                && i != vers
                                && lien_trop_pres_boite(t, &rects, de, vers, i))
                    })
                };
                // Retirer la marche peut aussi remettre le dernier coude trop près (20 px : trait fin).
                let trop_pres = |t: &[Point]| t.len() > 2 && coudes_de_bout(t, &rects).1 < 20.0;
                assert!(!trop_pres(&t), "dernier coude {l} {t:?}");
                assert!(
                    f == t || defaut(&f) || trop_pres(&f),
                    "marche restante {l} {t:?}"
                );
            }
            bouts_des_coudes(&r);
            assert_eq!(router(&r).0, r);
            let tous = mesures(&r, trace);
            for k in 0..tous.len() {
                if let Some(oui) = dernier_segment_a_ecarter(&r, &tous, k) {
                    juges += 1;
                    a_ecarter += usize::from(oui);
                }
            }
        }
        assert!(avec_points > 0);
        assert!(
            juges > 0 && a_ecarter * 100 <= juges,
            "{a_ecarter} / {juges}"
        );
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
            detour_sans_marche(&libre, &autre, 0, 1, [0.0; 2]),
            Some(vec![(384.0, 40.0), (384.0, 340.0)])
        );
        // « C » descend jusqu'à 34 : le tracé aligné (y = 40) passerait à 6 px d'elle, la marche reste.
        assert_eq!(detour_sans_marche(&libre, &rects, 0, 1, [0.0; 2]), None);
    }

    #[test]
    fn REQ242_AC5_jamais_pire_que_le_depart_et_100_boites_en_moins_de_2_s() {
        let mut a = Alea(0x2545F4914F6CDD1D);
        let mut textes = 0;
        for _ in 0..50 {
            let nb = 5 + a.suivant(26) as usize;
            let nl = 5 + a.suivant(36) as usize;
            let w = aleatoire(&mut a, nb, nl);
            let (r, n) = router(&w);
            assert_eq!(n, nl);
            let (avant, apres) = (defauts_detail(&w), defauts_detail(&r));
            assert!(apres <= avant, "{apres:?} > {avant:?}");
            textes += avant[TEXTES];
            assert_eq!(r["boxes"], w["boxes"]);
        }
        assert!(textes > 0);
        let grand = aleatoire(&mut a, 100, 150);
        let debut = Instant::now();
        let (r, _) = router(&grand);
        let duree = debut.elapsed();
        // Limite du test, trois fois l'objectif de 2 s : la machine peut être occupée (DEC-189).
        assert!(duree.as_secs_f64() < 6.0, "{duree:?}");
        assert!(defauts_detail(&r) <= defauts_detail(&grand));
        assert_eq!(router(&r).0, r);
    }

    #[test]
    fn REQ242_AC4_route_deux_fois_un_whiteboard_qu_un_seul_passage_ne_stabilise_pas() {
        // Le `rang`-ième tirage d'une graine, à 35 puis 26 liens : le premier demande plusieurs reprises, le
        // second tourne en rond entre deux routages.
        type Tirage = fn(&mut Alea, usize, usize) -> Value;
        for (graine, tirage, rang, liens) in [
            (0x36fbefaa6fb125e3, aleatoire as Tirage, 217, 35),
            (0x9E3779B97F4A7C15, serre as Tirage, 283, 26),
        ] {
            let mut a = Alea(graine);
            let mut w = Value::Null;
            for k in 1..=rang {
                let nb = 5 + a.suivant(26) as usize;
                let nl = 5 + a.suivant(36) as usize;
                // Les tirages d'avant ne servent qu'à avancer la graine : les construire suffit.
                let courant = tirage(&mut a, nb, nl);
                if k == rang {
                    w = courant;
                }
            }
            assert_eq!(w["links"].as_array().unwrap().len(), liens);
            let (r, _) = router(&w);
            assert_eq!(router(&r).0, r);
        }
    }

    /// Les tracés de tous les liens de `w`.
    fn traces(w: &Value) -> Vec<Vec<Point>> {
        let boites = w["boxes"].as_array().unwrap();
        let liens = w["links"].as_array().unwrap();
        liens.iter().map(|l| trace(boites, liens, l)).collect()
    }

    #[test]
    fn REQ242_AC23_trois_liens_d_un_cote_deviennent_trois_droites() {
        let boites = vec![
            b("R", 0, 0, 160, 400),
            b("A", 320, 0, 160, 80),
            b("B", 320, 160, 160, 80),
            b("C", 320, 320, 160, 80),
        ];
        let cotes = json!({"route": "orthogonal", "fromSide": "right", "toSide": "left"});
        let liens = vec![
            l("l1", "R", "A", cotes.clone()),
            l("l2", "R", "B", cotes.clone()),
            l("l3", "R", "C", cotes),
        ];
        let (r, n) = router(&wb(boites, liens, json!({})));
        assert_eq!(n, 3);
        assert_eq!(
            traces(&r),
            [40.0, 200.0, 360.0].map(|y| vec![(160.0, y), (320.0, y)]),
            "{r}"
        );
        let ecarts: Vec<Option<i64>> = (0..3)
            .map(|k| r["links"][k].get("fromOffset").and_then(Value::as_i64))
            .collect();
        assert_eq!(ecarts, [Some(-160), None, Some(160)], "{r}");
        for lien in r["links"].as_array().unwrap() {
            assert!(
                lien.get("points").is_none() && lien.get("toOffset").is_none(),
                "{lien}"
            );
        }
        assert_eq!(router(&r).0, r);
    }

    #[test]
    fn REQ242_AC23_liens_coudes_sans_cotes_repartis_comme_les_autres() {
        let boites = vec![
            b("R", 0, 0, 160, 400),
            b("A", 320, 0, 160, 80),
            b("B", 320, 160, 160, 80),
            b("C", 320, 320, 160, 80),
        ];
        let sans = json!({"route": "orthogonal"});
        let lien = |id: &str, vers: &str, extra: &Value| l(id, "R", vers, extra.clone());
        let ecarts = |r: &Value| -> Vec<Option<i64>> {
            (0..3)
                .map(|k| r["links"][k].get("fromOffset").and_then(Value::as_i64))
                .collect()
        };
        let w = wb(
            boites.clone(),
            vec![
                lien("lA", "A", &sans),
                lien("lB", "B", &sans),
                lien("lC", "C", &sans),
            ],
            json!({}),
        );
        let (r, _) = router(&w);
        assert_eq!(ecarts(&r), [Some(-160), None, Some(160)], "{r}");
        assert_eq!(
            traces(&r),
            [40.0, 200.0, 360.0].map(|y| vec![(160.0, y), (320.0, y)]),
            "{r}"
        );
        for k in [0, 2] {
            let lien = &r["links"][k];
            assert_eq!(
                (&lien["fromSide"], &lien["toSide"]),
                (&json!("right"), &json!("left"))
            );
        }
        // Des voisins hors de la sélection, sans côtés : vus à leur place, ils ne changent pas.
        let cotes = json!({"route": "orthogonal", "fromSide": "right", "toSide": "left"});
        let w = wb(
            boites,
            vec![
                lien("lA", "A", &cotes),
                lien("lB", "B", &sans),
                lien("lC", "C", &sans),
            ],
            json!({}),
        );
        let (r, _) = router_selection(&w, Some(&["lA".to_string()].into()));
        assert_eq!(r["links"][0]["fromOffset"], -160, "{r}");
        assert_eq!(r["links"][1], w["links"][1]);
        assert_eq!(r["links"][2], w["links"][2]);
    }

    /// Les objets d'AC-242-24 : « A » et six liens coudés vers six boîtes à sa droite.
    fn six_liens_d_un_cote() -> (Vec<Value>, Vec<Value>) {
        let mut boites = vec![b("A", 0, 0, 160, 80)];
        let ys = [-300, -180, -60, 60, 180, 300];
        boites.extend(
            ys.iter()
                .enumerate()
                .map(|(i, y)| b(&format!("c{i}"), 400, *y, 160, 80)),
        );
        let cotes = json!({"route": "orthogonal", "fromSide": "right", "toSide": "left"});
        let liens = (0..6)
            .map(|i| l(&format!("l{i}"), "A", &format!("c{i}"), cotes.clone()))
            .collect();
        (boites, liens)
    }

    /// Ajoute `n` liens droits, chacun entre deux boîtes à lui, loin à droite des autres objets (AC-242-29).
    fn liens_au_loin(boites: &mut Vec<Value>, liens: &mut Vec<Value>, n: i64) {
        for i in 0..n {
            let (de, vers) = (format!("g{i}"), format!("d{i}"));
            boites.push(b(&de, 2000, 200 * i, 160, 80));
            boites.push(b(&vers, 2400, 200 * i, 160, 80));
            liens.push(l(&format!("m{i}"), &de, &vers, json!({})));
        }
    }

    #[test]
    fn REQ242_AC29_les_detours_evitent_les_autres_liens_jusqu_a_60_liens() {
        let (mut boites, mut liens) = six_liens_d_un_cote();
        liens_au_loin(&mut boites, &mut liens, 54);
        assert_eq!(liens.len(), 60);
        let (r, _) = router(&wb(boites.clone(), liens.clone(), json!({})));
        let six = &r["links"].as_array().unwrap()[..6];
        let (_, superposes, _, croisements) = defauts(&r);
        assert_eq!((superposes, croisements), (0, 0), "{six:?}");
        assert!(six.iter().any(|l| l.get("points").is_some()), "{six:?}");
        assert_eq!(router(&r).0, r);

        boites.extend([
            b("P", 2000, -1000, 160, 80),
            b("Q", 2480, -1000, 160, 80),
            b("O", 2240, -1040, 160, 240),
        ]);
        for lien in &mut liens[..6] {
            lien["ends"] = json!("none");
        }
        liens.push(l("l61", "P", "Q", json!({})));
        let (r, _) = router(&wb(boites, liens, json!({})));
        let liens = r["links"].as_array().unwrap();
        let six = &liens[..6];
        assert!(six.iter().all(|l| l.get("points").is_none()), "{six:?}");
        assert!(six.iter().any(|l| l.get("fromOffset").is_some()), "{six:?}");
        assert!(liens[60].get("points").is_some(), "{}", liens[60]);
        // Aucun lien sur une boîte : le 61e contourne donc « O ».
        assert_eq!(liens_sur_une_boite(&r), 0, "{}", liens[60]);
        assert_eq!(router(&r).0, r);
    }

    #[test]
    fn REQ242_AC24_six_liens_d_un_cote_se_separent_sans_croisement() {
        let (boites, liens) = six_liens_d_un_cote();
        let w = wb(boites, liens, json!({}));
        let (r, _) = router(&w);
        let (sur, superposes, _, croisements) = defauts(&r);
        assert_eq!((superposes, croisements, sur), (0, 0, 0), "{r}");
        assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
        // Six départs sur le contour de « A », à 16 px au moins les uns des autres.
        let departs: Vec<Point> = traces(&r).iter().map(|t| t[0]).collect();
        for (i, p) in departs.iter().enumerate() {
            let bord = (p.0 == 0.0 || p.0 == 160.0) && (0.0..=80.0).contains(&p.1)
                || (p.1 == 0.0 || p.1 == 80.0) && (0.0..=160.0).contains(&p.0);
            assert!(bord, "{departs:?}");
            for q in &departs[i + 1..] {
                assert!((p.0 - q.0).hypot(p.1 - q.1) >= 16.0, "{departs:?}");
            }
        }
        assert_eq!(router(&r).0, r);
    }

    #[test]
    fn REQ242_AC25_deux_eventails_restent_sans_croisement() {
        let mut boites = vec![b("V", 360, 0, 320, 100), b("E", 360, 140, 320, 120)];
        boites.extend((0..4).map(|i| b(&format!("g{i}"), 0, 140 + 100 * i, 320, 80)));
        boites.extend((0..6).map(|i| b(&format!("d{i}"), 760, 140 + 100 * i, 320, 80)));
        let cotes = |de: &str, vers: &str| json!({"fromSide": de, "toSide": vers});
        let mut liens = vec![l("e", "V", "E", cotes("bottom", "top"))];
        liens.extend((0..4).map(|i| {
            l(
                &format!("lg{i}"),
                "V",
                &format!("g{i}"),
                cotes("left", "right"),
            )
        }));
        liens.extend((0..6).map(|i| {
            l(
                &format!("ld{i}"),
                "V",
                &format!("d{i}"),
                cotes("right", "left"),
            )
        }));
        let w = wb(boites, liens, json!({}));
        assert_eq!(defauts(&w).3, 0);
        let (r, _) = router(&w);
        let (_, superposes, _, croisements) = defauts(&r);
        assert_eq!((croisements, superposes), (0, 0), "{r}");
        assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
        assert_eq!(router(&r).0, r);
    }

    #[test]
    fn REQ242_AC26_le_texte_d_un_lien_ne_couvre_plus_de_boite() {
        let boites = vec![
            b("A", 0, 0, 160, 80),
            b("B", 0, 400, 160, 80),
            b("C", 120, 210, 160, 60),
        ];
        let lien = json!({"route": "orthogonal", "fromSide": "bottom", "toSide": "top",
            "text": "un texte assez long"});
        let w = wb(boites, vec![l("l1", "A", "B", lien)], json!({}));
        assert_eq!(avertissements(&w), ["- Text of link l1 overlaps box C."]);
        let (r, _) = router(&w);
        assert_eq!(avertissements(&r), Vec::<String>::new(), "{r}");
        // Le routage déplace le lien, jamais le texte seul : le texte reste celui du lien, sans place à lui, au
        // milieu du nouveau tracé, qui n'est plus celui d'avant.
        let lien = r["links"][0].as_object().unwrap();
        assert_eq!(lien["text"], "un texte assez long");
        let cles = [
            "id",
            "from",
            "to",
            "text",
            "route",
            "fromSide",
            "toSide",
            "fromOffset",
            "toOffset",
            "points",
        ];
        assert!(lien.keys().all(|c| cles.contains(&c.as_str())), "{r}");
        assert_eq!(milieu(&traces(&w)[0]), (80.0, 240.0));
        assert_eq!(milieu(&traces(&r)[0]), (-40.0, 240.0), "{r}");
        assert_eq!(r["boxes"], w["boxes"]);
    }

    #[test]
    fn REQ242_AC17_les_bouts_des_liens_hors_selection_ne_bougent_pas() {
        let boites = vec![
            b("R", 0, 0, 160, 400),
            b("A", 320, 0, 160, 80),
            b("B", 320, 160, 160, 80),
        ];
        let cotes = json!({"fromSide": "right", "toSide": "left"});
        let liens = vec![l("l1", "R", "A", cotes.clone()), l("l2", "R", "B", cotes)];
        let w = wb(boites, liens, json!({}));
        let sel: HashSet<String> = ["l1".to_string()].into();
        let (r, _) = router_selection(&w, Some(&sel));
        assert_eq!(r["links"][1], w["links"][1]);
        assert_eq!(r["links"][0]["fromOffset"], -160, "{r}");
    }

    #[test]
    fn REQ242_AC5_les_textes_de_deux_liens_ne_se_recouvrent_plus() {
        let boites = vec![
            b("A", 0, 0, 40, 40),
            b("B", 400, 0, 40, 40),
            b("C", 0, 40, 40, 40),
            b("D", 400, 40, 40, 40),
        ];
        let coude = |t: &str| json!({"route": "orthogonal", "text": t});
        let liens = vec![
            l("l1", "A", "B", coude("bon\njour\nici")),
            l("l2", "C", "D", coude("bon\nsoir\nici")),
        ];
        let w = wb(boites, liens, json!({}));
        assert_eq!(avertissements(&w), ["- Texts of links l1 and l2 overlap."]);
        let (r, _) = router(&w);
        assert_eq!(avertissements(&r), Vec::<String>::new(), "{r}");
    }

    #[test]
    fn REQ242_AC23_un_lien_seul_reste_au_milieu_ou_garde_son_ecart() {
        let boites = vec![b("A", 0, 0, 160, 200), b("B", 400, 0, 160, 200)];
        let lien = |extra: Value| wb(boites.clone(), vec![l("l1", "A", "B", extra)], json!({}));
        let w = lien(json!({"fromSide": "right", "toSide": "left"}));
        assert_eq!(router(&w).0, w);
        let w = lien(json!({"fromSide": "right", "toSide": "left",
            "fromOffset": 30, "toOffset": 30}));
        assert_eq!(router(&w).0, w);
    }
    #[test]
    fn REQ242_AC30_toute_forme_est_contournee_comme_une_boite() {
        // Le tracé routé de « l1 » avec « C », de forme `forme`, entre « A » et « B » (objets d'AC-242-13).
        let route = |forme: &str| {
            let mut c = b("C", 240, -40, 160, 240);
            c["shape"] = json!(forme);
            if forme == "image" {
                c["image"] = json!(IMAGE);
            }
            let boites = vec![b("A", 0, 0, 160, 80), b("B", 480, 0, 160, 80), c];
            let w = wb(boites, vec![l("l1", "A", "B", json!({}))], json!({}));
            let (r, n) = router(&w);
            assert_eq!((n, liens_trop_pres_d_une_boite(&r)), (1, 0), "{forme}");
            assert_eq!(liens_sur_une_boite(&r), 0, "{forme}");
            (traces(&r), r["links"].clone())
        };
        let attendu = route("rectangle");
        for forme in ["image", "text", "note", "ellipse", "database"] {
            assert_eq!(route(forme), attendu, "{forme}");
        }
    }

    const IMAGE: &str = "data:image/png;base64,iVBORw0KGgo=";

    #[test]
    fn REQ242_AC31_image_seule_choisie_les_liens_qui_la_traversent_la_contournent() {
        let mut b5 = b("b5", 656, -349, 201, 339);
        b5["shape"] = json!("image");
        b5["image"] = json!(IMAGE);
        let boites = vec![
            b("b1", 930, -627, 160, 80),
            b("b2", 922, -171, 160, 80),
            b("b3", 373, -169, 160, 80),
            b("b4", 371, -371, 160, 80),
            b5,
        ];
        let coude =
            |de: &str, vers: &str| json!({"route": "orthogonal", "fromSide": de, "toSide": vers});
        let liens = vec![
            l("l1", "b2", "b3", coude("left", "right")),
            l("l2", "b3", "b1", coude("bottom", "right")),
            l("l3", "b4", "b2", coude("right", "left")),
            l("l4", "b2", "b5", json!({})),
        ];
        let w = wb(boites, liens, json!({}));
        let dessus = |w: &Value| {
            avertissements(w)
                .iter()
                .filter(|m| m.contains("passes over box"))
                .count()
        };
        assert_eq!(dessus(&w), 3, "{:?}", avertissements(&w));
        let sel: HashSet<String> = ["b5".to_string()].into();
        let (r, n) = router_selection(&w, Some(&sel));
        assert_eq!((n, dessus(&r)), (4, 0), "{:?}", avertissements(&r));
        assert_eq!(r["boxes"], w["boxes"]);
        let (r, n) = router(&w);
        assert_eq!((n, dessus(&r)), (4, 0), "{:?}", avertissements(&r));
    }

    /// Les objets d'AC-242-35, le lien avec les clés `extra` : son tracé routé et le whiteboard, après avoir
    /// vérifié qu'il ne passe sur aucune boîte, qu'aucune n'a bougé et qu'un second routage ne change rien.
    fn route_sous_c(extra: Value) -> (Vec<Point>, Value) {
        let boites = vec![
            b("A", 0, 0, 160, 80),
            b("B", 480, 0, 160, 80),
            b("C", 240, -400, 160, 480),
        ];
        let mut lien = json!({"route": "orthogonal", "fromSide": "bottom", "toSide": "bottom"});
        for (k, v) in extra.as_object().unwrap() {
            lien[k] = v.clone();
        }
        let w = wb(boites, vec![l("l1", "A", "B", lien)], json!({}));
        let (r, _) = router(&w);
        assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
        assert_eq!(r["boxes"], w["boxes"]);
        assert_eq!(router(&r).0, r);
        (traces(&r).swap_remove(0), r)
    }

    /// Le segment horizontal de hauteur `y` qui passe sous « C ».
    fn passe_sous_c(t: &[Point], y: f64) -> bool {
        t.windows(2).any(|s| {
            s[0].1 == y && s[1].1 == y && s[0].0.min(s[1].0) <= 240.0 && s[0].0.max(s[1].0) >= 400.0
        })
    }

    #[test]
    fn REQ242_AC35_dernier_coude_a_quatre_longueurs_de_pointe_selon_l_epaisseur_et_les_bouts() {
        let rects = [
            (0.0, 0.0, 160.0, 80.0),
            (480.0, 0.0, 160.0, 80.0),
            (240.0, -400.0, 160.0, 480.0),
        ];
        let (t, _) = route_sous_c(json!({}));
        assert!(segments_de_bout(&t).1 >= 40.0, "{t:?}");
        let (t, _) = route_sous_c(json!({"weight": "medium"}));
        assert!(segments_de_bout(&t).1 >= 42.0, "{t:?}");
        assert!(coudes_de_bout(&t, &rects).1 >= 28.0, "{t:?}");
        // Épais : par le bas de « B », 72 px sous « C ».
        let (t, r) = route_sous_c(json!({"weight": "thick"}));
        assert!(passe_sous_c(&t, 152.0), "{t:?}");
        assert_eq!(segments_de_bout(&t).1, 72.0, "{t:?}");
        assert_eq!(r["links"][0]["toSide"], "bottom", "{r}");
        assert_eq!(
            r["links"][0]["points"],
            json!([[80, 152], [560, 152]]),
            "{r}"
        );
        let (t, r) = route_sous_c(json!({"weight": "thick", "ends": "none"}));
        assert!(r["links"][0].get("points").is_none(), "{r}");
        assert!(passe_sous_c(&t, 96.0), "{t:?}");
        let (t, _) = route_sous_c(json!({"weight": "thick", "ends": "start"}));
        assert!(segments_de_bout(&t).0 >= 72.0, "{t:?}");
        let (t, _) = route_sous_c(json!({"weight": "thick", "ends": "both"}));
        let (premier, dernier) = segments_de_bout(&t);
        assert!(premier >= 72.0 && dernier >= 72.0, "{t:?}");
    }

    #[test]
    fn REQ242_AC35_au_dela_de_60_liens_le_dernier_coude_reste_a_36_px() {
        let mut boites = vec![
            b("A", 0, 0, 160, 80),
            b("B", 480, 0, 160, 80),
            b("C", 240, -400, 160, 480),
        ];
        let rects: Vec<Rect> = boites.iter().map(rect).collect();
        let lien = json!({"route": "orthogonal", "fromSide": "bottom", "toSide": "bottom",
            "weight": "thick"});
        let mut liens = vec![l("l1", "A", "B", lien)];
        liens_au_loin(&mut boites, &mut liens, 60);
        let (r, _) = router(&wb(boites, liens, json!({})));
        let t = traces(&r).swap_remove(0);
        assert!(coudes_de_bout(&t, &rects).1 >= 36.0, "{t:?}");

        // Six liens de « A » à deux pointes : répartis sur ses côtés après les passes, ceux dont un coude reste trop
        // près reçoivent alors un détour.
        let mut boites = vec![b("A", 0, 0, 160, 80)];
        boites.extend((0..6).map(|i| b(&format!("c{i}"), 220, -200 + 120 * i, 160, 80)));
        let rects: Vec<Rect> = boites.iter().map(rect).collect();
        let lien = json!({"route": "orthogonal", "weight": "thick", "ends": "both"});
        let mut liens: Vec<Value> = (0..6)
            .map(|i| l(&format!("l{i}"), "A", &format!("c{i}"), lien.clone()))
            .collect();
        liens_au_loin(&mut boites, &mut liens, 55);
        let (r, _) = router(&wb(boites, liens, json!({})));
        for t in traces(&r).iter().take(6).filter(|t| t.len() > 2) {
            let (premier, dernier) = coudes_de_bout(t, &rects);
            assert!(premier >= 36.0 && dernier >= 36.0, "{t:?}");
        }
    }

    #[test]
    fn REQ242_AC36_dernier_coude_loin_aussi_d_une_boite_que_le_lien_ne_relie_pas() {
        let boites = vec![
            b("A", 0, 0, 160, 80),
            b("B", 400, 300, 160, 80),
            b("N", 100, 365, 160, 80),
        ];
        let rects: Vec<Rect> = boites.iter().map(rect).collect();
        let lien = json!({"route": "orthogonal", "fromSide": "bottom", "toSide": "left",
            "weight": "thick"});
        let w = wb(boites, vec![l("l1", "A", "B", lien)], json!({}));
        let avant = coudes_de_bout(&traces(&w)[0], &rects).1;
        assert!((avant - 32.0).abs() < 0.1, "{avant}");
        let (r, _) = router(&w);
        let t = traces(&r).swap_remove(0);
        assert!(coudes_de_bout(&t, &rects).1 >= 36.0, "{t:?}");
        assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
        assert_eq!(r["boxes"], w["boxes"]);
        assert_eq!(router(&r).0, r);
    }

    #[test]
    fn REQ242_AC37_sans_place_pour_le_dernier_coude_le_lien_est_route_au_mieux() {
        let lien = l("l1", "B", "A", json!({"weight": "thick"}));
        let w = wb(boite_enfermee(), vec![lien], json!({}));
        let (r, n) = router(&w);
        assert_eq!(n, 1);
        let t = traces(&r).swap_remove(0);
        assert!(traverse_le_passage(&t), "{t:?}");
        assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
        assert_eq!(router(&r).0, r);
    }

    #[test]
    fn REQ242_AC39_le_cas_signale_a_ses_derniers_coudes_a_40_px() {
        let mut b5 = b("b5", 678, -539, 201, 339);
        b5["shape"] = json!("image");
        b5["image"] = json!(IMAGE);
        let boites = vec![
            b("b1", 1041, -81, 160, 80),
            b("b2", 1034, -627, 160, 80),
            b("b3", 339, -76, 160, 80),
            b("b4", 394, -453, 160, 80),
            b5,
        ];
        let coude =
            |de: &str, vers: &str| json!({"route": "orthogonal", "fromSide": de, "toSide": vers});
        let droit = json!({"fromSide": "center", "toSide": "center"});
        let liens = vec![
            l("l1", "b1", "b2", coude("right", "right")),
            l("l2", "b2", "b3", coude("top", "left")),
            l("l3", "b3", "b1", coude("right", "left")),
            l("l4", "b4", "b2", coude("top", "left")),
            l("l5", "b4", "b1", coude("bottom", "top")),
            l("l6", "b4", "b3", droit.clone()),
            l("l7", "b2", "b5", droit),
        ];
        let w = wb(boites, liens, json!({}));
        let (r, _) = router(&w);
        let mut juges = 0;
        for (lien, t) in r["links"].as_array().unwrap().iter().zip(traces(&r)) {
            if lien.get("route").and_then(Value::as_str) == Some("orthogonal") && t.len() > 2 {
                juges += 1;
                assert!(segments_de_bout(&t).1 >= 40.0, "{lien} {t:?}");
            }
        }
        assert!(juges > 0, "{r}");
        assert_eq!(avertissements(&r), Vec::<String>::new(), "{r}");
        assert_eq!(informations(&r), Vec::<String>::new(), "{r}");
        assert_eq!(r["boxes"], w["boxes"]);
        assert_eq!(router(&r).0, r);
    }

    #[test]
    fn REQ242_AC41_le_dernier_segment_fait_40_px_quand_il_y_a_la_place() {
        let boites = vec![
            b("A", 0, 0, 160, 80),
            b("C", 0, 200, 160, 80),
            b("B", 0, 400, 160, 80),
        ];
        let lien = json!({"route": "orthogonal", "fromSide": "left", "toSide": "left"});
        let liens = vec![l("l1", "A", "B", lien)];
        let w = wb(boites.clone(), liens.clone(), json!({}));
        let (r, _) = router(&w);
        let t = traces(&r).swap_remove(0);
        // À côté de « C » (x de 0 à 160, y de 200 à 280), à 40 px d'un de ses bords.
        assert!(
            t.windows(2).any(|s| (s[0].0 == -40.0 || s[0].0 == 200.0)
                && s[1].0 == s[0].0
                && s[0].1.min(s[1].1) <= 200.0
                && s[0].1.max(s[1].1) >= 280.0),
            "{t:?}"
        );
        assert_eq!(segments_de_bout(&t).1, 40.0, "{t:?}");
        assert_eq!(router(&r).0, r);
        // Deux boîtes serrent le passage à 36 px : routé au mieux.
        let mut serrees = boites;
        serrees.extend([b("G", -196, 0, 160, 480), b("D", 196, 0, 160, 480)]);
        let w = wb(serrees, liens, json!({}));
        let (r, n) = router(&w);
        assert_eq!(n, 1);
        assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
        assert_eq!(r["boxes"], w["boxes"]);
        assert_eq!(router(&r).0, r);
    }

    fn fleche(id: &str, (x1, y1): (i64, i64), (x2, y2): (i64, i64)) -> Value {
        json!({"id": id, "x1": x1, "y1": y1, "x2": x2, "y2": y2})
    }

    /// Traits superposés et croisements entre le premier lien de `w` et sa première flèche libre.
    fn avec_la_fleche(w: &Value) -> (usize, usize) {
        let a = &w["arrows"][0];
        let point = |x: &str, y: &str| (a[x].as_f64().unwrap(), a[y].as_f64().unwrap());
        let fleche = vec![point("x1", "y1"), point("x2", "y2")];
        let lien = traces(w).swap_remove(0);
        let (superposes, _, croisements) = defauts_paire(
            (&lien, &Morceaux::new(&lien)),
            (&fleche, &Morceaux::new(&fleche)),
        );
        (superposes, croisements)
    }

    #[test]
    fn REQ242_AC32_les_fleches_libres_sont_evitees_et_ne_bougent_pas() {
        let cotes = json!({"route": "orthogonal", "fromSide": "right", "toSide": "left"});
        for (y, haut, bas, avant) in [(200, 60, 220, (1, 0)), (0, 20, 60, (0, 1))] {
            let boites = vec![b("A", 0, 0, 160, 80), b("B", 400, y, 160, 80)];
            let w = wb(
                boites,
                vec![l("l1", "A", "B", cotes.clone())],
                json!({"arrows": [fleche("f1", (280, haut), (280, bas))]}),
            );
            assert_eq!(avec_la_fleche(&w), avant, "B en y = {y}");
            let (r, n) = router(&w);
            assert_eq!(n, 1);
            assert_eq!(avec_la_fleche(&r), (0, 0), "{r}");
            assert_eq!(r["arrows"], w["arrows"]);
            assert_eq!(router(&r).0, r);
        }
        // Objets d'AC-242-13 : la flèche barre le détour que le lien prendrait au-dessus de « C ».
        for (debut, fin) in [((240, -56), (400, -56)), ((320, -120), (320, -45))] {
            let boites = vec![
                b("A", 0, 0, 160, 80),
                b("B", 480, 0, 160, 80),
                b("C", 240, -40, 160, 240),
            ];
            let w = wb(
                boites,
                vec![l("l1", "A", "B", json!({}))],
                json!({"arrows": [fleche("f1", debut, fin)]}),
            );
            let (r, _) = router(&w);
            assert_eq!(avec_la_fleche(&r), (0, 0), "{r}");
            assert_eq!(r["arrows"], w["arrows"]);
            assert_eq!(router(&r).0, r);
        }
        // Un bout de flèche au bout d'un lien ne compte pas comme deux liens au même point.
        let lien = Mesure::new(vec![(0.0, 0.0), (100.0, 0.0)], &Value::Null, &[], (0, 0));
        let f = Mesure::fleche_libre(&fleche("f1", (100, 0), (100, 80)));
        let cout = mesurer(&lien, 0, std::iter::once((true, &f)), None).unwrap();
        assert_eq!(cout.comptes[MEME_POINT], 0);
        let mut a = Alea(0x2545F4914F6CDD1D);
        let mut w = aleatoire(&mut a, 100, 60);
        let mut point = || (a.suivant(2000) as i64, a.suivant(2000) as i64);
        let fleches: Vec<Value> = (0..60)
            .map(|i| fleche(&format!("f{i}"), point(), point()))
            .collect();
        w["arrows"] = json!(fleches);
        let debut = Instant::now();
        let (r, n) = router(&w);
        let duree = debut.elapsed();
        // Limite du test, trois fois l'objectif de 2 s : la machine peut être occupée (DEC-189).
        assert!(duree.as_secs_f64() < 6.0, "{duree:?}");
        assert_eq!(n, 60);
        assert_eq!(r["arrows"], w["arrows"]);
    }
}
