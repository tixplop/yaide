//! Classeurs `.ods` : lus et écrits par `spreadsheet-ods`, convertis de et vers IronCalc (REQ-262, REQ-263, DEC-163).
use super::formules_ods::{of_vers_xlsx_ou_brut, xlsx_vers_of};
use super::{en_xlsx, modele_neuf, Erreur};
use ironcalc::base::cell::CellValue;
use ironcalc::base::Model;
use ironcalc::import::load_from_xlsx_bytes;
use spreadsheet_ods::{read_ods_buf, write_ods_buf, Sheet, Value, WorkBook};

/// Au plus ce nombre de cellules d'une répétition `number-columns-repeated` non vide.
const REPETITION_MAX: u32 = 1024;

/// Octets `.xlsx` d'un classeur `.ods`.
pub fn vers_xlsx(octets: &[u8]) -> Result<Vec<u8>, Erreur> {
    let ods = read_ods_buf(octets).map_err(|_| Erreur::Illisible)?;
    let mut m = modele_neuf()?;
    for i in 0..ods.num_sheets() {
        let feuille = ods.sheet(i);
        if i == 0 {
            m.rename_sheet_by_index(0, feuille.name())
        } else {
            let (_, idx) = m.new_sheet();
            m.rename_sheet_by_index(idx, feuille.name())
        }
        .map_err(|_| Erreur::Illisible)?;
        copier_feuille(&mut m, i as u32, feuille)?;
    }
    m.evaluate();
    en_xlsx(&m)
}

fn copier_feuille(m: &mut Model, idx: u32, feuille: &Sheet) -> Result<(), Erreur> {
    for ((l, c), cellule) in feuille.iter() {
        let formule = cellule
            .formula()
            .filter(|f| !f.is_empty())
            .map(|f| of_vers_xlsx_ou_brut(f));
        let valeur = cellule.value();
        if formule.is_none() && matches!(valeur, Value::Empty) {
            continue;
        }
        let repetition = cellule.repeat().clamp(1, REPETITION_MAX);
        for k in 0..repetition {
            let (ligne, colonne) = (l as i32 + 1, (c + k) as i32 + 1);
            ecrire_cellule(m, idx, ligne, colonne, formule.as_deref(), valeur)
                .map_err(|_| Erreur::Illisible)?;
        }
    }
    Ok(())
}

fn ecrire_cellule(
    m: &mut Model,
    idx: u32,
    ligne: i32,
    colonne: i32,
    formule: Option<&str>,
    valeur: &Value,
) -> Result<(), String> {
    if let Some(f) = formule {
        return m.set_user_input(idx, ligne, colonne, f.to_string());
    }
    match valeur {
        Value::Boolean(b) => m.update_cell_with_bool(idx, ligne, colonne, *b),
        Value::Number(n) | Value::Percentage(n) | Value::Currency(n, _) => {
            m.update_cell_with_number(idx, ligne, colonne, *n)
        }
        Value::DateTime(d) => {
            let secondes = d.and_utc().timestamp();
            let format = if secondes % 86_400 == 0 {
                "yyyy-mm-dd"
            } else {
                "yyyy-mm-dd hh:mm:ss"
            };
            m.update_cell_with_number(idx, ligne, colonne, secondes as f64 / 86_400.0 + 25_569.0)?;
            let mut style = m.get_style_for_cell(idx, ligne, colonne)?;
            style.num_fmt = format.to_string();
            m.set_cell_style(idx, ligne, colonne, &style)
        }
        Value::Text(t) => m.update_cell_with_text(idx, ligne, colonne, t),
        Value::TextXml(_) | Value::TimeDuration(_) | Value::Empty => Ok(()),
    }
}

/// Octets `.ods` pour le classeur `.xlsx` de la page ; `existant` : le `.ods` du disque, dont on garde ce que `spreadsheet-ods` conserve.
pub fn depuis_xlsx(xlsx: &[u8], existant: Option<&[u8]>) -> Result<Vec<u8>, Erreur> {
    let wb = load_from_xlsx_bytes(xlsx, "classeur", "en", "UTC").map_err(|_| Erreur::Illisible)?;
    let mut m = Model::from_workbook(wb, "en").map_err(|_| Erreur::Illisible)?;
    m.evaluate();
    let mut ods = match existant {
        Some(o) if !o.is_empty() => read_ods_buf(o).unwrap_or_else(|_| WorkBook::new_empty()),
        _ => WorkBook::new_empty(),
    };
    let mut anciennes: Vec<Sheet> = Vec::new();
    while ods.num_sheets() > 0 {
        anciennes.push(ods.remove_sheet(0));
    }
    for (idx, p) in m.get_worksheets_properties().into_iter().enumerate() {
        let mut feuille = match anciennes.iter().position(|s| *s.name() == p.name) {
            Some(k) => anciennes.remove(k),
            None => Sheet::new(p.name.clone()),
        };
        let positions: Vec<(u32, u32)> = feuille.iter().map(|(pos, _)| pos).collect();
        for (l, c) in positions {
            feuille.remove_cell(l, c);
        }
        copier_vers_ods(&m, idx as u32, &mut feuille)?;
        ods.push_sheet(feuille);
    }
    write_ods_buf(&mut ods, Vec::new()).map_err(|_| Erreur::Illisible)
}

fn copier_vers_ods(m: &Model, idx: u32, feuille: &mut Sheet) -> Result<(), Erreur> {
    let d = m
        .workbook
        .worksheet(idx)
        .map_err(|_| Erreur::Illisible)?
        .dimension();
    for ligne in d.min_row..=d.max_row {
        for colonne in d.min_column..=d.max_column {
            let (l, c) = (ligne as u32 - 1, colonne as u32 - 1);
            let valeur = m
                .get_cell_value_by_index(idx, ligne, colonne)
                .map_err(|_| Erreur::Illisible)?;
            match valeur {
                CellValue::None => continue,
                CellValue::String(t) => feuille.set_value(l, c, t),
                CellValue::Number(n) => feuille.set_value(l, c, n),
                CellValue::Boolean(b) => feuille.set_value(l, c, b),
            }
            if let Some(f) = m
                .get_cell_formula(idx, ligne, colonne)
                .map_err(|_| Erreur::Illisible)?
            {
                feuille.set_formula(l, c, xlsx_vers_of(&f));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn req263_ac3_formule_non_lue_survit_a_l_aller_retour() {
        let mut ods = WorkBook::new_empty();
        let mut f = Sheet::new("Stats");
        f.set_formula(0, 0, "of:=SUM([.B2");
        ods.push_sheet(f);
        let source = write_ods_buf(&mut ods, Vec::new()).unwrap();
        let xlsx = vers_xlsx(&source).unwrap();
        let wb = load_from_xlsx_bytes(&xlsx, "c", "en", "UTC").unwrap();
        let mut m = Model::from_workbook(wb, "en").unwrap();
        m.evaluate();
        assert_eq!(m.get_formatted_cell_value(0, 1, 1).unwrap(), "#ERROR!");
        let relu = read_ods_buf(&depuis_xlsx(&xlsx, Some(&source)).unwrap()).unwrap();
        assert!(relu.sheet(0).formula(0, 0).is_some());
    }
}
