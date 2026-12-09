//! Outils `chart_write`, `chart_read` et `chart_refresh` (REQ-272) : le dessin et les réglages
//! gardés dans l'image sont ceux de `src/graphique/` (DEC-165, DEC-167). Messages en anglais.

use super::outils::requis;
use crate::graphique::{self, Parametres};
use serde_json::{Map, Value};
use std::path::Path;

fn reglages(p: &Parametres) -> Result<String, String> {
    serde_json::to_string(p).map_err(|e| e.to_string())
}

/// `chart_write` : écrit l'image et rend son chemin.
pub fn ecrire(projet: &Path, a: &Value) -> Result<String, String> {
    let chemin = requis(a, "path")?;
    let mut champs: Map<String, Value> = a.as_object().cloned().unwrap_or_default();
    champs.remove("path");
    let p: Parametres = serde_json::from_value(Value::Object(champs))
        .map_err(|e| format!("Invalid chart parameters: {e}."))?;
    let ecrit = graphique::ecrire(projet, chemin, &p, true).map_err(|e| e.en())?;
    Ok(format!("Wrote {ecrit}."))
}

/// `chart_read` : les réglages gardés dans l'image, en JSON.
pub fn lire(projet: &Path, a: &Value) -> Result<String, String> {
    let p = graphique::lire(projet, requis(a, "path")?).map_err(|e| e.en())?;
    reglages(&p)
}

/// `chart_refresh` : redessine l'image d'après ses réglages et rend ces réglages.
pub fn rafraichir(projet: &Path, a: &Value) -> Result<String, String> {
    let chemin = requis(a, "path")?;
    let p = graphique::rafraichir(projet, chemin).map_err(|e| e.en())?;
    Ok(format!("Refreshed {chemin}.\n{}", reglages(&p)?))
}
