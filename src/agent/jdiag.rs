//! Format `.jdiag` (REQ-132) côté Rust, pour les outils `whiteboard_read` et `whiteboard_write`
//! (REQ-144). Calqué sur `web/src/jdiag.js` : mêmes clés dans le même ordre, mêmes valeurs
//! admises, défauts non écrits, `arrows` vide non écrite, mêmes refus ; chaque refus dit sa cause.

use serde_json::{json, Value};
use std::collections::HashSet;

const CLES_BOITE: [&str; 6] = ["id", "x", "y", "width", "height", "text"];
const CLES_LIEN: [&str; 3] = ["id", "from", "to"];
const CLES_LIBRE: [&str; 5] = ["id", "x1", "y1", "x2", "y2"];
const ENTIERS: [&str; 8] = ["x", "y", "width", "height", "x1", "y1", "x2", "y2"];
pub const COTES: [&str; 5] = ["top", "right", "bottom", "left", "center"];

/// Clés de style et valeurs admises ; la première valeur est celle par défaut.
pub type Style = Vec<(&'static str, Vec<Value>)>;

fn textes(l: &[&str]) -> Vec<Value> {
    l.iter().map(|s| json!(s)).collect()
}

pub fn couleurs() -> Vec<Value> {
    textes(&[
        "default", "blue", "green", "yellow", "orange", "red", "purple",
    ])
}

fn traits() -> Vec<Value> {
    textes(&["solid", "dashed", "dotted"])
}

fn epaisseurs() -> Vec<Value> {
    textes(&["thin", "medium", "thick"])
}

pub fn style_boite() -> Style {
    vec![
        (
            "shape",
            textes(&[
                "rectangle",
                "rounded",
                "ellipse",
                "diamond",
                "note",
                "text",
                "database",
                "pipe",
                "person",
                "people",
                "secure",
                "insecure",
                "check",
                "failure",
                "network",
                "wifi",
                "ethernet",
                "server",
                "cloud",
                "computer",
                "phone",
                "file",
                "mail",
                "settings",
                "warning",
                "firewall",
                "disk",
                "internet",
                "happy",
                "neutral",
                "sad",
                "dot",
                "bar",
                // Reste la dernière : `est_symbole` compte par rang (REQ-293).
                "image",
            ]),
        ),
        ("color", couleurs()),
        ("line", traits()),
        ("weight", epaisseurs()),
        (
            "opacity",
            vec![json!(100), json!(75), json!(50), json!(25), json!(0)],
        ),
        ("textSize", textes(&["normal", "small", "large", "xlarge"])),
        ("align", textes(&["center", "left", "right"])),
        ("valign", textes(&["middle", "top", "bottom"])),
    ]
}

/// Un symbole : sa position verticale par défaut est `"top"` (REQ-150).
fn est_symbole(shape: Option<&Value>) -> bool {
    let formes = &style_boite()[0].1;
    shape
        .and_then(|s| formes.iter().position(|f| f == s))
        .is_some_and(|i| (6..31).contains(&i))
}

pub fn style_trait() -> Style {
    vec![
        ("route", textes(&["direct", "orthogonal", "curved"])),
        ("ends", textes(&["end", "none", "start", "both"])),
        ("line", traits()),
        ("color", couleurs()),
        ("weight", epaisseurs()),
    ]
}

/// Un nombre entier, écrit `40` ou `40.0` ; `None` sinon.
pub fn entier(v: &Value) -> Option<i64> {
    if let Some(n) = v.as_i64() {
        return Some(n);
    }
    let f = v.as_f64()?;
    (f.fract() == 0.0 && f.abs() < 9e15).then_some(f as i64)
}

pub type Objet = Vec<(String, Value)>;

fn objet(
    nom: &str,
    i: usize,
    v: &Value,
    requises: &[&str],
    styles: &Style,
) -> Result<Objet, String> {
    let pre = format!("{nom}[{i}]");
    let o = v
        .as_object()
        .ok_or_else(|| format!("{pre}: not an object."))?;
    let mut sortie: Objet = Vec::new();
    for cle in requises {
        let x = o.get(*cle);
        let valeur = if ENTIERS.contains(cle) {
            x.and_then(entier).map(|n| json!(n))
        } else {
            x.filter(|x| x.is_string()).cloned()
        };
        sortie.push((
            cle.to_string(),
            valeur.ok_or_else(|| format!("{pre}: missing or invalid {cle}."))?,
        ));
    }
    for (cle, valeurs) in styles {
        let Some(x) = o.get(*cle) else { continue };
        let x = entier(x).map(|n| json!(n)).unwrap_or_else(|| x.clone());
        if !valeurs.contains(&x) {
            return Err(format!("{pre}: invalid {cle}."));
        }
        let defaut = if *cle == "valign" && est_symbole(o.get("shape")) {
            json!("top")
        } else {
            valeurs[0].clone()
        };
        if x != defaut {
            sortie.push((cle.to_string(), x));
        }
    }
    Ok(sortie)
}

type Partie = (i64, i64, [bool; 4], String);
const STYLES_PARTIE: [&str; 4] = ["bold", "italic", "underline", "strike"];
const CLES_PARTIE: [&str; 7] = [
    "start",
    "end",
    "bold",
    "italic",
    "underline",
    "strike",
    "color",
];

/// Parties du texte → liste normalisée (triée, parties qui se touchent avec les mêmes styles
/// fondues, styles par défaut et parties sans style retirés), ou `None` si elle est refusée.
/// Les positions comptent en caractères Unicode, fin exclue.
fn spans(brut: Option<&Value>, texte: &str) -> Option<Vec<Value>> {
    let Some(brut) = brut else {
        return Some(vec![]);
    };
    let fin = texte.chars().count() as i64;
    let mut parties: Vec<Partie> = Vec::new();
    for p in brut.as_array()? {
        let o = p.as_object()?;
        let (start, end) = (entier(o.get("start")?)?, entier(o.get("end")?)?);
        if start < 0 || start >= end || end > fin {
            return None;
        }
        let mut styles = [false; 4];
        for (i, cle) in STYLES_PARTIE.iter().enumerate() {
            match o.get(*cle) {
                None => {}
                Some(Value::Bool(b)) => styles[i] = *b,
                Some(_) => return None,
            }
        }
        let couleur = match o.get("color") {
            None => "default".to_string(),
            Some(Value::String(c)) if couleurs().contains(&json!(c)) => c.clone(),
            Some(_) => return None,
        };
        parties.push((start, end, styles, couleur));
    }
    parties.sort_by_key(|p| p.0);
    let mut fondues: Vec<Partie> = Vec::new();
    let mut fin_precedente = 0;
    for p in parties {
        if p.0 < fin_precedente {
            return None;
        }
        fin_precedente = p.1;
        if p.2 == [false; 4] && p.3 == "default" {
            continue;
        }
        match fondues.last_mut() {
            Some(d) if d.1 == p.0 && d.2 == p.2 && d.3 == p.3 => d.1 = p.1,
            _ => fondues.push(p),
        }
    }
    Some(
        fondues
            .into_iter()
            .map(|(start, end, styles, couleur)| {
                let mut o = serde_json::Map::new();
                o.insert("start".into(), json!(start));
                o.insert("end".into(), json!(end));
                for (cle, v) in STYLES_PARTIE.iter().zip(styles) {
                    if v {
                        o.insert(cle.to_string(), json!(true));
                    }
                }
                if couleur != "default" {
                    o.insert("color".into(), json!(couleur));
                }
                Value::Object(o)
            })
            .collect(),
    )
}

/// L'image d'une boîte de forme `image` : une adresse `data:` en base64 (REQ-293, DEC-183).
/// Même contrôle que `imageValide` de `web/src/jdiag.js`.
fn image_valide(v: &str) -> bool {
    let Some((sorte, donnees)) = v
        .strip_prefix("data:image/")
        .and_then(|r| r.split_once(";base64,"))
    else {
        return false;
    };
    let utiles = donnees.trim_end_matches('=');
    ["png", "jpeg", "gif", "webp"].contains(&sorte)
        && !donnees.is_empty()
        && donnees.len() % 4 == 0
        && donnees.len() - utiles.len() <= 2
        && utiles
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'+' || c == b'/')
}

