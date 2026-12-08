//! Styles et fusions des outils de classeur (REQ-265) : les clés de style de l'agent (`bold`, `fill`, `border`…)
//! ↔ le `Style` d'`ironcalc`. Messages en anglais, comme les autres outils.

use ironcalc::base::expressions::types::Area;
use ironcalc::base::types::{
    Alignment, BorderItem, BorderStyle, Color, HorizontalAlignment, Style, VerticalAlignment,
};
use ironcalc::base::Model;
use serde_json::{json, Map, Value};

/// Nombre maximal de cellules d'une plage de style ou de fusion.
const MAX_CELLULES: i64 = 100_000;

const HORIZONTAUX: [HorizontalAlignment; 8] = [
    HorizontalAlignment::General,
    HorizontalAlignment::Left,
    HorizontalAlignment::Center,
    HorizontalAlignment::Right,
    HorizontalAlignment::Justify,
    HorizontalAlignment::Fill,
    HorizontalAlignment::CenterContinuous,
    HorizontalAlignment::Distributed,
];
const VERTICAUX: [VerticalAlignment; 5] = [
    VerticalAlignment::Bottom,
    VerticalAlignment::Center,
    VerticalAlignment::Top,
    VerticalAlignment::Justify,
    VerticalAlignment::Distributed,
];
const BORDURES: [BorderStyle; 9] = [
    BorderStyle::Thin,
    BorderStyle::Medium,
    BorderStyle::Thick,
    BorderStyle::Double,
    BorderStyle::Dotted,
    BorderStyle::SlantDashDot,
    BorderStyle::MediumDashed,
    BorderStyle::MediumDashDotDot,
    BorderStyle::MediumDashDot,
];
/// Les clés de style, pour les messages et les descriptions des outils.
pub const CLES_STYLE: &str =
    "bold, italic, underline, strike, font, size, color, fill, align, valign, wrap, format, border";

const COTES: [&str; 6] = [
    "top",
    "right",
    "bottom",
    "left",
    "diagonal_up",
    "diagonal_down",
];

/// Valeurs permises d'une énumération, séparées par des virgules (pour les messages et la description de l'outil).
pub fn permises<T: ToString>(valeurs: &[T]) -> String {
    let v: Vec<String> = valeurs.iter().map(|v| v.to_string()).collect();
    v.join(", ")
}

pub fn valeurs_bordures() -> String {
    permises(&BORDURES)
}
pub fn valeurs_horizontales() -> String {
    permises(&HORIZONTAUX)
}
pub fn valeurs_verticales() -> String {
    permises(&VERTICAUX)
}

fn choisir<T: ToString + Clone>(cle: &str, v: &Value, valeurs: &[T]) -> Result<T, String> {
    let texte = v.as_str().map(str::to_lowercase);
    texte
        .and_then(|t| valeurs.iter().find(|x| x.to_string().to_lowercase() == t))
        .cloned()
        .ok_or_else(|| {
            format!(
                "Invalid value for {cle}: {v}. Allowed: {}.",
                permises(valeurs)
            )
        })
}

fn booleen(cle: &str, v: &Value) -> Result<bool, String> {
    v.as_bool()
        .ok_or_else(|| format!("Invalid value for {cle}: {v}. Allowed: true, false, null."))
}

fn couleur(cle: &str, v: &Value) -> Result<Color, String> {
    let invalide = || format!("Invalid value for {cle}: {v}. Expected a color like #RRGGBB.");
    let t = v.as_str().ok_or_else(invalide)?;
    let hex_ok =
        t.len() == 7 && t.starts_with('#') && t[1..].chars().all(|c| c.is_ascii_hexdigit());
    if hex_ok {
        Ok(Color::Rgb(t.to_uppercase()))
    } else {
        Err(invalide())
    }
}

fn rgb(c: &Color, m: &Model) -> Option<String> {
    Some(c.to_rgb(&m.get_theme())).filter(|s| !s.is_empty())
}

