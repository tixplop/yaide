//! Plages d'un fichier du projet, sources d'une série ou des catégories (REQ-271, DEC-166) :
//! `.csv` lu par la crate `csv`, `.xlsx` et `.ods` par `classeur::lire` (valeurs calculées).

use super::{Cause, MAX_VALEURS};
use crate::agent::classeur::{feuille_de, ouvrir, valeur, zone};
use crate::fichiers::{self, Erreur};
use serde_json::{json, Value};
use std::path::Path;

/// Séparateur d'un CSV : `;` s'il y en a plus que de `,` sur la première ligne hors guillemets
/// (comme `separateurDe` de `web/src/csv.js`).
fn separateur(texte: &str) -> u8 {
    let (mut virgules, mut points_virgules, mut guillemets) = (0, 0, false);
    for c in texte.chars() {
        match c {
            '"' => guillemets = !guillemets,
            '\n' if !guillemets => break,
            ',' if !guillemets => virgules += 1,
            ';' if !guillemets => points_virgules += 1,
            _ => {}
        }
    }
    if points_virgules > virgules {
        b';'
    } else {
        b','
    }
}

/// Un champ qui n'est qu'un nombre, `.` ou `,` décimal, est un nombre ; sinon son texte.
fn champ(texte: &str) -> Value {
    let t = texte.trim();
    let forme = !t.is_empty()
        && t.chars().all(|c| c.is_ascii_digit() || "+-.,".contains(c))
        && t.matches(['.', ',']).count() <= 1;
    match t.replace(',', ".").parse::<f64>() {
        Ok(n) if forme && n.is_finite() => json!(n),
        _ => json!(texte),
    }
}

fn lire_csv(octets: &[u8], (l1, c1, l2, c2): (i32, i32, i32, i32)) -> Vec<Value> {
    let texte = String::from_utf8_lossy(octets);
    let texte = texte.trim_start_matches('\u{feff}');
    let mut lecteur = csv::ReaderBuilder::new()
        .has_headers(false)
        .flexible(true)
        .delimiter(separateur(texte))
        .from_reader(texte.as_bytes());
    let mut lignes = lecteur.records().skip(l1 as usize - 1);
    let mut valeurs = Vec::new();
    for _ in l1..=l2 {
        let ligne = lignes.next().and_then(Result::ok);
        for c in c1..=c2 {
            valeurs.push(match ligne.as_ref().and_then(|r| r.get(c as usize - 1)) {
                Some(t) if !t.is_empty() => champ(t),
                _ => Value::Null,
            });
        }
    }
    valeurs
}

fn lire_classeur(
    fichier: &str,
    octets: &[u8],
    feuille: Option<&str>,
    (l1, c1, l2, c2): (i32, i32, i32, i32),
) -> Result<Vec<Value>, Cause> {
    let m = ouvrir(fichier, octets).map_err(|_| Cause::FichierIllisible(fichier.into()))?;
    let index = match feuille {
        None => 0,
        Some(nom) => feuille_de(&m, nom).ok_or_else(|| Cause::FeuilleInconnue {
            feuille: nom.into(),
            fichier: fichier.into(),
        })?,
    };
    let mut valeurs = Vec::new();
    for l in l1..=l2 {
        for c in c1..=c2 {
            valeurs.push(valeur(&m, index, l, c));
        }
    }
    Ok(valeurs)
}

/// Valeurs de la plage `range` du fichier `fichier` du projet, ligne par ligne : nombres,
/// textes ou `null` pour une cellule vide.
pub fn lire(
    projet: &Path,
    fichier: &str,
    feuille: Option<&str>,
    plage: Option<&str>,
) -> Result<Vec<Value>, Cause> {
    let bas = fichier.to_lowercase();
    let csv = bas.ends_with(".csv");
    if !csv && !bas.ends_with(".xlsx") && !bas.ends_with(".ods") {
        return Err(Cause::ExtensionSource(fichier.into()));
    }
    let plage = plage.ok_or(Cause::PlageManquante)?;
    let z = zone(plage).map_err(|_| Cause::PlageInvalide(plage.into()))?;
    let n = (z.2 - z.0 + 1) as usize * (z.3 - z.1 + 1) as usize;
    if n > MAX_VALEURS {
        return Err(Cause::TropDeValeurs(n));
    }
    let (octets, _) = fichiers::lire_octets(projet, fichier).map_err(|e| match e {
        Erreur::Interdit => Cause::HorsProjet(fichier.into()),
        Erreur::Introuvable => Cause::FichierAbsent(fichier.into()),
        _ => Cause::FichierIllisible(fichier.into()),
    })?;
    if csv {
        Ok(lire_csv(&octets, z))
    } else {
        lire_classeur(fichier, &octets, feuille, z)
    }
}