fn est_image(boite: &Value) -> bool {
    boite["shape"] == "image"
}

/// `whiteboard_write` (REQ-144) : l'agent ne reçoit ni ne donne le contenu d'une image. Chaque
/// boîte image reprend celle de la boîte image de même `id` du fichier déjà là, s'il est lisible.
pub fn reprendre_images(whiteboard: &mut Value, ancien: Option<&str>) {
    let ancien: Value = ancien
        .and_then(|t| relire(t).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    let Some(boites) = whiteboard.get_mut("boxes").and_then(Value::as_array_mut) else {
        return;
    };
    for boite in boites.iter_mut().filter(|b| est_image(b)) {
        let image = ancien["boxes"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|a| est_image(a) && a["id"] == boite["id"])
            .map(|a| a["image"].clone());
        if let Some(o) = boite.as_object_mut() {
            o.remove("image");
            o.extend(image.map(|i| ("image".to_string(), i)));
        }
    }
}

/// Une liste de parties, sur la ligne de son objet : `[{"start": 0, "end": 5, "bold": true}]`.
fn ecrire_spans(parties: &Value) -> String {
    let objets: Vec<String> = parties
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| {
            let champs: Vec<String> = CLES_PARTIE
                .iter()
                .filter_map(|c| {
                    p.get(c)
                        .map(|v| format!("\"{c}\": {}", serde_json::to_string(v).unwrap()))
                })
                .collect();
            format!("{{{}}}", champs.join(", "))
        })
        .collect();
    format!("[{}]", objets.join(", "))
}

