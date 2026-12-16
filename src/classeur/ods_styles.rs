//! Styles de cellule, largeurs et hauteurs des classeurs `.ods` ↔ styles IronCalc (REQ-264, DEC-163).
//! Ce qu'IronCalc ne garde pas (motifs, dégradés, rotation, retrait) est ignoré.
use ironcalc::base::types::{
    Alignment, Border, BorderItem, BorderStyle, Color, Fill, HorizontalAlignment, Style,
    VerticalAlignment,
};
use ironcalc::base::{COLUMN_WIDTH_FACTOR, ROW_HEIGHT_FACTOR};
use spreadsheet_ods::format::{FormatPart, FormatPartType, ValueFormatTrait};
use spreadsheet_ods::style::StyleUse;
use spreadsheet_ods::{
    CellStyle, Length, ValueFormatDateTime, ValueFormatNumber, ValueFormatPercentage,
    ValueFormatRef, ValueFormatTimeDuration, WorkBook,
};
use std::collections::HashMap;

/// Pixels par pouce : une colonne `.ods` de `l` pouces vaut `l * PX_PAR_POUCE` pour le moteur.
const PX_PAR_POUCE: f64 = 96.0;
/// Profondeur maximale de la chaîne des styles parents.
const PARENTS_MAX: u32 = 8;

/// Une longueur ODS (`0.74pt`, `2.5cm`…) en points.
fn points(v: &str) -> Option<f64> {
    let (nombre, facteur) = if let Some(n) = v.strip_suffix("pt") {
        (n, 1.0)
    } else if let Some(n) = v.strip_suffix("cm") {
        (n, 72.0 / 2.54)
    } else if let Some(n) = v.strip_suffix("mm") {
        (n, 72.0 / 25.4)
    } else {
        (v.strip_suffix("in")?, 72.0)
    };
    nombre.parse::<f64>().ok().map(|n| n * facteur)
}

fn pouces(l: Length) -> Option<f64> {
    match l {
        Length::Default | Length::Em(_) => None,
        Length::Cm(v) => Some(v / 2.54),
        Length::Mm(v) => Some(v / 25.4),
        Length::In(v) => Some(v),
        Length::Pt(v) => Some(v / 72.0),
        Length::Pc(v) => Some(v / 6.0),
    }
}

/// Largeur en pixels du moteur d'une colonne `.ods`.
pub fn largeur_vers_moteur(l: Length) -> Option<f64> {
    pouces(l).map(|p| p * PX_PAR_POUCE)
}

/// Hauteur en pixels du moteur d'une ligne `.ods`.
pub fn hauteur_vers_moteur(l: Length) -> Option<f64> {
    pouces(l).map(|p| p * 72.0 * ROW_HEIGHT_FACTOR)
}

/// Largeur `.ods` d'une colonne de largeur `excel` (l'unité d'Excel, celle du moteur).
pub fn largeur_vers_ods(excel: f64) -> Length {
    Length::In(excel * COLUMN_WIDTH_FACTOR / PX_PAR_POUCE)
}

fn couleur(v: &str) -> Option<Color> {
    let ok = v.len() == 7 && v.starts_with('#') && v[1..].chars().all(|c| c.is_ascii_hexdigit());
    ok.then(|| Color::Rgb(v.to_uppercase()))
}

fn bordure(v: &str) -> Option<BorderItem> {
    let (mut largeur, mut trait_, mut coul) = (None, None, Color::None);
    for t in v.split_whitespace() {
        if let Some(c) = couleur(t) {
            coul = c;
        } else if let Some(p) = points(t) {
            largeur = Some(p);
        } else {
            trait_ = Some(t);
        }
    }
    let style = match trait_ {
        Some("none" | "hidden") => return None,
        Some("double") => BorderStyle::Double,
        Some("dotted") => BorderStyle::Dotted,
        Some("dashed") => BorderStyle::MediumDashed,
        _ => match largeur.unwrap_or(0.74) {
            p if p < 1.2 => BorderStyle::Thin,
            p if p < 2.1 => BorderStyle::Medium,
            _ => BorderStyle::Thick,
        },
    };
    Some(BorderItem { style, color: coul })
}

