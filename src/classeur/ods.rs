//! Classeurs `.ods` : lus et écrits par `spreadsheet-ods`, convertis de et vers IronCalc (REQ-262, REQ-263, DEC-163).
use super::formules_ods::{of_vers_xlsx_ou_brut, xlsx_vers_of};
use super::ods_styles::{
    hauteur_vers_moteur, largeur_vers_moteur, largeur_vers_ods, retirer_formats_automatiques,
    style_vers_moteur, style_vers_ods,
};
use super::{en_xlsx, modele_neuf, Erreur};
use ironcalc::base::cell::CellValue;
use ironcalc::base::expressions::types::Area;
use ironcalc::base::types::{Col, Style};
use ironcalc::base::Model;
use ironcalc::base::COLUMN_WIDTH_FACTOR;
use ironcalc::import::load_from_xlsx_bytes;
use spreadsheet_ods::style::StyleUse;
use spreadsheet_ods::xmltree::{XmlContent, XmlTag};
use spreadsheet_ods::{
    read_ods_buf, write_ods_buf, CellStyleRef, Length, Sheet, Value, ValueFormatRef, WorkBook,
};
use std::collections::HashMap;
use std::io::{Cursor, Read};

/// Au plus ce nombre de cellules d'une répétition `number-columns-repeated` non vide.
const REPETITION_MAX: u32 = 1024;
/// Dernière ligne et dernière colonne d'une feuille.
const DERNIERE_LIGNE: i32 = 1_048_576;
const DERNIERE_COLONNE: i32 = 16_384;
/// Au plus ce nombre de lignes dont on lit la hauteur.
const LIGNES_MAX: u32 = 10_000;
/// Au plus ce nombre d'espaces pour un `text:s` : le nombre vient du fichier.
const ESPACES_MAX: usize = 1024;
/// Format d'une heure ou d'une durée dont la cellule n'en a pas.
const FORMAT_DUREE: &str = "[hh]:mm:ss";
/// Au plus cette taille de `content.xml` est lue pour chercher les éléments non affichés.
const CONTENU_MAX: u64 = 64 * 1024 * 1024;
/// Ce qui, dans `content.xml`, marque un élément que Yaide n'affiche pas : dessins, images et graphiques, tableaux croisés, mises en forme conditionnelles, liens et mises en forme d'une partie du texte.
const ELEMENTS: [&str; 6] = [
    "<text:span",
    "<text:a ",
    "<draw:",
    "<table:data-pilot-tables",
    "<calcext:conditional-formats",
    "<table:conditional-formats",
];

/// Le `.ods` contient des dessins, images, graphiques, macros (`Basic/`), tableaux croisés, mises en forme conditionnelles, liens ou texte en partie mis en forme, que Yaide ne garde pas.
pub fn contient_des_elements(octets: &[u8]) -> bool {
    let Ok(mut zip) = zip::ZipArchive::new(Cursor::new(octets)) else {
        return false;
    };
    if zip
        .file_names()
        .filter_map(Result::ok)
        .any(|n| n.starts_with("Basic/"))
    {
        return true;
    }
    let mut contenu = Vec::new();
    if let Ok(f) = zip.by_name("content.xml") {
        let _ = f.take(CONTENU_MAX).read_to_end(&mut contenu);
    }
    let texte = String::from_utf8_lossy(&contenu);
    ELEMENTS.iter().any(|e| texte.contains(e))
}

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
        copier_feuille(&mut m, &ods, i as u32, feuille)?;
    }
    m.evaluate();
    en_xlsx(&m)
}

/// Le style des cellules sans mise en forme : celui d'une cellule que personne n'a touchée.
fn style_defaut(m: &Model) -> Result<Style, Erreur> {
    m.get_style_for_cell(0, DERNIERE_LIGNE, DERNIERE_COLONNE)
        .map_err(|_| Erreur::Illisible)
}