fn identifiant(o: &Objet) -> &str {
    o[0].1.as_str().unwrap_or("")
}

/// Un nombre, écrit sans `.0` quand il est entier ; `None` sinon.
fn nombre(v: &Value) -> Option<Value> {
    let f = v.as_f64()?;
    Some(entier(v).map_or_else(|| json!(f), |i| json!(i)))
}

/// Points de passage d'un lien (REQ-132, DEC-147) : `Err` si `points` n'est pas une liste de paires de
/// nombres ; `Ok(None)` si le lien ne les garde pas (ni coudé ni courbe à un point, pas deux côtés parmi les quatre, vide).
fn points_gardes(v: &Value, route: &str) -> Result<Option<Value>, ()> {
    let Some(brut) = v.get("points") else {
        return Ok(None);
    };
    let mut paires = Vec::new();
    for p in brut.as_array().ok_or(())? {
        let [x, y] = p.as_array().ok_or(())?.as_slice() else {
            return Err(());
        };
        paires.push(Value::Array(vec![
            nombre(x).ok_or(())?,
            nombre(y).ok_or(())?,
        ]));
    }
    let quatre = |c| matches!(cote(v, c), Some("top" | "right" | "bottom" | "left"));
    let gardes = quatre("fromSide")
        && quatre("toSide")
        && (route == "orthogonal" || (route == "curved" && paires.len() == 1));
    Ok((gardes && !paires.is_empty()).then_some(Value::Array(paires)))
}

/// Des points de passage, sur la ligne de leur lien : `[[80, -56], [560, -56]]`.
fn ecrire_points(points: &Value) -> String {
    let paires: Vec<String> = points
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| format!("[{}, {}]", p[0], p[1]))
        .collect();
    format!("[{}]", paires.join(", "))
}

fn cote<'a>(v: &'a Value, cle: &str) -> Option<&'a str> {
    v.get(cle)?.as_str().filter(|c| COTES.contains(c))
}

pub fn liste<'a>(brut: &'a Value, cle: &str, facultative: bool) -> Result<&'a [Value], String> {
    match brut.get(cle) {
        Some(Value::Array(l)) => Ok(l),
        None if facultative => Ok(&[]),
        _ => Err(format!("{cle} must be a list.")),
    }
}

fn ligne(o: &Objet) -> String {
    let champs: Vec<String> = o
        .iter()
        .map(|(c, v)| {
            let v = if c == "spans" {
                ecrire_spans(v)
            } else if c == "points" {
                ecrire_points(v)
            } else {
                serde_json::to_string(v).unwrap()
            };
            format!("{}: {}", serde_json::to_string(c).unwrap(), v)
        })
        .collect();
    format!("    {{{}}}", champs.join(", "))
}

pub fn partie(nom: &str, objets: &[Objet]) -> String {
    if objets.is_empty() {
        return format!("  \"{nom}\": []");
    }
    let lignes: Vec<String> = objets.iter().map(ligne).collect();
    format!("  \"{nom}\": [\n{}\n  ]", lignes.join(",\n"))
}