fn bordure_vers_ods(b: &BorderItem) -> String {
    let (largeur, trait_) = match b.style {
        BorderStyle::Thin => ("0.74pt", "solid"),
        BorderStyle::Medium => ("1.76pt", "solid"),
        BorderStyle::Thick => ("2.49pt", "solid"),
        BorderStyle::Double => ("1.1pt", "double"),
        BorderStyle::Dotted => ("0.74pt", "dotted"),
        _ => ("1.76pt", "dashed"),
    };
    let coul = match &b.color {
        Color::Rgb(c) => c.as_str(),
        _ => "#000000",
    };
    format!("{largeur} {trait_} {coul}")
}

/// Applique par-dessus `s` le style de cellule `nom` du classeur, après ses parents.
fn appliquer(ods: &WorkBook, nom: &str, s: &mut Style, profondeur: u32) {
    // Les styles `default-num`, `default-date`… sont ceux que `spreadsheet-ods` ajoute de lui-même aux valeurs écrites sans style.
    if nom.starts_with("default-") {
        return;
    }
    let Some(cs) = ods.cellstyle(nom) else {
        return;
    };
    if let Some(parent) = cs.attrmap().attr("style:parent-style-name") {
        if profondeur < PARENTS_MAX {
            appliquer(ods, parent, s, profondeur + 1);
        }
    }
    if let Some(code) = cs.value_format().and_then(|n| code_de_format(ods, n)) {
        s.num_fmt = code;
    }
    let t = cs.textstyle();
    if let Some(nom) = t
        .attr("fo:font-family")
        .or_else(|| t.attr("style:font-name"))
    {
        s.font.name = nom.trim_matches(['\'', '"']).to_string();
    }
    if let Some(p) = t.attr("fo:font-size").and_then(points) {
        s.font.sz = p.round() as i32;
    }
    if let Some(v) = t.attr("fo:font-weight") {
        s.font.b = v == "bold" || v.parse::<u32>().is_ok_and(|n| n >= 600);
    }
    if let Some(v) = t.attr("fo:font-style") {
        s.font.i = v == "italic" || v == "oblique";
    }
    if let Some(v) = t.attr("style:text-underline-style") {
        s.font.u = v != "none";
    }
    if let Some(v) = t.attr("style:text-line-through-style") {
        s.font.strike = v != "none";
    }
    if let Some(c) = t.attr("fo:color") {
        s.font.color = couleur(c).unwrap_or(Color::None);
    }

    let c = cs.cellstyle();
    if let Some(v) = c.attr("fo:background-color") {
        s.fill = Fill {
            color: couleur(v).unwrap_or(Color::None),
        };
    }
    if let Some(v) = c.attr("fo:border") {
        let b = bordure(v);
        s.border.top = b.clone();
        s.border.bottom = b.clone();
        s.border.left = b.clone();
        s.border.right = b;
    }
    for (attr, cote) in [
        ("fo:border-top", &mut s.border.top),
        ("fo:border-bottom", &mut s.border.bottom),
        ("fo:border-left", &mut s.border.left),
        ("fo:border-right", &mut s.border.right),
    ] {
        if let Some(v) = c.attr(attr) {
            *cote = bordure(v);
        }
    }
    for (attr, montante) in [
        ("style:diagonal-bl-tr", true),
        ("style:diagonal-tl-br", false),
    ] {
        if let Some(b) = c.attr(attr).and_then(bordure) {
            s.border.diagonal = Some(b);
            s.border.diagonal_up |= montante;
            s.border.diagonal_down |= !montante;
        }
    }

    let mut al = s.alignment.take().unwrap_or_default();
    if let Some(v) = c.attr("fo:wrap-option") {
        al.wrap_text = v == "wrap";
    }
    if let Some(v) = c.attr("style:vertical-align") {
        al.vertical = match v {
            "top" => VerticalAlignment::Top,
            "middle" => VerticalAlignment::Center,
            _ => VerticalAlignment::Bottom,
        };
    }
    if let Some(v) = cs.paragraphstyle().attr("fo:text-align") {
        al.horizontal = match v {
            "start" | "left" => HorizontalAlignment::Left,
            "end" | "right" => HorizontalAlignment::Right,
            "center" => HorizontalAlignment::Center,
            "justify" => HorizontalAlignment::Justify,
            _ => HorizontalAlignment::General,
        };
    }
    s.alignment = (al != Alignment::default()).then_some(al);
}

