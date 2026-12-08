//! Classeurs `.xlsx` et `.ods` (REQ-262, DEC-162, DEC-163) lus et écrits par IronCalc, communs aux routes et aux outils de l'agent.
mod formules_ods;
mod ods;
mod ods_styles;

use crate::fichiers::TAILLE_MAX;
use ironcalc::base::Model;
use ironcalc::export::save_xlsx_to_writer;
use ironcalc::import::load_from_xlsx_bytes;
use std::io::Cursor;

#[derive(Debug, PartialEq)]
pub enum Erreur {
    /// Le contenu n'est pas un classeur que le moteur sait lire.
    Illisible,
    /// Ni `.xlsx` ni `.ods`.
    NonPris,
    TropGros,
}

/// Un classeur prêt pour la page.
pub struct Lu {
    /// Octets `.xlsx`.
    pub octets: Vec<u8>,
    /// Le zip contient des graphiques, images, tableaux croisés ou macros, que le moteur ne garde pas.
    pub elements: bool,
}

const ELEMENTS: [&str; 5] = [
    "xl/drawings/",
    "xl/charts/",
    "xl/media/",
    "xl/pivotTables/",
    "xl/vbaProject.bin",
];

/// Le format du classeur, d'après l'extension ; `true` pour `.ods`.
fn est_ods(chemin: &str) -> Result<bool, Erreur> {
    let c = chemin.to_lowercase();
    if c.ends_with(".xlsx") {
        Ok(false)
    } else if c.ends_with(".ods") {
        Ok(true)
    } else {
        Err(Erreur::NonPris)
    }
}

fn verifier(octets: &[u8]) -> Result<(), Erreur> {
    load_from_xlsx_bytes(octets, "classeur", "en", "UTC")
        .map(|_| ())
        .map_err(|_| Erreur::Illisible)
}

/// Classeur neuf (modèle) d'une feuille vide `Feuil1`.
fn modele_neuf() -> Result<Model<'static>, Erreur> {
    let mut m = Model::new_empty("classeur", "en", "UTC", "en").map_err(|_| Erreur::Illisible)?;
    m.rename_sheet_by_index(0, "Feuil1")
        .map_err(|_| Erreur::Illisible)?;
    Ok(m)
}

/// Octets d'un classeur `.ods` neuf (REQ-267).
pub fn ods_vide() -> Result<Vec<u8>, Erreur> {
    ods::vide()
}

/// Octets `.xlsx` d'un modèle.
pub fn en_xlsx(m: &Model) -> Result<Vec<u8>, Erreur> {
    let ecrit = save_xlsx_to_writer(m, Cursor::new(Vec::new())).map_err(|_| Erreur::Illisible)?;
    Ok(ecrit.into_inner())
}

/// Classeur neuf d'une feuille vide `Feuil1`.
fn neuf() -> Result<Vec<u8>, Erreur> {
    en_xlsx(&modele_neuf()?)
}

fn contient_des_elements(octets: &[u8]) -> bool {
    zip::ZipArchive::new(Cursor::new(octets)).is_ok_and(|z| {
        z.file_names()
            .filter_map(Result::ok)
            .any(|n| ELEMENTS.iter().any(|e| n.starts_with(e)))
    })
}

/// Lit le fichier `chemin` de contenu `octets` : 0 octet, un classeur neuf ; illisible, `Illisible`.
pub fn lire(chemin: &str, octets: &[u8]) -> Result<Lu, Erreur> {
    let ods = est_ods(chemin)?;
    if octets.is_empty() {
        return Ok(Lu {
            octets: neuf()?,
            elements: false,
        });
    }
    if ods {
        return Ok(Lu {
            octets: ods::vers_xlsx(octets)?,
            elements: ods::contient_des_elements(octets),
        });
    }
    verifier(octets)?;
    Ok(Lu {
        octets: octets.to_vec(),
        elements: contient_des_elements(octets),
    })
}

/// Octets à écrire pour le classeur `.xlsx` envoyé par la page : refuse ce que le moteur ne relit pas.
/// Pour un `.ods`, `existant` est le contenu actuel du fichier, dont on garde ce que la crate conserve.
pub fn ecrire(chemin: &str, octets: &[u8], existant: Option<&[u8]>) -> Result<Vec<u8>, Erreur> {
    let ods = est_ods(chemin)?;
    if octets.len() as u64 > TAILLE_MAX {
        return Err(Erreur::TropGros);
    }
    verifier(octets)?;
    if ods {
        return ods::depuis_xlsx(octets, existant);
    }
    Ok(octets.to_vec())
}