/// Un whiteboard (valeur JSON) → texte du fichier, écrit comme Yaide l'écrit, et le nombre de
/// boîtes, de liens et de flèches libres. Le refus dit l'objet et la clé en cause.
pub fn en_texte(brut: &Value) -> Result<(String, [usize; 3]), String> {
    ecrire(brut, true)
}

/// `en_texte`, avec ou sans la clé `image` des boîtes dans le résultat ; elle est contrôlée
/// dans les deux cas.
fn ecrire(brut: &Value, avec_images: bool) -> Result<(String, [usize; 3]), String> {
    if !brut.is_object() {
        return Err("The whiteboard must be an object.".into());
    }
    if brut.get("version").and_then(entier) != Some(1) {
        return Err("version must be 1.".into());
    }
    let modele = match brut.get("model") {
        None => None,
        Some(Value::String(t)) if !t.trim().is_empty() => Some(t.as_str()),
        Some(Value::String(_)) => None,
        Some(_) => return Err("model must be a text.".into()),
    };
    let (b, l, a) = (
        liste(brut, "boxes", false)?,
        liste(brut, "links", false)?,
        liste(brut, "arrows", true)?,
    );
    let mut ids: HashSet<String> = HashSet::new();
    let mut verifier = |o: &Objet| -> Result<(), String> {
        let id = identifiant(o);
        if ids.insert(id.to_string()) {
            Ok(())
        } else {
            Err(format!("duplicate id {id}."))
        }
    };
    let style_b = style_boite();
    let style_t = style_trait();
    let mut boites = Vec::new();
    for (i, v) in b.iter().enumerate() {
        let mut o = objet("boxes", i, v, &CLES_BOITE, &style_b)?;
        let texte = o[5].1.as_str().unwrap_or("").to_string();
        let parties =
            spans(v.get("spans"), &texte).ok_or_else(|| format!("boxes[{i}]: invalid spans."))?;
        if !parties.is_empty() {
            o.insert(6, ("spans".into(), Value::Array(parties)));
        }
        if est_image(v) {
            let image = v["image"]
                .as_str()
                .filter(|i| image_valide(i))
                .ok_or_else(|| format!("boxes[{i}]: missing or invalid image."))?;
            if avec_images {
                o.push(("image".into(), json!(image)));
            }
        }
        verifier(&o)?;
        boites.push(o);
    }
    let ids_boites: HashSet<String> = boites.iter().map(|o| identifiant(o).to_string()).collect();
    let mut liens = Vec::new();
    for (i, v) in l.iter().enumerate() {
        let mut o = objet("links", i, v, &CLES_LIEN, &style_t)?;
        verifier(&o)?;
        let (de, vers) = (cote(v, "fromSide"), cote(v, "toSide"));
        if v.get("fromSide").is_some() || v.get("toSide").is_some() {
            let (Some(de), Some(vers)) = (de, vers) else {
                return Err(format!(
                    "links[{i}]: fromSide and toSide go together, each one of top, right, bottom, left, center (the box center; the line stops at its border)."
                ));
            };
            o.insert(3, ("fromSide".into(), json!(de)));
            o.insert(4, ("toSide".into(), json!(vers)));
        }
        // Les écarts des bouts (DEC-185), après `toSide` : gardés pour un bout sur l'un des quatre côtés, hors 0.
        let mut rang = 5;
        for (cle, cote) in [("fromOffset", de), ("toOffset", vers)] {
            let Some(brut) = v.get(cle) else { continue };
            let ecart =
                nombre(brut).ok_or_else(|| format!("links[{i}]: {cle} must be a number."))?;
            if ecart != json!(0) && cote.is_some_and(|c| c != "center") {
                o.insert(rang, (cle.into(), ecart));
                rang += 1;
            }
        }
        let route = o
            .iter()
            .find(|(c, _)| c == "route")
            .and_then(|(_, r)| r.as_str())
            .unwrap_or("direct");
        let points = points_gardes(v, route)
            .map_err(|()| format!("links[{i}]: points must be a list of [x, y] numbers."))?;
        if let Some(points) = points {
            let apres = o
                .iter()
                .position(|(c, _)| c == "route")
                .map_or(0, |r| r + 1);
            o.insert(apres, ("points".into(), points));
        }
        // Le texte, ses parties et sa taille ne valent que pour les liens, après les styles.
        let texte = match v.get("text") {
            None => String::new(),
            Some(Value::String(t)) => t.clone(),
            Some(_) => return Err(format!("links[{i}]: missing or invalid text.")),
        };
        let parties =
            spans(v.get("spans"), &texte).ok_or_else(|| format!("links[{i}]: invalid spans."))?;
        let taille = match v.get("textSize") {
            None => None,
            Some(t) if style_b[5].1.contains(t) => {
                Some(t.clone()).filter(|t| *t != style_b[5].1[0])
            }
            Some(_) => return Err(format!("links[{i}]: invalid textSize.")),
        };
        if !texte.trim().is_empty() {
            o.push(("text".into(), json!(texte)));
            if !parties.is_empty() {
                o.push(("spans".into(), Value::Array(parties)));
            }
        }
        if let Some(t) = taille {
            o.push(("textSize".into(), t));
        }
        for cle in [1, 2] {
            let boite = o[cle].1.as_str().unwrap_or("");
            if !ids_boites.contains(boite) {
                return Err(format!("links[{i}]: unknown box {boite}."));
            }
        }
        liens.push(o);
    }
    let mut libres = Vec::new();
    for (i, v) in a.iter().enumerate() {
        let o = objet("arrows", i, v, &CLES_LIBRE, &style_t)?;
        verifier(&o)?;
        libres.push(o);
    }
    let mut parties = vec![partie("boxes", &boites), partie("links", &liens)];
    if !libres.is_empty() {
        parties.push(partie("arrows", &libres));
    }
    let modele = modele.map_or(String::new(), |m| {
        format!(
            "  \"model\": {},\n",
            serde_json::to_string(m).unwrap_or_default()
        )
    });
    let texte = format!(
        "{{\n  \"version\": 1,\n{modele}{}\n}}\n",
        parties.join(",\n")
    );
    Ok((texte, [boites.len(), liens.len(), libres.len()]))
}