/// Le style IronCalc du style de cellule `nom` d'un `.ods`, `base` étant le style des cellules sans mise en forme.
pub fn style_vers_moteur(ods: &WorkBook, nom: &str, base: &Style) -> Style {
    let mut s = base.clone();
    appliquer(ods, nom, &mut s, 0);
    s
}

/// Le style de cellule `.ods` d'un style IronCalc ; seules les différences avec `base` (police) sont écrites.
pub fn style_vers_ods(
    s: &Style,
    base: &Style,
    ods: &mut WorkBook,
    formats: &mut HashMap<String, Option<ValueFormatRef>>,
) -> CellStyle {
    let mut cs = CellStyle::new_empty();
    let format = formats
        .entry(s.num_fmt.clone())
        .or_insert_with(|| format_vers_ods(ods, &s.num_fmt));
    if let Some(f) = format {
        cs.set_value_format(f);
    }
    let t = cs.textstyle_mut();
    if s.font.name != base.font.name {
        t.set_attr("fo:font-family", s.font.name.clone());
    }
    if s.font.sz != base.font.sz {
        t.set_attr("fo:font-size", format!("{}pt", s.font.sz));
    }
    if s.font.b {
        t.set_attr("fo:font-weight", "bold");
    }
    if s.font.i {
        t.set_attr("fo:font-style", "italic");
    }
    if s.font.u {
        t.set_attr("style:text-underline-style", "solid");
        t.set_attr("style:text-underline-type", "single");
        t.set_attr("style:text-underline-width", "auto");
        t.set_attr("style:text-underline-color", "font-color");
    }
    if s.font.strike {
        t.set_attr("style:text-line-through-style", "solid");
        t.set_attr("style:text-line-through-type", "single");
    }
    if let Color::Rgb(c) = &s.font.color {
        t.set_attr("fo:color", c.clone());
    }

    let c = cs.cellstyle_mut();
    if let Color::Rgb(f) = &s.fill.color {
        c.set_attr("fo:background-color", f.clone());
    }
    let Border {
        left,
        right,
        top,
        bottom,
        diagonal,
        diagonal_up,
        diagonal_down,
    } = &s.border;
    for (attr, b) in [
        ("fo:border-top", top),
        ("fo:border-bottom", bottom),
        ("fo:border-left", left),
        ("fo:border-right", right),
    ] {
        if let Some(b) = b {
            c.set_attr(attr, bordure_vers_ods(b));
        }
    }
    if let Some(d) = diagonal {
        // L'export `.xlsx` d'IronCalc ne garde pas le sens de la diagonale : sans sens connu, les deux sont tracées.
        let inconnu = !diagonal_up && !diagonal_down;
        for (attr, actif) in [
            ("style:diagonal-bl-tr", diagonal_up),
            ("style:diagonal-tl-br", diagonal_down),
        ] {
            if *actif || inconnu {
                c.set_attr(attr, bordure_vers_ods(d));
            }
        }
    }
    let mut horizontal = None;
    if let Some(al) = &s.alignment {
        if al.wrap_text {
            c.set_attr("fo:wrap-option", "wrap");
        }
        match al.vertical {
            VerticalAlignment::Top => c.set_attr("style:vertical-align", "top"),
            VerticalAlignment::Center => c.set_attr("style:vertical-align", "middle"),
            _ => {}
        }
        horizontal = match al.horizontal {
            HorizontalAlignment::Left => Some("left"),
            HorizontalAlignment::Right => Some("right"),
            HorizontalAlignment::Center | HorizontalAlignment::CenterContinuous => Some("center"),
            HorizontalAlignment::Justify => Some("justify"),
            _ => None,
        };
    }
    if let Some(h) = horizontal {
        cs.paragraphstyle_mut().set_attr("fo:text-align", h);
    }
    cs
}

