//! Réorganisation des boîtes d'un whiteboard en couches (REQ-243, DEC-145) : seules les positions `x` et `y`
//! des boîtes changent, puis les liens sont routés (`jdiag_routage`).

use super::jdiag;
use super::jdiag_controle::rect;
use super::jdiag_routage::{lire_whiteboard, router_selection};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};

const ECART_COUCHES: i64 = 80;
const ECART_BOITES: i64 = 40;
const PLACE_DE_PASSAGE: i64 = 40;
const PASSES: usize = 8;

/// Liens (de, vers) entre deux boîtes distinctes, dans l'ordre de la liste.
fn aretes(whiteboard: &Value) -> Vec<(usize, usize)> {
    let vide = Vec::new();
    let boites = whiteboard["boxes"].as_array().unwrap_or(&vide);
    let index: HashMap<&str, usize> = boites
        .iter()
        .enumerate()
        .filter_map(|(i, b)| b["id"].as_str().map(|s| (s, i)))
        .collect();
    whiteboard["links"]
        .as_array()
        .unwrap_or(&vide)
        .iter()
        .filter_map(|l| {
            let de = *index.get(l["from"].as_str()?)?;
            let vers = *index.get(l["to"].as_str()?)?;
            (de != vers).then_some((de, vers))
        })
        .collect()
}

/// Oriente les liens sans boucle : un parcours en profondeur, dans l'ordre des boîtes, retourne les liens qui
/// remontent vers une boîte en cours de visite.
fn sans_boucle(n: usize, aretes: &[(usize, usize)]) -> Vec<(usize, usize)> {
    let mut sortants: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (k, (de, _)) in aretes.iter().enumerate() {
        sortants[*de].push(k);
    }
    let mut etat = vec![0u8; n]; // 0 : à voir, 1 : en cours, 2 : fini
    let mut orientes = aretes.to_vec();
    for debut in 0..n {
        if etat[debut] != 0 {
            continue;
        }
        etat[debut] = 1;
        let mut pile = vec![(debut, 0usize)];
        while let Some(&mut (u, ref mut prochain)) = pile.last_mut() {
            if let Some(&k) = sortants[u].get(*prochain) {
                *prochain += 1;
                let v = aretes[k].1;
                match etat[v] {
                    1 => orientes[k] = (v, u),
                    0 => {
                        etat[v] = 1;
                        pile.push((v, 0));
                    }
                    _ => {}
                }
            } else {
                etat[u] = 2;
                pile.pop();
            }
        }
    }
    orientes
}

/// Couche de chaque boîte reliée (plus long chemin depuis les boîtes sans lien entrant) ; `None` sans lien.
fn couches(n: usize, orientes: &[(usize, usize)]) -> Vec<Option<usize>> {
    let mut entrants = vec![0usize; n];
    let mut sortants: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut relie = vec![false; n];
    for &(u, v) in orientes {
        entrants[v] += 1;
        sortants[u].push(v);
        relie[u] = true;
        relie[v] = true;
    }
    let mut couche = vec![0usize; n];
    let mut file: VecDeque<usize> = (0..n).filter(|&i| relie[i] && entrants[i] == 0).collect();
    while let Some(u) = file.pop_front() {
        for &v in &sortants[u] {
            couche[v] = couche[v].max(couche[u] + 1);
            entrants[v] -= 1;
            if entrants[v] == 0 {
                file.push_back(v);
            }
        }
    }
    (0..n).map(|i| relie[i].then_some(couche[i])).collect()
}

fn croisements(segments: &[Vec<(usize, usize)>]) -> usize {
    segments
        .iter()
        .map(|s| {
            let mut c = 0;
            for (i, a) in s.iter().enumerate() {
                for b in &s[i + 1..] {
                    if (a.0 < b.0 && a.1 > b.1) || (a.0 > b.0 && a.1 < b.1) {
                        c += 1;
                    }
                }
            }
            c
        })
        .sum()
}

