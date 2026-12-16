//! Outils `spreadsheet_read` et `spreadsheet_write` (REQ-265) : lecture et écriture des classeurs `.xlsx` et `.ods`
//! par `src/classeur/` (mêmes formats, même moteur de calcul qu'à l'onglet, DEC-162). Messages en anglais, comme les autres outils.

use super::classeur_styles as styles;
use super::outils::{phrase, requis};
use crate::{classeur, fichiers};
use ironcalc::base::cell::CellValue;
use ironcalc::base::expressions::utils::{column_to_number, number_to_column};
use ironcalc::base::Model;
use ironcalc::import::load_from_xlsx_bytes;
use serde_json::{json, Map, Value};
use std::path::Path;

const DERNIERE_LIGNE: i32 = 1_048_576;
const CLES: [&str; 8] = [
    "sheet", "cell", "input", "range", "style", "merge", "rename", "delete",
];

/// Zone de cellules : (ligne, colonne) du coin haut gauche et du coin bas droit.
type Zone = (i32, i32, i32, i32);

fn erreur(e: classeur::Erreur) -> String {
    match e {
        classeur::Erreur::Illisible => "The file is not a readable spreadsheet.".into(),
        classeur::Erreur::NonPris => EXTENSION.into(),
        classeur::Erreur::TropGros => "The file is larger than 5 MB.".into(),
    }
}

const EXTENSION: &str = "The path must end with .xlsx or .ods.";

fn chemin(a: &Value) -> Result<&str, String> {
    let c = requis(a, "path")?;
    let bas = c.to_lowercase();
    if !bas.ends_with(".xlsx") && !bas.ends_with(".ods") {
        return Err(EXTENSION.into());
    }
    Ok(c)
}

/// Le classeur de ces octets (0 octet : un classeur neuf), calculé.
pub(crate) fn ouvrir(chemin: &str, octets: &[u8]) -> Result<Model<'static>, String> {
    let lu = classeur::lire(chemin, octets).map_err(erreur)?;
    let illisible = || erreur(classeur::Erreur::Illisible);
    let wb = load_from_xlsx_bytes(&lu.octets, "classeur", "en", "UTC").map_err(|_| illisible())?;
    let mut m = Model::from_workbook(wb, "en").map_err(|_| illisible())?;
    m.evaluate();
    Ok(m)
}

fn noms(m: &Model) -> Vec<String> {
    m.get_worksheets_properties()
        .into_iter()
        .map(|p| p.name)
        .collect()
}

pub(crate) fn feuille_de(m: &Model, nom: &str) -> Option<u32> {
    let nom = nom.to_uppercase();
    noms(m)
        .iter()
        .position(|n| n.to_uppercase() == nom)
        .map(|i| i as u32)
}

/// `B4` → (ligne 4, colonne 2).
pub(crate) fn cellule(s: &str) -> Option<(i32, i32)> {
    let s = s.trim().to_uppercase();
    let (lettres, chiffres) = s.split_at(s.find(|c: char| c.is_ascii_digit())?);
    // Trois lettres au plus (XFD) : plus long ferait déborder le calcul de la colonne.
    if lettres.len() > 3 || !chiffres.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let ligne: i32 = chiffres.parse().ok()?;
    let colonne = column_to_number(lettres).ok()?;
    (1..=DERNIERE_LIGNE)
        .contains(&ligne)
        .then_some((ligne, colonne))
}

fn nom_cellule(ligne: i32, colonne: i32) -> String {
    format!("{}{ligne}", number_to_column(colonne).unwrap_or_default())
}

/// `A1:C12` ou `B4`, dans n'importe quel ordre de coins.
pub(crate) fn zone(s: &str) -> Result<Zone, String> {
    let invalide = || format!("Invalid range: {s}.");
    let (a, b) = s.split_once(':').unwrap_or((s, s));
    let ((l1, c1), (l2, c2)) = (
        cellule(a).ok_or_else(invalide)?,
        cellule(b).ok_or_else(invalide)?,
    );
    Ok((l1.min(l2), c1.min(c2), l1.max(l2), c1.max(c2)))
}