/// Supprime les formats de nombres automatiques d'un `.ods`, que ceux de la page remplacent.
pub fn retirer_formats_automatiques(ods: &mut WorkBook) {
    let auto = |u: StyleUse| u == StyleUse::Automatic;
    let noms: Vec<String> = ods
        .iter_number_formats()
        .filter(|f| auto(f.styleuse()))
        .map(|f| f.name().clone())
        .collect();
    noms.iter().for_each(|n| drop(ods.remove_number_format(n)));
    let noms: Vec<String> = ods
        .iter_percentage_formats()
        .filter(|f| auto(f.styleuse()))
        .map(|f| f.name().clone())
        .collect();
    noms.iter()
        .for_each(|n| drop(ods.remove_percentage_format(n)));
    let noms: Vec<String> = ods
        .iter_currency_formats()
        .filter(|f| auto(f.styleuse()))
        .map(|f| f.name().clone())
        .collect();
    noms.iter()
        .for_each(|n| drop(ods.remove_currency_format(n)));
    let noms: Vec<String> = ods
        .iter_datetime_formats()
        .filter(|f| auto(f.styleuse()))
        .map(|f| f.name().clone())
        .collect();
    noms.iter()
        .for_each(|n| drop(ods.remove_datetime_format(n)));
    let noms: Vec<String> = ods
        .iter_timeduration_formats()
        .filter(|f| auto(f.styleuse()))
        .map(|f| f.name().clone())
        .collect();
    noms.iter()
        .for_each(|n| drop(ods.remove_timeduration_format(n)));
}

/// Texte littéral d'un code de format : entre guillemets, sauf `%` et la ponctuation simple.
fn litteral(t: &str) -> String {
    if t.chars().all(|c| " %-/.:,()".contains(c)) {
        t.to_string()
    } else {
        format!("\"{t}\"")
    }
}

/// Le code de format (`0.0%`, `dd/mm/yyyy`, `#,##0.00 "€"`) du format de valeur `nom` d'un `.ods` ; `None` si Yaide ne le sait pas traduire.
fn code_de_format(ods: &WorkBook, nom: &str) -> Option<String> {
    // `total` : les heures d'une durée ne se remettent pas à zéro après 24 (`[hh]`).
    let (parties, pourcent, total): (&Vec<FormatPart>, bool, bool) =
        if let Some(f) = ods.number_format(nom) {
            (f.parts(), false, false)
        } else if let Some(f) = ods.percentage_format(nom) {
            (f.parts(), true, false)
        } else if let Some(f) = ods.currency_format(nom) {
            (f.parts(), false, false)
        } else if let Some(f) = ods.timeduration_format(nom) {
            let sans_reste = f.attrmap().attr("number:truncate-on-overflow") == Some("false");
            (f.parts(), false, sans_reste)
        } else {
            (ods.datetime_format(nom)?.parts(), false, false)
        };
    let mut code = String::new();
    for p in parties {
        let long = p.attr_def("number:style", "short") == "long";
        match p.part_type() {
            FormatPartType::Number => {
                let decimales: usize = p.attr_def("number:decimal-places", "0").parse().ok()?;
                code += if p.attr_def("number:grouping", "false") == "true" {
                    "#,##0"
                } else {
                    "0"
                };
                if decimales > 0 {
                    code += &format!(".{}", "0".repeat(decimales));
                }
            }
            FormatPartType::Text | FormatPartType::CurrencySymbol => {
                code += &litteral(p.content()?);
            }
            FormatPartType::Day => code += if long { "dd" } else { "d" },
            FormatPartType::Month => {
                code += match (p.attr_def("number:textual", "false") == "true", long) {
                    (true, true) => "mmmm",
                    (true, false) => "mmm",
                    (false, true) => "mm",
                    (false, false) => "m",
                }
            }
            FormatPartType::Year => code += if long { "yyyy" } else { "yy" },
            FormatPartType::Hours => {
                code += match (total, long) {
                    (true, true) => "[hh]",
                    (true, false) => "[h]",
                    (false, true) => "hh",
                    (false, false) => "h",
                }
            }
            FormatPartType::Minutes => code += "mm",
            FormatPartType::Seconds => code += if long { "ss" } else { "s" },
            _ => return None,
        }
    }
    if pourcent && !code.ends_with('%') {
        code.push('%');
    }
    (!code.is_empty()).then_some(code)
}