/// Ordre des nœuds dans chaque couche : ordre d'avant (`depart`, à égalité les places de passage d'abord ; les
/// `reelles` premiers nœuds sont des boîtes), puis barycentres en allers et retours ; on
/// garde l'ordre qui a le moins de croisements entre couches voisines.
fn ordonner(
    mut couches: Vec<Vec<usize>>,
    segments: &[(usize, usize)],
    depart: &[f64],
    reelles: usize,
) -> Vec<Vec<usize>> {
    let total = depart.len();
    for c in couches.iter_mut() {
        c.sort_by(|a, b| {
            depart[*a]
                .total_cmp(&depart[*b])
                .then((*a >= reelles).cmp(&(*b >= reelles)).reverse())
                .then(a.cmp(b))
        });
    }
    let nb = couches.len();
    let mut haut: Vec<Vec<usize>> = vec![Vec::new(); total];
    let mut bas: Vec<Vec<usize>> = vec![Vec::new(); total];
    for &(a, b) in segments {
        bas[a].push(b);
        haut[b].push(a);
    }
    let mut rang = vec![0usize; total];
    let majrang = |couches: &[Vec<usize>], rang: &mut Vec<usize>| {
        for c in couches {
            for (r, &v) in c.iter().enumerate() {
                rang[v] = r;
            }
        }
    };
    let compter = |couches: &[Vec<usize>], rang: &[usize]| {
        let mut parcouche = vec![Vec::new(); nb];
        for k in 0..nb {
            for &v in &couches[k] {
                for &w in &bas[v] {
                    parcouche[k].push((rang[v], rang[w]));
                }
            }
        }
        croisements(&parcouche)
    };
    majrang(&couches, &mut rang);
    let mut meilleur = couches.clone();
    let mut meilleur_cout = compter(&couches, &rang);
    for passe in 0..PASSES {
        if meilleur_cout == 0 {
            break;
        }
        let descend = passe % 2 == 0;
        let ordre: Vec<usize> = if descend {
            (1..nb).collect()
        } else {
            (0..nb.saturating_sub(1)).rev().collect()
        };
        for k in ordre {
            let voisins = if descend { &haut } else { &bas };
            let cle = |v: usize| -> f64 {
                let w = &voisins[v];
                if w.is_empty() {
                    rang[v] as f64
                } else {
                    w.iter().map(|&x| rang[x] as f64).sum::<f64>() / w.len() as f64
                }
            };
            let cles: HashMap<usize, f64> = couches[k].iter().map(|&v| (v, cle(v))).collect();
            couches[k].sort_by(|a, b| cles[a].total_cmp(&cles[b]));
            for (r, &v) in couches[k].iter().enumerate() {
                rang[v] = r;
            }
        }
        let cout = compter(&couches, &rang);
        if cout < meilleur_cout {
            meilleur_cout = cout;
            meilleur = couches.clone();
        }
    }
    meilleur
}

/// Réorganise les boîtes (whiteboard valide, tel que lu par `jdiag.rs`) puis route les liens. Rend le whiteboard,
/// le nombre de boîtes réorganisées (toutes, s'il y a un lien) et celui des liens routés.
pub fn reorganiser(whiteboard: &Value) -> (Value, usize, usize) {
    reorganiser_selection(whiteboard, None)
}

/// Comme `reorganiser`, limité à une sélection (REQ-243) : seules les boîtes choisies bougent, rangées d'après
/// les liens qui en relient deux ; puis les liens de la sélection sont routés. `None` ou vide : tout.
pub fn reorganiser_selection(
    whiteboard: &Value,
    selection: Option<&HashSet<String>>,
) -> (Value, usize, usize) {
    let selection = selection.filter(|s| !s.is_empty());
    let Some(choisies) = selection else {
        return match disposer(whiteboard) {
            None => (whiteboard.clone(), 0, 0),
            Some((place, n)) => {
                let (route, liens) = router_selection(&place, None);
                (route, n, liens)
            }
        };
    };
    let vide = Vec::new();
    let boites = whiteboard["boxes"].as_array().unwrap_or(&vide);
    let est_choisie = |b: &Value| b["id"].as_str().is_some_and(|i| choisies.contains(i));
    let mut sous = whiteboard.clone();
    sous["boxes"] = Value::Array(boites.iter().filter(|b| est_choisie(b)).cloned().collect());
    sous["links"] = Value::Array(
        whiteboard["links"]
            .as_array()
            .unwrap_or(&vide)
            .iter()
            .filter(|l| {
                [&l["from"], &l["to"]]
                    .iter()
                    .all(|e| boites.iter().any(|b| est_choisie(b) && b["id"] == **e))
            })
            .cloned()
            .collect(),
    );
    let Some((place, n)) = disposer(&sous) else {
        return (whiteboard.clone(), 0, 0);
    };
    let mut resultat = whiteboard.clone();
    for b in resultat["boxes"].as_array_mut().unwrap().iter_mut() {
        if let Some(p) = place["boxes"]
            .as_array()
            .and_then(|l| l.iter().find(|p| p["id"] == b["id"]))
        {
            b["x"] = p["x"].clone();
            b["y"] = p["y"].clone();
        }
    }
    let (route, liens) = router_selection(&resultat, Some(choisies));
    (route, n, liens)
}