/// Texte d'un fichier → texte tel que Yaide l'écrit. Un texte vide est le whiteboard vide.
pub fn relire(texte: &str) -> Result<String, String> {
    lire(texte, true)
}

/// `relire`, sans le contenu des images : ce que rend `whiteboard_read` (REQ-144).
pub fn relire_sans_images(texte: &str) -> Result<String, String> {
    lire(texte, false)
}

fn lire(texte: &str, avec_images: bool) -> Result<String, String> {
    if texte.trim().is_empty() {
        return en_texte(&json!({"version": 1, "boxes": [], "links": []})).map(|r| r.0);
    }
    let brut: Value =
        serde_json::from_str(texte).map_err(|_| "The file is not valid JSON.".to_string())?;
    ecrire(&brut, avec_images).map(|r| r.0)
}

/// Texte d'un fichier → le modèle seul, `None` s'il n'y en a pas. Le fichier doit être lisible.
pub fn modele_seul(texte: &str) -> Result<Option<String>, String> {
    let relu = relire(texte)?;
    let brut: Value = serde_json::from_str(&relu).map_err(|_| "The file is not valid JSON.")?;
    Ok(brut["model"].as_str().map(str::to_string))
}

#[cfg(test)]
mod tests {
    use super::*;

    const VIDE: &str = "{\n  \"version\": 1,\n  \"boxes\": [],\n  \"links\": []\n}\n";

    #[test]
    fn t734_json_piege_rustsec_2026_0650_rend_une_erreur() {
        let mut piege = String::from("1");
        for _ in 0..400 {
            let enveloppe = format!("{}{}{}", "[".repeat(120), piege, "]".repeat(120));
            let echappe = enveloppe.replace('\\', "\\u005c").replace('"', "\\u0022");
            piege = format!("{{\"$serde_json::private::RawValue\":\"{echappe}\"}}");
        }
        assert_eq!(relire(&piege).unwrap_err(), "The file is not valid JSON.");
    }

    #[test]
    fn req151_ac1_model_apres_version_echappements_et_relecture() {
        let m = "Flux \"A\" \\ 😀\nSuite.";
        let brut = json!({"links": [], "boxes": [], "model": m, "version": 1});
        let (texte, _) = en_texte(&brut).unwrap();
        let attendu = format!(
            "{{\n  \"version\": 1,\n  \"model\": {},\n  \"boxes\": [],\n  \"links\": []\n}}\n",
            serde_json::to_string(m).unwrap()
        );
        assert_eq!(texte, attendu);
        assert_eq!(relire(&texte).unwrap(), texte);
        assert_eq!(relire(VIDE).unwrap(), VIDE);
    }

