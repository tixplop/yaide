//! Classeurs `.xlsx` lus et écrits par IronCalc (REQ-262, DEC-162), communs aux routes et aux outils de l'agent.
use crate::fichiers::TAILLE_MAX;
use ironcalc::base::Model;
use ironcalc::export::save_xlsx_to_writer;
use ironcalc::import::load_from_xlsx_bytes;
use std::io::Cursor;

#[derive(Debug, PartialEq)]
pub enum Erreur {
    /// Le contenu n'est pas un classeur que le moteur sait lire.
    Illisible,
    /// Un autre format que `.xlsx` (le `.ods` viendra avec DEC-163).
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

fn est_xlsx(chemin: &str) -> Result<(), Erreur> {
    if chemin.to_lowercase().ends_with(".xlsx") {
        Ok(())
    } else {
        Err(Erreur::NonPris)
    }
}

fn verifier(octets: &[u8]) -> Result<(), Erreur> {
    load_from_xlsx_bytes(octets, "classeur", "en", "UTC")
        .map(|_| ())
        .map_err(|_| Erreur::Illisible)
}

/// Classeur neuf d'une feuille vide `Feuil1`.
fn neuf() -> Result<Vec<u8>, Erreur> {
    let mut m = Model::new_empty("classeur", "en", "UTC", "en").map_err(|_| Erreur::Illisible)?;
    m.rename_sheet_by_index(0, "Feuil1")
        .map_err(|_| Erreur::Illisible)?;
    let ecrit = save_xlsx_to_writer(&m, Cursor::new(Vec::new())).map_err(|_| Erreur::Illisible)?;
    Ok(ecrit.into_inner())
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
    est_xlsx(chemin)?;
    if octets.is_empty() {
        return Ok(Lu {
            octets: neuf()?,
            elements: false,
        });
    }
    verifier(octets)?;
    Ok(Lu {
        octets: octets.to_vec(),
        elements: contient_des_elements(octets),
    })
}

/// Octets à écrire pour le classeur `.xlsx` envoyé par la page : refuse ce que le moteur ne relit pas.
pub fn ecrire(chemin: &str, octets: &[u8]) -> Result<Vec<u8>, Erreur> {
    est_xlsx(chemin)?;
    if octets.len() as u64 > TAILLE_MAX {
        return Err(Erreur::TropGros);
    }
    verifier(octets)?;
    Ok(octets.to_vec())
}