/// Le fichier a-t-il disparu ? Un chemin hors du projet n'est pas « disparu » : c'est un refus.
pub fn disparu(projet: &Path, fichier: &str) -> bool {
    fichiers::aiguiller(projet, fichier, &mut None)
        .and_then(|(racine, rel)| fichiers::resoudre(&racine, &rel))
        .is_ok_and(|p| !p.exists())
}

#[cfg(test)]
mod tests {
    use super::super::{resoudre, sources_absentes, Cause, Erreur, Parametres, Partie};
    use serde_json::{json, Value};
    use std::fs;
    use std::path::PathBuf;

    const EXEMPLES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/classeurs");

    fn projet(nom: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("plages-{nom}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("docs")).unwrap();
        d.canonicalize().unwrap()
    }

    fn copier(d: &std::path::Path, exemple: &str) {
        fs::copy(
            format!("{EXEMPLES}/{exemple}"),
            d.join("docs").join(exemple),
        )
        .unwrap();
    }

    fn params(v: Value) -> Parametres {
        serde_json::from_value(v).unwrap()
    }

    fn serie(fichier: &str, feuille: Option<&str>, plage: &str) -> Value {
        let mut s = json!({"file": fichier, "range": plage});
        if let Some(f) = feuille {
            s["sheet"] = json!(f);
        }
        s
    }

    fn refus(d: &std::path::Path, source: Value) -> Erreur {
        let p = params(json!({"type": "line", "series": [source]}));
        resoudre(d, &p).unwrap_err()
    }

    #[test]
    fn req271_ac1_csv_valeurs_trou_et_categories_dans_le_svg() {
        let d = projet("csv");
        fs::write(
            d.join("ventes.csv"),
            "mois;ventes\njan;10,5\nfév;20\nmar;x\n",
        )
        .unwrap();
        let p = params(json!({"type": "bar",
            "categories": serie("ventes.csv", None, "A2:A4"),
            "series": [serie("ventes.csv", None, "B2:B4")]}));
        let g = resoudre(&d, &p).unwrap();
        assert_eq!(g.series[0].valeurs, [Some(10.5), Some(20.0), None]);
        assert_eq!(g.categories, ["jan", "fév", "mar"]);
        assert!(crate::graphique::svg::dessiner(&g).contains("jan"));
    }

    #[test]
    fn req271_ac1_csv_virgule_guillemets_plage_a_deux_colonnes_et_hors_fichier() {
        let d = projet("csv2");
        fs::write(d.join("a.csv"), "\"a,b\",1.5\n\"x\"\"y\",2\n3,4\n").unwrap();
        let v = |plage| super::lire(&d, "a.csv", None, Some(plage)).unwrap();
        assert_eq!(
            v("A1:B2"),
            [json!("a,b"), json!(1.5), json!("x\"y"), json!(2.0)]
        );
        assert_eq!(v("B3:B5"), [json!(4.0), Value::Null, Value::Null]);
        assert_eq!(v("C1"), [Value::Null]);
    }

    #[test]
    fn req271_ac2_classeurs_avec_et_sans_feuille() {
        let d = projet("classeur");
        for f in ["calc.xlsx", "calc.ods"] {
            copier(&d, f);
            let chemin = format!("docs/{f}");
            for feuille in [Some("Stats"), None] {
                let p =
                    params(json!({"type": "bar", "series": [serie(&chemin, feuille, "B2:B4")]}));
                let g = resoudre(&d, &p).unwrap();
                assert_eq!(
                    g.series[0].valeurs,
                    [Some(2.0), Some(3.0), Some(5.0)],
                    "{f} {feuille:?}"
                );
            }
        }
    }

    #[test]
    fn req271_ac4_refus_de_fichier_de_chemin_de_feuille_et_de_plage() {
        let d = projet("refus");
        copier(&d, "calc.xlsx");
        fs::write(d.join("docs/notes.txt"), "a").unwrap();
        let cas = [
            (
                serie("docs/absent.csv", None, "A1:A2"),
                Cause::FichierAbsent("docs/absent.csv".into()),
            ),
            (
                serie("docs/notes.txt", None, "A1:A2"),
                Cause::ExtensionSource("docs/notes.txt".into()),
            ),
            (
                serie("../dehors.csv", None, "A1:A2"),
                Cause::HorsProjet("../dehors.csv".into()),
            ),
            (
                serie("/etc/passwd.csv", None, "A1:A2"),
                Cause::HorsProjet("/etc/passwd.csv".into()),
            ),
            (
                serie("docs/calc.xlsx", Some("Autre"), "A1:A2"),
                Cause::FeuilleInconnue {
                    feuille: "Autre".into(),
                    fichier: "docs/calc.xlsx".into(),
                },
            ),
            (
                serie("docs/calc.xlsx", None, "ZZ"),
                Cause::PlageInvalide("ZZ".into()),
            ),
            (json!({"file": "docs/calc.xlsx"}), Cause::PlageManquante),
            (
                serie("docs/calc.xlsx", None, "A1:A20000"),
                Cause::TropDeValeurs(20000),
            ),
        ];
        for (source, cause) in cas {
            let e = refus(&d, source);
            assert_eq!(
                (e.partie.clone(), e.cause.clone()),
                (Partie::Serie(1), cause)
            );
            assert!(!e.en().is_empty() && e.fr().starts_with("Série 1 : "));
        }
        fs::create_dir(d.join("docs/dossier.csv")).unwrap();
        let e = refus(&d, serie("docs/dossier.csv", None, "A1"));
        assert_eq!(e.cause, Cause::FichierIllisible("docs/dossier.csv".into()));
        let e = refus(&d, serie("docs/calc.xlsx", Some("Stats2"), "A1"));
        assert_eq!(
            e.fr(),
            "Série 1 : la feuille Stats2 n'existe pas dans docs/calc.xlsx"
        );
        assert_eq!(
            e.en(),
            "series 1: the sheet Stats2 does not exist in docs/calc.xlsx"
        );
        let p = params(
            json!({"type": "line", "categories": serie("a.csv", None, "A1"),
            "series": [{"values": [1]}]}),
        );
        let e = resoudre(&d, &p).unwrap_err();
        assert_eq!(e.partie, Partie::Categories);
    }

    #[test]
    fn req271_ac4_sources_absentes_fichier_supprime_cite_feuille_renommee_non() {
        let d = projet("absentes");
        copier(&d, "calc.xlsx");
        fs::write(d.join("v.csv"), "1\n2\n").unwrap();
        let p = params(json!({"type": "line",
            "categories": serie("v.csv", None, "A1:A2"),
            "series": [serie("v.csv", None, "A1:A2"), serie("docs/calc.xlsx", Some("Stats"), "B2:B4"),
                       {"function": "x", "from": 0, "to": 1}, serie("../dehors.csv", None, "A1")]}));
        assert!(sources_absentes(&d, &p).is_empty());
        fs::remove_file(d.join("v.csv")).unwrap();
        assert_eq!(sources_absentes(&d, &p), ["v.csv"]);
        fs::remove_file(d.join("docs/calc.xlsx")).unwrap();
        assert_eq!(sources_absentes(&d, &p), ["v.csv", "docs/calc.xlsx"]);
        let renomme = params(json!({"type": "line",
            "series": [serie("docs/calc.xlsx", Some("Renommée"), "B2:B4")]}));
        copier(&d, "calc.xlsx");
        assert!(sources_absentes(&d, &renomme).is_empty());
        assert!(matches!(
            resoudre(&d, &renomme).unwrap_err().cause,
            Cause::FeuilleInconnue { .. }
        ));
    }
}