fn copier_feuille(m: &mut Model, ods: &WorkBook, idx: u32, feuille: &Sheet) -> Result<(), Erreur> {
    let base = style_defaut(m)?;
    let mut fusions = Vec::new();
    for ((l, c), cellule) in feuille.iter() {
        let formule = cellule
            .formula()
            .filter(|f| !f.is_empty())
            .map(|f| of_vers_xlsx_ou_brut(f));
        let valeur = cellule.value();
        let style = cellule
            .style()
            .map(|nom| style_vers_moteur(ods, nom.as_str(), &base))
            .filter(|s| *s != base);
        let fusionnee = cellule.col_span() > 1 || cellule.row_span() > 1;
        if formule.is_none() && matches!(valeur, Value::Empty) && style.is_none() && !fusionnee {
            continue;
        }
        let repetition = cellule.repeat().clamp(1, REPETITION_MAX);
        for k in 0..repetition {
            let (ligne, colonne) = (l as i32 + 1, (c + k) as i32 + 1);
            if let Some(s) = &style {
                m.set_cell_style(idx, ligne, colonne, s)
                    .map_err(|_| Erreur::Illisible)?;
            }
            ecrire_cellule(m, idx, ligne, colonne, formule.as_deref(), valeur)
                .map_err(|_| Erreur::Illisible)?;
        }
        if fusionnee {
            fusions.push(Area {
                sheet: idx,
                row: l as i32 + 1,
                column: c as i32 + 1,
                width: cellule.col_span() as i32,
                height: cellule.row_span() as i32,
            });
        }
    }
    // Une fusion que le moteur refuse (qui en recoupe une autre, ou couvre plusieurs contenus) est laissée : le fichier s'ouvre quand même.
    for zone in fusions {
        let _ = m.merge_cells(&zone);
    }
    dimensions_vers_moteur(m, idx, feuille)
}

/// Largeurs de colonne et hauteurs de ligne du `.ods` vers le moteur.
fn dimensions_vers_moteur(m: &mut Model, idx: u32, feuille: &Sheet) -> Result<(), Erreur> {
    // Une colonne répétée n'est qu'une entrée, comme dans le moteur.
    let fin = feuille.col_header_max() + feuille._col_header_span(feuille.col_header_max()).max(1);
    let ws = m
        .workbook
        .worksheet_mut(idx)
        .map_err(|_| Erreur::Illisible)?;
    let mut c = 0;
    while c < fin.min(DERNIERE_COLONNE as u32) {
        let repetee = feuille._col_header_span(c).max(1);
        if let Some(px) = largeur_vers_moteur(feuille.col_width(c)) {
            ws.cols.push(Col {
                min: c as i32 + 1,
                max: (c + repetee).min(DERNIERE_COLONNE as u32) as i32,
                width: px / COLUMN_WIDTH_FACTOR,
                custom_width: true,
                hidden: false,
                style: None,
            });
        }
        c += repetee;
    }
    let derniere = feuille.row_header_max();
    let lignes = (derniere + feuille._row_header_span(derniere).unwrap_or(1)).min(LIGNES_MAX);
    for l in 0..lignes {
        if let Some(px) = hauteur_vers_moteur(feuille.row_height(l)) {
            m.set_row_height(idx, l as i32 + 1, px)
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
            if style.num_fmt == "general" {
                style.num_fmt = format.to_string();
            }
            m.set_cell_style(idx, ligne, colonne, &style)
        }
        Value::Text(t) => m.update_cell_with_text(idx, ligne, colonne, t),
        Value::TextXml(tags) => {
            let paragraphes: Vec<String> = tags.iter().map(texte_brut).collect();
            m.update_cell_with_text(idx, ligne, colonne, &paragraphes.join("\n"))
        }
        Value::TimeDuration(d) => {
            m.update_cell_with_number(
                idx,
                ligne,
                colonne,
                d.num_milliseconds() as f64 / 86_400_000.0,
            )?;
            let mut style = m.get_style_for_cell(idx, ligne, colonne)?;
            if style.num_fmt == "general" {
                style.num_fmt = FORMAT_DUREE.to_string();
            }
            m.set_cell_style(idx, ligne, colonne, &style)
        }
        Value::Empty => Ok(()),
    }
}

/// Le texte d'un paragraphe : espaces répétés (`text:s`), tabulations et retours à la ligne gardés ; liens et mises en forme perdus.
fn texte_brut(tag: &XmlTag) -> String {
    let mut texte = String::new();
    for c in tag.content() {
        match c {
            XmlContent::Text(t) => texte.push_str(t),
            XmlContent::Tag(t) => match t.name() {
                "text:s" => {
                    let n = t
                        .get_attr("text:c")
                        .and_then(|c| c.parse().ok())
                        .unwrap_or(1);
                    texte.extend(std::iter::repeat_n(' ', usize::min(n, ESPACES_MAX)));
                }
                "text:tab" => texte.push('\t'),
                "text:line-break" => texte.push('\n'),
                _ => texte.push_str(&texte_brut(t)),
            },
        }
    }
    texte
}

/// Le texte a une tabulation, des espaces répétés, un espace en début ou fin de ligne ou une ligne vide : ODF réduit les blancs écrits bruts, et la crate perd un `text:p` vide écrit comme texte simple.
fn blancs_a_garder(t: &str) -> bool {
    t.contains('\t')
        || t.contains("  ")
        || (t.contains('\n') && t.split('\n').any(str::is_empty))
        || t.split('\n')
            .any(|l| l.starts_with(' ') || l.ends_with(' '))
}

