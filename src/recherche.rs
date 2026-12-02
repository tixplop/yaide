use crate::{depot, fichiers};
use ignore::WalkBuilder;
use regex_automata::meta::Regex;
use std::fs;
use std::path::Path;

/// Nombre de résultats au-delà duquel la recherche s'arrête.
pub const MAX_RESULTATS: usize = 500;
/// Nombre de caractères d'une ligne gardés dans un résultat.
const LARGEUR_LIGNE: usize = 300;

pub struct Resultat {
    pub chemin: String,
    /// À partir de 1.
    pub ligne: usize,
    /// À partir de 1, en caractères de la ligne entière.
    pub colonne: usize,
    pub texte: String,
    /// Partie trouvée dans `texte`, en caractères (`debut` inclus, `fin` exclu).
    pub debut: usize,
    pub fin: usize,
}

/// Réglages de `chercher_avec` ; par défaut : texte tel quel, casse ignorée, tous les fichiers.
#[derive(Default)]
pub struct Options {
    /// Vrai : `requete` est une expression régulière.
    pub expression: bool,
    /// Vrai : la casse compte.
    pub casse: bool,
    /// Seuls les chemins (relatifs à la racine) qui suivent ce motif.
    pub glob: Option<String>,
}

pub struct Reponse {
    pub resultats: Vec<Resultat>,
    /// Vrai si d'autres résultats existent au-delà de `MAX_RESULTATS`.
    pub limite: bool,
}

fn marcheur(racine: &Path) -> ignore::Walk {
    let git = depot::est_un_depot(racine);
    WalkBuilder::new(racine)
        .hidden(false)
        .ignore(false)
        .git_ignore(git)
        .git_exclude(git)
        .git_global(git)
        .parents(git)
        .sort_by_file_path(|a, b| a.cmp(b))
        .filter_entry(|e| e.file_name() != ".git")
        .build()
}

/// Chemins (relatifs à `racine`) de tous les fichiers non ignorés par git, triés.
pub fn lister(racine: &Path) -> Vec<String> {
    marcheur(racine)
        .flatten()
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()))
        .map(|e| {
            e.path()
                .strip_prefix(racine)
                .unwrap_or(e.path())
                .to_string_lossy()
                .into_owned()
        })
        .collect()
}

/// Cherche `requete` (texte tel quel, sans tenir compte de la casse) dans les fichiers de `racine`.
/// Seules les règles de git comptent pour ignorer des fichiers (DEC-020).
pub fn chercher(racine: &Path, requete: &str) -> Reponse {
    chercher_avec(racine, requete, &Options::default()).unwrap_or(Reponse {
        resultats: Vec::new(),
        limite: false,
    })
}

/// Comme `chercher`, avec expression régulière, casse et filtre de chemins (REQ-236, DEC-141).
/// Erreur : l'expression ou le glob est invalide (texte en anglais, pour l'outil `grep`).
pub fn chercher_avec(racine: &Path, requete: &str, options: &Options) -> Result<Reponse, String> {
    let mut rep = Reponse {
        resultats: Vec::new(),
        limite: false,
    };
    let filtre = options
        .glob
        .as_deref()
        .map(|g| {
            globset::GlobBuilder::new(g)
                .literal_separator(true)
                .build()
                .map(|g| g.compile_matcher())
                .map_err(|e| format!("Invalid glob: {e}"))
        })
        .transpose()?;
    let motif = if options.expression {
        requete.to_string()
    } else {
        regex_syntax::escape(requete)
    };
    let re = Regex::builder()
        .syntax(regex_automata::util::syntax::Config::new().case_insensitive(!options.casse))
        .build(&motif)
        .map_err(|e| {
            let raison = e
                .syntax_error()
                .map(|s| s.to_string())
                .unwrap_or_else(|| e.to_string());
            format!("Invalid regular expression: {raison}")
        })?;
    if requete.is_empty() {
        return Ok(rep);
    }
    let marcheur = marcheur(racine);
    for entree in marcheur.flatten() {
        if !entree.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let chemin = entree
            .path()
            .strip_prefix(racine)
            .unwrap_or(entree.path())
            .to_string_lossy()
            .into_owned();
        if filtre.as_ref().is_some_and(|f| !f.is_match(&chemin)) {
            continue;
        }
        let Ok(meta) = entree.metadata() else {
            continue;
        };
        if meta.len() > fichiers::TAILLE_MAX {
            continue;
        }
        let Ok(octets) = fs::read(entree.path()) else {
            continue;
        };
        if octets.contains(&0) {
            continue;
        }
        let Ok(contenu) = String::from_utf8(octets) else {
            continue;
        };
        for (i, ligne) in contenu.lines().enumerate() {
            let Some(m) = re.find(ligne) else {
                continue;
            };
            if rep.resultats.len() == MAX_RESULTATS {
                rep.limite = true;
                return Ok(rep);
            }
            let debut = ligne[..m.start()].chars().count();
            let longueur = ligne[m.start()..m.end()].chars().count();
            let (texte, coupe) = couper(ligne, debut);
            let fin = (coupe + longueur).min(texte.chars().count());
            rep.resultats.push(Resultat {
                chemin: chemin.clone(),
                ligne: i + 1,
                colonne: debut + 1,
                texte,
                debut: coupe,
                fin,
            });
        }
    }
    Ok(rep)
}

/// Garde `LARGEUR_LIGNE` caractères autour du début de la partie trouvée ; rend le texte et le nouveau début.
fn couper(ligne: &str, debut: usize) -> (String, usize) {
    if ligne.chars().count() <= LARGEUR_LIGNE {
        return (ligne.to_string(), debut);
    }
    let depart = debut.saturating_sub(40);
    (
        ligne.chars().skip(depart).take(LARGEUR_LIGNE).collect(),
        debut - depart,
    )
}