/// Un nombre entier s'écrit sans décimale.
fn nombre(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

pub(crate) fn valeur(m: &Model, feuille: u32, ligne: i32, colonne: i32) -> Value {
    match m.get_cell_value_by_index(feuille, ligne, colonne) {
        Ok(CellValue::Number(n)) => nombre(n),
        Ok(CellValue::String(s)) => json!(s),
        Ok(CellValue::Boolean(b)) => json!(b),
        _ => Value::Null,
    }
}

fn saisie(m: &Model, feuille: u32, ligne: i32, colonne: i32) -> String {
    m.get_localized_cell_content(feuille, ligne, colonne)
        .unwrap_or_default()
}

/// `spreadsheet_read` : les cellules non vides de la plage, avec leur saisie et leur valeur calculée.
pub fn lire(projet: &Path, a: &Value) -> Result<String, String> {
    let chemin = chemin(a)?;
    let (octets, _) = fichiers::lire_octets(projet, chemin).map_err(phrase)?;
    let m = ouvrir(chemin, &octets)?;
    let feuille = match &a["sheet"] {
        Value::Null => 0,
        Value::String(s) => feuille_de(&m, s).ok_or_else(|| format!("Sheet not found: {s}."))?,
        _ => return Err("Invalid argument: sheet.".into()),
    };
    let demandee = match &a["range"] {
        Value::Null => None,
        Value::String(s) => Some(zone(s)?),
        _ => return Err("Invalid argument: range.".into()),
    };
    let mut pleines: Vec<(i32, i32)> = m
        .get_all_cells()
        .into_iter()
        .filter(|c| c.index == feuille && !saisie(&m, feuille, c.row, c.column).is_empty())
        .map(|c| (c.row, c.column))
        .collect();
    pleines.sort_unstable();
    let zone = demandee.or_else(|| {
        let l = pleines.iter().map(|p| p.0);
        let c = pleines.iter().map(|p| p.1);
        Some((l.clone().min()?, c.clone().min()?, l.max()?, c.max()?))
    });
    let cellules: Vec<Value> = pleines
        .iter()
        .filter(|(l, c)| zone.is_some_and(|z| (z.0..=z.2).contains(l) && (z.1..=z.3).contains(c)))
        .map(|&(l, c)| {
            json!({"cell": nom_cellule(l, c), "input": saisie(&m, feuille, l, c), "value": valeur(&m, feuille, l, c)})
        })
        .collect();
    let plage = zone.map(|z| format!("{}:{}", nom_cellule(z.0, z.1), nom_cellule(z.2, z.3)));
    let nom = noms(&m).swap_remove(feuille as usize);
    // Styles et fusions : ceux de la plage demandée, sinon ceux de toute la feuille.
    let dans = |l: i32, c: i32| {
        demandee.is_none_or(|z| (z.0..=z.2).contains(&l) && (z.1..=z.3).contains(&c))
    };
    let defaut = styles::style_defaut(&m, feuille);
    let mut stylees: Vec<(i32, i32)> = m
        .get_all_cells()
        .into_iter()
        .filter(|c| c.index == feuille && dans(c.row, c.column))
        .map(|c| (c.row, c.column))
        .collect();
    stylees.sort_unstable();
    let styles_lus: Vec<Value> = stylees
        .into_iter()
        .filter_map(|(l, c)| {
            let s = m.get_style_for_cell(feuille, l, c).ok()?;
            let mut cles = styles::lire_style(&s, &defaut, &m);
            if cles.is_empty() {
                return None;
            }
            cles.insert("cell".into(), json!(nom_cellule(l, c)));
            Some(Value::Object(cles))
        })
        .collect();
    let fusions: Vec<String> = m
        .get_merged_cells(feuille)?
        .iter()
        .filter(|f| match demandee {
            None => true,
            Some(z) => f.intersects(z.0, z.1, z.3 - z.1 + 1, z.2 - z.0 + 1),
        })
        .map(|f| {
            format!(
                "{}:{}",
                nom_cellule(f.row, f.column),
                nom_cellule(f.last_row(), f.last_column())
            )
        })
        .collect();
    serde_json::to_string_pretty(
        &json!({"sheets": noms(&m), "sheet": nom, "range": plage, "cells": cellules, "styles": styles_lus, "merged": fusions}),
    )
    .map_err(|e| e.to_string())
}

/// Une feuille connue, ou créée en dernier.
fn feuille_ou_creee(m: &mut Model, nom: &str) -> Result<u32, String> {
    if let Some(f) = feuille_de(m, nom) {
        return Ok(f);
    }
    let fin = noms(m).len() as u32;
    m.insert_sheet(nom, fin, None)?;
    Ok(fin)
}

/// Applique un changement ; `ecrites` reçoit (feuille, cellule) de chaque cellule écrite.
fn appliquer(m: &mut Model, c: &Value, ecrites: &mut Vec<(String, String)>) -> Result<(), String> {
    let o: &Map<String, Value> = c.as_object().ok_or("each change must be an object.")?;
    if o.is_empty() {
        return Err("the change is empty.".into());
    }
    if let Some(k) = o.keys().find(|k| !CLES.contains(&k.as_str())) {
        return Err(format!("unknown key: {k}."));
    }
    let feuille = match o.get("sheet") {
        None | Some(Value::Null) => 0,
        Some(Value::String(s)) => feuille_ou_creee(m, s)?,
        Some(_) => return Err("sheet must be text.".into()),
    };
    let nom = noms(m).swap_remove(feuille as usize);
    let veut_style = o.contains_key("style") || o.contains_key("merge");
    match (o.get("cell"), o.get("input")) {
        (None, None) => {}
        (Some(_), None) if veut_style => {}
        (Some(cel), Some(saisie)) => {
            let ref_ = cel.as_str().unwrap_or_default();
            let (l, col) =
                cellule(ref_).ok_or_else(|| format!("Invalid cell reference: {cel}."))?;
            let texte = match saisie {
                Value::String(s) => s.clone(),
                Value::Number(_) | Value::Bool(_) => saisie.to_string(),
                _ => return Err("input must be text.".into()),
            };
            m.set_user_input(feuille, l, col, texte)?;
            ecrites.push((nom.clone(), nom_cellule(l, col)));
        }
        _ => return Err("cell and input go together.".into()),
    }
    if veut_style {
        if o.contains_key("range") && o.contains_key("cell") {
            return Err("give range or cell for style and merge, not both.".into());
        }
        let cible = o
            .get("range")
            .or(o.get("cell"))
            .ok_or("style and merge need a range or a cell.")?;
        let texte = cible.as_str().unwrap_or_default();
        let aire = styles::aire(feuille, zone(texte)?)?;
        if let Some(st) = o.get("style") {
            styles::styler(m, &aire, st)?;
        }
        if let Some(f) = o.get("merge") {
            styles::fusionner(m, &aire, f)?;
        }
    } else if o.contains_key("range") {
        return Err("range goes with style or merge.".into());
    }
    let mut nom = nom;
    match o.get("rename") {
        None => {}
        Some(Value::String(nouveau)) => {
            m.rename_sheet_by_index(feuille, nouveau)?;
            for e in ecrites.iter_mut().filter(|e| e.0 == nom) {
                e.0 = nouveau.clone();
            }
            nom = nouveau.clone();
        }
        Some(_) => return Err("rename must be text.".into()),
    }
    match o.get("delete") {
        None | Some(Value::Bool(false)) => {}
        Some(Value::Bool(true)) => {
            m.delete_sheet(feuille)?;
            ecrites.retain(|e| e.0 != nom);
        }
        Some(_) => return Err("delete must be true or false.".into()),
    }
    Ok(())
}

fn texte_valeur(v: &Value) -> String {
    match v {
        Value::Null => "(empty)".into(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string().to_uppercase(),
        v => v.to_string(),
    }
}

/// `Stats` ou `'Mes notes'`, comme dans une formule.
fn nom_en_formule(nom: &str) -> String {
    if nom.chars().all(|c| c.is_alphanumeric() || c == '_') {
        nom.into()
    } else {
        format!("'{}'", nom.replace('\'', "''"))
    }
}

/// `spreadsheet_write` : applique la liste sur le classeur en mémoire, l'écrit à la fin si tout est valide.
pub fn ecrire(projet: &Path, a: &Value) -> Result<String, String> {
    let chemin = chemin(a)?;
    let changes = a["changes"]
        .as_array()
        .filter(|l| !l.is_empty())
        .ok_or("Missing or invalid argument: changes.")?;
    if fichiers::resoudre(projet, chemin).map_err(phrase)?.is_dir() {
        return Err("The path is a directory.".into());
    }
    let existant = match fichiers::lire_octets(projet, chemin) {
        Ok((octets, _)) => Some(octets),
        Err(fichiers::Erreur::Introuvable) => None,
        Err(e) => return Err(phrase(e)),
    };
    let mut m = ouvrir(chemin, existant.as_deref().unwrap_or_default())?;
    if existant.is_none() {
        // Un fichier créé a une seule feuille, nommée d'après la première `sheet` donnée.
        if let Some(Value::String(nom)) = changes[0].get("sheet") {
            m.rename_sheet_by_index(0, nom)
                .map_err(|e| format!("changes[0]: {e}"))?;
        }
    }
    let mut ecrites = Vec::new();
    for (i, c) in changes.iter().enumerate() {
        appliquer(&mut m, c, &mut ecrites).map_err(|e| format!("changes[{i}]: {e}"))?;
    }
    m.evaluate();
    let mut ecrites_uniques: Vec<(String, String)> = Vec::new();
    for e in ecrites {
        if !ecrites_uniques.contains(&e) {
            ecrites_uniques.push(e);
        }
    }
    let mut sortie = format!(
        "Wrote {chemin}: {} change{}.",
        changes.len(),
        if changes.len() == 1 { "" } else { "s" }
    );
    for (nom, cel) in &ecrites_uniques {
        let feuille = feuille_de(&m, nom).ok_or("Sheet not found.")?;
        let (l, c) = cellule(cel).ok_or("Invalid cell reference.")?;
        let v = texte_valeur(&valeur(&m, feuille, l, c));
        sortie.push_str(&format!("\n{}!{cel} = {v}", nom_en_formule(nom)));
    }
    let xlsx = classeur::en_xlsx(&m).map_err(erreur)?;
    let octets = classeur::ecrire(chemin, &xlsx, existant.as_deref()).map_err(erreur)?;
    fichiers::ecrire(projet, chemin, None, &octets).map_err(phrase)?;
    Ok(sortie)
}

#[cfg(test)]
mod tests {
    #![allow(non_snake_case)]
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn dossier(nom: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("classeur-outils-{nom}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    /// Les changements qui écrivent le contenu de `calc.xlsx` de REQ-262 : « Stats » puis « Notes ».
    fn contenu_calc() -> Value {
        json!([
            {"sheet": "Stats", "cell": "A1", "input": "Produit"},
            {"cell": "B1", "input": "Prix"},
            {"cell": "C1", "input": "=Notes!A1*2"},
            {"cell": "A2", "input": "Pomme"},
            {"cell": "B2", "input": "2"},
            {"cell": "A3", "input": "Poire"},
            {"cell": "B3", "input": "3"},
            {"cell": "A4", "input": "Total"},
            {"cell": "B4", "input": "=SUM(B2:B3)"},
            {"sheet": "Notes", "cell": "A1", "input": "4"}
        ])
    }

    fn ecrire_calc(d: &Path, chemin: &str) -> String {
        ecrire(d, &json!({"path": chemin, "changes": contenu_calc()})).unwrap()
    }

    fn lire_json(d: &Path, a: Value) -> Value {
        serde_json::from_str(&lire(d, &a).unwrap()).unwrap()
    }

    fn cases(r: &Value) -> Vec<(&str, &str, &Value)> {
        r["cells"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| {
                (
                    c["cell"].as_str().unwrap(),
                    c["input"].as_str().unwrap(),
                    &c["value"],
                )
            })
            .collect()
    }

    #[test]
    fn REQ265_AC2_ecriture_avec_dossiers_en_xlsx_et_en_ods() {
        let d = dossier("ac2");
        for chemin in ["docs/calc.xlsx", "docs/calc.ods"] {
            let r = ecrire_calc(&d, chemin);
            assert!(
                r.starts_with(&format!("Wrote {chemin}: 10 changes.")),
                "{r}"
            );
            assert!(r.contains("\nStats!B4 = 5"), "{r}");
            assert!(r.contains("\nStats!C1 = 8"), "{r}");
            assert!(r.contains("\nStats!A1 = Produit"), "{r}");
            assert!(r.contains("\nNotes!A1 = 4"), "{r}");
            let octets = fs::read(d.join(chemin)).unwrap();
            // Relu par la crate : deux feuilles, ces cellules.
            let m = ouvrir(chemin, &octets).unwrap();
            assert_eq!(noms(&m), ["Stats", "Notes"]);
            assert_eq!(m.get_formatted_cell_value(0, 4, 2).unwrap(), "5");
            assert_eq!(m.get_formatted_cell_value(0, 1, 3).unwrap(), "8");
            assert_eq!(saisie(&m, 0, 4, 2), "=SUM(B2:B3)");
            assert_eq!(m.get_formatted_cell_value(1, 1, 1).unwrap(), "4");
        }
        // Le `.ods` est un fichier ODS.
        let z = zip::ZipArchive::new(std::io::Cursor::new(
            fs::read(d.join("docs/calc.ods")).unwrap(),
        ))
        .unwrap();
        let mut z = z;
        let mut mime = String::new();
        std::io::Read::read_to_string(&mut z.by_name("mimetype").unwrap(), &mut mime).unwrap();
        assert_eq!(mime, "application/vnd.oasis.opendocument.spreadsheet");
        // Un fichier existant est modifié, ses feuilles gardées ; une cellule vidée se dit « (empty) ».
        let r = ecrire(
            &d,
            &json!({"path": "docs/calc.xlsx", "changes": [{"sheet": "Stats", "cell": "B2", "input": "4"}, {"sheet": "Stats", "cell": "A2", "input": ""}]}),
        )
        .unwrap();
        assert_eq!(
            r,
            "Wrote docs/calc.xlsx: 2 changes.\nStats!B2 = 4\nStats!A2 = (empty)"
        );
        let relu = lire_json(&d, json!({"path": "docs/calc.xlsx"}));
        assert_eq!(relu["sheets"], json!(["Stats", "Notes"]));
        assert!(cases(&relu).contains(&("B4", "=SUM(B2:B3)", &json!(7))));
        // REQ-262, AC-262-13 : un `.ods` d'heures, de durées et de textes sur plusieurs lignes garde ses cellules quand l'outil change A1.
        fs::copy(
            concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/classeurs/heures.ods"),
            d.join("docs/heures.ods"),
        )
        .unwrap();
        ecrire(
            &d,
            &json!({"path": "docs/heures.ods", "changes": [{"cell": "A1", "input": "changé"}]}),
        )
        .unwrap();
        let relu = lire_json(&d, json!({"path": "docs/heures.ods"}));
        let c = cases(&relu);
        assert_eq!(c.len(), 8, "{c:?}");
        assert_eq!(c[0].1, "changé");
        assert_eq!(c[2].1, "un\ndeux");
        assert_eq!(c[3].1, "voir le site");
        assert_eq!(c[4].1, "riche gras fin");
        assert_eq!(c[7].1, "a   b\tc\nd");
        for (k, jours) in [
            (1, 8.5 / 24.0),
            (5, 8.5 / 24.0),
            (6, 25.0 / 24.0 + 605.0 / 86_400.0),
        ] {
            let n = c[k].2.as_f64().unwrap_or_else(|| panic!("{:?}", c[k]));
            assert!((n - jours).abs() < 1e-9, "{:?}", c[k]);
        }
    }

    #[test]
    fn REQ265_AC2_feuille_creee_apres_le_fichier_nom_de_la_premiere_et_valeur_d_erreur() {
        let d = dossier("ac2b");
        let r = ecrire(
            &d,
            &json!({"path": "a.xlsx", "changes": [{"cell": "A1", "input": "=1/0"}, {"sheet": "Mes notes", "cell": "A1", "input": "x"}]}),
        )
        .unwrap();
        assert_eq!(
            r,
            "Wrote a.xlsx: 2 changes.\nFeuil1!A1 = #DIV/0!\n'Mes notes'!A1 = x"
        );
        let relu = lire_json(&d, json!({"path": "a.xlsx"}));
        assert_eq!(relu["sheets"], json!(["Feuil1", "Mes notes"]));
        assert_eq!(cases(&relu), [("A1", "=1/0", &json!("#DIV/0!"))]);
    }

    #[test]
    fn REQ265_AC3_lecture_de_la_feuille_de_la_plage_ou_de_la_feuille_donnee() {
        let d = dossier("ac3");
        for chemin in ["calc.xlsx", "calc.ods"] {
            ecrire_calc(&d, chemin);
            let r = lire_json(&d, json!({"path": chemin}));
            assert_eq!(r["sheets"], json!(["Stats", "Notes"]));
            assert_eq!(r["sheet"], "Stats");
            assert_eq!(r["range"], "A1:C4");
            let c = cases(&r);
            assert!(c.contains(&("B4", "=SUM(B2:B3)", &json!(5))), "{c:?}");
            assert!(c.contains(&("C1", "=Notes!A1*2", &json!(8))), "{c:?}");
            assert!(c.contains(&("B2", "2", &json!(2))), "{c:?}");
            assert_eq!(c.len(), 9, "{c:?}");
            assert_eq!(c[0], ("A1", "Produit", &json!("Produit")));
            // Ordre : de gauche à droite puis de haut en bas.
            let noms: Vec<&str> = c.iter().map(|c| c.0).collect();
            assert_eq!(noms, ["A1", "B1", "C1", "A2", "B2", "A3", "B3", "A4", "B4"]);
            let r = lire_json(&d, json!({"path": chemin, "range": "A1:B2"}));
            assert_eq!(r["range"], "A1:B2");
            let noms: Vec<&str> = cases(&r).iter().map(|c| c.0).collect();
            assert_eq!(noms, ["A1", "B1", "A2", "B2"]);
            let r = lire_json(&d, json!({"path": chemin, "sheet": "Notes"}));
            assert_eq!(r["sheet"], "Notes");
            assert_eq!(r["range"], "A1:A1");
            assert_eq!(cases(&r), [("A1", "4", &json!(4))]);
        }
        // Plage inversée et feuille sans cellule.
        let r = lire_json(&d, json!({"path": "calc.xlsx", "range": "B2:A1"}));
        assert_eq!(r["range"], "A1:B2");
        let r = lire_json(&d, json!({"path": "calc.xlsx", "range": "H40"}));
        assert_eq!(r["cells"], json!([]));
        // Fichier de 0 octet : une feuille vide `Feuil1`.
        fs::write(d.join("vide.xlsx"), "").unwrap();
        let r = lire_json(&d, json!({"path": "vide.xlsx"}));
        assert_eq!(
            r,
            json!({"sheets": ["Feuil1"], "sheet": "Feuil1", "range": null, "cells": [], "styles": [], "merged": []})
        );
    }

    #[test]
    fn REQ265_AC5_refus_de_chemins_et_de_fichiers_rien_n_est_ecrit() {
        let d = dossier("ac5");
        let ch = json!([{"cell": "A1", "input": "x"}]);
        let lec = |a: Value| lire(&d, &a).unwrap_err();
        let ecr = |a: Value| ecrire(&d, &a).unwrap_err();
        let manque = "Missing or invalid argument: path.";
        assert_eq!(ecr(json!({"changes": ch})), manque);
        assert_eq!(lec(json!({})), manque);
        let ext = "The path must end with .xlsx or .ods.";
        assert_eq!(ecr(json!({"path": "calc.csv", "changes": ch})), ext);
        assert_eq!(lec(json!({"path": "calc.csv"})), ext);
        let hors = "The path is outside the project.";
        assert_eq!(ecr(json!({"path": "../x.xlsx", "changes": ch})), hors);
        assert_eq!(lec(json!({"path": "../x.xlsx"})), hors);
        fs::create_dir(d.join("dos.xlsx")).unwrap();
        assert_eq!(
            ecr(json!({"path": "dos.xlsx", "changes": ch})),
            "The path is a directory."
        );
        assert_eq!(
            lec(json!({"path": "dos.xlsx"})),
            "Invalid path, or a directory."
        );
        assert_eq!(lec(json!({"path": "absent.xlsx"})), "File not found.");
        let gros = fs::File::create(d.join("gros.xlsx")).unwrap();
        gros.set_len(5 * 1024 * 1024 + 1).unwrap();
        let trop = "The file is larger than 5 MB.";
        assert_eq!(lec(json!({"path": "gros.xlsx"})), trop);
        assert_eq!(ecr(json!({"path": "gros.xlsx", "changes": ch})), trop);
        fs::write(d.join("casse.xlsx"), "bonjour").unwrap();
        let illisible = "The file is not a readable spreadsheet.";
        assert_eq!(lec(json!({"path": "casse.xlsx"})), illisible);
        assert_eq!(ecr(json!({"path": "casse.xlsx", "changes": ch})), illisible);
        assert_eq!(fs::read(d.join("casse.xlsx")).unwrap(), b"bonjour");
        assert_eq!(
            fs::metadata(d.join("gros.xlsx")).unwrap().len(),
            5 * 1024 * 1024 + 1
        );
        assert_eq!(
            ecr(json!({"path": "n.xlsx"})),
            "Missing or invalid argument: changes."
        );
        assert_eq!(
            ecr(json!({"path": "n.xlsx", "changes": []})),
            "Missing or invalid argument: changes."
        );
        assert!(!d.join("n.xlsx").exists() && !d.join("../x.xlsx").exists());
    }

    #[test]
    fn REQ265_AC5_changements_invalides_fichier_inchange_et_liste_tout_ou_rien() {
        let d = dossier("ac5b");
        ecrire_calc(&d, "calc.xlsx");
        let avant = fs::read(d.join("calc.xlsx")).unwrap();
        let bon = json!({"sheet": "Stats", "cell": "A1", "input": "Autre"});
        let refus = [
            (
                json!({"cell": "ZZ", "input": "1"}),
                "changes[1]: Invalid cell reference: \"ZZ\".",
            ),
            (
                json!({"cell": "A0", "input": "1"}),
                "changes[1]: Invalid cell reference: \"A0\".",
            ),
            (
                json!({"cell": "A1"}),
                "changes[1]: cell and input go together.",
            ),
            (
                json!({"input": "1"}),
                "changes[1]: cell and input go together.",
            ),
            (
                json!({"cell": "A1", "input": null}),
                "changes[1]: input must be text.",
            ),
            (json!({"gras": true}), "changes[1]: unknown key: gras."),
            (
                json!({"range": "A1"}),
                "changes[1]: range goes with style or merge.",
            ),
            (
                json!({"merge": true}),
                "changes[1]: style and merge need a range or a cell.",
            ),
            (
                json!({"sheet": "Stats", "rename": "Notes"}),
                "changes[1]: Sheet already exists: 'Notes'.",
            ),
            (
                json!({"sheet": "Stats", "rename": "a/b"}),
                "changes[1]: Invalid name for a sheet: 'a/b'.",
            ),
            (
                json!({"sheet": "Stats", "rename": ""}),
                "changes[1]: Invalid name for a sheet: ''.",
            ),
            (
                json!({"sheet": "a:b", "cell": "A1", "input": "1"}),
                "changes[1]: Invalid name for a sheet: 'a:b'",
            ),
            (
                json!({"sheet": "Stats", "delete": "oui"}),
                "changes[1]: delete must be true or false.",
            ),
            (json!({}), "changes[1]: the change is empty."),
            (json!(3), "changes[1]: each change must be an object."),
        ];
        for (mauvais, cause) in refus {
            let r = ecrire(&d, &json!({"path": "calc.xlsx", "changes": [bon, mauvais]}));
            assert_eq!(r, Err(cause.into()));
            // Le premier changement, valide, n'est pas écrit non plus.
            assert_eq!(fs::read(d.join("calc.xlsx")).unwrap(), avant, "{cause}");
        }
    }

    #[test]
    fn REQ265_AC5_suppression_de_la_derniere_feuille_et_lecture_d_une_feuille_inconnue() {
        let d = dossier("ac5c");
        ecrire(
            &d,
            &json!({"path": "u.xlsx", "changes": [{"cell": "A1", "input": "1"}]}),
        )
        .unwrap();
        let avant = fs::read(d.join("u.xlsx")).unwrap();
        let r = ecrire(
            &d,
            &json!({"path": "u.xlsx", "changes": [{"sheet": "Feuil1", "delete": true}]}),
        );
        assert_eq!(r, Err("changes[0]: Cannot delete only sheet".into()));
        assert_eq!(fs::read(d.join("u.xlsx")).unwrap(), avant);
        assert_eq!(
            lire(&d, &json!({"path": "u.xlsx", "sheet": "Inconnue"})),
            Err("Sheet not found: Inconnue.".into())
        );
        assert_eq!(
            lire(&d, &json!({"path": "u.xlsx", "range": "ZZ"})),
            Err("Invalid range: ZZ.".into())
        );
    }

    #[test]
    fn REQ265_AC5_renommer_et_supprimer_une_feuille_majuscules_acceptees() {
        let d = dossier("ac5d");
        ecrire_calc(&d, "CALC.XLSX");
        let r = ecrire(
            &d,
            &json!({"path": "CALC.XLSX", "changes": [{"sheet": "Notes", "rename": "Remarques"}, {"sheet": "Remarques", "cell": "A2", "input": "5"}, {"sheet": "Brouillon", "cell": "A1", "input": "1"}, {"sheet": "Brouillon", "delete": true}]}),
        )
        .unwrap();
        assert_eq!(r, "Wrote CALC.XLSX: 4 changes.\nRemarques!A2 = 5");
        let relu = lire_json(&d, json!({"path": "CALC.XLSX"}));
        assert_eq!(relu["sheets"], json!(["Stats", "Remarques"]));
        assert!(cases(&relu).contains(&("C1", "=Remarques!A1*2", &json!(8))));
    }

    #[test]
    fn REQ265_AC5_cellule_a_trop_de_lettres_refusee_sans_panique() {
        assert_eq!(cellule("XFD1"), Some((1, 16_384)));
        assert_eq!(cellule("XFE1"), None);
        assert_eq!(cellule("ABCDEFGHIJKLMNOP1"), None);
    }

    #[test]
    fn REQ265_AC4_styles_et_fusion_ecrits_puis_rendus_en_xlsx_et_en_ods() {
        let d = dossier("ac4");
        for chemin in ["calc.xlsx", "calc.ods"] {
            ecrire_calc(&d, chemin);
            let r = ecrire(
                &d,
                &json!({"path": chemin, "changes": [
                    {"sheet": "Stats", "range": "A1:B1", "style": {"bold": true, "fill": "#FFFF00", "border": {"bottom": {"style": "thick", "color": "#000000"}}}},
                    {"range": "A6:C6", "merge": true},
                    {"cell": "A2", "style": {"italic": true, "underline": true, "strike": true, "color": "#ff0000", "size": 14, "font": "Arial", "align": "center", "valign": "top", "wrap": true, "format": "0.00"}},
                    {"sheet": "Notes", "rename": "Remarques"}
                ]}),
            )
            .unwrap();
            assert!(r.starts_with(&format!("Wrote {chemin}: 4 changes.")), "{r}");
            let r = lire_json(&d, json!({"path": chemin}));
            let st = |c: &str| {
                r["styles"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|s| s["cell"] == c)
                    .cloned()
            };
            let bord = json!({"bottom": {"style": "thick", "color": "#000000"}});
            for c in ["A1", "B1"] {
                let s = st(c).unwrap_or_else(|| panic!("{chemin} {c}: {r}"));
                assert_eq!(s["bold"], true, "{chemin} {c}");
                assert_eq!(s["fill"], "#FFFF00", "{chemin} {c}");
                assert_eq!(s["border"], bord, "{chemin} {c}");
                assert!(s.get("italic").is_none(), "{chemin} {c}");
            }
            let s = st("A2").unwrap_or_else(|| panic!("{chemin} A2: {r}"));
            for (k, v) in [
                ("italic", json!(true)),
                ("underline", json!(true)),
                ("strike", json!(true)),
                ("color", json!("#FF0000")),
                ("size", json!(14)),
                ("font", json!("Arial")),
                ("align", json!("center")),
                ("valign", json!("top")),
                ("wrap", json!(true)),
                ("format", json!("0.00")),
            ] {
                assert_eq!(s[k], v, "{chemin} A2 {k}: {s}");
            }
            assert!(st("A3").is_none() && st("C1").is_none(), "{chemin}");
            assert_eq!(r["merged"], json!(["A6:C6"]), "{chemin}");
            // Une plage qui ne touche pas la fusion ne la rend pas ; celle qui la touche, oui.
            let r = lire_json(&d, json!({"path": chemin, "range": "A1:B1"}));
            assert_eq!(r["merged"], json!([]));
            assert_eq!(r["styles"].as_array().unwrap().len(), 2);
            let r = lire_json(&d, json!({"path": chemin, "range": "B5:B6"}));
            assert_eq!(r["merged"], json!(["A6:C6"]));
            // Le renommage met la formule de Stats!C1 à jour.
            let r = lire_json(&d, json!({"path": chemin}));
            assert_eq!(r["sheets"], json!(["Stats", "Remarques"]));
            assert!(cases(&r).contains(&("C1", "=Remarques!A1*2", &json!(8))));
            // `null` remet le défaut, `merge: false` défait.
            ecrire(
                &d,
                &json!({"path": chemin, "changes": [
                    {"range": "A1:B1", "style": {"bold": null, "fill": null, "border": null}},
                    {"cell": "A2", "style": {"italic": null}},
                    {"range": "A6:C6", "merge": false}
                ]}),
            )
            .unwrap();
            let r = lire_json(&d, json!({"path": chemin}));
            assert_eq!(r["merged"], json!([]), "{chemin}");
            assert!(st_absent(&r, "A1") && st_absent(&r, "B1"), "{chemin}: {r}");
            let a2 = r["styles"]
                .as_array()
                .unwrap()
                .iter()
                .find(|s| s["cell"] == "A2")
                .unwrap();
            assert!(
                a2.get("italic").is_none() && a2["underline"] == true,
                "{a2}"
            );
        }
    }

    fn st_absent(r: &Value, c: &str) -> bool {
        r["styles"]
            .as_array()
            .unwrap()
            .iter()
            .all(|s| s["cell"] != c)
    }

    #[test]
    fn REQ265_AC5_styles_et_fusions_invalides_rien_n_est_ecrit() {
        let d = dossier("ac5e");
        ecrire_calc(&d, "calc.xlsx");
        let avant = fs::read(d.join("calc.xlsx")).unwrap();
        let bon = json!({"sheet": "Stats", "range": "A1", "style": {"bold": true}});
        let refus = [
            (
                json!({"range": "A1", "style": {"gras": true}}),
                "changes[1]: Unknown style key: gras. Allowed: bold,",
            ),
            (
                json!({"range": "A1", "style": {"fill": "jaune"}}),
                "changes[1]: Invalid value for fill: \"jaune\". Expected a color like #RRGGBB.",
            ),
            (
                json!({"range": "A1", "style": {"color": "#FFF"}}),
                "changes[1]: Invalid value for color:",
            ),
            (
                json!({"range": "A1", "style": {"bold": "oui"}}),
                "changes[1]: Invalid value for bold:",
            ),
            (
                json!({"range": "A1", "style": {"size": 0}}),
                "changes[1]: Invalid value for size:",
            ),
            (
                json!({"range": "A1", "style": {"align": "milieu"}}),
                "changes[1]: Invalid value for align: \"milieu\". Allowed: general, left,",
            ),
            (
                json!({"range": "A1", "style": {"border": {"bottom": {"style": "fat"}}}}),
                "changes[1]: Invalid value for border.bottom.style:",
            ),
            (
                json!({"range": "A1", "style": {"border": {"dessous": null}}}),
                "changes[1]: Unknown border side: dessous.",
            ),
            (
                json!({"range": "A1", "style": {}}),
                "changes[1]: style must be a non-empty object.",
            ),
            (
                json!({"range": "A1:ZZ", "style": {"bold": true}}),
                "changes[1]: Invalid range: A1:ZZ.",
            ),
            (
                json!({"range": "A1:XFD1048576", "style": {"bold": true}}),
                "changes[1]: The range is larger than",
            ),
            (
                json!({"range": "A1:B2", "merge": "oui"}),
                "changes[1]: merge must be true or false.",
            ),
            (
                json!({"range": "A1", "merge": true}),
                "changes[1]: Cannot merge a single cell",
            ),
            (
                json!({"range": "A1:B2", "cell": "A1", "style": {"bold": true}}),
                "changes[1]: give range or cell for style and merge, not both.",
            ),
        ];
        for (mauvais, cause) in refus {
            let r = ecrire(&d, &json!({"path": "calc.xlsx", "changes": [bon, mauvais]}));
            let e = r.unwrap_err();
            assert!(e.starts_with(cause), "{e} / {cause}");
            assert_eq!(fs::read(d.join("calc.xlsx")).unwrap(), avant, "{cause}");
        }
    }
}