/// Les boîtes du whiteboard rangées en couches (sans router) et leur nombre ; `None` s'il n'a aucun lien.
fn disposer(whiteboard: &Value) -> Option<(Value, usize)> {
    let vide = Vec::new();
    let boites = whiteboard["boxes"].as_array().unwrap_or(&vide);
    let liens = aretes(whiteboard);
    if liens.is_empty() {
        return None;
    }
    let n = boites.len();
    let rects: Vec<(i64, i64, i64, i64)> = boites
        .iter()
        .map(|b| {
            let (x, y, w, h) = rect(b);
            (x as i64, y as i64, w as i64, h as i64)
        })
        .collect();
    let centre = |i: usize| {
        (
            rects[i].0 as f64 + rects[i].2 as f64 / 2.0,
            rects[i].1 as f64 + rects[i].3 as f64 / 2.0,
        )
    };
    let (ecart_x, ecart_y) = liens.iter().fold((0.0, 0.0), |(sx, sy), &(a, b)| {
        let (ca, cb) = (centre(a), centre(b));
        (sx + (ca.0 - cb.0).abs(), sy + (ca.1 - cb.1).abs())
    });
    let vertical = ecart_y >= ecart_x;
    // (axe des couches, axe d'une couche) d'un rectangle : position et taille.
    let axes = |i: usize| {
        if i >= n {
            // Place de passage : 40 px sur l'axe d'une couche, rien sur l'axe des couches.
            return ((0, 0), (0, PLACE_DE_PASSAGE));
        }
        let (x, y, w, h) = rects[i];
        if vertical {
            ((y, h), (x, w))
        } else {
            ((x, w), (y, h))
        }
    };
    let travers = |i: usize| {
        let c = centre(i);
        if vertical {
            c.0
        } else {
            c.1
        }
    };

    let orientes = sans_boucle(n, &liens);
    let couche = couches(n, &orientes);
    let reliees = couche.iter().flatten().max().map(|m| m + 1);
    let nb = reliees.map_or(1, |m| m + usize::from(couche.contains(&None)));
    let mut contenu: Vec<Vec<usize>> = vec![Vec::new(); nb];
    let mut depart: Vec<f64> = (0..n).map(travers).collect();
    let couche_de: Vec<usize> = couche.iter().map(|c| c.unwrap_or(nb - 1)).collect();
    for (i, &c) in couche_de.iter().enumerate() {
        contenu[c].push(i);
    }
    // Nœuds fictifs : un par couche traversée par un lien qui saute des couches (rangés avec les boîtes, sans position écrite).
    let mut segments: Vec<(usize, usize)> = Vec::new();
    for &(u, v) in &orientes {
        let (cu, cv) = (couche_de[u], couche_de[v]);
        let mut precedent = u;
        for (c, couche) in contenu.iter_mut().enumerate().take(cv).skip(cu + 1) {
            let f = depart.len();
            let t = (c - cu) as f64 / (cv - cu) as f64;
            depart.push(travers(u) + (travers(v) - travers(u)) * t);
            couche.push(f);
            segments.push((precedent, f));
            precedent = f;
        }
        segments.push((precedent, v));
    }
    let ordre = ordonner(contenu, &segments, &depart, n);

    // Positions : couches sur leur axe, boîtes centrées sur la ligne du milieu, couches centrées entre elles.
    let longueur = |c: &[usize]| -> i64 {
        c.iter().map(|&i| axes(i).1 .1).sum::<i64>() + ECART_BOITES * (c.len() as i64 - 1).max(0)
    };
    let plus_longue = ordre.iter().map(|c| longueur(c)).max().unwrap_or(0);
    let mut place = vec![(0i64, 0i64); depart.len()]; // (sur l'axe des couches, sur l'axe d'une couche)
    let mut debut = 0;
    for c in &ordre {
        let epaisseur = c.iter().map(|&i| axes(i).0 .1).max().unwrap_or(0);
        let mut courant = (plus_longue - longueur(c)).div_euclid(2);
        for &i in c {
            let (_, (_, taille)) = axes(i);
            place[i] = (debut + (epaisseur - axes(i).0 .1).div_euclid(2), courant);
            courant += taille + ECART_BOITES;
        }
        debut += epaisseur + ECART_COUCHES;
    }
    let en_xy = |p: (i64, i64)| if vertical { (p.1, p.0) } else { (p.0, p.1) };
    let min_avant = (
        rects.iter().map(|r| r.0).min().unwrap_or(0),
        rects.iter().map(|r| r.1).min().unwrap_or(0),
    );
    let min_apres = (
        place[..n].iter().map(|&p| en_xy(p).0).min().unwrap_or(0),
        place[..n].iter().map(|&p| en_xy(p).1).min().unwrap_or(0),
    );
    let mut resultat = whiteboard.clone();
    for (i, b) in resultat["boxes"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .enumerate()
    {
        let (x, y) = en_xy(place[i]);
        b["x"] = json!(x + min_avant.0 - min_apres.0);
        b["y"] = json!(y + min_avant.1 - min_apres.1);
    }
    Some((resultat, n))
}

/// Texte d'un fichier `.jdiag` → le texte réorganisé et routé, tel que Yaide l'écrit, le nombre de boîtes
/// réorganisées et celui des liens routés. Le refus est celui de la lecture du whiteboard.
pub fn reorganiser_texte(texte: &str) -> Result<(String, usize, usize), String> {
    reorganiser_texte_selection(texte, None)
}

/// Comme `reorganiser_texte`, limité à une sélection.
pub fn reorganiser_texte_selection(
    texte: &str,
    selection: Option<&HashSet<String>>,
) -> Result<(String, usize, usize), String> {
    let (resultat, boites, liens) = reorganiser_selection(&lire_whiteboard(texte)?, selection);
    jdiag::en_texte(&resultat).map(|(t, _)| (t, boites, liens))
}

#[cfg(test)]
mod tests {
    #![allow(non_snake_case)]
    use super::*;
    use crate::agent::jdiag_controle::{avertissements, informations};
    use crate::agent::jdiag_routage::tests::{
        b, bouts_des_coudes, bouts_sur_contour, defauts, liens_sur_une_boite,
        liens_trop_pres_d_une_boite, wb as wb_extra, Alea,
    };
    use std::time::Instant;

    fn l(id: &str, de: &str, vers: &str) -> Value {
        json!({"id": id, "from": de, "to": vers})
    }

    fn wb(boites: Vec<Value>, liens: Vec<Value>) -> Value {
        wb_extra(boites, liens, json!({}))
    }

    fn pos(w: &Value, id: &str) -> (i64, i64) {
        let b = w["boxes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|b| b["id"] == id)
            .unwrap();
        (b["x"].as_i64().unwrap(), b["y"].as_i64().unwrap())
    }

    fn chevauchements(w: &Value) -> usize {
        let r: Vec<_> = w["boxes"].as_array().unwrap().iter().map(rect).collect();
        let mut n = 0;
        for i in 0..r.len() {
            for j in i + 1..r.len() {
                let (a, c) = (r[i], r[j]);
                if a.0 < c.0 + c.2 && c.0 < a.0 + a.2 && a.1 < c.1 + c.3 && c.1 < a.1 + a.3 {
                    n += 1;
                }
            }
        }
        n
    }

    fn defauts_liens(w: &Value) -> Vec<String> {
        avertissements(w)
            .into_iter()
            .filter(|m| m.contains("passes over"))
            .chain(informations(w))
            .collect()
    }

    /// Les 14 liens d'un arbre binaire complet de 15 boîtes `n0` à `n14`.
    fn liens_arbre() -> Vec<Value> {
        (1..15)
            .map(|i| {
                l(
                    &format!("l{i}"),
                    &format!("n{}", (i - 1) / 2),
                    &format!("n{i}"),
                )
            })
            .collect()
    }

    fn croisees() -> Value {
        wb(
            vec![
                b("A", 0, 0, 160, 80),
                b("B", 300, 0, 160, 80),
                b("C", 0, 400, 160, 80),
                b("D", 300, 400, 160, 80),
            ],
            vec![l("l1", "A", "D"), l("l2", "B", "C")],
        )
    }

    fn deux_fois_pareil(w: &Value) {
        let (r1, _, _) = reorganiser(w);
        let (r2, _, _) = reorganiser(&r1);
        assert_eq!(r1, r2);
    }

    #[test]
    fn REQ243_AC1_liens_croises_remis_en_couches_aux_coordonnees_exactes() {
        let w = croisees();
        let (r, boites, liens) = reorganiser(&w);
        assert_eq!((boites, liens), (4, 2));
        assert_eq!(pos(&r, "A"), (0, 0));
        assert_eq!(pos(&r, "B"), (200, 0));
        assert_eq!(pos(&r, "D"), (0, 160));
        assert_eq!(pos(&r, "C"), (200, 160));
        assert_eq!(chevauchements(&r), 0);
        assert_eq!(defauts_liens(&r), Vec::<String>::new());
        deux_fois_pareil(&w);
        // Sans lien, ou avec un seul lien d'une boîte sur elle-même : rendu tel quel.
        let seul = wb(vec![b("A", 5, 7, 160, 80)], vec![]);
        assert_eq!(reorganiser(&seul), (seul.clone(), 0, 0));
        let boucle = wb(
            vec![b("A", 5, 7, 160, 80), b("B", 900, 3, 160, 80)],
            vec![l("l1", "A", "A")],
        );
        assert_eq!(reorganiser(&boucle), (boucle.clone(), 0, 0));
    }

    #[test]
    fn REQ243_AC11_reorganisation_limitee_a_la_selection() {
        let mut w = croisees();
        w["boxes"]
            .as_array_mut()
            .unwrap()
            .extend([b("E", 800, 0, 160, 80), b("F", 800, 400, 160, 80)]);
        w["links"]
            .as_array_mut()
            .unwrap()
            .extend([l("l3", "E", "F"), l("l4", "A", "E")]);
        let w = wb(
            w["boxes"].as_array().unwrap().clone(),
            w["links"].as_array().unwrap().clone(),
        );
        let sel = |ids: &[&str]| -> HashSet<String> { ids.iter().map(|s| s.to_string()).collect() };
        let (r, boites, liens) = reorganiser_selection(&w, Some(&sel(&["A", "B", "C", "D"])));
        assert_eq!((boites, liens), (4, 3));
        assert_eq!(pos(&r, "A"), (0, 0));
        assert_eq!(pos(&r, "B"), (200, 0));
        assert_eq!(pos(&r, "D"), (0, 160));
        assert_eq!(pos(&r, "C"), (200, 160));
        assert_eq!(pos(&r, "E"), (800, 0));
        assert_eq!(pos(&r, "F"), (800, 400));
        assert_eq!(r["links"][2], w["links"][2]);
        let (r, boites, liens) = reorganiser_selection(&w, Some(&sel(&["A", "B"])));
        assert_eq!((boites, liens, &r), (0, 0, &w));
        let (r, boites, liens) = reorganiser_selection(&w, None);
        assert_eq!((boites, liens), (6, 4));
        assert_eq!((r.clone(), boites, liens), reorganiser(&w));
        assert_eq!(
            reorganiser_selection(&w, Some(&HashSet::new())),
            reorganiser(&w)
        );
    }

    #[test]
    fn REQ243_AC14_un_lien_qui_passerait_sur_les_boites_rangees_les_contourne() {
        let mut w = croisees();
        w["boxes"]
            .as_array_mut()
            .unwrap()
            .extend([b("G", -400, 160, 160, 80), b("H", 800, 160, 160, 80)]);
        w["links"].as_array_mut().unwrap().push(l("l3", "G", "H"));
        assert_eq!(liens_sur_une_boite(&w), 0, "rien sur une boîte avant");
        let sel: HashSet<String> = ["A", "B", "C", "D"].map(String::from).into();
        let (r, boites, liens) = reorganiser_selection(&w, Some(&sel));
        assert_eq!((boites, liens), (4, 3));
        assert_eq!(pos(&r, "A"), (0, 0));
        assert_eq!(pos(&r, "B"), (200, 0));
        assert_eq!(pos(&r, "D"), (0, 160));
        assert_eq!(pos(&r, "C"), (200, 160));
        assert_eq!(pos(&r, "G"), (-400, 160));
        assert_eq!(pos(&r, "H"), (800, 160));
        assert_ne!(r["links"][2], w["links"][2]);
        assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
    }

    #[test]
    fn REQ243_AC2_gauche_a_droite_boites_de_tailles_differentes_et_boite_seule() {
        let w = wb(
            vec![
                b("Un", 500, 0, 160, 80),
                b("Deux", 0, 100, 160, 80),
                b("Trois", 900, 50, 160, 120),
            ],
            vec![l("l1", "Un", "Deux"), l("l2", "Deux", "Trois")],
        );
        let (r, _, _) = reorganiser(&w);
        assert_eq!(pos(&r, "Un"), (0, 20));
        assert_eq!(pos(&r, "Deux"), (240, 20));
        assert_eq!(pos(&r, "Trois"), (480, 0));
        deux_fois_pareil(&w);
        let mut avec_note = w.clone();
        avec_note["boxes"]
            .as_array_mut()
            .unwrap()
            .push(b("Note", 0, 600, 160, 80));
        let (r, boites, _) = reorganiser(&avec_note);
        assert_eq!(boites, 4);
        assert_eq!(pos(&r, "Un"), (0, 20));
        assert_eq!(pos(&r, "Trois"), (480, 0));
        assert_eq!(pos(&r, "Note"), (720, 20));
        deux_fois_pareil(&avec_note);
    }

    #[test]
    fn REQ243_AC3_boucle_sans_chevauchement_et_le_reste_intact() {
        let mut l1 = l("l1", "A", "B");
        l1["color"] = json!("red");
        l1["line"] = json!("dashed");
        l1["text"] = json!("oui");
        let mut w = wb(
            vec![
                b("A", 0, 0, 160, 80),
                b("B", 100, 40, 160, 80),
                b("C", 50, 90, 160, 80),
            ],
            vec![l1, l("l2", "B", "C"), l("l3", "C", "A")],
        );
        w["arrows"] = json!([{"id": "f1", "x1": 0, "y1": 0, "x2": 50, "y2": 50}]);
        w["model"] = json!("un modèle");
        let w = {
            let (t, _) = jdiag::en_texte(&w).unwrap();
            serde_json::from_str::<Value>(&t).unwrap()
        };
        let (r, _, _) = reorganiser(&w);
        assert_eq!(chevauchements(&r), 0);
        assert_eq!(defauts_liens(&r), Vec::<String>::new());
        assert_eq!(r["links"][0]["color"], "red");
        assert_eq!(r["links"][0]["line"], "dashed");
        assert_eq!(r["links"][0]["text"], "oui");
        assert_eq!(r["arrows"], w["arrows"]);
        assert_eq!(r["model"], w["model"]);
        for (a, c) in r["boxes"]
            .as_array()
            .unwrap()
            .iter()
            .zip(w["boxes"].as_array().unwrap())
        {
            for k in ["id", "width", "height", "text"] {
                assert_eq!(a[k], c[k]);
            }
        }
        deux_fois_pareil(&w);
    }

    /// Un lien avec ses côtés, coudé ou non.
    fn lien_cotes(id: &str, de: &str, vers: &str, c: (&str, &str), coude: bool) -> Value {
        let mut v = l(id, de, vers);
        v["fromSide"] = json!(c.0);
        v["toSide"] = json!(c.1);
        if coude {
            v["route"] = json!("orthogonal");
        }
        v
    }

    /// Le cas signalé d'AC-243-8 (`tests/test.jdiag`).
    fn signale() -> Value {
        wb(
            vec![
                b("b4", 531, -73, 160, 80),
                b("b1", 771, -73, 160, 80),
                b("b2", 1011, -73, 160, 80),
                b("b3", 1251, -73, 160, 80),
            ],
            vec![
                lien_cotes("l1", "b1", "b2", ("right", "left"), false),
                lien_cotes("l2", "b2", "b3", ("top", "center"), false),
                lien_cotes("l3", "b3", "b1", ("top", "top"), false),
                lien_cotes("l4", "b4", "b2", ("bottom", "bottom"), false),
                lien_cotes("l5", "b4", "b1", ("right", "left"), false),
                lien_cotes("l6", "b4", "b3", ("bottom", "left"), true),
            ],
        )
    }

    /// Trois boîtes reliées en boucle.
    fn boucle() -> Value {
        wb(
            vec![
                b("A", 0, 0, 160, 80),
                b("B", 100, 40, 160, 80),
                b("C", 50, 90, 160, 80),
            ],
            vec![l("l1", "A", "B"), l("l2", "B", "C"), l("l3", "C", "A")],
        )
    }

    /// L'arbre binaire de 15 boîtes, posées en désordre.
    fn arbre_pose() -> Value {
        let boites: Vec<Value> = (0..15)
            .map(|i| b(&format!("n{i}"), 37 * i, 91 * (i % 4), 160, 80))
            .collect();
        wb(boites, liens_arbre())
    }

    fn tire(g: &mut Alea, max: i64) -> i64 {
        g.suivant(max as u64) as i64
    }

    /// Les 30 whiteboards tirés au hasard d'AC-243-4 : boîtes de tailles variées qui peuvent se chevaucher.
    fn trente_au_hasard() -> Vec<Value> {
        let mut g = Alea(42);
        (0..30)
            .map(|_| {
                let n = 3 + tire(&mut g, 10) as usize;
                let boites: Vec<Value> = (0..n)
                    .map(|i| {
                        b(
                            &format!("b{i}"),
                            tire(&mut g, 300),
                            tire(&mut g, 300),
                            20 + tire(&mut g, 200),
                            20 + tire(&mut g, 150),
                        )
                    })
                    .collect();
                let liens: Vec<Value> = (0..n + 2)
                    .map(|k| {
                        l(
                            &format!("l{k}"),
                            &format!("b{}", tire(&mut g, n as i64)),
                            &format!("b{}", tire(&mut g, n as i64)),
                        )
                    })
                    .collect();
                wb(boites, liens)
            })
            .collect()
    }

    #[test]
    fn REQ243_AC8_cas_signale_boucle_et_arbre_sans_trait_superpose_ni_lien_trop_pres() {
        for w in [signale(), boucle(), arbre_pose()] {
            let (r, _, _) = reorganiser(&w);
            assert_eq!(chevauchements(&r), 0, "{r}");
            let d = defauts(&r);
            assert_eq!((d.0, d.1, d.2), (0, 0, 0), "{r}");
            bouts_sur_contour(&r);
        }
    }

    /// Aucun lien ne passe sur une boîte ; les tracés coudés partent et arrivent sur le contour de leurs boîtes.
    /// Rend le whiteboard réorganisé.
    fn liens_hors_des_boites(w: &Value) -> Value {
        let (r, _, _) = reorganiser(w);
        assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
        bouts_des_coudes(&r);
        r
    }

    #[test]
    fn REQ243_AC9_aucun_lien_sur_une_boite_ni_a_moins_de_16_px() {
        let derriere = wb(
            vec![
                b("A", 0, 0, 160, 80),
                b("B", 480, 0, 160, 80),
                b("C", 240, -40, 160, 240),
            ],
            vec![l("l1", "A", "B")],
        );
        for w in [derriere, signale(), boucle(), arbre_pose()] {
            let r = liens_hors_des_boites(&w);
            assert_eq!(liens_trop_pres_d_une_boite(&r), 0, "{r}");
        }
        // Au hasard, un lien peut frôler une boîte pour éviter un croisement (REQ-242).
        for w in trente_au_hasard() {
            liens_hors_des_boites(&w);
        }
    }

    #[test]
    fn REQ243_AC10_commande_paiement_livraison_en_trois_rangees() {
        let w = wb(
            vec![
                b("Livraison", 300, 0, 160, 80),
                b("Commande", 0, 200, 160, 80),
                b("Paiement", 300, 400, 160, 80),
            ],
            vec![
                l("l1", "Commande", "Paiement"),
                l("l2", "Paiement", "Livraison"),
                l("l3", "Commande", "Livraison"),
            ],
        );
        let (r, boites, liens) = reorganiser(&w);
        assert_eq!((boites, liens), (3, 3));
        // De haut en bas, chacune dans sa rangée.
        let (c, p, v) = (
            pos(&r, "Commande"),
            pos(&r, "Paiement"),
            pos(&r, "Livraison"),
        );
        assert!(c.1 + 80 < p.1 && p.1 + 80 < v.1, "{c:?} {p:?} {v:?}");
        // Le lien de « Commande » vers « Livraison » reste loin de « Paiement ».
        assert_eq!(liens_sur_une_boite(&r), 0, "{r}");
        assert_eq!(liens_trop_pres_d_une_boite(&r), 0, "{r}");
        assert_eq!(chevauchements(&r), 0);
        deux_fois_pareil(&w);
    }

    #[test]
    fn REQ243_AC4_arbre_binaire_en_quatre_couches_sans_croisement() {
        let mut g = Alea(7);
        let boites: Vec<Value> = (0..15)
            .map(|i| {
                b(
                    &format!("n{i}"),
                    tire(&mut g, 2000),
                    tire(&mut g, 2000),
                    160,
                    80,
                )
            })
            .collect();
        let liens = liens_arbre();
        let w = wb(boites, liens);
        let (r, _, _) = reorganiser(&w);
        let mut ys: Vec<i64> = (0..15).map(|i| pos(&r, &format!("n{i}")).1).collect();
        let mut xs: Vec<i64> = (0..15).map(|i| pos(&r, &format!("n{i}")).0).collect();
        let couches = |v: &mut Vec<i64>| {
            v.sort();
            let mut c: Vec<usize> = Vec::new();
            for (k, x) in v.iter().enumerate() {
                if k == 0 || *x != v[k - 1] {
                    c.push(0);
                }
                *c.last_mut().unwrap() += 1;
            }
            c
        };
        // De haut en bas ou de gauche à droite selon les liens : quatre couches de 1, 2, 4 et 8 boîtes.
        let sur_y = couches(&mut ys);
        let sur_x = couches(&mut xs);
        assert!(
            sur_y == [1, 2, 4, 8] || sur_x == [1, 2, 4, 8],
            "{sur_y:?} {sur_x:?}"
        );
        assert_eq!(chevauchements(&r), 0);
        assert_eq!(defauts_liens(&r), Vec::<String>::new());
        deux_fois_pareil(&w);
    }

    #[test]
    fn REQ243_AC4_trente_whiteboards_au_hasard_sans_chevauchement() {
        for w in trente_au_hasard() {
            let (r, _, _) = reorganiser(&w);
            assert_eq!(chevauchements(&r), 0, "{r}");
        }
    }

    #[test]
    fn REQ243_AC4_cent_boites_cent_cinquante_liens_en_moins_de_deux_secondes() {
        let mut g = Alea(3);
        let boites: Vec<Value> = (0..100)
            .map(|i| {
                b(
                    &format!("b{i}"),
                    tire(&mut g, 3000),
                    tire(&mut g, 3000),
                    160,
                    80,
                )
            })
            .collect();
        let liens: Vec<Value> = (0..150)
            .map(|k| {
                let de = tire(&mut g, 99);
                let vers = de + 1 + tire(&mut g, 100 - de - 1);
                l(&format!("l{k}"), &format!("b{de}"), &format!("b{vers}"))
            })
            .collect();
        let w = wb(boites, liens);
        let debut = Instant::now();
        let (r, boites, liens) = reorganiser(&w);
        // Limite du test, trois fois l'objectif de 2 s : la machine peut être occupée (DEC-189).
        assert!(debut.elapsed().as_secs_f64() < 6.0, "{:?}", debut.elapsed());
        assert_eq!((boites, liens), (100, 150));
        assert_eq!(chevauchements(&r), 0);
    }
}