enum Jeton {
    Texte(String),
    Nombre {
        decimales: u8,
        milliers: bool,
    },
    Pourcent,
    Jour(bool),
    Mois(bool),
    Minute,
    Annee(bool),
    Heure(bool),
    /// `[h]` ou `[hh]` : les heures d'une durée, sans reste de 24.
    HeureTotale(bool),
    Seconde(bool),
}

/// Découpe un code de format ; `None` pour ce que Yaide ne sait pas écrire (sections, couleurs, `@`, noms de jours ou de mois).
fn jetons(code: &str) -> Option<Vec<Jeton>> {
    let c: Vec<char> = code.chars().collect();
    let mut j = Vec::new();
    let mut i = 0;
    while i < c.len() {
        let debut = i;
        let lettre = c[i].to_ascii_lowercase();
        while i < c.len() && c[i].to_ascii_lowercase() == lettre {
            i += 1;
        }
        let n = i - debut;
        match lettre {
            '"' => {
                let fin = c[debut + 1..].iter().position(|&x| x == '"')? + debut + 1;
                j.push(Jeton::Texte(c[debut + 1..fin].iter().collect()));
                i = fin + 1;
            }
            '0' | '#' => {
                i = debut;
                while i < c.len() && "0#,.".contains(c[i]) {
                    i += 1;
                }
                let nombre: String = c[debut..i].iter().collect();
                let decimales = nombre.split_once('.').map_or(0, |(_, d)| d.len());
                j.push(Jeton::Nombre {
                    decimales: u8::try_from(decimales).ok()?,
                    milliers: nombre.contains(','),
                });
            }
            '%' => j.push(Jeton::Pourcent),
            'd' if n <= 2 => j.push(Jeton::Jour(n == 2)),
            'm' if n <= 2 => j.push(Jeton::Mois(n == 2)),
            'y' if n == 2 || n == 4 => j.push(Jeton::Annee(n == 4)),
            'h' if n <= 2 => j.push(Jeton::Heure(n == 2)),
            's' if n <= 2 => j.push(Jeton::Seconde(n == 2)),
            '[' => {
                let fin = c[debut..].iter().position(|&x| x == ']')? + debut;
                let heures: String = c[debut + 1..fin].iter().collect::<String>().to_lowercase();
                if heures != "h" && heures != "hh" {
                    return None;
                }
                j.push(Jeton::HeureTotale(heures.len() == 2));
                i = fin + 1;
            }
            ']' | ';' | '@' | '_' | '*' | '?' | '\\' => return None,
            l if l.is_alphabetic() => return None,
            _ => {
                i = debut;
                j.push(Jeton::Texte(c[i].to_string()));
                i += 1;
            }
        }
    }
    // Un `m` entre une heure et des secondes, ou à côté d'elles, est une minute.
    let sens: Vec<usize> = (0..j.len())
        .filter(|&k| !matches!(j[k], Jeton::Texte(_)))
        .collect();
    for (r, &k) in sens.iter().enumerate() {
        if matches!(j[k], Jeton::Mois(_)) {
            let apres_heure =
                r > 0 && matches!(j[sens[r - 1]], Jeton::Heure(_) | Jeton::HeureTotale(_));
            let avant_secondes = sens
                .get(r + 1)
                .is_some_and(|&n| matches!(j[n], Jeton::Seconde(_)));
            if apres_heure || avant_secondes {
                j[k] = Jeton::Minute;
            }
        }
    }
    Some(j)
}