    #[test]
    fn req154_ac8_modele_seul_du_fichier_colle() {
        let texte = "{\n  \"version\": 1,\n  \"model\": \"graph TD\\nA --> B\",\n  \"boxes\": [],\n  \"links\": []\n}\n";
        assert_eq!(
            modele_seul(texte).unwrap().as_deref(),
            Some("graph TD\nA --> B")
        );
    }

    #[test]
    fn req151_ac3_model_non_texte_refuse_vide_non_reecrit() {
        for m in [json!(3), json!(["a"])] {
            let brut = json!({"version": 1, "model": m, "boxes": [], "links": []});
            assert_eq!(en_texte(&brut).unwrap_err(), "model must be a text.");
        }
        for m in ["", "  \n "] {
            let brut = json!({"version": 1, "model": m, "boxes": [], "links": []});
            assert_eq!(en_texte(&brut).unwrap().0, VIDE);
        }
    }

    #[test]
    fn req149_ac12_req156_ac6_cinq_symboles_dot_et_bar_a_l_identique() {
        for shape in ["disk", "internet", "happy", "neutral", "sad", "dot", "bar"] {
            let texte = if shape == "dot" || shape == "bar" {
                ""
            } else {
                "A"
            };
            let brut = json!({"version": 1, "boxes": [
                {"id": "b1", "x": 1, "y": 2, "width": 100, "height": 100, "text": texte, "shape": shape}
            ], "links": []});
            let (ecrit, _) = en_texte(&brut).unwrap();
            assert!(
                ecrit.contains(&format!("\"shape\": \"{shape}\"")),
                "{ecrit}"
            );
            assert!(ecrit.contains("\"text\": \"{}\"".replace("{}", texte).as_str()));
            assert!(!ecrit.contains("valign"), "valign par défaut : {ecrit}");
            assert_eq!(relire(&ecrit).unwrap(), ecrit);
        }
        // `valign: "top"` est le défaut d'un symbole, pas d'un point ni d'une barre.
        for (shape, garde) in [("sad", false), ("dot", true), ("bar", true)] {
            let brut = json!({"version": 1, "boxes": [
                {"id": "b1", "x": 1, "y": 2, "width": 16, "height": 16, "text": "", "shape": shape, "valign": "top"}
            ], "links": []});
            assert_eq!(
                en_texte(&brut).unwrap().0.contains("valign"),
                garde,
                "{shape}"
            );
        }
        let inconnu = json!({"version": 1, "boxes": [
            {"id": "b1", "x": 1, "y": 2, "width": 1, "height": 1, "text": "", "shape": "router"}
        ], "links": []});
        assert!(en_texte(&inconnu).is_err());
    }

    #[test]
    fn req154_ac16_ce_que_la_traduction_ecrit_est_relu_a_l_identique() {
        let brut = json!({"version": 1, "model": "pie\n  \"A\" : 1", "boxes": [
            {"id": "b1", "x": 40, "y": 40, "width": 1, "height": 1, "text": ""},
            {"id": "b2", "x": 50, "y": 40, "width": 12, "height": 12, "text": "", "shape": "dot"},
            {"id": "b3", "x": 70, "y": 40, "width": 72, "height": 30, "text": "Bonjour\nSalut", "shape": "text"},
            {"id": "b4", "x": 40, "y": 90, "width": 100, "height": 40, "text": "A", "shape": "rounded", "color": "red", "opacity": 50, "line": "dashed"},
            {"id": "b5", "x": 40, "y": 150, "width": 100, "height": 50, "text": "", "shape": "diamond", "opacity": 0, "color": "blue"},
            {"id": "b6", "x": 40, "y": 210, "width": 60, "height": 40, "text": "B", "shape": "ellipse", "opacity": 25, "color": "purple"}
        ], "links": [], "arrows": [
            {"id": "a1", "x1": 40, "y1": 40, "x2": 140, "y2": 40, "ends": "none"},
            {"id": "a2", "x1": 140, "y1": 40, "x2": 140, "y2": 90},
            {"id": "a3", "x1": 1, "y1": 2, "x2": 3, "y2": 4, "ends": "start", "line": "dashed", "weight": "thick"},
            {"id": "a4", "x1": 1, "y1": 2, "x2": 3, "y2": 4, "ends": "both"}
        ]});
        let (ecrit, nombres) = en_texte(&brut).unwrap();
        assert_eq!(nombres, [6, 0, 4]);
        for attendu in [
            "\"shape\": \"dot\"",
            "\"shape\": \"text\"",
            "\"shape\": \"rounded\"",
            "\"shape\": \"diamond\"",
            "\"shape\": \"ellipse\"",
            "\"opacity\": 0",
            "\"opacity\": 50",
            "\"color\": \"red\"",
            "\"line\": \"dashed\"",
            "\"ends\": \"none\"",
            "\"ends\": \"start\"",
            "\"ends\": \"both\"",
            "\"weight\": \"thick\"",
            "\"width\": 1, \"height\": 1",
        ] {
            assert!(ecrit.contains(attendu), "{attendu} manque : {ecrit}");
        }
        assert!(
            ecrit.contains(
                "{\"id\": \"a3\", \"x1\": 1, \"y1\": 2, \"x2\": 3, \"y2\": 4, \"ends\": \"start\", \"line\": \"dashed\", \"weight\": \"thick\"}"
            ),
            "{ecrit}"
        );
        assert_eq!(relire(&ecrit).unwrap(), ecrit);
    }

