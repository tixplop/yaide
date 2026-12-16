//! Workflows du projet (REQ-190 à REQ-195, DEC-127) : un fichier `.yaide/workflows/<fichier>.json`
//! par workflow ; liste, lecture, création, enregistrement, publication et dépublication.
pub mod execution;
pub mod verification;

use crate::accords;
use crate::agent::agents::nom_de_dossier;
use crate::config;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Types de déclencheur ; les autres types connus sont des actions.
pub const DECLENCHEURS: [&str; 5] = ["dossier", "planification", "appel", "kanban", "surveille"];
const ACTIONS: [&str; 5] = ["agent", "shell", "claude", "fichier", "trace"];

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Noeud {
    pub id: String,
    #[serde(rename = "type")]
    pub genre: String,
    pub titre: String,
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub reglages: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Lien {
    pub de: String,
    pub vers: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Workflow {
    pub nom: String,
    #[serde(default)]
    pub publie: bool,
    #[serde(default)]
    pub noeuds: Vec<Noeud>,
    #[serde(default)]
    pub liens: Vec<Lien>,
}

#[derive(Debug)]
pub enum Erreur {
    Inconnu,
    /// Enregistrement d'un workflow publié.
    Publie,
    /// Saisie refusée, avec le texte à montrer.
    Refus(String),
    /// Problèmes de la vérification.
    Messages(Vec<String>),
    Systeme(String),
    /// Le disque refuse l'effacement.
    Droits,
    /// « Publier » demandé pour un contenu que le fichier n'a plus (AC-288-18).
    Change,
}

pub struct Workflows {
    dossier: PathBuf,
    /// Projet canonique et dossier de configuration : où l'accord est gardé (REQ-288).
    projet: PathBuf,
    config: PathBuf,
    verrou: Mutex<()>,
}

/// Un nom de fichier sain : ni séparateur, ni point au début.
fn fichier_sain(f: &str) -> bool {
    !f.is_empty() && !f.contains('/') && !f.contains('\\') && !f.starts_with('.')
}

impl Workflows {
    pub fn new(yaide: PathBuf, config: PathBuf) -> Self {
        let projet = yaide.parent().unwrap_or(Path::new("/"));
        Workflows {
            dossier: yaide.join("workflows"),
            projet: projet
                .canonicalize()
                .unwrap_or_else(|_| projet.to_path_buf()),
            config,
            verrou: Mutex::new(()),
        }
    }

    fn verrouiller(&self) -> std::sync::MutexGuard<'_, ()> {
        self.verrou.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// L'empreinte d'un workflow : tout sauf `publie` (DEC-177).
    fn empreinte(w: &Workflow) -> String {
        let mut v = serde_json::to_value(w).unwrap_or_default();
        if let Some(o) = v.as_object_mut() {
            o.remove("publie");
        }
        accords::empreinte(&v)
    }

    /// Le workflow est-il actif ? Publié dans son fichier, et accepté sur cette machine.
    fn actif(&self, fichier: &str, w: &Workflow) -> bool {
        w.publie
            && accords::valable(
                &self.config,
                &self.projet,
                "workflows",
                fichier,
                &Self::empreinte(w),
            )
    }

    /// Retire l'accord après l'écriture du fichier ; un échec n'arrête rien (DEC-177).
    fn retirer(&self, fichier: &str) {
        let _ = accords::retirer(&self.config, &self.projet, "workflows", fichier);
    }

    fn lire_fichier(&self, fichier: &str) -> Option<Workflow> {
        let octets = std::fs::read(self.dossier.join(format!("{fichier}.json"))).ok()?;
        serde_json::from_slice(&octets).ok()
    }

    fn ecrire(&self, fichier: &str, w: &Workflow) -> Result<(), Erreur> {
        let octets = serde_json::to_vec_pretty(w).map_err(|e| Erreur::Systeme(e.to_string()))?;
        config::ecrire_atomique(&self.dossier.join(format!("{fichier}.json")), &octets)
            .map_err(Erreur::Systeme)
    }

    /// (fichier, workflow) lisibles, puis les fichiers illisibles. Ne crée rien.
    fn parcourir(&self) -> (Vec<(String, Workflow)>, Vec<String>) {
        let mut lus = Vec::new();
        let mut illisibles = Vec::new();
        let entrees = std::fs::read_dir(&self.dossier)
            .map(|d| d.flatten().collect::<Vec<_>>())
            .unwrap_or_default();
        for e in entrees {
            let nom = e.file_name().to_string_lossy().into_owned();
            let Some(fichier) = nom.strip_suffix(".json") else {
                continue;
            };
            match self.lire_fichier(fichier) {
                Some(w) => lus.push((fichier.to_string(), w)),
                None => illisibles.push(nom),
            }
        }
        lus.sort_by_key(|(f, w)| (w.nom.to_lowercase(), f.clone()));
        illisibles.sort();
        (lus, illisibles)
    }

    pub fn lister(&self) -> Value {
        let _g = self.verrouiller();
        let (lus, illisibles) = self.parcourir();
        let workflows: Vec<Value> = lus
            .iter()
            .map(|(f, w)| {
                let actif = self.actif(f, w);
                json!({ "nom": w.nom, "fichier": f, "publie": actif,
                        "aPublier": w.publie && !actif, "empreinte": Self::empreinte(w) })
            })
            .collect();
        let erreurs: Vec<String> = illisibles
            .iter()
            .map(|n| {
                format!(".yaide/workflows/{n} est illisible. Corrigez-le, puis rouvrez Workflows.")
            })
            .collect();
        json!({ "workflows": workflows, "erreurs": erreurs })
    }

    /// (fichier, workflow) des workflows actifs, pour la surveillance de leurs déclencheurs.
    pub fn publies(&self) -> Vec<(String, Workflow)> {
        let _g = self.verrouiller();
        let (lus, _) = self.parcourir();
        lus.into_iter().filter(|(f, w)| self.actif(f, w)).collect()
    }

    /// (fichier, empreinte) des workflows publiés dans leur fichier : la reprise de l'existant
    /// les accepte (REQ-288).
    pub fn publies_a_accepter(&self) -> Vec<(String, String)> {
        let _g = self.verrouiller();
        let (lus, _) = self.parcourir();
        lus.into_iter()
            .filter(|(_, w)| w.publie)
            .map(|(f, w)| (f, Self::empreinte(&w)))
            .collect()
    }

    /// (fichier, nom, empreinte) des workflows publiés dans leur fichier sans accord valable.
    pub fn sans_accord(&self) -> Vec<(String, String, String)> {
        let _g = self.verrouiller();
        let (lus, _) = self.parcourir();
        lus.into_iter()
            .filter(|(f, w)| w.publie && !self.actif(f, w))
            .map(|(f, w)| {
                let e = Self::empreinte(&w);
                (f, w.nom, e)
            })
            .collect()
    }

    fn vue(&self, fichier: &str, w: &Workflow) -> Value {
        let actif = self.actif(fichier, w);
        let mut v = serde_json::to_value(w).unwrap_or_default();
        v["fichier"] = json!(fichier);
        v["publie"] = json!(actif);
        v["aPublier"] = json!(w.publie && !actif);
        v["empreinte"] = json!(Self::empreinte(w));
        v
    }

    pub fn lire(&self, fichier: &str) -> Result<Value, Erreur> {
        let _g = self.verrouiller();
        if !fichier_sain(fichier) {
            return Err(Erreur::Inconnu);
        }
        let w = self.lire_fichier(fichier).ok_or(Erreur::Inconnu)?;
        Ok(self.vue(fichier, &w))
    }

    /// Un brouillon sans nœud (AC-190-3).
    pub fn creer(&self, nom: &str) -> Result<Value, Erreur> {
        let _g = self.verrouiller();
        let nom = nom.trim();
        if nom.is_empty() {
            return Err(Erreur::Refus("Donnez un nom au workflow.".into()));
        }
        let (lus, _) = self.parcourir();
        if lus
            .iter()
            .any(|(_, w)| w.nom.to_lowercase() == nom.to_lowercase())
        {
            return Err(Erreur::Refus(
                "Ce nom est déjà pris. Choisissez-en un autre.".into(),
            ));
        }
        let racine = nom_de_dossier(nom);
        let mut fichier = racine.clone();
        let mut n = 2;
        while self.dossier.join(format!("{fichier}.json")).exists() {
            fichier = format!("{racine}-{n}");
            n += 1;
        }
        let w = Workflow {
            nom: nom.to_string(),
            publie: false,
            noeuds: Vec::new(),
            liens: Vec::new(),
        };
        self.ecrire(&fichier, &w)?;
        Ok(self.vue(&fichier, &w))
    }

    /// Remplace les nœuds et les liens ; le nom et l'état ne changent pas ici.
    pub fn enregistrer(&self, fichier: &str, saisie: &Value) -> Result<Value, Erreur> {
        let _g = self.verrouiller();
        if !fichier_sain(fichier) {
            return Err(Erreur::Inconnu);
        }
        let mut w = self.lire_fichier(fichier).ok_or(Erreur::Inconnu)?;
        if self.actif(fichier, &w) {
            return Err(Erreur::Publie);
        }
        let invalide = || Erreur::Refus("Workflow invalide.".into());
        let noeuds: Vec<Noeud> = saisie
            .get("noeuds")
            .cloned()
            .and_then(|v| serde_json::from_value(v).ok())
            .ok_or_else(invalide)?;
        let liens: Vec<Lien> = saisie
            .get("liens")
            .cloned()
            .and_then(|v| serde_json::from_value(v).ok())
            .ok_or_else(invalide)?;
        let connu = |n: &Noeud| {
            DECLENCHEURS.contains(&n.genre.as_str()) || ACTIONS.contains(&n.genre.as_str())
        };
        let ids_uniques = noeuds
            .iter()
            .enumerate()
            .all(|(i, n)| noeuds[..i].iter().all(|m| m.id != n.id));
        let liens_ok = liens
            .iter()
            .all(|l| noeuds.iter().any(|n| n.id == l.de) && noeuds.iter().any(|n| n.id == l.vers));
        let reglages_ok = noeuds.iter().all(|n| n.reglages.is_object());
        if !noeuds.iter().all(connu) || !ids_uniques || !liens_ok || !reglages_ok {
            return Err(invalide());
        }
        w.noeuds = noeuds;
        w.liens = liens;
        w.publie = false;
        self.ecrire(fichier, &w)?;
        self.retirer(fichier);
        Ok(self.vue(fichier, &w))
    }

    /// Vérifie, puis passe à « publié » ; sans rien écrire si la vérification refuse. `empreinte` :
    /// celle du contenu que l'utilisateur a lu ; le fichier relu sous le verrou doit l'avoir encore
    /// (REQ-288, DEC-177), avant même la vérification.
    pub fn publier(&self, fichier: &str, empreinte: Option<&str>) -> Result<Value, Erreur> {
        let _g = self.verrouiller();
        if !fichier_sain(fichier) {
            return Err(Erreur::Inconnu);
        }
        let mut w = self.lire_fichier(fichier).ok_or(Erreur::Inconnu)?;
        let lu =
            empreinte.ok_or_else(|| Erreur::Refus("Le contenu lu n'est pas indiqué.".into()))?;
        if lu != Self::empreinte(&w) {
            return Err(Erreur::Change);
        }
        let messages = verification::verifier(&w);
        if !messages.is_empty() {
            return Err(Erreur::Messages(messages));
        }
        w.publie = true;
        accords::donner(
            &self.config,
            &self.projet,
            "workflows",
            fichier,
            &Self::empreinte(&w),
        )
        .map_err(|m| {
            if m.contains("Permission denied") || m.contains("Read-only file system") {
                Erreur::Droits
            } else {
                Erreur::Systeme(m)
            }
        })?;
        self.ecrire(fichier, &w)?;
        Ok(self.vue(fichier, &w))
    }

    pub fn depublier(&self, fichier: &str) -> Result<Value, Erreur> {
        let _g = self.verrouiller();
        if !fichier_sain(fichier) {
            return Err(Erreur::Inconnu);
        }
        let mut w = self.lire_fichier(fichier).ok_or(Erreur::Inconnu)?;
        w.publie = false;
        self.ecrire(fichier, &w)?;
        self.retirer(fichier);
        Ok(self.vue(fichier, &w))
    }

    /// L'outil `delete_workflow` (REQ-283) : supprime le brouillon que `nom` désigne, sans tenir
    /// compte de la casse. Renvoie le texte du résultat, ou celui de l'échec.
    pub fn supprimer_par_nom(&self, nom: &str) -> Result<String, String> {
        let (lus, _) = {
            let _g = self.verrouiller();
            self.parcourir()
        };
        let Some((fichier, w)) = lus
            .iter()
            .find(|(_, w)| w.nom.to_lowercase() == nom.to_lowercase())
        else {
            let noms: Vec<&str> = lus.iter().map(|(_, w)| w.nom.as_str()).collect();
            let dispo = if noms.is_empty() {
                "aucun".to_string()
            } else {
                noms.join(", ")
            };
            return Err(format!(
                "Aucun workflow « {nom} ». Workflows du projet : {dispo}."
            ));
        };
        match self.supprimer(fichier) {
            Ok(_) => Ok(format!("Workflow « {} » supprimé.", w.nom)),
            Err(Erreur::Publie) => Err(format!(
                "Le workflow « {} » est publié. Dépubliez-le dans Workflows, puis réessayez.",
                w.nom
            )),
            Err(Erreur::Droits) => Err(format!(
                "Le workflow « {} » n'a pas pu être supprimé : droits insuffisants.",
                w.nom
            )),
            Err(Erreur::Systeme(m)) => Err(format!(
                "Le workflow « {} » n'a pas pu être supprimé : {m}.",
                w.nom
            )),
            Err(_) => Err(format!("Aucun workflow « {nom} ».")),
        }
    }

    /// Efface le fichier d'un brouillon, sans corbeille.
    pub fn supprimer(&self, fichier: &str) -> Result<Value, Erreur> {
        let _g = self.verrouiller();
        if !fichier_sain(fichier) {
            return Err(Erreur::Inconnu);
        }
        let w = self.lire_fichier(fichier).ok_or(Erreur::Inconnu)?;
        if self.actif(fichier, &w) {
            return Err(Erreur::Publie);
        }
        std::fs::remove_file(self.dossier.join(format!("{fichier}.json"))).map_err(|e| match e
            .kind()
        {
            std::io::ErrorKind::PermissionDenied => Erreur::Droits,
            _ => Erreur::Systeme(e.to_string()),
        })?;
        self.retirer(fichier);
        Ok(self.vue(fichier, &w))
    }
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;
    use std::path::Path;

    fn projet(nom: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("yaide-wf-{nom}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("workflows")).unwrap();
        d
    }

    fn ecrire(d: &Path, fichier: &str, nom: &str, publie: bool) {
        let w = json!({"nom": nom, "publie": publie, "noeuds": [], "liens": []});
        std::fs::write(d.join(format!("workflows/{fichier}.json")), w.to_string()).unwrap();
    }

    #[test]
    fn REQ283_AC2_echecs_inconnu_aucun_workflow_et_publie() {
        let d = projet("ac2");
        let w = Workflows::new(d.clone(), d.join("cfg"));
        assert_eq!(
            w.supprimer_par_nom("x"),
            Err("Aucun workflow « x ». Workflows du projet : aucun.".to_string())
        );
        ecrire(&d, "revue", "Revue", false);
        assert_eq!(
            w.supprimer_par_nom("x"),
            Err("Aucun workflow « x ». Workflows du projet : Revue.".to_string())
        );
        ecrire(&d, "revue", "Revue", true);
        let lu = w.lire_fichier("revue").unwrap();
        accords::donner(
            &w.config,
            &w.projet,
            "workflows",
            "revue",
            &Workflows::empreinte(&lu),
        )
        .unwrap();
        assert_eq!(
            w.supprimer_par_nom("REVUE"),
            Err(
                "Le workflow « Revue » est publié. Dépubliez-le dans Workflows, puis réessayez."
                    .to_string()
            )
        );
        assert!(d.join("workflows/revue.json").exists());
        ecrire(&d, "revue", "Revue", false);
        assert_eq!(
            w.supprimer_par_nom("revue"),
            Ok("Workflow « Revue » supprimé.".to_string())
        );
        assert!(!d.join("workflows/revue.json").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn REQ288_AC10_publier_sans_droits_sur_la_config_refuse_en_droits_et_le_fichier_reste() {
        use std::os::unix::fs::PermissionsExt;
        let d = projet("ac10");
        let parent = d.join("ro");
        std::fs::create_dir_all(&parent).unwrap();
        let w = Workflows::new(d.clone(), parent.join("cfg"));
        let noeuds = json!([
            {"id": "t", "type": "appel", "titre": "Appel par un agent 1", "x": 0.0, "y": 0.0, "reglages": {}},
            {"id": "a", "type": "trace", "titre": "Trace 1", "x": 0.0, "y": 10.0, "reglages": {"message": "ok"}}
        ]);
        let doc = json!({"nom": "Revue", "publie": false, "noeuds": noeuds,
                         "liens": [{"de": "t", "vers": "a"}]});
        std::fs::write(d.join("workflows/revue.json"), doc.to_string()).unwrap();
        let avant = std::fs::read(d.join("workflows/revue.json")).unwrap();
        std::fs::set_permissions(&parent, std::fs::Permissions::from_mode(0o500)).unwrap();
        let e = w.lire("revue").unwrap()["empreinte"]
            .as_str()
            .unwrap()
            .to_string();
        let r = w.publier("revue", Some(&e));
        std::fs::set_permissions(&parent, std::fs::Permissions::from_mode(0o755)).unwrap();
        // Root passe outre les droits : le test ne vaut que pour un utilisateur ordinaire.
        if unsafe { libc::geteuid() } != 0 {
            assert!(matches!(r, Err(Erreur::Droits)), "{r:?}");
            assert_eq!(
                std::fs::read(d.join("workflows/revue.json")).unwrap(),
                avant
            );
        }
        let _ = std::fs::remove_dir_all(&d);
    }
}