fn cote(cle: &str, v: &Value) -> Result<Option<BorderItem>, String> {
    if v.is_null() {
        return Ok(None);
    }
    let o = v
        .as_object()
        .filter(|o| o.contains_key("style") && o.keys().all(|k| k == "style" || k == "color"))
        .ok_or_else(|| {
            format!("Invalid value for border.{cle}: {v}. Expected {{\"style\": ..., \"color\": \"#RRGGBB\"}} or null.")
        })?;
    let color = match o.get("color") {
        None | Some(Value::Null) => Color::None,
        Some(c) => couleur(&format!("border.{cle}.color"), c)?,
    };
    let style = choisir(&format!("border.{cle}.style"), &o["style"], &BORDURES)?;
    Ok(Some(BorderItem { style, color }))
}

fn bordure(style: &mut Style, v: &Value, defaut: &Style) -> Result<(), String> {
    if v.is_null() {
        style.border = defaut.border.clone();
        return Ok(());
    }
    let o = v
        .as_object()
        .ok_or_else(|| format!("Invalid value for border: {v}. Expected an object or null."))?;
    if let Some(k) = o.keys().find(|k| !COTES.contains(&k.as_str())) {
        return Err(format!(
            "Unknown border side: {k}. Allowed: {}.",
            COTES.join(", ")
        ));
    }
    let b = &mut style.border;
    for (k, v) in o {
        let item = cote(k, v)?;
        match k.as_str() {
            "top" => b.top = item,
            "right" => b.right = item,
            "bottom" => b.bottom = item,
            "left" => b.left = item,
            // Le moteur n'a qu'un trait diagonal, montant ou descendant ou les deux.
            haut_bas => {
                if haut_bas == "diagonal_up" {
                    b.diagonal_up = item.is_some();
                } else {
                    b.diagonal_down = item.is_some();
                }
                if item.is_some() {
                    b.diagonal = item;
                } else if !b.diagonal_up && !b.diagonal_down {
                    b.diagonal = None;
                }
            }
        }
    }
    Ok(())
}

/// Applique les clés de `cles` à `style`, `defaut` donnant la valeur d'une clé à `null`.
pub fn appliquer_style(
    style: &mut Style,
    cles: &Map<String, Value>,
    defaut: &Style,
) -> Result<(), String> {
    for (cle, v) in cles {
        let nul = v.is_null();
        let alignement = |s: &mut Style| s.alignment.get_or_insert_with(Alignment::default).clone();
        match cle.as_str() {
            "bold" => style.font.b = !nul && booleen(cle, v)?,
            "italic" => style.font.i = !nul && booleen(cle, v)?,
            "underline" => style.font.u = !nul && booleen(cle, v)?,
            "strike" => style.font.strike = !nul && booleen(cle, v)?,
            "font" if nul => style.font.name = defaut.font.name.clone(),
            "font" => {
                style.font.name = v
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| format!("Invalid value for font: {v}. Expected a font name."))?
                    .to_string()
            }
            "size" if nul => style.font.sz = defaut.font.sz,
            "size" => {
                style.font.sz = v
                    .as_i64()
                    .filter(|n| (1..=409).contains(n))
                    .ok_or_else(|| {
                        format!("Invalid value for size: {v}. Expected a whole number from 1 to 409.")
                    })? as i32
            }
            "color" if nul => style.font.color = defaut.font.color.clone(),
            "color" => style.font.color = couleur(cle, v)?,
            "fill" if nul => style.fill.color = defaut.fill.color.clone(),
            "fill" => style.fill.color = couleur(cle, v)?,
            "align" => {
                let mut a = alignement(style);
                a.horizontal = if nul {
                    HorizontalAlignment::General
                } else {
                    choisir(cle, v, &HORIZONTAUX)?
                };
                style.alignment = Some(a);
            }
            "valign" => {
                let mut a = alignement(style);
                a.vertical = if nul {
                    VerticalAlignment::Bottom
                } else {
                    choisir(cle, v, &VERTICAUX)?
                };
                style.alignment = Some(a);
            }
            "wrap" => {
                let mut a = alignement(style);
                a.wrap_text = !nul && booleen(cle, v)?;
                style.alignment = Some(a);
            }
            "format" if nul => style.num_fmt = defaut.num_fmt.clone(),
            "format" => {
                style.num_fmt = v
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| format!("Invalid value for format: {v}. Expected a number format like 0.00 or general."))?
                    .to_string()
            }
            "border" => bordure(style, v, defaut)?,
            _ => {
                return Err(format!(
                    "Unknown style key: {cle}. Allowed: {CLES_STYLE}."
                ))
            }
        }
    }
    Ok(())
}