    #[test]
    fn req132_ac17_points_de_passage_ecrits_gardes_ou_ignores_et_refuses() {
        let lien = |extra: Value| {
            let mut l = json!({"id": "l1", "from": "b1", "to": "b2", "fromSide": "top", "toSide": "top", "route": "orthogonal", "points": [[80, -56], [560, -56]]});
            for (c, v) in extra.as_object().unwrap() {
                l[c] = v.clone();
            }
            json!({"version": 1, "boxes": [
                {"id": "b1", "x": 0, "y": 0, "width": 160, "height": 80, "text": ""},
                {"id": "b2", "x": 480, "y": 0, "width": 160, "height": 80, "text": ""}],
                "links": [l]})
        };
        let (texte, _) = en_texte(&lien(json!({"ends": "both"}))).unwrap();
        assert!(texte.contains("\"route\": \"orthogonal\", \"points\": [[80, -56], [560, -56]], \"ends\": \"both\"}"), "{texte}");
        assert_eq!(relire(&texte).unwrap(), texte);
        for extra in [
            json!({"route": "direct"}),
            json!({"toSide": "center"}),
            json!({"points": []}),
        ] {
            let (texte, _) = en_texte(&lien(extra)).unwrap();
            assert!(!texte.contains("points"), "{texte}");
        }
        let mut sans = lien(json!({}));
        sans["links"][0].as_object_mut().unwrap().remove("fromSide");
        sans["links"][0].as_object_mut().unwrap().remove("toSide");
        assert!(!en_texte(&sans).unwrap().0.contains("points"));
        for mauvais in [json!({}), json!([[1]]), json!([["1", 2]])] {
            let e = en_texte(&lien(json!({"points": mauvais}))).unwrap_err();
            assert_eq!(e, "links[0]: points must be a list of [x, y] numbers.");
        }
        let (texte, _) = en_texte(&lien(json!({"points": [[80.0, -56.5]]}))).unwrap();
        assert!(texte.contains("[[80, -56.5]]"), "{texte}");
    }

