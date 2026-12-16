//! Accord de l'utilisateur, gardé sur cette machine, avant de lancer un workflow ou les
//! déclencheurs d'un agent venus du projet (REQ-288, DEC-177) : `accords.json` du dossier de
//! configuration, `{ "<projet>": { "workflows": { "<fichier>": "<empreinte>" }, "agents": {…} } }`.
use crate::config;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Un seul verrou pour tout le processus : `Workflows` et `Agents` ont chacun le leur.
static VERROU: Mutex<()> = Mutex::new(());

fn fichier(config: &Path) -> PathBuf {
    config.join("accords.json")
}

fn verrouiller() -> std::sync::MutexGuard<'static, ()> {
    VERROU.lock().unwrap_or_else(|e| e.into_inner())
}

/// Le fichier relu ; illisible ou absent : aucun accord.
fn lire(config: &Path) -> Map<String, Value> {
    std::fs::read(fichier(config))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn ecrire(config: &Path, accords: &Map<String, Value>) -> Result<(), String> {
    let octets = serde_json::to_vec_pretty(accords).map_err(|e| e.to_string())?;
    config::ecrire_atomique(&fichier(config), &octets)
}

fn cle(projet: &Path) -> Result<&str, String> {
    projet
        .to_str()
        .ok_or_else(|| "chemin du projet illisible".to_string())
}

fn trier(v: &Value) -> Value {
    match v {
        Value::Object(m) => {
            let mut cles: Vec<&String> = m.keys().collect();
            cles.sort();
            Value::Object(
                cles.into_iter()
                    .map(|k| (k.clone(), trier(&m[k])))
                    .collect(),
            )
        }
        Value::Array(a) => Value::Array(a.iter().map(trier).collect()),
        autre => autre.clone(),
    }
}

/// SHA-256, en hexadécimal, de la valeur sérialisée par Yaide, clés triées : la mise en forme du
/// fichier d'origine n'y compte pas.
pub fn empreinte(valeur: &Value) -> String {
    let texte = serde_json::to_vec(&trier(valeur)).unwrap_or_default();
    crate::auth::hex(ring::digest::digest(&ring::digest::SHA256, &texte).as_ref())
}

/// Vrai si l'accord de (projet, sorte, nom) est celui de cette empreinte.
pub fn valable(config: &Path, projet: &Path, sorte: &str, nom: &str, empreinte: &str) -> bool {
    let _g = verrouiller();
    let Some(cle) = projet.to_str() else {
        return false;
    };
    lire(config)
        .get(cle)
        .and_then(|p| p.get(sorte))
        .and_then(|s| s.get(nom))
        .and_then(Value::as_str)
        == Some(empreinte)
}

/// Donne l'accord pour cette empreinte. Erreur : texte de l'écriture ratée.
pub fn donner(
    config: &Path,
    projet: &Path,
    sorte: &str,
    nom: &str,
    empreinte: &str,
) -> Result<(), String> {
    let _g = verrouiller();
    let mut accords = lire(config);
    let entree = accords
        .entry(cle(projet)?.to_string())
        .or_insert_with(|| json!({}));
    if !entree.is_object() {
        *entree = json!({});
    }
    let groupe = entree
        .as_object_mut()
        .expect("objet")
        .entry(sorte.to_string())
        .or_insert_with(|| json!({}));
    if !groupe.is_object() {
        *groupe = json!({});
    }
    groupe[nom] = json!(empreinte);
    ecrire(config, &accords)
}

/// Retire l'accord ; sans accord pour ce nom, rien n'est écrit.
pub fn retirer(config: &Path, projet: &Path, sorte: &str, nom: &str) -> Result<(), String> {
    let _g = verrouiller();
    let mut accords = lire(config);
    let retire = accords
        .get_mut(cle(projet)?)
        .and_then(|p| p.get_mut(sorte))
        .and_then(Value::as_object_mut)
        .and_then(|s| s.remove(nom))
        .is_some();
    if retire {
        ecrire(config, &accords)?;
    }
    Ok(())
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn dossier(nom: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("accords-{nom}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn REQ288_AC3_empreinte_independante_de_la_mise_en_forme_et_de_l_ordre_des_cles() {
        let a: Value = serde_json::from_str(r#"{"b": 1, "a": {"y": [1, 2], "x": "t"}}"#).unwrap();
        let b: Value = serde_json::from_str("{\"a\":{\"x\":\"t\",\"y\":[1,2]},\n\"b\":1}").unwrap();
        assert_eq!(empreinte(&a), empreinte(&b));
        assert_eq!(empreinte(&a).len(), 64);
        let autre = json!({"b": 2, "a": {"y": [1, 2], "x": "t"}});
        assert_ne!(empreinte(&a), empreinte(&autre));
        let ordre = json!({"l": [1, 2]});
        assert_ne!(empreinte(&ordre), empreinte(&json!({"l": [2, 1]})));
    }

    #[test]
    fn REQ288_AC2_AC3_accord_par_projet_ecrit_en_600_puis_retire() {
        let c = dossier("accord");
        let (p, copie) = (Path::new("/p/a"), Path::new("/p/copie"));
        assert!(!valable(&c, p, "workflows", "revue", "e1"));
        donner(&c, p, "workflows", "revue", "e1").unwrap();
        assert!(valable(&c, p, "workflows", "revue", "e1"));
        assert!(!valable(&c, p, "workflows", "revue", "e2"));
        assert!(!valable(&c, p, "agents", "revue", "e1"));
        assert!(!valable(&c, copie, "workflows", "revue", "e1"));
        let mode = std::fs::metadata(fichier(&c)).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        retirer(&c, p, "workflows", "revue").unwrap();
        assert!(!valable(&c, p, "workflows", "revue", "e1"));
    }

    #[test]
    fn REQ288_AC1_fichier_illisible_aucun_accord_et_retrait_sans_effet() {
        let c = dossier("illisible");
        std::fs::create_dir_all(&c).unwrap();
        std::fs::write(fichier(&c), "pas du json").unwrap();
        let p = Path::new("/p/a");
        assert!(!valable(&c, p, "workflows", "revue", "e1"));
        retirer(&c, p, "workflows", "revue").unwrap();
        assert_eq!(std::fs::read(fichier(&c)).unwrap(), b"pas du json");
    }
}