/// Un `text:p` par ligne, avec `text:s` pour les espaces à garder et `text:tab` pour les tabulations.
fn paragraphes(t: &str) -> Vec<XmlTag> {
    t.split('\n')
        .map(|ligne| {
            let mut p = XmlTag::new("text:p");
            let mut brut = String::new();
            let car: Vec<char> = ligne.chars().collect();
            let mut i = 0;
            while i < car.len() {
                let debut = i;
                match car[i] {
                    '\t' => {
                        i += 1;
                    }
                    ' ' => {
                        while i < car.len() && car[i] == ' ' {
                            i += 1;
                        }
                    }
                    _ => {
                        brut.push(car[i]);
                        i += 1;
                        continue;
                    }
                }
                if !brut.is_empty() {
                    p.add_text(std::mem::take(&mut brut));
                }
                if car[debut] == '\t' {
                    p.add_tag(XmlTag::new("text:tab"));
                } else if i - debut == 1 && debut > 0 && i < car.len() {
                    p.add_text(" ");
                } else {
                    p.add_tag(XmlTag::new("text:s").attr("text:c", (i - debut).to_string()));
                }
            }
            if !brut.is_empty() {
                p.add_text(brut);
            }
            p
        })
        .collect()
}

/// Octets d'un classeur `.ods` neuf : une seule feuille `Feuil1`, sans cellule.
pub fn vide() -> Result<Vec<u8>, Erreur> {
    let mut ods = WorkBook::new_empty();
    ods.push_sheet(Sheet::new("Feuil1"));
    write_ods_buf(&mut ods, Vec::new()).map_err(|_| Erreur::Illisible)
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
    // Les styles automatiques de l'ancien fichier ne servent plus : ceux de la page les remplacent.
    let automatiques: Vec<String> = ods
        .iter_cellstyles()
        .filter(|s| s.styleuse() == StyleUse::Automatic)
        .map(|s| s.name().to_string())
        .collect();
    for nom in automatiques {
        ods.remove_cellstyle(nom);
    }
    let base = style_defaut(&m)?;
    retirer_formats_automatiques(&mut ods);
    let mut styles: HashMap<String, CellStyleRef> = HashMap::new();
    let mut formats: HashMap<String, Option<ValueFormatRef>> = HashMap::new();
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
        copier_vers_ods(
            &m,
            idx as u32,
            &mut feuille,
            &mut ods,
            &base,
            (&mut styles, &mut formats),
        )?;
        ods.push_sheet(feuille);
    }
    write_ods_buf(&mut ods, Vec::new()).map_err(|_| Erreur::Illisible)
}