fn item_json(i: &BorderItem, m: &Model) -> Value {
    let mut o = Map::new();
    o.insert("style".into(), json!(i.style.to_string()));
    if let Some(c) = rgb(&i.color, m) {
        o.insert("color".into(), json!(c));
    }
    Value::Object(o)
}

/// Les seules clés de `style` qui diffèrent de `defaut`.
pub fn lire_style(style: &Style, defaut: &Style, m: &Model) -> Map<String, Value> {
    let mut o = Map::new();
    let (f, d) = (&style.font, &defaut.font);
    for (cle, actif) in [
        ("bold", f.b),
        ("italic", f.i),
        ("underline", f.u),
        ("strike", f.strike),
    ] {
        if actif {
            o.insert(cle.into(), json!(true));
        }
    }
    if f.name != d.name {
        o.insert("font".into(), json!(f.name));
    }
    if f.sz != d.sz {
        o.insert("size".into(), json!(f.sz));
    }
    if f.color != d.color {
        o.extend(rgb(&f.color, m).map(|c| ("color".to_string(), json!(c))));
    }
    if style.fill.color != defaut.fill.color {
        o.extend(rgb(&style.fill.color, m).map(|c| ("fill".to_string(), json!(c))));
    }
    if let Some(a) = &style.alignment {
        if a.horizontal != HorizontalAlignment::General {
            o.insert("align".into(), json!(a.horizontal.to_string()));
        }
        if a.vertical != VerticalAlignment::Bottom {
            o.insert("valign".into(), json!(a.vertical.to_string()));
        }
        if a.wrap_text {
            o.insert("wrap".into(), json!(true));
        }
    }
    if style.num_fmt != defaut.num_fmt {
        o.insert("format".into(), json!(style.num_fmt));
    }
    let b = &style.border;
    let mut bord = Map::new();
    for (cle, item) in [
        ("top", &b.top),
        ("right", &b.right),
        ("bottom", &b.bottom),
        ("left", &b.left),
        ("diagonal_up", &b.diagonal.clone().filter(|_| b.diagonal_up)),
        (
            "diagonal_down",
            &b.diagonal.clone().filter(|_| b.diagonal_down),
        ),
    ] {
        if let Some(i) = item {
            bord.insert(cle.into(), item_json(i, m));
        }
    }
    if !bord.is_empty() {
        o.insert("border".into(), Value::Object(bord));
    }
    o
}

/// La plage comme zone du moteur, refusée si elle dépasse `MAX_CELLULES`.
pub fn aire(feuille: u32, z: (i32, i32, i32, i32)) -> Result<Area, String> {
    let (largeur, hauteur) = ((z.3 - z.1 + 1) as i64, (z.2 - z.0 + 1) as i64);
    if largeur * hauteur > MAX_CELLULES {
        return Err(format!("The range is larger than {MAX_CELLULES} cells."));
    }
    Ok(Area {
        sheet: feuille,
        row: z.0,
        column: z.1,
        width: largeur as i32,
        height: hauteur as i32,
    })
}

/// Le style par défaut du classeur : celui d'une cellule que personne n'a touchée.
pub fn style_defaut(m: &Model, feuille: u32) -> Style {
    m.get_style_for_cell(feuille, 1_048_576, 16_384)
        .unwrap_or_default()
}

/// `style` appliqué à chaque cellule de la plage.
pub fn styler(m: &mut Model, a: &Area, style: &Value) -> Result<(), String> {
    let cles = style
        .as_object()
        .filter(|o| !o.is_empty())
        .ok_or("style must be a non-empty object.")?;
    let defaut = style_defaut(m, a.sheet);
    for r in a.row..a.row + a.height {
        for c in a.column..a.column + a.width {
            let mut s = m.get_style_for_cell(a.sheet, r, c)?;
            appliquer_style(&mut s, cles, &defaut)?;
            m.set_cell_style(a.sheet, r, c, &s)?;
        }
    }
    Ok(())
}

/// `merge` : `true` fusionne la plage, `false` défait les fusions qu'elle touche.
pub fn fusionner(m: &mut Model, a: &Area, v: &Value) -> Result<(), String> {
    match v {
        Value::Bool(true) => m.merge_cells(a),
        Value::Bool(false) => m.unmerge_cells(a),
        _ => Err("merge must be true or false.".into()),
    }
}
