//! `raccourcis.json` du dossier de configuration de l'utilisateur : commande → raccourci en notation CodeMirror, ou `null` (aucun) ; seulement ce qui diffère du défaut (REQ-235).
use crate::journal::{Journal, Severite};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

const LONGUEUR_MAX: usize = 40;

pub fn fichier(dossier: &Path) -> PathBuf {
    dossier.join("raccourcis.json")
}

/// Un identifiant de commande (`renommer`, `symboles-fichier`) ; un raccourci non vide, sans espace ni retour, d'au plus 40 caractères.
pub fn valider(brut: Value) -> Result<Map<String, Value>, String> {
    let Value::Object(objet) = brut else {
        return Err("un objet « commande → raccourci » est attendu".into());
    };
    for (id, v) in &objet {
        let id_ok = !id.is_empty()
            && id.len() <= LONGUEUR_MAX
            && id
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
        if !id_ok {
            return Err(format!("identifiant de commande invalide : {id}"));
        }
        match v {
            Value::Null => {}
            Value::String(s)
                if !s.is_empty()
                    && s.chars().count() <= LONGUEUR_MAX
                    && !s.chars().any(|c| c.is_whitespace() || c.is_control()) => {}
            _ => return Err(format!("raccourci invalide pour {id}")),
        }
    }
    Ok(objet)
}

/// Relit le fichier à chaque demande. Absent : `{}`. Illisible : `{}` et une ligne « Erreur » qui nomme le fichier.
pub fn lire(dossier: &Path, journal: &Journal) -> Map<String, Value> {
    let chemin = fichier(dossier);
    let texte = match std::fs::read_to_string(&chemin) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Map::new(),
        Err(e) => return illisible(journal, &chemin, &e.to_string()),
    };
    serde_json::from_str(&texte)
        .map_err(|e| e.to_string())
        .and_then(valider)
        .unwrap_or_else(|e| illisible(journal, &chemin, &e))
}

fn illisible(journal: &Journal, chemin: &Path, cause: &str) -> Map<String, Value> {
    journal.ecrire(
        Severite::Erreur,
        &format!(
            "{} est illisible ({cause}) : les raccourcis par défaut sont utilisés.",
            chemin.display()
        ),
    );
    Map::new()
}

/// Remplace le contenu du fichier par `objet` (déjà passé par `valider`).
pub fn ecrire(dossier: &Path, objet: &Map<String, Value>) -> Result<(), String> {
    let texte = serde_json::to_string_pretty(objet).map_err(|e| e.to_string())?;
    crate::config::ecrire_atomique(&fichier(dossier), texte.as_bytes())
}