fn copier_vers_ods(
    m: &Model,
    idx: u32,
    feuille: &mut Sheet,
    ods: &mut WorkBook,
    base: &Style,
    (styles, formats): (
        &mut HashMap<String, CellStyleRef>,
        &mut HashMap<String, Option<ValueFormatRef>>,
    ),
) -> Result<(), Erreur> {
    let ws = m.workbook.worksheet(idx).map_err(|_| Erreur::Illisible)?;
    let d = ws.dimension();
    for ligne in d.min_row..=d.max_row {
        for colonne in d.min_column..=d.max_column {
            let (l, c) = (ligne as u32 - 1, colonne as u32 - 1);
            if ws
                .merged_cells
                .iter()
                .any(|f| f.contains(ligne, colonne) && (f.row, f.column) != (ligne, colonne))
            {
                continue;
            }
            let valeur = m
                .get_cell_value_by_index(idx, ligne, colonne)
                .map_err(|_| Erreur::Illisible)?;
            match valeur {
                CellValue::None => {}
                CellValue::String(t) if blancs_a_garder(&t) => {
                    feuille.set_value(l, c, Value::TextXml(paragraphes(&t)))
                }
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
            let style = m
                .get_cell_style_or_none(idx, ligne, colonne)
                .map_err(|_| Erreur::Illisible)?
                .filter(|s| s != base);
            if let Some(s) = style {
                let cle = format!("{s:?}");
                let nom = styles.entry(cle).or_insert_with(|| {
                    let cs = style_vers_ods(&s, base, ods, formats);
                    ods.add_cellstyle(cs)
                });
                feuille.set_cellstyle(l, c, nom);
            }
        }
    }
    for f in &ws.merged_cells {
        feuille.set_col_span(f.row as u32 - 1, f.column as u32 - 1, f.width as u32);
        feuille.set_row_span(f.row as u32 - 1, f.column as u32 - 1, f.height as u32);
    }
    for col in ws.cols.iter().filter(|c| c.custom_width) {
        let premiere = col.min as u32 - 1;
        feuille.set_col_width(premiere, largeur_vers_ods(col.width));
        feuille._set_col_header_span(premiere, (col.max - col.min + 1) as u32);
    }
    for ligne in ws.rows.iter().filter(|r| r.custom_height) {
        feuille.set_row_height(ligne.r as u32 - 1, Length::Pt(ligne.height));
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

    fn zip_de(fichiers: &[(&str, &str)]) -> Vec<u8> {
        use std::io::Write;
        let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (nom, texte) in fichiers {
            z.start_file(*nom, zip::write::SimpleFileOptions::default())
                .unwrap();
            z.write_all(texte.as_bytes()).unwrap();
        }
        z.finish().unwrap().into_inner()
    }

    #[test]
    fn req262_ac5_elements_non_affiches_d_un_ods() {
        let vide = "<office:spreadsheet><table:table table:name=\"A\"/></office:spreadsheet>";
        assert!(!contient_des_elements(&zip_de(&[("content.xml", vide)])));
        assert!(!contient_des_elements(b"pas un zip"));
        for marque in [
            "<draw:frame/>",
            "<table:data-pilot-tables/>",
            "<calcext:conditional-formats/>",
        ] {
            let contenu = format!("<office:spreadsheet>{marque}</office:spreadsheet>");
            assert!(
                contient_des_elements(&zip_de(&[("content.xml", &contenu)])),
                "{marque}"
            );
        }
        // REQ-262, AC-262-14 : un lien ou une partie mise en forme comptent, pas les heures, durées ni textes sur plusieurs lignes.
        for marque in [
            "<table:table-cell><text:p>a <text:span text:style-name=\"T1\">b</text:span></text:p></table:table-cell>",
            "<table:table-cell><text:p><text:a xlink:href=\"x\">b</text:a></text:p></table:table-cell>",
        ] {
            let contenu = format!("<office:spreadsheet>{marque}</office:spreadsheet>");
            assert!(
                contient_des_elements(&zip_de(&[("content.xml", &contenu)])),
                "{marque}"
            );
        }
        let simple = "<office:spreadsheet><table:table-cell office:value-type=\"time\" office:time-value=\"PT08H30M00S\"><text:p>a<text:s text:c=\"3\"/>b<text:tab/>c<text:line-break/>d</text:p><text:p>e</text:p></table:table-cell></office:spreadsheet>";
        assert!(!contient_des_elements(&zip_de(&[("content.xml", simple)])));
        assert!(contient_des_elements(&zip_de(&[
            ("content.xml", vide),
            ("Basic/Standard/Module1.xml", "<script/>"),
        ])));
    }

    #[test]
    fn req262_ac13_lignes_vides_et_blancs_survivent_a_l_ecriture_de_la_crate() {
        for texte in [
            "un\n\ndeux",
            "\nfin",
            "debut\n",
            "a\n\n\nb",
            " a",
            "a\t b  c ",
        ] {
            assert!(blancs_a_garder(texte), "{texte:?}");
            let mut ods = WorkBook::new_empty();
            let mut f = Sheet::new("F");
            f.set_value(0, 0, Value::TextXml(paragraphes(texte)));
            ods.push_sheet(f);
            let relu = read_ods_buf(&write_ods_buf(&mut ods, Vec::new()).unwrap()).unwrap();
            let relu = match relu.sheet(0).value(0, 0) {
                Value::TextXml(tags) => tags.iter().map(texte_brut).collect::<Vec<_>>().join("\n"),
                v => panic!("{texte:?} : {v:?}"),
            };
            assert_eq!(relu, texte);
        }
        assert!(!blancs_a_garder("un\ndeux"));
    }

    #[test]
    fn req262_ac13_texte_brut_garde_espaces_tabulation_et_retour_et_borne_les_espaces() {
        let mut p = XmlTag::new("text:p");
        p.add_text("a");
        p.add_tag(XmlTag::new("text:s").attr("text:c", "3"));
        p.add_text("b");
        p.add_tag(XmlTag::new("text:s"));
        p.add_tag(XmlTag::new("text:tab"));
        p.add_tag(XmlTag::new("text:span").text("c"));
        p.add_tag(XmlTag::new("text:line-break"));
        p.add_text("d");
        assert_eq!(texte_brut(&p), "a   b \tc\nd");
        let enorme = XmlTag::new("text:p").tag(XmlTag::new("text:s").attr("text:c", "4000000000"));
        assert_eq!(texte_brut(&enorme).len(), ESPACES_MAX);
        let faux = XmlTag::new("text:p").tag(XmlTag::new("text:s").attr("text:c", "x"));
        assert_eq!(texte_brut(&faux), " ");
    }
}