macro_rules! parties_de_nombre {
    ($format:expr, $jetons:expr) => {
        for jeton in $jetons {
            match jeton {
                Jeton::Texte(t) => $format.part_text(t.clone()).build(),
                Jeton::Pourcent => $format.part_text("%").build(),
                Jeton::Nombre {
                    decimales,
                    milliers,
                } => $format
                    .part_number()
                    .min_integer_digits(1)
                    .fixed_decimal_places(*decimales)
                    .if_then(*milliers, |p| p.grouping())
                    .build(),
                _ => {}
            }
        }
    };
}

/// Le format de valeur `.ods` d'un code de format IronCalc ; `None` pour « general » ou un code que Yaide ne sait pas écrire.
fn format_vers_ods(ods: &mut WorkBook, code: &str) -> Option<ValueFormatRef> {
    if code.eq_ignore_ascii_case("general") {
        return None;
    }
    let jetons = jetons(code)?;
    if jetons.iter().any(|j| matches!(j, Jeton::HeureTotale(_))) {
        let mut f = ValueFormatTimeDuration::new_empty();
        f.set_truncate_on_overflow(false);
        for j in &jetons {
            match j {
                Jeton::Texte(t) => f.part_text(t.clone()).build(),
                Jeton::HeureTotale(l) => f.part_hours().if_then(*l, |p| p.long_style()).build(),
                Jeton::Minute => f.part_minutes().long_style().build(),
                Jeton::Seconde(l) => f.part_seconds().if_then(*l, |p| p.long_style()).build(),
                _ => return None,
            }
        }
        Some(ods.add_timeduration_format(f))
    } else if jetons.iter().any(|j| {
        matches!(
            j,
            Jeton::Jour(_)
                | Jeton::Mois(_)
                | Jeton::Minute
                | Jeton::Annee(_)
                | Jeton::Heure(_)
                | Jeton::Seconde(_)
        )
    }) {
        let mut f = ValueFormatDateTime::new_empty();
        for j in &jetons {
            match j {
                Jeton::Texte(t) => f.part_text(t.clone()).build(),
                Jeton::Jour(l) => f.part_day().if_then(*l, |p| p.long_style()).build(),
                Jeton::Mois(l) => f.part_month().if_then(*l, |p| p.long_style()).build(),
                Jeton::Minute => f.part_minutes().long_style().build(),
                Jeton::Annee(l) => f.part_year().if_then(*l, |p| p.long_style()).build(),
                Jeton::Heure(l) => f.part_hours().if_then(*l, |p| p.long_style()).build(),
                Jeton::Seconde(l) => f.part_seconds().if_then(*l, |p| p.long_style()).build(),
                _ => {}
            }
        }
        Some(ods.add_datetime_format(f))
    } else if jetons.iter().any(|j| matches!(j, Jeton::Pourcent)) {
        let mut f = ValueFormatPercentage::new_empty();
        parties_de_nombre!(f, &jetons);
        Some(ods.add_percentage_format(f))
    } else {
        let mut f = ValueFormatNumber::new_empty();
        parties_de_nombre!(f, &jetons);
        Some(ods.add_number_format(f))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn req264_ac2_formats_de_nombres_aller_retour() {
        let mut ods = WorkBook::new_empty();
        for code in [
            "dd/mm/yyyy",
            "yyyy-mm-dd hh:mm:ss",
            "0.0%",
            "#,##0.00 \"€\"",
            "0",
            "[hh]:mm:ss",
            "[h]:mm",
        ] {
            let f = format_vers_ods(&mut ods, code).unwrap();
            assert_eq!(code_de_format(&ods, f.as_str()).as_deref(), Some(code));
        }
        assert!(format_vers_ods(&mut ods, "general").is_none());
        assert!(format_vers_ods(&mut ods, "[Red]0;0").is_none());
        assert!(format_vers_ods(&mut ods, "dddd").is_none());
        assert!(format_vers_ods(&mut ods, "[mm]:ss").is_none());
        assert!(format_vers_ods(&mut ods, "[hh]:mm d").is_none());
    }
}