    #[test]
    fn req132_ac20_ecarts_des_bouts_ecrits_gardes_ou_ignores_et_refuses() {
        let lien = |extra: Value| {
            let mut l = json!({"id": "l1", "from": "b1", "to": "b2", "fromSide": "right", "toSide": "left", "route": "orthogonal"});
            for (c, v) in extra.as_object().unwrap() {
                l[c] = v.clone();
            }
            json!({"version": 1, "boxes": [
                {"id": "b1", "x": 0, "y": 0, "width": 160, "height": 400, "text": ""},
                {"id": "b2", "x": 320, "y": 0, "width": 160, "height": 80, "text": ""}],
                "links": [l]})
        };
        let (texte, _) = en_texte(&lien(json!({"fromOffset": -160}))).unwrap();
        assert!(
            texte
                .contains("\"toSide\": \"left\", \"fromOffset\": -160, \"route\": \"orthogonal\"}"),
            "{texte}"
        );
        assert_eq!(relire(&texte).unwrap(), texte);
        let (texte, _) = en_texte(&lien(json!({"fromOffset": -160.0, "toOffset": 12.5}))).unwrap();
        assert!(
            texte.contains("\"fromOffset\": -160, \"toOffset\": 12.5, \"route\""),
            "{texte}"
        );
        assert_eq!(relire(&texte).unwrap(), texte);
        let (texte, _) = en_texte(&lien(json!({"toOffset": 20}))).unwrap();
        assert!(
            texte.contains("\"toSide\": \"left\", \"toOffset\": 20, "),
            "{texte}"
        );
        for extra in [
            json!({"fromOffset": 0, "toOffset": 0.0}),
            json!({"fromSide": "center", "fromOffset": 5}),
            json!({"toSide": "center", "toOffset": 5}),
        ] {
            let (texte, _) = en_texte(&lien(extra)).unwrap();
            assert!(!texte.contains("Offset"), "{texte}");
        }
        let mut sans = lien(json!({"fromOffset": -160}));
        sans["links"][0].as_object_mut().unwrap().remove("fromSide");
        sans["links"][0].as_object_mut().unwrap().remove("toSide");
        assert!(!en_texte(&sans).unwrap().0.contains("Offset"));
        for (cle, mauvais) in [("fromOffset", json!("3")), ("toOffset", json!(null))] {
            let mut extra = json!({});
            extra[cle] = mauvais;
            let e = en_texte(&lien(extra)).unwrap_err();
            assert_eq!(e, format!("links[0]: {cle} must be a number."));
        }
    }

    // Mêmes cas que « REQ132_AC19 » de `web/src/jdiag.test.js`.
    const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

    fn image_j(extra: &str) -> String {
        format!("{{\n  \"version\": 1,\n  \"boxes\": [\n    {{\"id\": \"b1\", \"x\": 40, \"y\": 80, \"width\": 60, \"height\": 30, \"text\": \"\"{extra}}},\n    {{\"id\": \"b2\", \"x\": 300, \"y\": 80, \"width\": 160, \"height\": 80, \"text\": \"Fin\"}}\n  ],\n  \"links\": [\n    {{\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\"}}\n  ]\n}}\n")
    }

    #[test]
    fn req132_ac19_image_reliee_relue_a_l_identique_ou_refusee() {
        let grande = format!("data:image/png;base64,{}", "A".repeat(4 * 1024 * 1024));
        for image in [
            PNG,
            "data:image/jpeg;base64,AAA=",
            "data:image/gif;base64,AAAA",
            "data:image/webp;base64,AA+/",
            &grande,
        ] {
            let texte = image_j(&format!(", \"shape\": \"image\", \"image\": \"{image}\""));
            assert!(relire(&texte).unwrap() == texte);
        }
        // La clé `image` s'écrit la dernière, et pour la seule forme "image".
        let desordre = image_j(&format!(
            ", \"image\": \"{PNG}\", \"color\": \"blue\", \"shape\": \"image\""
        ));
        assert_eq!(
            relire(&desordre).unwrap(),
            image_j(&format!(
                ", \"shape\": \"image\", \"color\": \"blue\", \"image\": \"{PNG}\""
            ))
        );
        let rectangle = image_j(&format!(", \"image\": \"{PNG}\""));
        assert_eq!(relire(&rectangle).unwrap(), image_j(""));
        for extra in [
            "",
            ", \"image\": 3",
            ", \"image\": \"https://exemple.org/x.png\"",
            ", \"image\": \"data:image/svg+xml;base64,PHN2Zy8+\"",
            ", \"image\": \"data:image/png;base64,@@\"",
            ", \"image\": \"data:image/png;base64,@@@@\"",
            ", \"image\": \"data:image/png;base64,\"",
            ", \"image\": \"data:image/png;base64,AAAAA\"",
            ", \"image\": \"data:image/png;base64,A===\"",
            ", \"image\": \"data:image/png;base64,AA=A\"",
            ", \"image\": \" data:image/png;base64,AAAA\"",
        ] {
            let texte = image_j(&format!(", \"shape\": \"image\"{extra}"));
            assert_eq!(
                relire(&texte).unwrap_err(),
                "boxes[0]: missing or invalid image.",
                "{extra}"
            );
        }
    }
}
