//! Les outils de l'agent (REQ-057, REQ-097, REQ-098, REQ-100, REQ-144). Une erreur d'outil n'est pas une erreur Rust :
//! elle part au modèle comme résultat (`echec`), en une phrase courte en anglais.

use super::agents::{Agents, COULEURS};
use super::classeur;
use super::classeur_styles::{self, CLES_STYLE};
use super::export;
use super::graphique;
use super::jdiag;
use super::jdiag_controle;
use super::jdiag_couches;
use super::jdiag_routage;
use super::jkbn;
use super::outils_config;
use super::provider::DefOutil;
use super::reglages::{self, Erreur, Reglages};
use super::templates;
use super::web;
use crate::lsp::client;
use crate::lsp::processus::Gestionnaire as GestionnaireLsp;
use crate::{connaissance, fichiers, recherche};

use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const SORTIE_MAX: usize = 30_000;
const CHEMINS_MAX: usize = 500;

#[derive(Debug, PartialEq)]
pub struct Resultat {
    pub contenu: String,
    pub echec: bool,
}

/// Délais et adresse de la recherche web, réduits par les tests.
#[derive(Clone)]
pub struct Limites {
    pub bash: Duration,
    pub web: Duration,
    /// `initialize` d'un serveur MCP, et appel d'un outil MCP.
    pub mcp_init: Duration,
    pub mcp_appel: Duration,
    pub recherche: String,
}

impl Default for Limites {
    fn default() -> Self {
        Limites {
            bash: Duration::from_secs(120),
            web: Duration::from_secs(30),
            mcp_init: Duration::from_secs(30),
            mcp_appel: Duration::from_secs(120),
            recherche: "https://html.duckduckgo.com/html/".into(),
        }
    }
}

pub struct Contexte {
    pub projet: PathBuf,
    pub client: reqwest::Client,
    pub limites: Limites,
    pub agents: Arc<Agents>,
    pub reglages: Arc<Reglages>,
    /// Les processus des serveurs de langage, partagés avec les pages (REQ-237, DEC-142).
    pub lsp: Arc<GestionnaireLsp>,
}

fn ok(contenu: String) -> Resultat {
    Resultat {
        contenu,
        echec: false,
    }
}

fn echec(contenu: impl Into<String>) -> Resultat {
    Resultat {
        contenu: contenu.into(),
        echec: true,
    }
}

fn def(nom: &str, description: &str, proprietes: Value, requis: &[&str]) -> DefOutil {
    DefOutil {
        nom: nom.into(),
        description: description.into(),
        schema: json!({"type": "object", "properties": proprietes, "required": requis}),
    }
}

const DESCRIPTION_WHITEBOARD: &str = "Create or replace a whiteboard file (.jdiag), with its parent folders. The whiteboard is refused, and nothing written, if it is not valid. Required keys: version (1), model, boxes, links; arrows (free arrows) is optional. model is a short text that says the essentials of the diagram: one line per element, then one line per relation (name the boxes by their id if useful), with no position and no style; it is required and must be updated at every write, so that it matches the drawing. Box: id, x, y (top-left corner, integer pixels), width, height (integers), text (lines separated by \\n), spans (optional parts of the text with their own style). Link: id, from, to (box ids), text (optional label shown on the link, with spans and textSize). Free arrow: id, x1, y1 (start), x2, y2 (end), integers. Ids are unique across all objects: b<n> for boxes, l<n> for links, a<n> for arrows, n starting at 1. Optional keys and their allowed values, the first one being the default: ";
const SELECTION_INVALIDE: &str = "selection must be a list of box and link ids.";
const DESCRIPTION_LAYOUT: &str = "Lay out a whiteboard file (.jdiag) of the project in place, as Yaide writes it. Two modes. route_links keeps every box where it is and chooses, for each link, its fromSide, toSide and route (direct or orthogonal). It spreads the links of one side along that side (fromOffset, toOffset) and may give an orthogonal link points that go around boxes and, in a whiteboard of 60 links at most (chosen or not), around the other links. Defects are reduced in this order of priority: links over boxes, overlapping lines, last bends too close to a box (on an orthogonal link, the last bend before an arrowhead stays at least 20, 28 or 36 px from any box, depending on weight), covered texts, crossings, links too close to a box, links too close to another link. Links also avoid the free arrows, which never move. A link keeps its route unless it has a defect, and never becomes curved; nothing else changes (model, boxes, free arrows and the other link keys are kept). arrange_boxes moves the boxes (only their x and y) into layers, the usual layout of a flow diagram (direction from the links, 80 px between layers, 40 px between boxes of a layer, a pass-through place for links that skip layers), then routes the links as route_links does; it keeps sizes, texts, styles, ids, the order of the lists, free arrows and model. The result says how many boxes were arranged (arrange_boxes) and how many links were routed, then lists the layout warnings that remain and the block \"Link crossings and overlaps\" for the links that still cross or overlap (see whiteboard_write): that block is information, not an error. route_links helps reduce those crossings while the boxes stay in place; prefer arrange_boxes when the places of the boxes are free, or when crossings remain that route_links cannot undo. The optional selection is a list of box and link ids. In both modes, the selection also takes the links that pass over a chosen box. With route_links, only the chosen links and the links with an end on a chosen box or passing over one are routed. With arrange_boxes, only the chosen boxes move, laid out by the links between two chosen boxes, then the chosen links and the links with an end on a chosen box or, once the boxes are moved, passing over one are routed; other boxes are not pushed and may be covered. Absent or empty selection: the whole whiteboard.";
const FIN_DESCRIPTION_WHITEBOARD: &str = ". align places the box text horizontally and valign vertically; the default valign is middle, except top for symbol shapes (database to sad); they apply to boxes only. A new box is 160x80 (circle 100x100, diamond 160x100, text 160x40). The shapes dot (16x16) and bar (120x8) have no text. A link may give fromSide and toSide together (top, right, bottom, left, center (the box center; the line stops at its border)). A link may also have fromOffset and toOffset, numbers of pixels between the middle of the fromSide or toSide side and the point where the link touches it, positive to the right (top and bottom sides) or downwards (left and right sides); absent or 0 is the middle, and they are ignored on center or without sides; whiteboard_layout sets them to spread the links of one side. An orthogonal link whose fromSide and toSide are both one of top, right, bottom, left may have points, a list of [x, y] corners it goes through, in order, in straight segments from its start connector to its end connector (a curved link whose fromSide and toSide are both one of those may have a single point, through which its middle passes); whiteboard_layout sets them to go around boxes, and they must be removed from a link when only one of its boxes is moved. A span is {start, end, bold, italic, underline, strike, color}: start and end are positions in characters (not bytes), end excluded, spans must not overlap, and a link label needs a text before its spans. Lists go from the lowest object to the highest. To change a whiteboard, read it with whiteboard_read, then write it whole. The result of whiteboard_write lists layout warnings (estimated sizes; the file is written anyway): overlapping boxes, links over boxes, texts that overlap or overflow; fix them by moving or enlarging boxes or changing fromSide, toSide or route, then write again. After them, if some links cross or overlap, the result has a block \"Link crossings and overlaps\": information only, not errors, one line per pair of links with the boxes they join and where (crossing points, or overlap length and stretches); the file is written anyway. To fix crossing, overlapping or box-crossing links without moving any box, call whiteboard_layout with mode route_links; if they still cross and the boxes may move, call it with mode arrange_boxes.";

const DESCRIPTION_KANBAN: &str = "Create or replace a kanban file (.jkbn), with its parent folders. The kanban is refused, and nothing written, if it is not valid. Keys: version (1), numbering (optional text, the pattern of the card identifiers: {n} is replaced by the card number, T-{n} gives T-12, a pattern without {n} gets the number at the end; omit it or leave it empty for no numbering), columns (from left to right), lanes (swimlanes, from top to bottom; optional, omit it for no swimlanes) and cards. Column and swimlane: id, name. Card: id, number (optional integer >= 1, unique, never changes; when the kanban has a numbering, each card without number gets the greatest number plus 1, in the order of cards, on write), column (the id of its column), lane (the id of its swimlane; required if and only if the kanban has lanes), name, description (optional text, lines separated by \\n), color (optional, one of none | blue | green | yellow | orange | red | purple; none by default), complexity (optional, one of XS | S | M | L | XL | XXL; omit it for none), due (optional due date, YYYY-MM-DD, a day that exists in the calendar; omit it for none). Ids are unique across all objects: col<n> for columns, lane<n> for swimlanes, card<n> for cards, n starting at 1 (the smallest free integer). The order of the cards of a same cell (a column, or a column in a swimlane) is their order in cards, from top to bottom. To change a kanban, read it with kanban_read, then write it whole.";

fn description_chart_write() -> String {
    format!("Draw a chart and write it as an image of the project: SVG by default, PNG if the path ends with .png (800 x 500, white background); a missing path is created with its parent folders, an existing image is replaced, and the call returns the path written. Yaide keeps the parameters in the image, so chart_read gives them back and chart_refresh redraws it. type is one of {} (pie and donut take a single series with no negative value; histogram ranges the values of each series into classes). series has 1 to 20 items, each with an optional name and exactly one source: values (a list of at most 10000 numbers; anything else leaves a gap), file (a .csv, .xlsx or .ods file of the project, with range like B2:B4 and, for a spreadsheet, sheet; the cells are read row by row) or function (a formula of x such as sin(x)*2, with from and to, drawn as 200 points; only for line, scatter and area; numbers with . as decimal mark, x, the constants pi and e, the operators + - * / ^ and parentheses, and the functions {}). categories (optional) is a list of values or a source like a series: the n-th value of a series goes with the n-th category. title, x_label, y_label and legend (default true) are optional. If the files cited by a range disappear, the parameters are removed from the image later. A refusal names the cause and writes nothing.", crate::graphique::noms_des_types().join(", "), crate::graphique::fonction::noms())
}

fn description_spreadsheet_read() -> String {
    format!("Read a spreadsheet file (.xlsx or .ods) of the project. Returns a JSON object: sheets (the sheet names, in order), sheet (the sheet read: the one named by sheet, else the first), range (the cells read, like A1:C12: the range argument, else the smallest rectangle that holds every filled cell of the sheet) and cells (only the filled cells of the range, from left to right then from top to bottom, each with cell, input = what was typed, formula included, and value = the calculated value: a number, a text, a boolean, or the text of the error such as #DIV/0!), styles (for each cell of the range that has a style other than the default: cell and only the style keys that differ from the default: {CLES_STYLE}) and merged (the merged ranges of the range, like A6:C6; without range: those of the sheet). An empty file is a spreadsheet with one empty sheet named Feuil1.")
}
fn description_spreadsheet_write() -> String {
    format!(
        "Change a spreadsheet file (.xlsx or .ods) of the project; a missing file is created, with its parent folders, in the format of its extension, with one sheet named after the first sheet given, else Feuil1. changes is a list applied in order; if one change is invalid, the call fails with the cause and nothing is written. Each change names a sheet (absent: the first sheet; a name that does not exist creates the sheet, last) and does one or more of these: cell and input (the content, as typed in a spreadsheet: a number, a text, or a formula; an empty text empties the cell), range (or cell) and style (an object of style keys, only the keys given change, null resets a key to its default: {CLES_STYLE} (booleans: bold, italic, underline, strike, wrap; font is a name; color and fill are #RRGGBB; size a number; format a number format; border has the sides top, right, bottom, left, diagonal_up, diagonal_down, each {{style, color}} or null); align is one of {}; valign one of {}; a border style is one of {}), range and merge (true merges the range, false unmerges), rename (the new name of the sheet), delete (true deletes the sheet). Formulas are Excel formulas written in English, starting with =, with , between arguments and . as decimal mark, for example =SUM(B2:B3) or =IF(A1>2,\"big\",\"small\"); a cell of another sheet is Notes!A1 (or 'My notes'!A1 when the name has spaces). A sheet name has at most 31 characters, none of [ ] : * ? / \\, and is unique; the last sheet cannot be deleted. Renaming a sheet updates the formulas that cite it. The result names the file, the number of changes and the calculated value of each cell written, like Stats!B4 = 5; an error value such as #DIV/0! is not a failure.",
        classeur_styles::valeurs_horizontales(),
        classeur_styles::valeurs_verticales(),
        classeur_styles::valeurs_bordures()
    )
}

const DESCRIPTION_MARKDOWN_EXPORT: &str = "Export a markdown file (.md or .markdown, 5 MB at most) of the project as a PDF or an HTML file, the same file as the Export to PDF and Export to HTML commands of Yaide for the same options: images, mermaid diagrams, whiteboards, kanbans and spreadsheets included. The file is read from the disk, not from an open tab. The file produced is written in the project (created or replaced, with its parent folders) at output, by default next to path with the extension of the format; the result names it. The export is made by a Yaide page open in a browser (the last one connected): without one, or if it does not answer within 120 s, the call fails and nothing is written. Options of pdf: page_size, orientation, margins. Options of html: width, text_size, theme. An option of the other format, or an unknown value, is refused.";

fn description_markdown_export() -> String {
    DESCRIPTION_MARKDOWN_EXPORT.into()
}

fn valeurs_texte(style: &jdiag::Style) -> String {
    style
        .iter()
        .map(|(cle, valeurs)| {
            let v: Vec<String> = valeurs
                .iter()
                .map(|v| v.as_str().map_or_else(|| v.to_string(), str::to_string))
                .collect();
            format!("{cle}: {}", v.join(" | "))
        })
        .collect::<Vec<_>>()
        .join("; ")
}

/// Ce que les deux outils whiteboard disent des images (REQ-144).
const REGLE_IMAGE: &str = "A box of shape image is a picture: its content is not returned by whiteboard_read, and whiteboard_write keeps the content of the file for the image box with the same id. You can move, resize, link or delete an existing image by keeping its id, but you cannot create one.";

fn description_whiteboard_write() -> String {
    format!(
        "{DESCRIPTION_WHITEBOARD}box {}; link and free arrow {}{FIN_DESCRIPTION_WHITEBOARD} {REGLE_IMAGE}",
        valeurs_texte(&jdiag::style_boite()),
        valeurs_texte(&jdiag::style_trait())
    )
}

fn style_spreadsheet() -> String {
    format!(
        "Style keys to change (the other keys keep their value; null resets a key to its default): {CLES_STYLE}; size is 1 to 409, color and fill #RRGGBB, format a number format like 0.00, 0%, general, align ({}), valign ({}), border: an object with the sides top, right, bottom, left, diagonal_up, diagonal_down, each {{\"style\": one of {}, \"color\": \"#RRGGBB\"}} or null",
        classeur_styles::valeurs_horizontales(),
        classeur_styles::valeurs_verticales(),
        classeur_styles::valeurs_bordures()
    )
}

fn schema_spreadsheet_changes() -> Value {
    json!({
        "type": "array",
        "description": "Changes applied in order",
        "items": {
            "type": "object",
            "properties": {
                "sheet": {"type": "string", "description": "Sheet name; absent: the first sheet; unknown: the sheet is created, last"},
                "cell": {"type": "string", "description": "Cell to write, like B4; goes with input"},
                "input": {"type": "string", "description": "Content of the cell, as typed: number, text or formula starting with =; empty text empties the cell"},
                "range": {"type": "string", "description": "Range like A1:C12 (or a single cell) for style or merge"},
                "style": {"type": "object", "description": style_spreadsheet(), "additionalProperties": true},
                "merge": {"type": "boolean", "description": "true merges the range, false unmerges the merged cells it touches"},
                "rename": {"type": "string", "description": "New name of the sheet"},
                "delete": {"type": "boolean", "description": "true deletes the sheet"}
            }
        }
    })
}

fn schema_kanban() -> Value {
    let nomme = json!({
        "type": "object",
        "properties": {"id": {"type": "string"}, "name": {"type": "string"}},
        "required": ["id", "name"],
    });
    let carte = json!({
        "type": "object",
        "properties": {
            "id": {"type": "string", "description": "card<n>"},
            "number": {"type": "integer", "minimum": 1, "description": "Card number, unique; omit to get the next one when the kanban has a numbering"},
            "column": {"type": "string", "description": "Id of the column of the card"},
            "lane": {"type": "string", "description": "Id of the swimlane of the card; required if and only if the kanban has lanes"},
            "name": {"type": "string"},
            "description": {"type": "string", "description": "Lines separated by \\n; omit for none"},
            "color": {"type": "string", "enum": jkbn::COULEURS, "description": "none by default"},
            "complexity": {"type": "string", "enum": jkbn::COMPLEXITES, "description": "Omit for none"},
            "due": {"type": "string", "description": "Due date, YYYY-MM-DD; omit for none"},
        },
        "required": ["id", "column", "name"],
    });
    json!({
        "type": "object",
        "description": "The whole kanban",
        "properties": {
            "version": {"type": "integer", "enum": [1]},
            "numbering": {"type": "string", "description": "Pattern of the card identifiers, {n} is replaced by the card number (T-{n} gives T-12); omit or empty for no numbering"},
            "columns": {"type": "array", "items": nomme},
            "lanes": {"type": "array", "items": nomme},
            "cards": {"type": "array", "items": carte},
        },
        "required": ["version", "columns", "cards"],
    })
}

fn schema_whiteboard() -> Value {
    let cote = json!({"type": "string", "enum": jdiag::COTES});
    let partie = json!({
        "type": "object",
        "properties": {
            "start": {"type": "integer"},
            "end": {"type": "integer"},
            "bold": {"type": "boolean"},
            "italic": {"type": "boolean"},
            "underline": {"type": "boolean"},
            "strike": {"type": "boolean"},
            "color": {"type": "string", "enum": jdiag::couleurs()},
        },
        "required": ["start", "end"],
    });
    let spans = json!({"type": "array", "items": partie});
    let objet = |entiers: &[&str], textes: &[&str], style: jdiag::Style, extra: Value| {
        let mut p = serde_json::Map::new();
        for c in textes {
            p.insert(c.to_string(), json!({"type": "string"}));
        }
        for c in entiers {
            p.insert(c.to_string(), json!({"type": "integer"}));
        }
        let mut requis: Vec<&str> = textes.iter().chain(entiers).copied().collect();
        requis.sort_by_key(|c| {
            [
                "id", "x", "y", "width", "height", "text", "from", "to", "x1", "y1", "x2", "y2",
            ]
            .iter()
            .position(|n| n == c)
        });
        for (c, v) in style {
            let type_ = if c == "opacity" { "integer" } else { "string" };
            p.insert(c.to_string(), json!({"type": type_, "enum": v}));
        }
        if let Value::Object(e) = extra {
            p.extend(e);
        }
        json!({"type": "object", "properties": p, "required": requis})
    };
    let boite = objet(
        &["x", "y", "width", "height"],
        &["id", "text"],
        jdiag::style_boite(),
        json!({"spans": spans}),
    );
    let lien = objet(
        &[],
        &["id", "from", "to"],
        jdiag::style_trait(),
        json!({
            "fromSide": cote,
            "toSide": cote,
            "fromOffset": {"type": "number", "description": "Distance in pixels from the middle of its side to where the link leaves the from box"},
            "toOffset": {"type": "number", "description": "Distance in pixels from the middle of its side to where the link reaches the to box"},
            "points": {"type": "array", "items": {"type": "array", "items": {"type": "number"}, "minItems": 2, "maxItems": 2}},
            "text": {"type": "string"},
            "spans": spans,
            "textSize": {"type": "string", "enum": jdiag::style_boite()[5].1},
        }),
    );
    let libre = objet(
        &["x1", "y1", "x2", "y2"],
        &["id"],
        jdiag::style_trait(),
        json!({}),
    );
    json!({
        "type": "object",
        "description": "The whole whiteboard",
        "properties": {
            "version": {"type": "integer", "enum": [1]},
            "model": {"type": "string", "description": "Short text model of the diagram: one line per element, then one per relation; no position, no style"},
            "boxes": {"type": "array", "items": boite},
            "links": {"type": "array", "items": lien},
            "arrows": {"type": "array", "items": libre},
        },
        "required": ["version", "model", "boxes", "links"],
    })
}

/// Les arguments qui désignent un symbole : un fichier, puis une position ou un nom (REQ-237).
fn lsp_proprietes() -> Value {
    json!({
        "path": {"type": "string", "description": "File path, relative to the project"},
        "line": {"type": "integer", "minimum": 1, "description": "Line, starting at 1; with column"},
        "column": {"type": "integer", "minimum": 1, "description": "Column in characters, starting at 1, as in the results of grep; with line"},
        "symbol": {"type": "string", "description": "Name of a symbol of the file, instead of line and column; an error lists the candidates if several symbols have this name"},
    })
}

pub fn definitions() -> Vec<DefOutil> {
    let texte = |d: &str| json!({"type": "string", "description": d});
    let entier = |d: &str| json!({"type": "integer", "description": d});
    let mut outils = vec![
        def(
            "read",
            "Read a text file of the project. Optionally from a line (1-based) and for a number of lines.",
            json!({"path": texte("File path, relative to the project"), "offset": entier("First line to read, starting at 1"), "limit": entier("Maximum number of lines")}),
            &["path"],
        ),
        def(
            "write",
            "Create or replace a file of the project, with its parent folders.",
            json!({"path": texte("File path, relative to the project"), "content": texte("Whole new content")}),
            &["path", "content"],
        ),
        def(
            "edit",
            "Replace a passage that appears exactly once in a file.",
            json!({"path": texte("File path, relative to the project"), "old": texte("Passage to replace, unique in the file"), "new": texte("Replacement")}),
            &["path", "old", "new"],
        ),
        def(
            "whiteboard_read",
            &format!("Read a whiteboard file (.jdiag) of the project and return it in the whiteboard format (see whiteboard_write), as Yaide writes it. An empty file is an empty whiteboard. To understand a diagram, first read its model alone with model_only: true; read the whole whiteboard to change it. The model may be older than a change made by hand in Yaide. {REGLE_IMAGE}"),
            json!({"path": texte("Whiteboard path, relative to the project, ending with .jdiag"), "model_only": json!({"type": "boolean", "description": "true to return only the text model (default false: the whole whiteboard)"})}),
            &["path"],
        ),
        def(
            "whiteboard_write",
            &description_whiteboard_write(),
            json!({"path": texte("Whiteboard path, relative to the project, ending with .jdiag"), "whiteboard": schema_whiteboard()}),
            &["path", "whiteboard"],
        ),
        def(
            "whiteboard_layout",
            DESCRIPTION_LAYOUT,
            json!({"path": texte("Whiteboard path, relative to the project, ending with .jdiag"), "mode": json!({"type": "string", "enum": ["route_links", "arrange_boxes"], "description": "route_links: choose the sides and the route of the links, boxes stay in place; arrange_boxes: move the boxes into layers, then route the links"}), "selection": json!({"type": "array", "items": {"type": "string"}, "description": "Optional ids of boxes and links: only these (and the links on chosen boxes or passing over them) are processed; absent or empty means the whole whiteboard"})}),
            &["path", "mode"],
        ),
        def(
            "kanban_read",
            "Read a kanban file (.jkbn) of the project and return it in the kanban format (see kanban_write), as Yaide writes it. An empty file is an empty kanban.",
            json!({"path": texte("Kanban path, relative to the project, ending with .jkbn")}),
            &["path"],
        ),
        def(
            "kanban_write",
            DESCRIPTION_KANBAN,
            json!({"path": texte("Kanban path, relative to the project, ending with .jkbn"), "kanban": schema_kanban()}),
            &["path", "kanban"],
        ),
        def(
            "spreadsheet_read",
            &description_spreadsheet_read(),
            json!({"path": texte("Spreadsheet path, relative to the project, ending with .xlsx or .ods"), "sheet": texte("Sheet name; absent: the first sheet"), "range": texte("Cells to read, like A1:C12; absent: the filled cells of the sheet")}),
            &["path"],
        ),
        def(
            "spreadsheet_write",
            &description_spreadsheet_write(),
            json!({"path": texte("Spreadsheet path, relative to the project, ending with .xlsx or .ods"), "changes": schema_spreadsheet_changes()}),
            &["path", "changes"],
        ),
        def(
            "markdown_export",
            &description_markdown_export(),
            json!({
                "path": texte("Markdown path, relative to the project, ending with .md or .markdown"),
                "format": {"type": "string", "enum": ["pdf", "html"], "description": "Format of the file produced"},
                "output": texte("Path of the file produced, relative to the project, ending with .pdf or .html like the format; absent: same folder and name as path, with the new extension"),
                "page_size": {"type": "string", "enum": ["a4", "letter"], "description": "pdf only; default a4"},
                "orientation": {"type": "string", "enum": ["portrait", "landscape"], "description": "pdf only; default portrait"},
                "margins": {"type": "string", "enum": ["narrow", "normal", "wide"], "description": "pdf only; default normal"},
                "width": {"type": "string", "enum": ["narrow", "medium", "full"], "description": "html only; default medium"},
                "text_size": {"type": "string", "enum": ["small", "normal", "large"], "description": "html only; default normal"},
                "theme": {"type": "string", "enum": ["light", "dark"], "description": "html only; default light"}
            }),
            &["path", "format"],
        ),
        def(
            "chart_write",
            &description_chart_write(),
            json!({
                "path": texte("Image path, relative to the project, ending with .svg (default) or .png"),
                "type": {"type": "string", "enum": crate::graphique::noms_des_types(), "description": "Chart type"},
                "title": texte("Title"),
                "x_label": texte("Label of the x axis"),
                "y_label": texte("Label of the y axis"),
                "legend": {"type": "boolean", "description": "Show the legend (default true)"},
                "categories": {"description": "Categories (x values, or names of the parts): a list of values, or a source like those of a series"},
                "series": {"type": "array", "description": "1 to 20 series: each has an optional name and one source (values, file or function)", "items": {"type": "object", "additionalProperties": true}}
            }),
            &["path", "type", "series"],
        ),
        def(
            "chart_read",
            "Read the parameters kept in a chart image written by Yaide (.svg or .png): the same JSON as the arguments of chart_write, without path. Fails with `not a Yaide chart` for any other image. If the files cited by a range no longer exist, the parameters are removed from the image and the call fails.",
            json!({"path": texte("Image path, relative to the project")}),
            &["path"],
        ),
        def(
            "chart_refresh",
            "Redraw a chart image written by Yaide from its kept parameters and the current content of its sources, then return the parameters. Fails with `not a Yaide chart` for any other image. If the files cited by a range no longer exist, the parameters are removed from the image (the drawing stays) and the call fails.",
            json!({"path": texte("Image path, relative to the project")}),
            &["path"],
        ),
        def(
            "bash",
            "Run a shell command with /bin/sh -c in the project. Returns the output and the exit code.",
            json!({"command": texte("The command")}),
            &["command"],
        ),
        def(
            "glob",
            "List project files matching a glob pattern such as src/**/*.rs. Git-ignored files are left out.",
            json!({"pattern": texte("Glob pattern")}),
            &["pattern"],
        ),
        def(
            "grep",
            "Search the project files for a text or a regular expression, line by line. Returns one line per match: path:line:column: text. Git-ignored and binary files are left out. At most 500 matching lines are returned.",
            json!({"pattern": texte("Text to find, as is (or a regular expression if regex is true)"), "regex": json!({"type": "boolean", "description": "true: pattern is a regular expression (Rust syntax; no backreferences or look-around); default false"}), "case_sensitive": json!({"type": "boolean", "description": "true: respect the case (default false)"}), "glob": texte("Only search paths matching this glob, relative to the project, such as src/**/*.rs")}),
            &["pattern"],
        ),
        def(
            "websearch",
            "Search the web. Returns up to 10 results with title, URL and excerpt.",
            json!({"query": texte("Search query")}),
            &["query"],
        ),
        def(
            "webfetch",
            "Fetch an http(s) page and return its text without HTML tags.",
            json!({"url": texte("Page address")}),
            &["url"],
        ),
        def(
            "lsp_definition",
            "Find where the symbol at a position (or with a name) is defined, with the language server of the file (started if needed). Returns one location per line: path:line:column: text of the line. Paths are relative to the project, absolute outside it (the standard library, for example).",
            lsp_proprietes(),
            &["path"],
        ),
        def(
            "lsp_implementation",
            "Find the implementations of the trait, interface or method at a position (or with a name), with the language server of the file (started if needed). Returns one location per line: path:line:column: text of the line.",
            lsp_proprietes(),
            &["path"],
        ),
        def(
            "lsp_references",
            "Find all the references to the symbol at a position (or with a name), declaration included, with the language server of the file (started if needed). Returns one location per line, sorted by path then position: path:line:column: text of the line. At most 500 lines are returned.",
            lsp_proprietes(),
            &["path"],
        ),
        def(
            "lsp_symbols",
            "List the symbols of a file (path), one per line as name (kind) line:column, nested symbols indented by two spaces; or, with query and no path, search the symbols of the project with the language servers of its files (started if needed): name (kind) path:line:column, at most 500.",
            json!({
                "path": texte("File path, relative to the project; lists the symbols of this file"),
                "query": texte("Name or part of a name to search in the whole project, when no path is given"),
            }),
            &[],
        ),
        def(
            "lsp_diagnostics",
            "List the errors and warnings published by the language servers, as path:line:column: error|warning: message (source), sorted by path then position. With path: this file; without: the whole project (a server that analyses only the open files gives only those).",
            json!({"path": texte("File path, relative to the project; omit for the whole project")}),
            &[],
        ),
        def(
            "lsp_hover",
            "Give the type and the documentation of the symbol at a position (or with a name), as the language server of the file (started if needed) writes them, in markdown.",
            lsp_proprietes(),
            &["path"],
        ),
        def(
            "lsp_rename",
            "Rename the symbol at a position (or with a name) everywhere in the project, with the language server of the file (started if needed). The changes are written to the disk, with no preview. Returns the files and lines modified.",
            {
                let mut p = lsp_proprietes();
                p["new_name"] = texte("New name of the symbol");
                p
            },
            &["path", "new_name"],
        ),
        def(
            "lsp_format",
            "Format a file, or some of its lines, with the language server of the file (started if needed). The file is written to the disk. Returns the lines modified.",
            json!({
                "path": texte("File path, relative to the project"),
                "start_line": json!({"type": "integer", "minimum": 1, "description": "First line to format, starting at 1; with end_line"}),
                "end_line": json!({"type": "integer", "minimum": 1, "description": "Last line to format, whole lines; omit both to format the whole file"}),
            }),
            &["path"],
        ),
        def(
            "lsp_code_actions",
            "List the code actions and quick fixes at a position (or with a name), or over a range with end_line and end_column, as the language server of the file (started if needed) offers them: `1. Import foo (quickfix, preferred)`, one per line, preferred first. With apply (the number of an action in this list), apply that action: its changes are written to the disk. Returns the list, or the files and lines modified.",
            {
                let mut p = lsp_proprietes();
                p["end_line"] = json!({"type": "integer", "minimum": 1, "description": "Line of the end of the range, starting at 1; with end_column"});
                p["end_column"] = json!({"type": "integer", "minimum": 1, "description": "Column of the end of the range, in characters, starting at 1; with end_line"});
                p["apply"] = json!({"type": "integer", "minimum": 1, "description": "Number of the action to apply, as listed without apply"});
                p
            },
            &["path"],
        ),
        def(
            "list_agents",
            "List the custom agents of the project (folder, name, avatar, color, profile, paths of the persona and instructions files), the available colors and the model profiles (id, name, model, default). Read those files with read.",
            json!({}),
            &[],
        ),
        def(
            "list_agent_templates",
            "List the agent templates built into Yaide (id, name, category, description, avatar, color), without their texts. Pass an id as template to save_agent to create an agent from it.",
            json!({}),
            &[],
        ),
        def(
            "save_agent",
            "Create a custom agent (without folder; name is required unless template is given) or modify the agent of folder (an omitted argument keeps its value). With template (creation only, an id given by list_agent_templates), the agent takes the name, avatar, color, persona and instructions of the template, and each other argument given replaces them. persona and instructions replace the whole persona and instructions files. Custom agents are permanent: they are saved in the project and listed in the Agents panel. Use this tool only when the user explicitly asks to create or modify a custom agent, never to run a subagent or a task: use subagent for that.",
            json!({
                "folder": texte("Folder of the agent to modify, as given by list_agents; omit to create"),
                "template": texte("Id of an agent template, given by list_agent_templates; creation only, not with folder"),
                "name": texte("Agent name, unique whatever the case"),
                "avatar": texte("At most two characters, an emoji counts for one"),
                "color": texte("One of the colors given by list_agents; violet by default"),
                "profile": texte("Id of a model profile; empty for the default profile"),
                "persona": texte("Whole text of the persona file"),
                "instructions": texte("Whole text of the instructions file"),
            }),
            &[],
        ),
        def(
            "subagent",
            "Run a temporary subagent. Use it when the user asks to launch, invoke or delegate work to subagents. It starts with an empty context, works alone on the prompt with the same tools as you (except subagent) and returns its final answer. Everything it needs must be in the prompt. Nothing is saved: a subagent is not a custom agent.",
            json!({"prompt": texte("The task for the subagent, with all the context it needs")}),
            &["prompt"],
        ),
        def(
            "run_workflow",
            "Start a published workflow of the project whose trigger is \"Appel par un agent\". It returns at once, without waiting for the end of the workflow and without its outputs. Fails if the workflow is already running.",
            json!({"name": texte("Workflow name, whatever the case"), "input": texte("Text given to the workflow as its input; empty by default")}),
            &["name"],
        ),
        def(
            "delete_workflow",
            "Delete a draft workflow of the project, for good (no trash). Only when the user asks for it. Fails if the workflow is published: the user must unpublish it first.",
            json!({"name": texte("Workflow name, whatever the case")}),
            &["name"],
        ),
    ];
    outils.extend(outils_config::definitions());
    outils
}

/// Les outils intégrés d'un tour : ceux de l'agent, puis ceux de la base de connaissance
/// s'il y a une collection. Source unique du tour d'une conversation et du serveur MCP (REQ-189).
pub fn integres(projet: &Path) -> Vec<DefOutil> {
    let mut outils = definitions();
    outils.extend(definition_connaissance(projet));
    outils
}

/// Les outils `knowledge_list` et `knowledge_search` (REQ-107), relus à chaque tour : offerts
/// seulement si la configuration de la base se lit et qu'elle a au moins une collection.
pub fn definition_connaissance(projet: &Path) -> Vec<DefOutil> {
    let base = connaissance::Base::new(projet);
    if !matches!(base.lire_config(), Ok(Some(_))) {
        return Vec::new();
    }
    let Ok(liste) = base.liste() else {
        return Vec::new();
    };
    if liste.is_empty() {
        return Vec::new();
    }
    let noms: Vec<String> = liste.into_iter().map(|c| c.nom).collect();
    vec![
        def(
            "knowledge_list",
            "List the collections of the knowledge base of the project, one per line, with their number of files and passages.",
            json!({}),
            &[],
        ),
        def(
            "knowledge_search",
            &format!(
                "Search the knowledge base of the project, built from files added by the user. Returns the closest passages, closest first, each with its file and lines, collection, score and text; each collection sets how many passages it returns and their minimum score. Collections: {}.",
                noms.join(", ")
            ),
            json!({
                "query": json!({"type": "string", "description": "The question or the words to look for"}),
                "collections": json!({"type": "array", "items": {"type": "string"}, "description": "Collections to search; omit to search all of them"}),
            }),
            &["query"],
        ),
    ]
}

/// Les noms `#<nom>` des textes qui désignent une collection existante : nom enregistré,
/// sans doublon, par ordre alphabétique (REQ-108).
pub fn collections_nommees<'a>(
    projet: &Path,
    textes: impl Iterator<Item = &'a str>,
) -> Vec<String> {
    let base = connaissance::Base::new(projet);
    let mut noms: Vec<String> = Vec::new();
    for texte in textes {
        for mot in texte.split_whitespace() {
            if let Some(n) = mot.strip_prefix('#') {
                if let Ok(Some(exact)) = base.trouver(n) {
                    if !noms.contains(&exact) {
                        noms.push(exact);
                    }
                }
            }
        }
    }
    noms.sort();
    noms
}

/// L'argument qui résume un appel, pour l'affichage : chemin, commande, motif, requête ou adresse.
pub fn argument_principal(nom: &str, arguments: &Value) -> String {
    if nom.starts_with("mcp__") {
        // Les arguments en JSON compact, rien pour `{}`.
        return match arguments {
            Value::Null => String::new(),
            Value::Object(o) if o.is_empty() => String::new(),
            v => v.to_string(),
        };
    }
    let cle = match nom {
        "read" | "write" | "edit" | "whiteboard_read" | "whiteboard_write"
        | "whiteboard_layout" | "kanban_read" | "kanban_write" | "spreadsheet_read"
        | "spreadsheet_write" | "markdown_export" | "chart_write" | "chart_read"
        | "chart_refresh" | "lsp_definition" | "lsp_implementation" | "lsp_references"
        | "lsp_hover" | "lsp_rename" | "lsp_format" | "lsp_code_actions" => "path",
        "lsp_symbols" | "lsp_diagnostics" => {
            let c = if arguments["path"].as_str().is_some_and(|p| !p.is_empty()) {
                "path"
            } else {
                "query"
            };
            return arguments[c].as_str().unwrap_or("").to_string();
        }
        "bash" => "command",
        "glob" | "grep" => "pattern",
        "websearch" => "query",
        "webfetch" => "url",
        "subagent" => "prompt",
        "run_workflow" | "delete_workflow" => "name",
        "knowledge_search" => "query",
        "knowledge_list" => return String::new(),
        "save_agent" => {
            return ["name", "folder", "template"]
                .into_iter()
                .find_map(|c| arguments[c].as_str())
                .unwrap_or("")
                .to_string();
        }
        "list_agent_templates" => return String::new(),
        _ => return outils_config::argument_principal(nom, arguments).unwrap_or_default(),
    };
    arguments[cle].as_str().unwrap_or("").to_string()
}

pub(crate) fn requis<'a>(arguments: &'a Value, cle: &str) -> Result<&'a str, String> {
    arguments[cle]
        .as_str()
        .ok_or_else(|| format!("Missing or invalid argument: {cle}."))
}

fn chemin_jdiag(arguments: &Value) -> Result<&str, String> {
    let chemin = requis(arguments, "path")?;
    if !fichiers::est_whiteboard(chemin) {
        return Err("The path must end with .jdiag.".into());
    }
    Ok(chemin)
}

fn chemin_jkbn(arguments: &Value) -> Result<&str, String> {
    let chemin = requis(arguments, "path")?;
    if !chemin.to_lowercase().ends_with(".jkbn") {
        return Err("The path must end with .jkbn.".into());
    }
    Ok(chemin)
}

fn entier(arguments: &Value, cle: &str) -> Result<Option<usize>, String> {
    match &arguments[cle] {
        Value::Null => Ok(None),
        v => v
            .as_u64()
            .map(|n| Some(n as usize))
            .ok_or_else(|| format!("Invalid argument: {cle}.")),
    }
}

pub async fn executer(nom: &str, arguments: &Value, ctx: &Contexte) -> Resultat {
    match lancer(nom, arguments, ctx).await {
        Ok(r) => r,
        Err(m) => echec(m),
    }
}

async fn lancer(nom: &str, a: &Value, ctx: &Contexte) -> Result<Resultat, String> {
    let projet = ctx.projet.as_path();
    match nom {
        "read" => lire(
            projet,
            requis(a, "path")?,
            entier(a, "offset")?,
            entier(a, "limit")?,
        )
        .map(ok),
        "delete_workflow" => crate::workflows::Workflows::new(
            projet.join(".yaide"),
            ctx.reglages.dossier().to_path_buf(),
        )
        .supprimer_par_nom(requis(a, "name")?)
        .map(ok),
        "write" => {
            let (chemin, contenu) = (requis(a, "path")?, requis(a, "content")?);
            refuser_git(projet, chemin)?;
            if fichiers::resoudre(projet, chemin).map_err(phrase)?.is_dir() {
                return Err("The path is a directory.".into());
            }
            fichiers::ecrire(projet, chemin, None, contenu.as_bytes()).map_err(phrase)?;
            Ok(ok(format!("Wrote {} bytes to {chemin}.", contenu.len())))
        }
        "edit" => remplacer(
            projet,
            requis(a, "path")?,
            requis(a, "old")?,
            requis(a, "new")?,
        )
        .map(ok),
        "whiteboard_read" => {
            let chemin = chemin_jdiag(a)?;
            let (texte, _) = fichiers::lire_whiteboard(projet, chemin).map_err(phrase)?;
            if a["model_only"].as_bool() == Some(true) {
                return Ok(ok(jdiag::modele_seul(&texte)?
                    .unwrap_or_else(|| format!("{chemin} has no model."))));
            }
            jdiag::relire_sans_images(&texte).map(ok)
        }
        "whiteboard_write" => {
            let chemin = chemin_jdiag(a)?;
            if a["whiteboard"].is_null() {
                return Err("Missing or invalid argument: whiteboard.".into());
            }
            let mut whiteboard = a["whiteboard"].clone();
            // Un chemin refusé ne se lit pas ; son refus vient plus bas.
            let ancien = fichiers::lire_whiteboard(projet, chemin)
                .ok()
                .map(|(t, _)| t);
            jdiag::reprendre_images(&mut whiteboard, ancien.as_deref());
            let (texte, [b, l, f]) = jdiag::en_texte(&whiteboard)?;
            if a["whiteboard"]["model"]
                .as_str()
                .is_none_or(|m| m.trim().is_empty())
            {
                return Err(
                    "model: missing or empty; give a short text model of the diagram.".into(),
                );
            }
            if fichiers::resoudre(projet, chemin).map_err(phrase)?.is_dir() {
                return Err("The path is a directory.".into());
            }
            fichiers::ecrire(projet, chemin, None, texte.as_bytes()).map_err(phrase)?;
            let avertissements = serde_json::from_str::<Value>(&texte)
                .map(|w| jdiag_controle::bloc(&w))
                .unwrap_or_default();
            Ok(ok(format!(
                "Wrote {chemin}: {b} boxes, {l} links, {f} free arrows.{avertissements}"
            )))
        }
        "whiteboard_layout" => {
            let chemin = chemin_jdiag(a)?;
            let mode = a["mode"].as_str().map(str::to_string);
            if !matches!(mode.as_deref(), Some("route_links" | "arrange_boxes")) {
                return Err("mode must be route_links or arrange_boxes.".into());
            }
            let selection: Option<std::collections::HashSet<String>> = match &a["selection"] {
                Value::Null => None,
                Value::Array(l) => Some(
                    l.iter()
                        .map(|e| e.as_str().map(str::to_string))
                        .collect::<Option<_>>()
                        .ok_or(SELECTION_INVALIDE)?,
                )
                .filter(|s: &std::collections::HashSet<String>| !s.is_empty()),
                _ => return Err(SELECTION_INVALIDE.into()),
            };
            let (texte, _) = fichiers::lire_whiteboard(projet, chemin).map_err(phrase)?;
            if let (Some(sel), Ok(w)) = (&selection, serde_json::from_str::<Value>(&texte)) {
                let connu = ["boxes", "links"].iter().any(|k| {
                    w[k].as_array().is_some_and(|l| {
                        l.iter()
                            .any(|o| o["id"].as_str().is_some_and(|i| sel.contains(i)))
                    })
                });
                if !connu {
                    return Err(format!(
                        "No box or link of the selection is in {chemin}; nothing was written."
                    ));
                }
            }
            let (ecrit, bilan) = tokio::task::spawn_blocking(move || {
                let sel = selection.as_ref();
                if mode.as_deref() == Some("arrange_boxes") {
                    jdiag_couches::reorganiser_texte_selection(&texte, sel)
                        .map(|(t, b, l)| (t, format!("Arranged {b} boxes and routed {l} links")))
                } else {
                    jdiag_routage::router_texte_selection(&texte, sel)
                        .map(|(t, l)| (t, format!("Routed {l} links")))
                }
            })
            .await
            .map_err(|e| e.to_string())??;
            fichiers::ecrire(projet, chemin, None, ecrit.as_bytes()).map_err(phrase)?;
            let avertissements = serde_json::from_str::<Value>(&ecrit)
                .map(|w| jdiag_controle::bloc(&w))
                .unwrap_or_default();
            Ok(ok(format!("{bilan} in {chemin}.{avertissements}")))
        }
        "kanban_read" => {
            let chemin = chemin_jkbn(a)?;
            let (texte, _) = fichiers::lire(projet, chemin).map_err(phrase)?;
            jkbn::relire_texte(&texte).map(|k| ok(jkbn::en_texte(&k)))
        }
        "kanban_write" => {
            let chemin = chemin_jkbn(a)?;
            if a["kanban"].is_null() {
                return Err("Missing or invalid argument: kanban.".into());
            }
            let mut k = jkbn::relire(&a["kanban"])?;
            jkbn::numeroter(&mut k);
            if fichiers::resoudre(projet, chemin).map_err(phrase)?.is_dir() {
                return Err("The path is a directory.".into());
            }
            fichiers::ecrire(projet, chemin, None, jkbn::en_texte(&k).as_bytes())
                .map_err(phrase)?;
            Ok(ok(format!(
                "Wrote {chemin}: {} columns, {} lanes, {} cards.",
                k.columns.len(),
                k.lanes.len(),
                k.cards.len()
            )))
        }
        "spreadsheet_read" => {
            let (projet, a) = (projet.to_path_buf(), a.clone());
            tokio::task::spawn_blocking(move || classeur::lire(&projet, &a))
                .await
                .map_err(|e| e.to_string())?
                .map(ok)
        }
        "spreadsheet_write" => {
            let (projet, a) = (projet.to_path_buf(), a.clone());
            tokio::task::spawn_blocking(move || classeur::ecrire(&projet, &a))
                .await
                .map_err(|e| e.to_string())?
                .map(ok)
        }
        "markdown_export" => export::exporter(projet, a).await.map(ok),
        "chart_write" | "chart_read" | "chart_refresh" => {
            let (projet, a, nom) = (projet.to_path_buf(), a.clone(), nom.to_string());
            tokio::task::spawn_blocking(move || match nom.as_str() {
                "chart_write" => graphique::ecrire(&projet, &a),
                "chart_read" => graphique::lire(&projet, &a),
                _ => graphique::rafraichir(&projet, &a),
            })
            .await
            .map_err(|e| e.to_string())?
            .map(ok)
        }
        "bash" => Ok(bash(projet, requis(a, "command")?, ctx.limites.bash).await),
        "glob" => glob(projet, requis(a, "pattern")?).await.map(ok),
        "grep" => grep(projet, requis(a, "pattern")?, a).await.map(ok),
        "websearch" => web::chercher(
            &ctx.client,
            &ctx.limites.recherche,
            requis(a, "query")?,
            ctx.limites.web,
        )
        .await
        .map(ok),
        "webfetch" => web::recuperer(&ctx.client, requis(a, "url")?, ctx.limites.web)
            .await
            .map(ok),
        "lsp_definition" | "lsp_implementation" | "lsp_references" | "lsp_hover" => {
            lsp_position(nom, a, ctx).await.map(ok)
        }
        "lsp_rename" => lsp_rename(a, ctx).await.map(ok),
        "lsp_format" => lsp_format(a, ctx).await.map(ok),
        "lsp_code_actions" => lsp_code_actions(a, ctx).await.map(ok),
        "lsp_symbols" => lsp_symbols(a, ctx).await.map(ok),
        "lsp_diagnostics" => lsp_diagnostics(a, ctx).await.map(ok),
        "knowledge_list" => connaissance_lister(ctx).map(ok),
        "knowledge_search" => connaissance_chercher(requis(a, "query")?, &a["collections"], ctx)
            .await
            .map(ok),
        "list_agents" => Ok(ok(lister_agents(ctx))),
        "list_agent_templates" => Ok(ok(lister_templates())),
        "save_agent" => sauver_agent(a, ctx).map(ok),
        _ => match outils_config::lancer(nom, a, ctx) {
            Some(r) => r.map(ok),
            None => Err(format!("Unknown tool: {nom}.")),
        },
    }
}

/// Les outils `lsp_definition`, `lsp_implementation` et `lsp_hover` (REQ-237) : une requête au
/// serveur de langage du fichier, à la position désignée.
async fn lsp_position(nom: &str, a: &Value, ctx: &Contexte) -> Result<String, String> {
    let (methode, aucun) = match nom {
        "lsp_definition" => ("textDocument/definition", "No definition found."),
        "lsp_implementation" => ("textDocument/implementation", "No implementation found."),
        "lsp_references" => ("textDocument/references", "No references found."),
        _ => ("textDocument/hover", "No hover information."),
    };
    let chemin = requis(a, "path")?;
    let mut c =
        client::Client::ouvrir(&ctx.lsp, &ctx.projet, ctx.reglages.dossier(), chemin).await?;
    let doc = c.document()?;
    let reponse = async {
        let position = c.position(&doc, a).await?;
        let mut params = json!({"textDocument": {"uri": doc.uri}, "position": position});
        if nom == "lsp_references" {
            params["context"] = json!({"includeDeclaration": true});
        }
        c.demander(methode, params).await
    }
    .await;
    c.fermer(&doc);
    let reponse = reponse?;
    if nom == "lsp_hover" {
        return Ok(client::survol(&reponse));
    }
    let lignes = c.emplacements(&reponse, nom == "lsp_references");
    Ok(if lignes.is_empty() {
        aucun.to_string()
    } else {
        plafonner(lignes)
    })
}

/// L'outil `lsp_rename` (REQ-238) : `textDocument/rename`, la réponse écrite sur le disque.
async fn lsp_rename(a: &Value, ctx: &Contexte) -> Result<String, String> {
    let chemin = requis(a, "path")?;
    let nouveau = requis(a, "new_name")?;
    let mut c =
        client::Client::ouvrir(&ctx.lsp, &ctx.projet, ctx.reglages.dossier(), chemin).await?;
    let doc = c.document()?;
    let reponse = async {
        let position = c.position(&doc, a).await?;
        c.demander(
            "textDocument/rename",
            json!({"textDocument": {"uri": doc.uri}, "position": position, "newName": nouveau}),
        )
        .await
    }
    .await;
    c.fermer(&doc);
    c.appliquer(&reponse?)
}

/// L'outil `lsp_code_actions` (REQ-238) : la liste des actions de la place, ou l'application de
/// l'une d'elles (`apply`, son numéro dans la liste redemandée).
async fn lsp_code_actions(a: &Value, ctx: &Contexte) -> Result<String, String> {
    let chemin = requis(a, "path")?;
    let appliquer = match entier(a, "apply")? {
        Some(0) => return Err("Invalid argument: apply.".into()),
        v => v,
    };
    let (fin_ligne, fin_colonne) = (entier(a, "end_line")?, entier(a, "end_column")?);
    if fin_ligne.is_some() != fin_colonne.is_some() {
        return Err("Give end_line and end_column together.".into());
    }
    let mut c =
        client::Client::ouvrir(&ctx.lsp, &ctx.projet, ctx.reglages.dossier(), chemin).await?;
    let doc = c.document()?;
    let resultat = async {
        let debut = c.position(&doc, a).await?;
        let fin = match (fin_ligne, fin_colonne) {
            (Some(l), Some(k)) => {
                let (ligne, car) = client::vers_lsp(&doc.texte, l, k)?;
                json!({"line": ligne, "character": car})
            }
            _ => debut.clone(),
        };
        let actions = c.actions(&doc, &debut, &fin).await?;
        let Some(numero) = appliquer else {
            return Ok(client::lister_actions(&actions));
        };
        match actions.get(numero - 1) {
            Some(action) => c.appliquer_action(action).await,
            None => Err(format!(
                "No code action {numero} here.\n{}",
                client::lister_actions(&actions)
            )),
        }
    }
    .await;
    c.fermer(&doc);
    resultat
}

/// L'outil `lsp_format` (REQ-238) : le document ou des lignes entières, les modifications écrites.
async fn lsp_format(a: &Value, ctx: &Contexte) -> Result<String, String> {
    let chemin = requis(a, "path")?;
    let ligne = |c: &str| match entier(a, c)? {
        Some(0) => Err(format!("Invalid argument: {c}.")),
        v => Ok(v),
    };
    let (debut, fin) = (ligne("start_line")?, ligne("end_line")?);
    let mut c =
        client::Client::ouvrir(&ctx.lsp, &ctx.projet, ctx.reglages.dossier(), chemin).await?;
    let doc = c.document()?;
    let options = json!({"tabSize": 2, "insertSpaces": true});
    let reponse = async {
        let mut params = json!({"textDocument": {"uri": doc.uri}, "options": options});
        let methode = if debut.is_some() || fin.is_some() {
            let debut = debut.unwrap_or(1);
            let fin = fin.unwrap_or_else(|| client::lignes_du_texte(&doc.texte).count());
            if debut > fin {
                return Err("start_line is after end_line.".to_string());
            }
            let longueur = client::lignes_du_texte(&doc.texte)
                .nth(fin - 1)
                .ok_or(format!("Line {fin} is outside the file."))?
                .encode_utf16()
                .count();
            params["range"] = json!({
                "start": {"line": debut - 1, "character": 0},
                "end": {"line": fin - 1, "character": longueur},
            });
            "textDocument/rangeFormatting"
        } else {
            "textDocument/formatting"
        };
        c.demander(methode, params).await
    }
    .await;
    c.fermer(&doc);
    c.appliquer(&json!({"changes": {doc.uri.clone(): reponse?}}))
}

/// Les lignes, `recherche::MAX_RESULTATS` au plus, puis la mention de `grep` s'il y en avait plus.
fn plafonner(mut lignes: Vec<String>) -> String {
    if lignes.len() > recherche::MAX_RESULTATS {
        lignes.truncate(recherche::MAX_RESULTATS);
        lignes.push(mention_plafond());
    }
    lignes.join("\n")
}

fn mention_plafond() -> String {
    format!(
        "Only the first {} matching lines are shown. Narrow the search.",
        recherche::MAX_RESULTATS
    )
}

/// L'outil `lsp_symbols` (REQ-237) : les symboles d'un fichier en arbre, ou la recherche du projet.
async fn lsp_symbols(a: &Value, ctx: &Contexte) -> Result<String, String> {
    let lignes = if let Some(chemin) = a["path"].as_str().filter(|p| !p.is_empty()) {
        let mut c =
            client::Client::ouvrir(&ctx.lsp, &ctx.projet, ctx.reglages.dossier(), chemin).await?;
        let doc = c.document()?;
        let reponse = c
            .demander(
                "textDocument/documentSymbol",
                json!({"textDocument": {"uri": doc.uri}}),
            )
            .await;
        c.fermer(&doc);
        client::arbre(&reponse?, &doc.texte)
    } else {
        let requete = a["query"]
            .as_str()
            .filter(|q| !q.is_empty())
            .ok_or("Give path, or query.")?;
        client::symboles_projet(&ctx.lsp, &ctx.projet, ctx.reglages.dossier(), requete).await?
    };
    Ok(if lignes.is_empty() {
        "No symbols found.".to_string()
    } else {
        plafonner(lignes)
    })
}

/// L'outil `lsp_diagnostics` (REQ-237) : les erreurs et avertissements d'un fichier ou du projet.
async fn lsp_diagnostics(a: &Value, ctx: &Contexte) -> Result<String, String> {
    let Some(chemin) = a["path"].as_str().filter(|p| !p.is_empty()) else {
        return client::diagnostics_projet(&ctx.lsp, &ctx.projet, ctx.reglages.dossier()).await;
    };
    let mut c =
        client::Client::ouvrir(&ctx.lsp, &ctx.projet, ctx.reglages.dossier(), chemin).await?;
    let doc = c.document()?;
    // Un onglet ouvert : ses derniers diagnostics, tout de suite ; sinon on attend le serveur.
    if doc.ouvert_par_outil() {
        c.attendre_diagnostics(Some(&doc.uri), 1, 10).await;
    }
    let lieux = c.diagnostics(Some(&doc.uri));
    c.fermer(&doc);
    Ok(client::rendre_diagnostics(lieux, Vec::new()))
}

/// Outil `knowledge_list` : une ligne par collection, sans requête au provider de la base.
fn connaissance_lister(ctx: &Contexte) -> Result<String, String> {
    let base = connaissance::Base::new(&ctx.projet);
    base.lire_config()?
        .ok_or("The knowledge base is not configured.")?;
    let mut liste = base.liste()?;
    liste.sort_by_key(|c| c.nom.to_lowercase());
    if liste.is_empty() {
        return Ok("No collection.".into());
    }
    let lignes: Vec<String> = liste
        .iter()
        .map(|c| {
            format!(
                "{}: {} file{}, {} passage{}",
                c.nom,
                c.fichiers,
                if c.fichiers == 1 { "" } else { "s" },
                c.passages,
                if c.passages == 1 { "" } else { "s" }
            )
        })
        .collect();
    Ok(lignes.join("\n"))
}

/// Outil `knowledge_search` : la recherche de REQ-106, rendue en texte.
async fn connaissance_chercher(
    question: &str,
    collection: &Value,
    ctx: &Contexte,
) -> Result<String, String> {
    let base = connaissance::Base::new(&ctx.projet);
    let config = base
        .lire_config()?
        .ok_or("The knowledge base is not configured.")?;
    let provider = reglages::provider(&config.provider)
        .ok_or("The provider of the knowledge base is unknown.")?;
    let cle = ctx.reglages.cle(&config.provider);
    connaissance::verifier_cle(provider, cle.as_deref())?;
    let adresse = ctx
        .reglages
        .adresse(&config.provider)
        .unwrap_or_else(|| provider.adresse_par_defaut().to_string());
    let choisies: Vec<String> = match collection {
        Value::Null => Vec::new(),
        Value::Array(l) => {
            let mut v = Vec::new();
            for n in l {
                let n = n
                    .as_str()
                    .ok_or("Missing or invalid argument: collections.")?;
                match base.trouver(n)? {
                    Some(n) => v.push(n),
                    None => {
                        let noms: Vec<String> = base.liste()?.into_iter().map(|c| c.nom).collect();
                        return Err(format!(
                            "Unknown collection: {n}. Available: {}.",
                            noms.join(", ")
                        ));
                    }
                }
            }
            v
        }
        _ => return Err("Missing or invalid argument: collections.".into()),
    };
    let acces = connaissance::Acces {
        client: &ctx.client,
        provider,
        adresse: &adresse,
        cle: cle.as_deref(),
        modele: &config.modele,
    };
    let trouves = base
        .chercher(&acces, question, &choisies)
        .await
        .map_err(|e| format!("{} {}", e.cause, e.detail).trim().to_string())?;
    if trouves.is_empty() {
        return Ok("No passage found.".into());
    }
    let blocs: Vec<String> = trouves
        .iter()
        .map(|t| {
            format!(
                "{}:{}-{} ({}, score {:.2})\n{}",
                t.chemin, t.debut, t.fin, t.collection, t.score, t.texte
            )
        })
        .collect();
    Ok(blocs.join("\n\n"))
}

fn chemin_md(dossier: &str, md: &str) -> String {
    format!(".yaide/agents/{dossier}/{md}")
}

fn lister_agents(ctx: &Contexte) -> String {
    let liste = ctx.agents.lister();
    let agents: Vec<Value> = liste
        .agents
        .iter()
        .map(|a| {
            json!({
                "folder": a.dossier, "name": a.nom, "avatar": a.avatar, "color": a.couleur,
                "profile": a.profil.clone().unwrap_or_default(),
                "persona": chemin_md(&a.dossier, "PERSONA.md"),
                "instructions": chemin_md(&a.dossier, "AGENTS.md"),
            })
        })
        .collect();
    let profils: Vec<Value> = ctx.reglages.vue()["profils"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| {
            json!({
                "id": p["id"], "name": p["nom"], "model": p["modele"],
                "default": p["defaut"].as_bool().unwrap_or(false),
            })
        })
        .collect();
    json!({"agents": agents, "unreadable": liste.erreurs, "colors": COULEURS, "profiles": profils})
        .to_string()
}

/// Les templates d'agents embarqués (REQ-254), sans leurs textes.
fn lister_templates() -> String {
    let liste: Vec<Value> = templates::TEMPLATES
        .iter()
        .map(|t| {
            json!({
                "id": t.id, "name": t.nom, "category": t.categorie,
                "description": t.description, "avatar": t.avatar, "color": t.couleur,
            })
        })
        .collect();
    json!({"templates": liste}).to_string()
}

/// Nombre de graphèmes d'un avatar, sans dépendance : voir DEC-067.
fn graphemes(texte: &str) -> usize {
    let mut n = 0;
    let mut apres_zwj = false;
    let mut indicateur_seul = false;
    for c in texte.chars() {
        let u = c as u32;
        let colle = matches!(u, 0x200D | 0xFE0E | 0xFE0F | 0x1F3FB..=0x1F3FF)
            || matches!(u, 0x300..=0x36F | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0xFE20..=0xFE2F);
        if colle {
            apres_zwj = u == 0x200D;
            continue;
        }
        if apres_zwj {
            apres_zwj = false;
            continue;
        }
        if (0x1F1E6..=0x1F1FF).contains(&u) {
            if indicateur_seul {
                indicateur_seul = false;
                continue;
            }
            indicateur_seul = true;
        } else {
            indicateur_seul = false;
        }
        n += 1;
    }
    n
}

fn facultatif<'a>(a: &'a Value, cle: &str) -> Result<Option<&'a str>, String> {
    match &a[cle] {
        Value::Null => Ok(None),
        Value::String(s) => Ok(Some(s)),
        _ => Err(format!("Invalid argument: {cle}.")),
    }
}

fn sauver_agent(a: &Value, ctx: &Contexte) -> Result<String, String> {
    let dossier = facultatif(a, "folder")?;
    let (nom, avatar, couleur, profil) = (
        facultatif(a, "name")?,
        facultatif(a, "avatar")?,
        facultatif(a, "color")?,
        facultatif(a, "profile")?,
    );
    let (persona, instructions) = (facultatif(a, "persona")?, facultatif(a, "instructions")?);
    let template = match facultatif(a, "template")? {
        None => None,
        Some(_) if dossier.is_some() => {
            return Err("template is only valid to create an agent, not with folder.".into());
        }
        Some(id) => Some(templates::trouver(id).ok_or_else(|| {
            let ids: Vec<&str> = templates::TEMPLATES.iter().map(|t| t.id).collect();
            format!("Unknown template; allowed templates: {}.", ids.join(", "))
        })?),
    };
    let existant = match dossier {
        None => None,
        Some(d) => Some(
            ctx.agents
                .lire(d)
                .ok_or_else(|| format!("Unknown agent folder: {d}."))?,
        ),
    };
    if existant.is_none() && template.is_none() && nom.is_none_or(|n| n.trim().is_empty()) {
        return Err("The name is required to create an agent.".into());
    }
    if avatar.is_some_and(|v| graphemes(v.trim()) > 2) {
        return Err("The avatar must be at most two characters.".into());
    }
    if couleur.is_some_and(|c| !COULEURS.contains(&c)) {
        return Err(format!(
            "Unknown color; allowed colors: {}.",
            COULEURS.join(", ")
        ));
    }
    let ids = ctx.reglages.ids_profils();
    if profil.is_some_and(|p| !p.is_empty() && !ids.iter().any(|i| i == p)) {
        return Err(format!(
            "Unknown profile; allowed profile ids: {}.",
            if ids.is_empty() {
                "none (use an empty string)".to_string()
            } else {
                ids.join(", ")
            }
        ));
    }
    let (e_nom, e_avatar, e_couleur, e_profil) = match &existant {
        Some(e) => (
            Some(e.nom.clone()),
            Some(e.avatar.clone()),
            Some(e.couleur.clone()),
            e.profil.clone(),
        ),
        None => (
            template.map(|t| t.nom.to_string()),
            template.map(|t| t.avatar.to_string()),
            template.map(|t| t.couleur.to_string()),
            None,
        ),
    };
    let mut saisie = json!({
        "nom": nom.map(String::from).or(e_nom).unwrap_or_default(),
        "avatar": avatar.map(String::from).or(e_avatar).unwrap_or_default(),
        "couleur": couleur.map(String::from).or(e_couleur).unwrap_or("violet".into()),
        "profil": profil.map(String::from).or(e_profil).unwrap_or_default(),
    });
    if let Some(t) = template {
        saisie["template"] = t.id.into();
    }
    if let Some(e) = &existant {
        saisie["dossier"] = e.dossier.clone().into();
        saisie["declencheurs"] = serde_json::to_value(&e.declencheurs).unwrap_or_default();
    }
    let agent = ctx
        .agents
        .enregistrer(&saisie, false)
        .map_err(|e| match e {
            Erreur::Champs(c) if c.contains(&"nom") => {
                "The name is empty or already used by another agent.".to_string()
            }
            Erreur::Champs(c) => format!("Invalid value for: {}.", c.join(", ")),
            Erreur::Declencheurs(..) => "Invalid triggers.".into(),
            Erreur::Inconnu => "Unknown agent folder.".into(),
            Erreur::Systeme(m) => m,
            Erreur::Droits => "Permission denied.".into(),
        })?;
    for (md, texte) in [("PERSONA.md", persona), ("AGENTS.md", instructions)] {
        if let Some(t) = texte {
            let f = ctx.projet.join(chemin_md(&agent.dossier, md));
            crate::config::ecrire_atomique(&f, t.as_bytes())?;
        }
    }
    Ok(json!({
        "folder": agent.dossier, "name": agent.nom, "avatar": agent.avatar,
        "color": agent.couleur, "profile": agent.profil.unwrap_or_default(),
    })
    .to_string())
}

pub(crate) fn phrase(e: fichiers::Erreur) -> String {
    use fichiers::Erreur::*;
    match e {
        Interdit => "The path is outside the project.".into(),
        Introuvable => "File not found.".into(),
        Binaire => "The file is binary.".into(),
        NonUtf8 => "The file is not valid UTF-8 text.".into(),
        TropGros(max) => format!("The file is larger than {} MB.", max / (1024 * 1024)),
        Droits => "Permission denied.".into(),
        Existe | Conflit(_) => "The file changed meanwhile.".into(),
        Invalide(_) => "Invalid path, or a directory.".into(),
        Autre(m) => m,
    }
}

fn lire(
    projet: &Path,
    chemin: &str,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<String, String> {
    let (texte, _) = fichiers::lire(projet, chemin).map_err(phrase)?;
    if offset.is_none() && limit.is_none() {
        return Ok(texte);
    }
    let debut = offset.unwrap_or(1).max(1) - 1;
    let lignes = texte.split_inclusive('\n').skip(debut);
    Ok(match limit {
        Some(n) => lignes.take(n).collect(),
        None => lignes.collect(),
    })
}

/// `.git` est refusé à `write` et `edit` : une configuration git peut lancer des commandes.
fn refuser_git(projet: &Path, chemin: &str) -> Result<(), String> {
    if fichiers::mene_dans_git(projet, chemin).map_err(phrase)? {
        return Err("Writing inside .git is not allowed.".into());
    }
    Ok(())
}

fn remplacer(projet: &Path, chemin: &str, ancien: &str, nouveau: &str) -> Result<String, String> {
    refuser_git(projet, chemin)?;
    let (texte, _) = fichiers::lire(projet, chemin).map_err(phrase)?;
    if ancien.is_empty() {
        return Err("The passage to replace is empty.".into());
    }
    match texte.matches(ancien).count() {
        0 => Err("The passage was not found in the file.".into()),
        1 => {
            let neuf = texte.replacen(ancien, nouveau, 1);
            fichiers::ecrire(projet, chemin, None, neuf.as_bytes()).map_err(phrase)?;
            Ok(format!("Edited {chemin}."))
        }
        n => Err(format!(
            "The passage appears {n} times in the file; give a longer, unique passage."
        )),
    }
}

async fn glob(projet: &Path, motif: &str) -> Result<String, String> {
    let m = globset::GlobBuilder::new(motif)
        .literal_separator(true)
        .build()
        .map_err(|_| "Invalid glob pattern.".to_string())?
        .compile_matcher();
    let racine = projet.to_path_buf();
    let tous = tokio::task::spawn_blocking(move || recherche::lister(&racine))
        .await
        .map_err(|e| e.to_string())?;
    let mut trouves: Vec<String> = tous.into_iter().filter(|c| m.is_match(c)).collect();
    if trouves.is_empty() {
        return Ok("No matching files.".into());
    }
    let trop = trouves.len() > CHEMINS_MAX;
    trouves.truncate(CHEMINS_MAX);
    let mut sortie = trouves.join("\n");
    if trop {
        sortie.push_str(&format!("\n[{CHEMINS_MAX} first matches]"));
    }
    Ok(sortie)
}

async fn grep(projet: &Path, motif: &str, a: &Value) -> Result<String, String> {
    if motif.is_empty() {
        return Err("Missing or invalid argument: pattern.".into());
    }
    let options = recherche::Options {
        expression: a["regex"].as_bool().unwrap_or(false),
        casse: a["case_sensitive"].as_bool().unwrap_or(false),
        glob: a["glob"].as_str().map(str::to_string),
    };
    let (racine, motif) = (projet.to_path_buf(), motif.to_string());
    let rep =
        tokio::task::spawn_blocking(move || recherche::chercher_avec(&racine, &motif, &options))
            .await
            .map_err(|e| e.to_string())??;
    if rep.resultats.is_empty() {
        return Ok("No matches.".into());
    }
    let mut lignes: Vec<String> = rep
        .resultats
        .iter()
        .map(|r| format!("{}:{}:{}: {}", r.chemin, r.ligne, r.colonne, r.texte))
        .collect();
    if rep.limite {
        lignes.push(mention_plafond());
    }
    Ok(lignes.join("\n"))
}

/// Tue tout le groupe de processus de la commande, à l'abandon comme à la fin.
struct Garde(i32);

impl Drop for Garde {
    fn drop(&mut self) {
        // SAFETY: un appel système sans pointeur ; `-pgid` vise le groupe créé pour la commande.
        unsafe {
            libc::kill(-self.0, libc::SIGKILL);
        }
    }
}

async fn bash(projet: &Path, commande: &str, limite: Duration) -> Resultat {
    let (mut lecteur, ecrivain) = match std::io::pipe() {
        Ok(p) => p,
        Err(e) => return echec(format!("Could not start the command: {e}")),
    };
    let ecrivain2 = match ecrivain.try_clone() {
        Ok(w) => w,
        Err(e) => return echec(format!("Could not start the command: {e}")),
    };
    let mut cmd = tokio::process::Command::new("/bin/sh");
    cmd.arg("-c")
        .arg(commande)
        .current_dir(projet)
        .stdin(Stdio::null())
        .stdout(Stdio::from(ecrivain))
        .stderr(Stdio::from(ecrivain2))
        .process_group(0)
        .kill_on_drop(true);
    let mut enfant = match cmd.spawn() {
        Ok(e) => e,
        Err(e) => return echec(format!("Could not start the command: {e}")),
    };
    // Les extrémités d'écriture ne doivent survivre que dans la commande.
    drop(cmd);
    let _garde = Garde(enfant.id().unwrap_or(0) as i32);

    // Lecture en continu : une sortie plus grande que le tube bloquerait la commande.
    let recu = Arc::new(Mutex::new((Vec::<u8>::new(), false)));
    let r = recu.clone();
    let lecture = std::thread::spawn(move || {
        let mut tampon = [0u8; 8192];
        while let Ok(n) = lecteur.read(&mut tampon) {
            if n == 0 {
                break;
            }
            let mut g = r.lock().unwrap();
            g.0.extend_from_slice(&tampon[..n]);
            if g.0.len() > 4 * SORTIE_MAX {
                let trop = g.0.len() - 2 * SORTIE_MAX;
                g.0.drain(..trop);
                g.1 = true;
            }
        }
    });

    let fin = tokio::time::timeout(limite, enfant.wait()).await;
    drop(_garde);
    // Le groupe est tué : la fin du tube suit. Un enfant sorti du groupe ne doit pas nous bloquer.
    for _ in 0..40 {
        if lecture.is_finished() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    let (octets, coupe) = recu.lock().unwrap().clone();
    let texte = String::from_utf8_lossy(&octets);
    let total = texte.chars().count();
    let mut sortie = if coupe || total > SORTIE_MAX {
        let debut = texte
            .char_indices()
            .nth(total.saturating_sub(SORTIE_MAX))
            .map_or(0, |(i, _)| i);
        format!(
            "[output truncated: last {SORTIE_MAX} characters]\n{}",
            &texte[debut..]
        )
    } else {
        texte.into_owned()
    };
    if !sortie.is_empty() && !sortie.ends_with('\n') {
        sortie.push('\n');
    }
    match fin {
        Err(_) => {
            sortie.push_str(&format!("Command killed after {} s.", limite.as_secs()));
            echec(sortie)
        }
        Ok(Err(e)) => echec(format!("{sortie}Could not wait for the command: {e}")),
        Ok(Ok(statut)) => {
            let code = statut.code().unwrap_or(-1);
            sortie.push_str(&format!("Exit code: {code}"));
            Resultat {
                contenu: sortie,
                echec: code != 0,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(non_snake_case)]
    use super::*;
    use std::fs;

    #[test]
    fn REQ237_AC4_plafond_de_500_lignes_et_mention_de_grep() {
        let lignes = |n: usize| {
            (1..=n)
                .map(|i| format!("a.rs:{i}:1: x"))
                .collect::<Vec<_>>()
        };
        assert_eq!(plafonner(lignes(500)).lines().count(), 500);
        let r = plafonner(lignes(501));
        let l: Vec<&str> = r.lines().collect();
        assert_eq!(l.len(), 501);
        assert_eq!(l[499], "a.rs:500:1: x");
        assert_eq!(
            l[500],
            "Only the first 500 matching lines are shown. Narrow the search."
        );
        assert_eq!(
            argument_principal("lsp_symbols", &json!({"query": "aid"})),
            "aid"
        );
        assert_eq!(
            argument_principal("lsp_diagnostics", &json!({"path": "a.rs"})),
            "a.rs"
        );
        // REQ238_AC8
        for outil in ["lsp_rename", "lsp_format", "lsp_code_actions"] {
            assert_eq!(argument_principal(outil, &json!({"path": "a.rs"})), "a.rs");
        }
    }

    #[test]
    fn REQ265_AC5_argument_principal_des_outils_de_classeur() {
        // REQ277_AC5
        for outil in [
            "spreadsheet_read",
            "spreadsheet_write",
            "markdown_export",
            "chart_write",
            "chart_read",
            "chart_refresh",
        ] {
            assert_eq!(
                argument_principal(outil, &json!({"path": "docs/calc.xlsx"})),
                "docs/calc.xlsx"
            );
        }
    }

    #[test]
    fn REQ265_AC4_la_description_de_spreadsheet_write_liste_les_valeurs_permises() {
        let d = description_spreadsheet_write();
        for mot in [
            "centerContinuous",
            "mediumdashdotdot",
            "diagonal_down",
            "strike",
        ] {
            assert!(d.contains(mot), "{mot}");
        }
    }

    #[tokio::test]
    async fn REQ265_AC5_les_outils_de_classeur_rendent_leurs_refus_comme_resultat() {
        let d = dossier("cl265");
        let c = ctx(&d);
        let ecr = |a: Value| lancer_outil(&c, "spreadsheet_write", a);
        let r =
            ecr(json!({"path": "docs/c.ods", "changes": [{"cell": "A1", "input": "=1+1"}]})).await;
        assert_eq!(r, ok("Wrote docs/c.ods: 1 change.\nFeuil1!A1 = 2".into()));
        let r = lancer_outil(&c, "spreadsheet_read", json!({"path": "docs/c.ods"})).await;
        assert!(
            !r.echec && r.contenu.contains("\"input\": \"=1+1\""),
            "{r:?}"
        );
        let r = ecr(json!({"path": "c.csv", "changes": [{"cell": "A1", "input": "1"}]})).await;
        assert_eq!(r, echec("The path must end with .xlsx or .ods."));
    }

    fn dossier(nom: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("outils-{nom}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    fn git(dossier: &Path, args: &[&str]) {
        assert!(std::process::Command::new("git")
            .args(["-c", "user.name=T", "-c", "user.email=t@example.com"])
            .args(args)
            .current_dir(dossier)
            .output()
            .unwrap()
            .status
            .success())
    }

    fn ctx(projet: &Path) -> Contexte {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let reglages = Arc::new(Reglages::new(
            projet.join(".yaide"),
            projet.parent().unwrap().join(format!(
                "cfg-{}",
                projet.file_name().unwrap().to_string_lossy()
            )),
        ));
        let agents = Arc::new(Agents::new(projet.join(".yaide"), reglages.clone()));
        Contexte {
            projet: projet.to_path_buf(),
            client: reqwest::Client::new(),
            limites: Limites::default(),
            agents: agents.clone(),
            lsp: Arc::new(GestionnaireLsp::new(Arc::default(), projet.join("cfg-lsp"))),
            reglages,
        }
    }

    async fn lancer_outil(c: &Contexte, nom: &str, a: Value) -> Resultat {
        executer(nom, &a, c).await
    }

    fn vivant(pid: i32) -> bool {
        fs::read_to_string(format!("/proc/{pid}/stat"))
            .is_ok_and(|s| s.rsplit(") ").next().is_some_and(|r| !r.starts_with('Z')))
    }

    #[test]
    fn REQ107_AC4_argument_principal_de_knowledge_list_vide() {
        assert_eq!(argument_principal("knowledge_list", &json!({})), "");
    }

    #[test]
    fn REQ108_AC6_AC7_AC8_recherche_des_noms_dans_les_textes() {
        let d = dossier("noms108");
        for n in ["notes", "Api"] {
            let c = d.join(".yaide/connaissance/collections").join(n);
            fs::create_dir_all(&c).unwrap();
            fs::write(c.join("passages.json"), "{}").unwrap();
        }
        let noms = |t: &[&str]| collections_nommees(&d, t.iter().copied());
        assert_eq!(noms(&["Que dit #notes sur la connexion ?"]), ["notes"]);
        assert_eq!(noms(&["#notes"]), ["notes"]);
        assert_eq!(noms(&["a\n#NOTES b", "voir #api"]), ["Api", "notes"]);
        assert_eq!(
            noms(&["issue#notes", "#inconnue", "sans", "notes#api"]),
            Vec::<String>::new()
        );
        assert_eq!(noms(&["#notes #notes"]), ["notes"]);
    }

    #[test]
    fn REQ107_AC4_argument_principal_de_knowledge_search() {
        assert_eq!(
            argument_principal(
                "knowledge_search",
                &json!({"query": "Comment se connecter ?", "collections": ["notes"]})
            ),
            "Comment se connecter ?"
        );
    }

    #[test]
    fn definitions_et_argument_principal() {
        let noms: Vec<String> = definitions().into_iter().map(|d| d.nom).collect();
        assert_eq!(
            noms,
            [
                "read",
                "write",
                "edit",
                "whiteboard_read",
                "whiteboard_write",
                "whiteboard_layout",
                "kanban_read",
                "kanban_write",
                "spreadsheet_read",
                "spreadsheet_write",
                "markdown_export",
                "chart_write",
                "chart_read",
                "chart_refresh",
                "bash",
                "glob",
                "grep",
                "websearch",
                "webfetch",
                "lsp_definition",
                "lsp_implementation",
                "lsp_references",
                "lsp_symbols",
                "lsp_diagnostics",
                "lsp_hover",
                "lsp_rename",
                "lsp_format",
                "lsp_code_actions",
                "list_agents",
                "list_agent_templates",
                "save_agent",
                "subagent",
                "run_workflow",
                // REQ283_AC4
                "delete_workflow",
                "get_config",
                "save_provider",
                "save_profile",
                "save_mcp_server",
                "save_interface"
            ]
        );
        assert_eq!(argument_principal("bash", &json!({"command": "ls"})), "ls");
        // REQ100_AC7
        assert_eq!(
            argument_principal("subagent", &json!({"prompt": "Liste les tests lents"})),
            "Liste les tests lents"
        );
        assert_eq!(argument_principal("read", &json!({"path": "a.rs"})), "a.rs");
        assert_eq!(
            argument_principal("glob", &json!({"pattern": "*.rs"})),
            "*.rs"
        );
        // REQ236_AC6
        assert_eq!(
            argument_principal("grep", &json!({"pattern": "fn main", "regex": true})),
            "fn main"
        );
        assert_eq!(argument_principal("websearch", &json!({"query": "q"})), "q");
        assert_eq!(
            argument_principal("webfetch", &json!({"url": "http://x"})),
            "http://x"
        );
        assert_eq!(argument_principal("inconnu", &json!({})), "");
        // AC-097-6
        let a = |n: &str, v: Value| argument_principal(n, &v);
        assert_eq!(
            a("save_agent", json!({"name": "Relecteur", "folder": "x"})),
            "Relecteur"
        );
        assert_eq!(a("save_agent", json!({"folder": "relecteur"})), "relecteur");
        assert_eq!(a("list_agents", json!({})), "");
        // REQ254_AC7
        assert_eq!(a("save_agent", json!({"template": "juriste"})), "juriste");
        assert_eq!(
            a(
                "save_agent",
                json!({"template": "juriste", "name": "Conseil"})
            ),
            "Conseil"
        );
        assert_eq!(a("list_agent_templates", json!({})), "");
        assert_eq!(a("run_workflow", json!({"name": "Revue"})), "Revue");
        assert_eq!(a("delete_workflow", json!({"name": "Revue"})), "Revue");
    }

    const DEUX: &str = "{\n  \"version\": 1,\n  \"boxes\": [\n    {\"id\": \"b1\", \"x\": 40, \"y\": 80, \"width\": 160, \"height\": 80, \"text\": \"Début\"},\n    {\"id\": \"b2\", \"x\": 300, \"y\": 80, \"width\": 160, \"height\": 80, \"text\": \"Fin\"}\n  ],\n  \"links\": [\n    {\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\"}\n  ]\n}\n";
    const STYLES6: &str = "{\n  \"version\": 1,\n  \"boxes\": [\n    {\"id\": \"b1\", \"x\": 40, \"y\": 80, \"width\": 100, \"height\": 100, \"text\": \"Début\", \"shape\": \"ellipse\", \"color\": \"green\"},\n    {\"id\": \"b2\", \"x\": 300, \"y\": 80, \"width\": 160, \"height\": 80, \"text\": \"Fin\"}\n  ],\n  \"links\": [\n    {\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\", \"fromSide\": \"right\", \"toSide\": \"left\", \"route\": \"orthogonal\", \"ends\": \"both\", \"line\": \"dashed\"}\n  ],\n  \"arrows\": [\n    {\"id\": \"a1\", \"x1\": 100, \"y1\": 300, \"x2\": 300, \"y2\": 300, \"ends\": \"none\"}\n  ]\n}\n";
    const STYLES9: &str = "{\n  \"version\": 1,\n  \"boxes\": [\n    {\"id\": \"b1\", \"x\": 40, \"y\": 80, \"width\": 160, \"height\": 80, \"text\": \"Début\", \"color\": \"blue\", \"line\": \"dashed\", \"weight\": \"thick\", \"opacity\": 50, \"textSize\": \"large\"},\n    {\"id\": \"b2\", \"x\": 300, \"y\": 80, \"width\": 160, \"height\": 80, \"text\": \"Fin\"}\n  ],\n  \"links\": [\n    {\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\", \"color\": \"red\", \"weight\": \"medium\"}\n  ],\n  \"arrows\": [\n    {\"id\": \"a1\", \"x1\": 100, \"y1\": 300, \"x2\": 300, \"y2\": 300, \"line\": \"dotted\", \"color\": \"green\", \"weight\": \"thick\"}\n  ]\n}\n";

    /// Le texte attendu d'un fichier écrit par `whiteboard_write` : le modèle `m` après `version`.
    fn avec_m(s: &str) -> String {
        s.replacen(
            "\"version\": 1,\n",
            "\"version\": 1,\n  \"model\": \"m\",\n",
            1,
        )
    }

    async fn ecrire_wb(c: &Contexte, chemin: &str, texte: &str) -> Resultat {
        let mut w: Value = serde_json::from_str(texte).unwrap();
        if w.get("model").is_none() {
            w["model"] = json!("m");
        }
        lancer_outil(
            c,
            "whiteboard_write",
            json!({"path": chemin, "whiteboard": w}),
        )
        .await
    }

    #[tokio::test]
    async fn REQ144_AC10_plus_de_5_mo_lu_reecrit_et_dispose_image_gardee() {
        let d = dossier("wb144-10");
        let c = ctx(&d);
        let image = format!("data:image/png;base64,{}", "A".repeat(5 * 1024 * 1024));
        let fichier = format!("{{\n  \"version\": 1,\n  \"model\": \"m\",\n  \"boxes\": [\n    {{\"id\": \"b1\", \"x\": 0, \"y\": 0, \"width\": 60, \"height\": 30, \"text\": \"\", \"shape\": \"image\", \"image\": \"{image}\"}},\n    {{\"id\": \"b2\", \"x\": 300, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"Fin\"}}\n  ],\n  \"links\": [\n    {{\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\"}}\n  ]\n}}\n");
        fs::write(d.join("plan.jdiag"), &fichier).unwrap();
        let chemin = json!({"path": "plan.jdiag"});
        let r = lancer_outil(&c, "whiteboard_read", chemin.clone()).await;
        assert!(!r.echec && !r.contenu.contains("base64"), "{}", r.echec);
        let w: Value = serde_json::from_str(&r.contenu).unwrap();
        let r = lancer_outil(
            &c,
            "whiteboard_write",
            json!({"path": "plan.jdiag", "whiteboard": w}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        // `assert!` : un écart n'imprime pas 5 Mo.
        assert!(fs::read_to_string(d.join("plan.jdiag")).unwrap() == fichier);
        let r = lancer_outil(
            &c,
            "whiteboard_layout",
            json!({"path": "plan.jdiag", "mode": "arrange_boxes"}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        assert!(fs::read_to_string(d.join("plan.jdiag"))
            .unwrap()
            .contains(&image));
        // `read` garde la limite des autres fichiers.
        let r = lancer_outil(&c, "read", chemin).await;
        assert_eq!(r, echec("The file is larger than 5 MB."));
    }

    #[tokio::test]
    async fn REQ144_AC9_image_non_rendue_reprise_du_fichier_et_jamais_creee() {
        let d = dossier("wb144-9");
        let c = ctx(&d);
        let image = "data:image/png;base64,iVBORw0KGgo=";
        let fichier = format!("{{\n  \"version\": 1,\n  \"model\": \"m\",\n  \"boxes\": [\n    {{\"id\": \"b1\", \"x\": 0, \"y\": 0, \"width\": 60, \"height\": 30, \"text\": \"\", \"shape\": \"image\", \"image\": \"{image}\"}},\n    {{\"id\": \"b2\", \"x\": 300, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"Fin\"}}\n  ],\n  \"links\": [\n    {{\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\"}}\n  ]\n}}\n");
        fs::write(d.join("plan.jdiag"), &fichier).unwrap();
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "plan.jdiag"})).await;
        assert!(!r.contenu.contains("base64"), "{}", r.contenu);
        assert_eq!(
            r,
            ok(fichier.replace(&format!(", \"image\": \"{image}\""), ""))
        );

        // Le whiteboard lu, rendu tel quel, `b1` déplacée et agrandie.
        let mut w: Value = serde_json::from_str(&r.contenu).unwrap();
        w["boxes"][0]["x"] = json!(20);
        w["boxes"][0]["width"] = json!(120);
        w["boxes"][0]["height"] = json!(60);
        let attendu = fichier.replace(
            "\"x\": 0, \"y\": 0, \"width\": 60, \"height\": 30",
            "\"x\": 20, \"y\": 0, \"width\": 120, \"height\": 60",
        );
        let ecrire = |chemin: &str, w: &Value| {
            lancer_outil(
                &c,
                "whiteboard_write",
                json!({"path": chemin, "whiteboard": w}),
            )
        };
        let r = ecrire("plan.jdiag", &w).await;
        assert_eq!(
            r,
            ok("Wrote plan.jdiag: 2 boxes, 1 links, 0 free arrows.".into())
        );
        assert_eq!(fs::read_to_string(d.join("plan.jdiag")).unwrap(), attendu);
        // Une image donnée par l'agent est ignorée.
        w["boxes"][0]["image"] = json!("data:image/png;base64,AAAA");
        ecrire("plan.jdiag", &w).await;
        assert_eq!(fs::read_to_string(d.join("plan.jdiag")).unwrap(), attendu);

        let refus = echec("boxes[0]: missing or invalid image.");
        assert_eq!(ecrire("absent.jdiag", &w).await, refus);
        assert!(!d.join("absent.jdiag").exists());
        // `b9` n'est pas dans le fichier ; `b2` y est, mais n'est pas une image.
        for id in ["b9", "b2"] {
            let mut autre = w.clone();
            autre["boxes"] = json!([autre["boxes"][0]]);
            autre["links"] = json!([]);
            autre["boxes"][0]["id"] = json!(id);
            assert_eq!(ecrire("plan.jdiag", &autre).await, refus, "{id}");
            assert_eq!(fs::read_to_string(d.join("plan.jdiag")).unwrap(), attendu);
        }

        let r = lancer_outil(
            &c,
            "whiteboard_layout",
            json!({"path": "plan.jdiag", "mode": "arrange_boxes"}),
        )
        .await;
        assert!(!r.echec, "{}", r.contenu);
        let apres = fs::read_to_string(d.join("plan.jdiag")).unwrap();
        assert!(
            apres.contains(&format!("\"image\": \"{image}\"")),
            "{apres}"
        );
    }

    #[test]
    fn REQ144_AC9_schema_et_descriptions_des_images() {
        let defs = definitions();
        let de = |nom: &str| defs.iter().find(|d| d.nom == nom).unwrap();
        let formes = &de("whiteboard_write").schema["properties"]["whiteboard"]["properties"]
            ["boxes"]["items"]["properties"]["shape"]["enum"];
        assert_eq!(formes.as_array().unwrap().last(), Some(&json!("image")));
        for nom in ["whiteboard_read", "whiteboard_write"] {
            assert!(de(nom).description.contains(REGLE_IMAGE), "{nom}");
        }
        assert!(REGLE_IMAGE.contains("content is not returned"));
        assert!(REGLE_IMAGE.contains("move, resize, link or delete"));
        assert!(REGLE_IMAGE.contains("keeping its id"));
        assert!(REGLE_IMAGE.contains("cannot create one"));
    }

    #[test]
    fn REQ144_AC1_definitions_des_outils_whiteboard() {
        let defs = definitions();
        let noms: Vec<&str> = defs.iter().map(|d| d.nom.as_str()).collect();
        assert_eq!(noms[3..5], ["whiteboard_read", "whiteboard_write"]);
        let lecture = &defs[3];
        assert_eq!(lecture.schema["required"], json!(["path"]));
        let ecriture = &defs[4];
        assert_eq!(ecriture.schema["required"], json!(["path", "whiteboard"]));
        let wb = &ecriture.schema["properties"]["whiteboard"];
        assert_eq!(
            wb["required"],
            json!(["version", "model", "boxes", "links"])
        );
        let boite = &wb["properties"]["boxes"]["items"]["properties"];
        assert_eq!(boite["opacity"]["enum"], json!([100, 75, 50, 25, 0]));
        assert_eq!(
            boite["textSize"]["enum"],
            json!(["normal", "small", "large", "xlarge"])
        );
        assert_eq!(boite["align"]["enum"], json!(["center", "left", "right"]));
        assert_eq!(boite["valign"]["enum"], json!(["middle", "top", "bottom"]));
        assert!(ecriture
            .description
            .contains("align: center | left | right"));
        assert!(ecriture.description.contains("top for symbol shapes"));
        assert_eq!(boite["shape"]["enum"][5], "text");
        let formes = boite["shape"]["enum"].as_array().unwrap();
        assert_eq!(formes.len(), 34);
        assert_eq!(formes[6], "database");
        assert_eq!(formes[25], "firewall");
        assert_eq!(
            formes[26..],
            ["disk", "internet", "happy", "neutral", "sad", "dot", "bar", "image"]
        );
        assert!(ecriture.description.contains("(database to sad)"));
        assert!(ecriture
            .description
            .contains("dot (16x16) and bar (120x8) have no text"));
        let lien = &wb["properties"]["links"]["items"]["properties"];
        assert_eq!(
            lien["route"]["enum"],
            json!(["direct", "orthogonal", "curved"])
        );
        assert_eq!(
            lien["fromSide"]["enum"],
            json!(["top", "right", "bottom", "left", "center"])
        );
        let libre = &wb["properties"]["arrows"]["items"];
        assert_eq!(libre["required"], json!(["id", "x1", "y1", "x2", "y2"]));
        for m in [
            "160x80",
            "b<n>",
            "l<n>",
            "a<n>",
            "read it with whiteboard_read, then write it whole",
            "top-left",
            "ends: end | none | start | both",
        ] {
            assert!(ecriture.description.contains(m), "{m}");
        }
    }

    const MODELE: &str = "Flux : Début → Fin.\nUne seule étape.";

    async fn ecrire_avec(c: &Contexte, chemin: &str, modele: Value) -> Resultat {
        let mut w: Value = serde_json::from_str(DEUX).unwrap();
        w.as_object_mut().unwrap().remove("model");
        if !modele.is_null() {
            w["model"] = modele;
        }
        lancer_outil(
            c,
            "whiteboard_write",
            json!({"path": chemin, "whiteboard": w}),
        )
        .await
    }

    #[tokio::test]
    async fn REQ151_AC1_model_ecrit_apres_version_et_relu() {
        let d = dossier("wb151a");
        let c = ctx(&d);
        let attendu = avec_m(DEUX).replace("\"m\"", &serde_json::to_string(MODELE).unwrap());
        assert!(attendu.contains("\"model\": \"Flux : Début → Fin.\\nUne seule étape.\","));
        let r = ecrire_avec(&c, "a.jdiag", json!(MODELE)).await;
        assert!(!r.echec, "{r:?}");
        assert_eq!(fs::read_to_string(d.join("a.jdiag")).unwrap(), attendu);
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "a.jdiag"})).await;
        assert_eq!(r, ok(attendu));
        // `model` donné après `links`, avec guillemet, antislash et émoji.
        let special = "a\"b\\c 😀";
        let mut w: Value = serde_json::from_str(DEUX).unwrap();
        w.as_object_mut().unwrap().remove("model");
        let mut texte = serde_json::to_string(&w).unwrap();
        texte.pop();
        texte.push_str(&format!(
            ",\"model\":{}}}",
            serde_json::to_string(special).unwrap()
        ));
        let w: Value = serde_json::from_str(&texte).unwrap();
        let r = lancer_outil(
            &c,
            "whiteboard_write",
            json!({"path": "b.jdiag", "whiteboard": w}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        let ecrit = fs::read_to_string(d.join("b.jdiag")).unwrap();
        assert!(ecrit.starts_with(&format!(
            "{{\n  \"version\": 1,\n  \"model\": {},\n  \"boxes\"",
            serde_json::to_string(special).unwrap()
        )));
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "b.jdiag"})).await;
        assert_eq!(r.contenu, ecrit);
    }

    #[tokio::test]
    async fn REQ151_AC2_model_obligatoire_a_l_ecriture() {
        let d = dossier("wb151b");
        let c = ctx(&d);
        fs::write(d.join("a.jdiag"), DEUX).unwrap();
        let cause = "model: missing or empty; give a short text model of the diagram.";
        for m in [Value::Null, json!(""), json!("  \n ")] {
            let r = ecrire_avec(&c, "a.jdiag", m.clone()).await;
            assert_eq!(r, echec(cause), "{m}");
            assert_eq!(fs::read_to_string(d.join("a.jdiag")).unwrap(), DEUX);
        }
        let r = lancer_outil(
            &c,
            "whiteboard_write",
            json!({"path": "b.jdiag", "whiteboard": {"version": 1, "boxes": [{"id": "b1", "x": 1, "y": 1, "height": 1, "text": ""}], "links": []}}),
        )
        .await;
        assert_eq!(r, echec("boxes[0]: missing or invalid width."));
        assert!(!d.join("b.jdiag").exists());
    }

    #[tokio::test]
    async fn REQ151_AC3_model_non_texte_refuse_par_les_deux_outils() {
        let d = dossier("wb151c");
        let c = ctx(&d);
        fs::write(d.join("a.jdiag"), DEUX).unwrap();
        for m in [json!(3), json!(["a"])] {
            let r = ecrire_avec(&c, "a.jdiag", m.clone()).await;
            assert_eq!(r, echec("model must be a text."), "{m}");
            assert_eq!(fs::read_to_string(d.join("a.jdiag")).unwrap(), DEUX);
            let mut w: Value = serde_json::from_str(DEUX).unwrap();
            w["model"] = m;
            fs::write(d.join("m.jdiag"), w.to_string()).unwrap();
            for a in [
                json!({"path": "m.jdiag"}),
                json!({"path": "m.jdiag", "model_only": true}),
            ] {
                let r = lancer_outil(&c, "whiteboard_read", a).await;
                assert_eq!(r, echec("model must be a text."));
            }
        }
        let vide = avec_m(DEUX).replace("\"m\"", "\"\"");
        fs::write(d.join("v.jdiag"), vide).unwrap();
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "v.jdiag"})).await;
        assert_eq!(r, ok(DEUX.into()));
    }

    #[tokio::test]
    async fn REQ151_AC4_model_only() {
        let d = dossier("wb151d");
        let c = ctx(&d);
        ecrire_avec(&c, "docs/a.jdiag", json!(MODELE)).await;
        let lire = |a: Value| lancer_outil(&c, "whiteboard_read", a);
        assert_eq!(
            lire(json!({"path": "docs/a.jdiag", "model_only": true})).await,
            ok(MODELE.into())
        );
        let entier = fs::read_to_string(d.join("docs/a.jdiag")).unwrap();
        for a in [
            json!({"path": "docs/a.jdiag", "model_only": false}),
            json!({"path": "docs/a.jdiag"}),
        ] {
            assert_eq!(lire(a).await, ok(entier.clone()));
        }
        let sans = DEUX;
        fs::write(d.join("docs/plan.jdiag"), sans).unwrap();
        assert_eq!(
            lire(json!({"path": "docs/plan.jdiag", "model_only": true})).await,
            ok("docs/plan.jdiag has no model.".into())
        );
        fs::write(d.join("vide.jdiag"), "").unwrap();
        assert_eq!(
            lire(json!({"path": "vide.jdiag", "model_only": true})).await,
            ok("vide.jdiag has no model.".into())
        );
        fs::write(d.join("x.jdiag"), r#"{"version":2,"boxes":[],"links":[]}"#).unwrap();
        assert_eq!(
            lire(json!({"path": "x.jdiag", "model_only": true})).await,
            echec("version must be 1.")
        );
    }

    #[test]
    fn REQ151_AC5_definitions_model_et_descriptions() {
        let defs = definitions();
        let lecture = defs.iter().find(|d| d.nom == "whiteboard_read").unwrap();
        assert_eq!(lecture.schema["required"], json!(["path"]));
        assert_eq!(
            lecture.schema["properties"]["model_only"]["type"],
            "boolean"
        );
        for m in ["model_only", "older than a change made by hand"] {
            assert!(lecture.description.contains(m), "{m}");
        }
        let ecriture = defs.iter().find(|d| d.nom == "whiteboard_write").unwrap();
        let wb = &ecriture.schema["properties"]["whiteboard"];
        assert_eq!(wb["properties"]["model"]["type"], "string");
        assert_eq!(
            wb["required"],
            json!(["version", "model", "boxes", "links"])
        );
        for m in [
            "model is a short text",
            "one line per element",
            "no position and no style",
            "required and must be updated at every write",
        ] {
            assert!(ecriture.description.contains(m), "{m}");
        }
    }

    #[tokio::test]
    async fn REQ148_AC1_avertissements_dans_le_resultat() {
        let d = dossier("wb148");
        let c = ctx(&d);
        let proche = DEUX.replace("\"x\": 300", "\"x\": 150").replace(
            "\"y\": 80, \"width\": 160, \"height\": 80, \"text\": \"Fin",
            "\"y\": 100, \"width\": 160, \"height\": 80, \"text\": \"Fin",
        );
        let r = ecrire_wb(&c, "docs/plan.jdiag", &proche).await;
        assert_eq!(
            r,
            ok("Wrote docs/plan.jdiag: 2 boxes, 1 links, 0 free arrows.\nLayout warnings (estimated sizes; the file was written):\n- Boxes b1 and b2 overlap.".into())
        );
        assert_eq!(
            fs::read_to_string(d.join("docs/plan.jdiag")).unwrap(),
            avec_m(&proche)
        );
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "docs/plan.jdiag"})).await;
        assert_eq!(r.contenu, avec_m(&proche));
        let d = description_whiteboard_write();
        assert!(d.contains("layout warnings (estimated sizes; the file is written anyway)"));
        assert!(d.contains("fromSide, toSide or route"));
    }

    #[tokio::test]
    async fn REQ259_AC3_bloc_d_informations_apres_les_avertissements() {
        let d = dossier("wb259");
        let c = ctx(&d);
        let boite = |id: &str, x: i64, y: i64| json!({"id": id, "x": x, "y": y, "width": 160, "height": 80, "text": ""});
        let mut boites = vec![
            boite("b1", 0, 0),
            boite("b2", 300, 200),
            boite("b3", 300, 0),
            boite("b4", 0, 200),
        ];
        let liens =
            json!([{"id": "l1", "from": "b1", "to": "b2"}, {"id": "l2", "from": "b3", "to": "b4"}]);
        let ecrire = |boites: Vec<Value>, liens: Value| {
            lancer_outil(
                &c,
                "whiteboard_write",
                json!({"path": "docs/plan.jdiag", "whiteboard": {"version": 1, "model": "m", "boxes": boites, "links": liens}}),
            )
        };
        let info = "Link crossings and overlaps (information only, not errors):\n- Links l1 (b1 → b2) and l2 (b3 → b4) cross at (230, 140).";
        assert_eq!(
            ecrire(boites.clone(), liens.clone()).await,
            ok(format!(
                "Wrote docs/plan.jdiag: 4 boxes, 2 links, 0 free arrows.\n{info}"
            ))
        );
        boites.push(boite("b5", 600, 0));
        boites.push(boite("b6", 650, 40));
        let r = ecrire(boites.clone(), liens.clone()).await;
        assert_eq!(
            r,
            ok(format!("Wrote docs/plan.jdiag: 6 boxes, 2 links, 0 free arrows.\nLayout warnings (estimated sizes; the file was written):\n- Boxes b5 and b6 overlap.\n{info}"))
        );
        let ecrit = fs::read_to_string(d.join("docs/plan.jdiag")).unwrap();
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "docs/plan.jdiag"})).await;
        assert_eq!(r.contenu, ecrit);
        // Sans croisement : aucun bloc.
        let r = ecrire(
            boites[..2].to_vec(),
            json!([{"id": "l1", "from": "b1", "to": "b2"}]),
        )
        .await;
        assert_eq!(
            r,
            ok("Wrote docs/plan.jdiag: 2 boxes, 1 links, 0 free arrows.".into())
        );
        let w = description_whiteboard_write();
        assert!(w.contains("Link crossings and overlaps") && w.contains("not errors"));
        assert!(
            DESCRIPTION_LAYOUT.contains("Link crossings and overlaps")
                && DESCRIPTION_LAYOUT.contains("not an error")
                && DESCRIPTION_LAYOUT.contains("route_links helps reduce")
        );
    }

    #[tokio::test]
    async fn REQ144_AC2_ecriture_exacte_et_resultat() {
        let d = dossier("wb2");
        let c = ctx(&d);
        let r = ecrire_wb(&c, "docs/plan.jdiag", DEUX).await;
        assert_eq!(
            r,
            ok("Wrote docs/plan.jdiag: 2 boxes, 1 links, 0 free arrows.".into())
        );
        assert_eq!(
            fs::read_to_string(d.join("docs/plan.jdiag")).unwrap(),
            avec_m(DEUX)
        );
        let r = ecrire_wb(&c, "docs/plan.jdiag", STYLES6).await;
        assert_eq!(
            r,
            ok("Wrote docs/plan.jdiag: 2 boxes, 1 links, 1 free arrows.".into())
        );
        assert_eq!(
            fs::read_to_string(d.join("docs/plan.jdiag")).unwrap(),
            avec_m(STYLES6)
        );
        ecrire_wb(&c, "docs/plan.jdiag", STYLES9).await;
        assert_eq!(
            fs::read_to_string(d.join("docs/plan.jdiag")).unwrap(),
            avec_m(STYLES9)
        );
    }

    #[tokio::test]
    async fn REQ150_AC7_position_du_texte() {
        let d = dossier("wb150");
        let c = ctx(&d);
        let boite = |id: &str, extra: &str| {
            format!(
                "{{\"id\": \"{id}\", \"x\": 0, \"y\": 0, \"width\": 100, \"height\": 100, \"text\": \"a\"{extra}}}"
            )
        };
        let attendu = |boites: Vec<String>| {
            format!(
                "{{\n  \"version\": 1,\n  \"model\": \"m\",\n  \"boxes\": [\n    {}\n  ],\n  \"links\": []\n}}\n",
                boites.join(",\n    ")
            )
        };
        let entree = r#"{"version":1,"links":[],"boxes":[
            {"id":"b1","x":0,"y":0,"width":100,"height":100,"text":"a","valign":"bottom","align":"right","textSize":"large"},
            {"id":"b2","x":0,"y":0,"width":100,"height":100,"text":"a","shape":"database","valign":"top","align":"center"},
            {"id":"b3","x":0,"y":0,"width":100,"height":100,"text":"a","shape":"database","valign":"middle"},
            {"id":"b4","x":0,"y":0,"width":100,"height":100,"text":"a","valign":"middle","align":"center"}]}"#;
        let r = ecrire_wb(&c, "p.jdiag", entree).await;
        assert!(!r.echec, "{r:?}");
        let voulu = attendu(vec![
            boite(
                "b1",
                ", \"textSize\": \"large\", \"align\": \"right\", \"valign\": \"bottom\"",
            ),
            boite("b2", ", \"shape\": \"database\""),
            boite("b3", ", \"shape\": \"database\", \"valign\": \"middle\""),
            boite("b4", ""),
        ]);
        assert_eq!(fs::read_to_string(d.join("p.jdiag")).unwrap(), voulu);
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "p.jdiag"})).await;
        assert_eq!(r.contenu, voulu);
        // Sur un lien ou une flèche libre, les deux clés sont ignorées et non réécrites.
        let avec = r#"{"version":1,"boxes":[{"id":"b1","x":40,"y":80,"width":160,"height":80,"text":"Début"},
            {"id":"b2","x":300,"y":80,"width":160,"height":80,"text":"Fin"}],
            "links":[{"id":"l1","from":"b1","to":"b2","align":"left","valign":"top"}],
            "arrows":[{"id":"a1","x1":1,"y1":1,"x2":2,"y2":2,"align":"left","valign":"bottom"}]}"#;
        let r = ecrire_wb(&c, "q.jdiag", avec).await;
        assert!(!r.echec, "{r:?}");
        let ecrit = fs::read_to_string(d.join("q.jdiag")).unwrap();
        assert!(!ecrit.contains("align"), "{ecrit}");
    }

    #[tokio::test]
    async fn REQ144_AC3_defauts_ordre_et_cle_inconnue() {
        let d = dossier("wb3");
        let c = ctx(&d);
        let desordre = r#"{"links":[{"to":"b2","from":"b1","id":"l1","route":"direct","ends":"end","line":"solid","couleur":"x"}],
            "arrows":[],"boxes":[{"text":"Début","couleur":"rose","height":80,"width":160,"y":80,"x":40,"id":"b1","shape":"rectangle","opacity":100},
            {"id":"b2","x":300,"y":80,"width":160,"height":80,"text":"Fin","weight":"thin","textSize":"normal","color":"default"}],"version":1}"#;
        let r = ecrire_wb(&c, "a.jdiag", desordre).await;
        assert!(!r.echec, "{r:?}");
        assert_eq!(fs::read_to_string(d.join("a.jdiag")).unwrap(), avec_m(DEUX));
        let texte = "a\"b\\c\nd";
        let w = json!({"version": 1, "model": "m", "boxes": [{"id": "b1", "x": 1, "y": 2, "width": 3, "height": 4, "text": texte}], "links": []});
        lancer_outil(
            &c,
            "whiteboard_write",
            json!({"path": "b.jdiag", "whiteboard": w}),
        )
        .await;
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "b.jdiag"})).await;
        let relu: Value = serde_json::from_str(&r.contenu).unwrap();
        assert_eq!(relu["boxes"][0]["text"], texte);
        assert!(fs::read_to_string(d.join("b.jdiag"))
            .unwrap()
            .contains(r#""text": "a\"b\\c\nd""#));
    }

    #[tokio::test]
    async fn REQ132_AC15_symboles_lus_et_ecrits_a_l_identique() {
        let d = dossier("wb15");
        let c = ctx(&d);
        let fichier = "{\n  \"version\": 1,\n  \"model\": \"m\",\n  \"boxes\": [\n    {\"id\": \"b1\", \"x\": 1, \"y\": 2, \"width\": 100, \"height\": 100, \"text\": \"Clients\", \"shape\": \"database\", \"color\": \"green\"}\n  ],\n  \"links\": []\n}\n";
        fs::write(d.join("s.jdiag"), fichier).unwrap();
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "s.jdiag"})).await;
        let w: Value = serde_json::from_str(&r.contenu).unwrap();
        assert_eq!(w["boxes"][0]["shape"], "database");
        fs::remove_file(d.join("s.jdiag")).unwrap();
        lancer_outil(
            &c,
            "whiteboard_write",
            json!({"path": "s.jdiag", "whiteboard": w}),
        )
        .await;
        assert_eq!(fs::read_to_string(d.join("s.jdiag")).unwrap(), fichier);
        let mauvais = json!({"version": 1, "boxes": [{"id": "b1", "x": 1, "y": 1, "width": 1, "height": 1, "text": "", "shape": "router"}], "links": []});
        let r = lancer_outil(
            &c,
            "whiteboard_write",
            json!({"path": "t.jdiag", "whiteboard": mauvais}),
        )
        .await;
        assert!(!d.join("t.jdiag").exists(), "{}", r.contenu);
    }

    #[tokio::test]
    async fn REQ132_AC11_bout_de_lien_au_centre() {
        let d = dossier("wb11");
        let c = ctx(&d);
        let centre = STYLES6.replace(
            "\"fromSide\": \"right\", \"toSide\": \"left\"",
            "\"fromSide\": \"center\", \"toSide\": \"center\"",
        );
        assert_ne!(centre, STYLES6);
        let r = ecrire_wb(&c, "c.jdiag", &centre).await;
        assert!(!r.echec, "{r:?}");
        assert_eq!(
            fs::read_to_string(d.join("c.jdiag")).unwrap(),
            avec_m(&centre)
        );
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "c.jdiag"})).await;
        assert_eq!(r, ok(avec_m(&centre)));
        let milieu = STYLES6.replace("\"toSide\": \"left\"", "\"toSide\": \"middle\"");
        let r = ecrire_wb(&c, "m.jdiag", &milieu).await;
        assert!(
            r.echec
                && r.contenu
                    .starts_with("links[0]: fromSide and toSide go together"),
            "{r:?}"
        );
        assert!(r
            .contenu
            .contains("center (the box center; the line stops at its border)"));
        assert!(!d.join("m.jdiag").exists());
    }

    #[tokio::test]
    async fn REQ132_AC17_points_de_passage_ecrits_relus_refuses_et_sans_avertissement() {
        let d = dossier("wb17");
        let c = ctx(&d);
        let ligne = "{\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\", \"fromSide\": \"top\", \"toSide\": \"top\", \"route\": \"orthogonal\", \"points\": [[80, -56], [560, -56]]}";
        let fichier = format!(
            "{{\n  \"version\": 1,\n  \"boxes\": [\n    {{\"id\": \"b1\", \"x\": 0, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"Début\"}},\n    {{\"id\": \"b2\", \"x\": 480, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"Fin\"}},\n    {{\"id\": \"b3\", \"x\": 240, \"y\": -40, \"width\": 160, \"height\": 240, \"text\": \"Milieu\"}}\n  ],\n  \"links\": [\n    {ligne}\n  ]\n}}\n"
        );
        let r = ecrire_wb(&c, "p.jdiag", &fichier).await;
        assert!(!r.echec, "{r:?}");
        // AC-135-9 : le détour ne donne aucun avertissement.
        assert!(!r.contenu.contains("warnings"), "{}", r.contenu);
        assert_eq!(
            fs::read_to_string(d.join("p.jdiag")).unwrap(),
            avec_m(&fichier)
        );
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "p.jdiag"})).await;
        assert_eq!(r, ok(avec_m(&fichier)));
        // Sans détour, le lien droit passerait sur « Milieu » : l'avertissement existe bien.
        let sans = fichier.replace(", \"points\": [[80, -56], [560, -56]]", "");
        let r = ecrire_wb(&c, "q.jdiag", &sans).await;
        assert!(r.contenu.contains("warnings"), "{}", r.contenu);
        // Ignorés et non réécrits.
        for (de, vers) in [
            ("\"route\": \"orthogonal\"", "\"route\": \"direct\""),
            ("\"toSide\": \"top\"", "\"toSide\": \"center\""),
            ("\"points\": [[80, -56], [560, -56]]", "\"points\": []"),
        ] {
            let r = ecrire_wb(&c, "i.jdiag", &fichier.replace(de, vers)).await;
            assert!(!r.echec, "{r:?}");
            let ecrit = fs::read_to_string(d.join("i.jdiag")).unwrap();
            assert!(!ecrit.contains("points"), "{vers} : {ecrit}");
        }
        let r = ecrire_wb(
            &c,
            "i.jdiag",
            &fichier.replace(", \"fromSide\": \"top\", \"toSide\": \"top\"", ""),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        assert!(!fs::read_to_string(d.join("i.jdiag"))
            .unwrap()
            .contains("points"));
        // Illisibles.
        for mauvais in ["{}", "[[1]]", "[[\"1\", 2]]"] {
            let r = ecrire_wb(
                &c,
                "m.jdiag",
                &fichier.replace("[[80, -56], [560, -56]]", mauvais),
            )
            .await;
            assert!(
                r.echec && r.contenu.starts_with("links[0]: points"),
                "{mauvais} : {r:?}"
            );
            assert!(!d.join("m.jdiag").exists());
        }
        // Un demi s'écrit 0.5, un entier sans .0.
        let demi = fichier.replace("[[80, -56], [560, -56]]", "[[80.0, -56.5]]");
        ecrire_wb(&c, "h.jdiag", &demi).await;
        assert!(fs::read_to_string(d.join("h.jdiag"))
            .unwrap()
            .contains("[[80, -56.5]]"));
        // Le schéma et la description disent `points`.
        let defs = definitions();
        let w = defs.iter().find(|o| o.nom == "whiteboard_write").unwrap();
        let points = &w.schema["properties"]["whiteboard"]["properties"]["links"]["items"]
            ["properties"]["points"];
        assert_eq!(points["type"], "array");
        assert_eq!(points["items"]["items"]["type"], "number");
        assert!(w.description.contains("may have points"));
        assert!(w.description.contains("whiteboard_layout sets them"));
    }

    #[tokio::test]
    async fn REQ132_AC20_ecarts_des_bouts_ecrits_relus_ignores_et_refuses() {
        let d = dossier("wb20");
        let c = ctx(&d);
        let ligne = "{\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\", \"fromSide\": \"right\", \"toSide\": \"left\", \"fromOffset\": -160, \"route\": \"orthogonal\"}";
        let fichier = format!(
            "{{\n  \"version\": 1,\n  \"boxes\": [\n    {{\"id\": \"b1\", \"x\": 0, \"y\": 0, \"width\": 160, \"height\": 400, \"text\": \"\"}},\n    {{\"id\": \"b2\", \"x\": 320, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"\"}}\n  ],\n  \"links\": [\n    {ligne}\n  ]\n}}\n"
        );
        let r = ecrire_wb(&c, "p.jdiag", &fichier).await;
        assert!(!r.echec, "{r:?}");
        assert_eq!(
            fs::read_to_string(d.join("p.jdiag")).unwrap(),
            avec_m(&fichier)
        );
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "p.jdiag"})).await;
        assert_eq!(r, ok(avec_m(&fichier)));
        for (de, vers) in [
            ("\"fromOffset\": -160", "\"fromOffset\": 0"),
            ("\"fromSide\": \"right\"", "\"fromSide\": \"center\""),
            (", \"fromSide\": \"right\", \"toSide\": \"left\"", ""),
        ] {
            let r = ecrire_wb(&c, "i.jdiag", &fichier.replace(de, vers)).await;
            assert!(!r.echec, "{r:?}");
            let ecrit = fs::read_to_string(d.join("i.jdiag")).unwrap();
            assert!(!ecrit.contains("fromOffset"), "{vers} : {ecrit}");
        }
        for (cle, mauvais) in [
            ("fromOffset", "\"fromOffset\": \"3\""),
            ("toOffset", "\"toOffset\": null"),
        ] {
            let mauvais = fichier.replace("\"fromOffset\": -160", mauvais);
            let attendu = format!("links[0]: {cle} must be a number.");
            let r = ecrire_wb(&c, "m.jdiag", &mauvais).await;
            assert!(r.echec && r.contenu.starts_with(&attendu), "{r:?}");
            assert!(!d.join("m.jdiag").exists());
            fs::write(d.join("n.jdiag"), &mauvais).unwrap();
            let r = lancer_outil(&c, "whiteboard_read", json!({"path": "n.jdiag"})).await;
            assert!(r.echec && r.contenu.contains(&attendu), "{r:?}");
        }
        // Le schéma donne et décrit les deux clés.
        let defs = definitions();
        let w = defs.iter().find(|o| o.nom == "whiteboard_write").unwrap();
        for cle in ["fromOffset", "toOffset"] {
            let p = &w.schema["properties"]["whiteboard"]["properties"]["links"]["items"]
                ["properties"][cle];
            assert_eq!(p["type"], "number", "{cle}");
            let texte = p["description"].as_str().unwrap_or("");
            assert!(texte.contains("middle of its side"), "{texte}");
        }
        let phrase = w
            .description
            .split("A link may also have fromOffset")
            .nth(1);
        let phrase = phrase
            .unwrap_or("")
            .split(" An orthogonal link")
            .next()
            .unwrap();
        for dit in [
            "positive to the right",
            "downwards",
            "whiteboard_layout sets them",
        ] {
            assert!(phrase.contains(dit), "{dit} : {phrase}");
        }
    }

    #[tokio::test]
    async fn REQ132_AC18_point_d_un_lien_courbe_ecrit_ou_ignore() {
        let d = dossier("wb18");
        let c = ctx(&d);
        let modele = |l: &str| {
            format!(
            "{{\n  \"version\": 1,\n  \"boxes\": [\n    {{\"id\": \"b1\", \"x\": 0, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"A\"}},\n    {{\"id\": \"b2\", \"x\": 480, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"B\"}}\n  ],\n  \"links\": [\n    {l}\n  ]\n}}\n"
        )
        };
        let base = "\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\", \"fromSide\": \"top\", \"toSide\": \"top\", \"route\": \"curved\"";
        ecrire_wb(
            &c,
            "u.jdiag",
            &modele(&format!("{{{base}, \"points\": [[320, -90]]}}")),
        )
        .await;
        assert!(fs::read_to_string(d.join("u.jdiag"))
            .unwrap()
            .contains("\"route\": \"curved\", \"points\": [[320, -90]]"));
        ecrire_wb(
            &c,
            "d.jdiag",
            &modele(&format!("{{{base}, \"points\": [[1, 2], [3, 4]]}}")),
        )
        .await;
        assert!(!fs::read_to_string(d.join("d.jdiag"))
            .unwrap()
            .contains("points"));
        let defs = definitions();
        let w = defs.iter().find(|o| o.nom == "whiteboard_write").unwrap();
        assert!(w.description.contains("curved link"));
    }

    #[tokio::test]
    async fn REQ144_AC4_lecture_normalisee_et_fichier_vide() {
        let d = dossier("wb4");
        let c = ctx(&d);
        fs::write(d.join("a.jdiag"), DEUX).unwrap();
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "a.jdiag"})).await;
        assert_eq!(r, ok(DEUX.into()));
        let ligne = r#"{"version":1,"boxes":[{"id":"b1","x":40,"y":80,"width":160,"height":80,"text":"Début","couleur":"x"},{"id":"b2","x":300,"y":80,"width":160,"height":80,"text":"Fin"}],"links":[{"id":"l1","from":"b1","to":"b2"}]}"#;
        fs::write(d.join("b.jdiag"), ligne).unwrap();
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "b.jdiag"})).await;
        assert_eq!(r, ok(DEUX.into()));
        fs::write(d.join("vide.jdiag"), "").unwrap();
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "vide.jdiag"})).await;
        assert_eq!(
            r,
            ok("{\n  \"version\": 1,\n  \"boxes\": [],\n  \"links\": []\n}\n".into())
        );
    }

    #[tokio::test]
    async fn REQ147_AC10_texte_de_lien_blanc_ecrit_sans_texte() {
        let d = dossier("wb147");
        let c = ctx(&d);
        let blanc = r#"{"version":1,"model":"m","boxes":[{"id":"b1","x":40,"y":80,"width":160,"height":80,"text":"Début"},{"id":"b2","x":300,"y":80,"width":160,"height":80,"text":"Fin"}],"links":[{"id":"l1","from":"b1","to":"b2","text":"  \n","spans":[{"start":0,"end":1,"bold":true}]}]}"#;
        let r = lancer_outil(
            &c,
            "whiteboard_write",
            json!({"path": "a.jdiag", "whiteboard": serde_json::from_str::<Value>(blanc).unwrap()}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        let f = fs::read_to_string(d.join("a.jdiag")).unwrap();
        assert!(
            f.contains(r#"{"id": "l1", "from": "b1", "to": "b2"}"#),
            "{f}"
        );
        assert!(!f.contains("spans") && !f.contains("\"text\": \"  "), "{f}");
        fs::write(d.join("b.jdiag"), blanc).unwrap();
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "b.jdiag"})).await;
        assert_eq!(r, ok(f));
        // Texte avec espaces autour : gardé.
        let garde = blanc.replace(r#""text":"  \n""#, r#""text":" par mail ""#);
        let (t, _) =
            crate::agent::jdiag::en_texte(&serde_json::from_str::<Value>(&garde).unwrap()).unwrap();
        assert!(t.contains(r#""text": " par mail ""#), "{t}");
    }

    /// Les objets illisibles d'AC-132-4, -7 et -10, avec la cause attendue.
    fn illisibles() -> Vec<(&'static str, &'static str)> {
        vec![
            (
                r#"{"version":2,"boxes":[],"links":[]}"#,
                "version must be 1.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"height":1,"text":""}],"links":[]}"#,
                "boxes[0]: missing or invalid width.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":"40","y":1,"width":1,"height":1,"text":""}],"links":[]}"#,
                "boxes[0]: missing or invalid x.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":""},{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":""}],"links":[]}"#,
                "duplicate id b1.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":""}],"links":[{"id":"l1","from":"b1","to":"b9"}]}"#,
                "links[0]: unknown box b9.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":"","shape":"triangle"}],"links":[]}"#,
                "boxes[0]: invalid shape.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":""}],"links":[{"id":"l1","from":"b1","to":"b1","route":"zigzag"}]}"#,
                "links[0]: invalid route.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":""}],"links":[{"id":"l1","from":"b1","to":"b1","fromSide":"right"}]}"#,
                "links[0]: fromSide and toSide go together",
            ),
            (
                r#"{"version":1,"boxes":[],"links":[],"arrows":{}}"#,
                "arrows must be a list.",
            ),
            (
                r#"{"version":1,"boxes":[],"links":[],"arrows":[{"id":"a1","x1":"1","y1":1,"x2":1,"y2":1}]}"#,
                "arrows[0]: missing or invalid x1.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":""}],"links":[{"id":"l1","from":"b1","to":"b1"}],"arrows":[{"id":"l1","x1":1,"y1":1,"x2":1,"y2":1}]}"#,
                "duplicate id l1.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":"","weight":"huge"}],"links":[]}"#,
                "boxes[0]: invalid weight.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":"","opacity":30}],"links":[]}"#,
                "boxes[0]: invalid opacity.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":"","opacity":"50"}],"links":[]}"#,
                "boxes[0]: invalid opacity.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":"","textSize":"tiny"}],"links":[]}"#,
                "boxes[0]: invalid textSize.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":"","align":"justify"}],"links":[]}"#,
                "boxes[0]: invalid align.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":"","valign":3}],"links":[]}"#,
                "boxes[0]: invalid valign.",
            ),
            (
                r#"{"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":""}],"links":[{"id":"l1","from":"b1","to":"b1","color":"pink"}]}"#,
                "links[0]: invalid color.",
            ),
            (
                r#"{"version":1,"boxes":[],"links":[],"arrows":[{"id":"a1","x1":1,"y1":1,"x2":1,"y2":1,"weight":2}]}"#,
                "arrows[0]: invalid weight.",
            ),
            ("[]", "The whiteboard must be an object."),
        ]
    }

    #[tokio::test]
    async fn REQ144_AC5_refus_de_whiteboards_illisibles() {
        let d = dossier("wb5");
        let c = ctx(&d);
        fs::write(d.join("a.jdiag"), DEUX).unwrap();
        for (texte, cause) in illisibles() {
            let w: Value = serde_json::from_str(texte).unwrap();
            let r = lancer_outil(
                &c,
                "whiteboard_write",
                json!({"path": "a.jdiag", "whiteboard": w}),
            )
            .await;
            assert!(r.echec && r.contenu.starts_with(cause), "{texte} -> {r:?}");
            assert_eq!(fs::read_to_string(d.join("a.jdiag")).unwrap(), DEUX);
            fs::write(d.join("m.jdiag"), texte).unwrap();
            let r = lancer_outil(&c, "whiteboard_read", json!({"path": "m.jdiag"})).await;
            assert!(r.echec && r.contenu.starts_with(cause), "{texte} -> {r:?}");
        }
        for w in [json!([]), json!("pas du json")] {
            let r = lancer_outil(
                &c,
                "whiteboard_write",
                json!({"path": "a.jdiag", "whiteboard": w}),
            )
            .await;
            assert_eq!(r, echec("The whiteboard must be an object."));
        }
        fs::write(d.join("m.jdiag"), "pas du json").unwrap();
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "m.jdiag"})).await;
        assert_eq!(r, echec("The file is not valid JSON."));
        assert_eq!(fs::read_to_string(d.join("a.jdiag")).unwrap(), DEUX);
    }

    const SPANS12: &str = "{\n  \"version\": 1,\n  \"boxes\": [\n    {\"id\": \"b1\", \"x\": 40, \"y\": 80, \"width\": 160, \"height\": 80, \"text\": \"Début du flux\", \"spans\": [{\"start\": 0, \"end\": 5, \"bold\": true, \"color\": \"red\"}, {\"start\": 9, \"end\": 13, \"italic\": true, \"underline\": true, \"strike\": true}]},\n    {\"id\": \"b2\", \"x\": 300, \"y\": 80, \"width\": 160, \"height\": 80, \"text\": \"Fin\"}\n  ],\n  \"links\": [\n    {\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\", \"color\": \"red\", \"text\": \"par mail\", \"spans\": [{\"start\": 4, \"end\": 8, \"bold\": true}], \"textSize\": \"large\"}\n  ]\n}\n";

    fn boite_spans(texte: &str, spans: Value) -> String {
        json!({"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":texte,"spans":spans}],"links":[]}).to_string()
    }

    fn lien_avec(extra: Value) -> String {
        let mut l = json!({"id":"l1","from":"b1","to":"b2"});
        l.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        json!({"version":1,"boxes":[{"id":"b1","x":1,"y":1,"width":1,"height":1,"text":""},{"id":"b2","x":1,"y":1,"width":1,"height":1,"text":""}],"links":[l]}).to_string()
    }

    #[test]
    fn REQ144_AC8_schema_des_parties_du_texte() {
        let defs = definitions();
        let ecriture = defs.iter().find(|d| d.nom == "whiteboard_write").unwrap();
        let wb = &ecriture.schema["properties"]["whiteboard"]["properties"];
        let couleurs = json!(["default", "blue", "green", "yellow", "orange", "red", "purple"]);
        for objets in ["boxes", "links"] {
            let spans = &wb[objets]["items"]["properties"]["spans"];
            assert_eq!(spans["type"], "array", "{objets}");
            let p = &spans["items"]["properties"];
            assert_eq!(p["start"]["type"], "integer");
            assert_eq!(p["end"]["type"], "integer");
            for b in ["bold", "italic", "underline", "strike"] {
                assert_eq!(p[b]["type"], "boolean", "{b}");
            }
            assert_eq!(p["color"]["enum"], couleurs);
        }
        let lien = &wb["links"]["items"]["properties"];
        assert_eq!(lien["text"]["type"], "string");
        assert_eq!(
            lien["textSize"]["enum"],
            json!(["normal", "small", "large", "xlarge"])
        );
        assert!(wb["boxes"]["items"]["properties"].get("text").is_some());
        assert!(wb["arrows"]["items"]["properties"].get("text").is_none());
        assert!(ecriture.description.contains("positions in characters"));
        assert!(ecriture.description.contains("end excluded"));
    }

    #[tokio::test]
    async fn REQ144_AC8_ecriture_et_lecture_des_parties_du_texte() {
        let d = dossier("wb8");
        let c = ctx(&d);
        ecrire_wb(&c, "a.jdiag", SPANS12).await;
        assert_eq!(
            fs::read_to_string(d.join("a.jdiag")).unwrap(),
            avec_m(SPANS12)
        );
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "a.jdiag"})).await;
        assert!(!r.echec);
        assert_eq!(r.contenu, avec_m(SPANS12));
        // AC-132-13 : autre ordre, parties qui se touchent, défauts, partie sans style, liste vide.
        let autre = SPANS12
            .replace(
                "\"spans\": [{\"start\": 0, \"end\": 5, \"bold\": true, \"color\": \"red\"}, {\"start\": 9, \"end\": 13, \"italic\": true, \"underline\": true, \"strike\": true}]",
                "\"spans\": [{\"start\": 9, \"end\": 13, \"strike\": true, \"italic\": true, \"underline\": true, \"bold\": false, \"color\": \"default\"}, {\"start\": 6, \"end\": 8, \"italic\": false}, {\"start\": 2, \"end\": 5, \"bold\": true, \"color\": \"red\"}, {\"start\": 0, \"end\": 2, \"color\": \"red\", \"bold\": true, \"inconnue\": 1}]",
            )
            .replace("\"text\": \"Fin\"}", "\"text\": \"Fin\", \"spans\": []}");
        let mut w: Value = serde_json::from_str(&autre).unwrap();
        w["model"] = json!("m");
        let r = lancer_outil(
            &c,
            "whiteboard_write",
            json!({"path": "b.jdiag", "whiteboard": w}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        assert_eq!(
            fs::read_to_string(d.join("b.jdiag")).unwrap(),
            avec_m(SPANS12)
        );
        fs::write(d.join("c.jdiag"), &autre).unwrap();
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "c.jdiag"})).await;
        assert_eq!(r.contenu, SPANS12);
        // Un lien sans texte est réécrit sans `text`.
        let r = ecrire_wb(&c, "d.jdiag", &lien_avec(json!({"text": ""}))).await;
        assert!(!r.echec, "{r:?}");
        assert!(fs::read_to_string(d.join("d.jdiag"))
            .unwrap()
            .contains("\"to\": \"b2\"}"));
        // Positions en caractères Unicode.
        let emoji = boite_spans("A😀B", json!([{"start": 2, "end": 3, "bold": true}]));
        let r = ecrire_wb(&c, "e.jdiag", &emoji).await;
        assert!(!r.echec, "{r:?}");
        assert!(fs::read_to_string(d.join("e.jdiag")).unwrap().contains(
            "\"text\": \"A😀B\", \"spans\": [{\"start\": 2, \"end\": 3, \"bold\": true}]}"
        ));
        // Une flèche libre qui porte text, spans ou textSize les voit ignorés.
        let libre = r#"{"version":1,"boxes":[],"links":[],"arrows":[{"id":"a1","x1":1,"y1":1,"x2":2,"y2":2,"text":3,"spans":{},"textSize":"tiny"}]}"#;
        let r = ecrire_wb(&c, "f.jdiag", libre).await;
        assert!(!r.echec, "{r:?}");
        assert!(!fs::read_to_string(d.join("f.jdiag"))
            .unwrap()
            .contains("text"));
    }

    #[tokio::test]
    async fn REQ144_AC8_refus_des_parties_du_texte() {
        let d = dossier("wb8r");
        let c = ctx(&d);
        fs::write(d.join("a.jdiag"), DEUX).unwrap();
        let t = "Début du flux";
        let refus = [
            (
                boite_spans(t, json!([{"start": 0, "end": 14, "bold": true}])),
                "boxes[0]: invalid spans.",
            ),
            (
                boite_spans(t, json!([{"start": 5, "end": 5, "bold": true}])),
                "boxes[0]: invalid spans.",
            ),
            (
                boite_spans(t, json!([{"start": -1, "end": 3, "bold": true}])),
                "boxes[0]: invalid spans.",
            ),
            (
                boite_spans(
                    t,
                    json!([{"start": 0, "end": 5, "bold": true}, {"start": 3, "end": 8, "italic": true}]),
                ),
                "boxes[0]: invalid spans.",
            ),
            (
                boite_spans(t, json!([{"start": 0, "end": 5, "bold": "yes"}])),
                "boxes[0]: invalid spans.",
            ),
            (
                boite_spans(t, json!([{"start": 0, "end": 5, "color": "pink"}])),
                "boxes[0]: invalid spans.",
            ),
            (
                boite_spans(t, json!([{"start": 1.5, "end": 5, "bold": true}])),
                "boxes[0]: invalid spans.",
            ),
            (boite_spans(t, json!({})), "boxes[0]: invalid spans."),
            (boite_spans(t, json!([3])), "boxes[0]: invalid spans."),
            (
                boite_spans("A😀B", json!([{"start": 0, "end": 4}])),
                "boxes[0]: invalid spans.",
            ),
            (
                lien_avec(json!({"text": 3})),
                "links[0]: missing or invalid text.",
            ),
            (
                lien_avec(json!({"text": "mail", "textSize": "tiny"})),
                "links[0]: invalid textSize.",
            ),
            (
                lien_avec(json!({"spans": [{"start": 0, "end": 1, "bold": true}]})),
                "links[0]: invalid spans.",
            ),
            (
                lien_avec(json!({"text": "mail", "spans": [{"start": 0, "end": 5}]})),
                "links[0]: invalid spans.",
            ),
        ];
        for (texte, cause) in refus {
            let w: Value = serde_json::from_str(&texte).unwrap();
            let r = lancer_outil(
                &c,
                "whiteboard_write",
                json!({"path": "a.jdiag", "whiteboard": w}),
            )
            .await;
            assert!(r.echec && r.contenu.starts_with(cause), "{texte} -> {r:?}");
            assert_eq!(fs::read_to_string(d.join("a.jdiag")).unwrap(), DEUX);
            fs::write(d.join("m.jdiag"), &texte).unwrap();
            let r = lancer_outil(&c, "whiteboard_read", json!({"path": "m.jdiag"})).await;
            assert!(r.echec && r.contenu.starts_with(cause), "{texte} -> {r:?}");
        }
    }

    #[tokio::test]
    async fn REQ144_AC6_refus_de_chemin() {
        let d = dossier("wb6");
        fs::create_dir_all(d.join("dossier.jdiag")).unwrap();
        let gros = fs::File::create(d.join("gros.jdiag")).unwrap();
        gros.set_len(20 * 1024 * 1024 + 1).unwrap();
        let c = ctx(&d);
        let w = json!({"version": 1, "model": "m", "boxes": [], "links": []});
        for nom in ["whiteboard_read", "whiteboard_write"] {
            let r = lancer_outil(&c, nom, json!({"whiteboard": w})).await;
            assert_eq!(r, echec("Missing or invalid argument: path."), "{nom}");
            let r = lancer_outil(&c, nom, json!({"path": "plan.json", "whiteboard": w})).await;
            assert_eq!(r, echec("The path must end with .jdiag."), "{nom}");
            let r = lancer_outil(&c, nom, json!({"path": "../x.jdiag", "whiteboard": w})).await;
            assert_eq!(r, echec("The path is outside the project."), "{nom}");
            let r = lancer_outil(&c, nom, json!({"path": "dossier.jdiag", "whiteboard": w})).await;
            assert!(r.echec, "{nom} {r:?}");
        }
        assert!(!d.parent().unwrap().join("x.jdiag").exists());
        assert!(!d.join("plan.json").exists());
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "absent.jdiag"})).await;
        assert_eq!(r, echec("File not found."));
        for (nom, a) in [
            ("whiteboard_read", json!({"path": "gros.jdiag"})),
            (
                "whiteboard_layout",
                json!({"path": "gros.jdiag", "mode": "route_links"}),
            ),
        ] {
            let r = lancer_outil(&c, nom, a).await;
            assert_eq!(r, echec("The file is larger than 20 MB."), "{nom}");
        }
        let r = lancer_outil(&c, "whiteboard_write", json!({"path": "sans.jdiag"})).await;
        assert_eq!(r, echec("Missing or invalid argument: whiteboard."));
        assert!(!d.join("sans.jdiag").exists());
        let r = lancer_outil(
            &c,
            "whiteboard_write",
            json!({"path": "PLAN.JDIAG", "whiteboard": w}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        let r = lancer_outil(&c, "whiteboard_read", json!({"path": "PLAN.JDIAG"})).await;
        assert!(!r.echec, "{r:?}");
    }

    #[test]
    fn REQ144_AC7_argument_principal_des_outils_whiteboard() {
        for nom in ["whiteboard_read", "whiteboard_write"] {
            assert_eq!(
                argument_principal(nom, &json!({"path": "docs/plan.jdiag"})),
                "docs/plan.jdiag"
            );
        }
    }

    #[tokio::test]
    async fn outil_inconnu_ou_argument_manquant() {
        let d = dossier("inconnu");
        let c = ctx(&d);
        let r = lancer_outil(&c, "rm", json!({})).await;
        assert_eq!((r.echec, r.contenu.as_str()), (true, "Unknown tool: rm."));
        let r = lancer_outil(&c, "read", json!({})).await;
        assert!(r.echec && r.contenu.contains("path"), "{r:?}");
    }

    #[tokio::test]
    async fn REQ057_AC1_read_entier_et_tranche() {
        let d = dossier("read");
        fs::write(d.join("a.txt"), "un\ndeux\ntrois\nquatre\n").unwrap();
        let c = ctx(&d);
        let r = lancer_outil(&c, "read", json!({"path": "a.txt"})).await;
        assert_eq!(r, ok("un\ndeux\ntrois\nquatre\n".into()));
        let r = lancer_outil(
            &c,
            "read",
            json!({"path": "a.txt", "offset": 2, "limit": 2}),
        )
        .await;
        assert_eq!(r, ok("deux\ntrois\n".into()));
        let r = lancer_outil(&c, "read", json!({"path": "a.txt", "offset": 3})).await;
        assert_eq!(r, ok("trois\nquatre\n".into()));
        let r = lancer_outil(&c, "read", json!({"path": "a.txt", "limit": 1})).await;
        assert_eq!(r, ok("un\n".into()));
    }

    #[tokio::test]
    async fn REQ057_AC1_read_refus_binaire_gros_absent_hors_projet_lien() {
        let d = dossier("refus");
        fs::write(d.join("bin"), [1u8, 0, 2]).unwrap();
        fs::write(d.join("gros"), vec![b'a'; 5 * 1024 * 1024 + 1]).unwrap();
        fs::write(d.parent().unwrap().join("dehors-refus.txt"), "secret").unwrap();
        std::os::unix::fs::symlink(d.parent().unwrap().join("dehors-refus.txt"), d.join("lien"))
            .unwrap();
        let c = ctx(&d);
        for (chemin, phrase) in [
            ("bin", "The file is binary."),
            ("gros", "The file is larger than 5 MB."),
            ("absent", "File not found."),
            ("../dehors-refus.txt", "The path is outside the project."),
            ("lien", "The path is outside the project."),
            ("/etc/passwd", "The path is outside the project."),
        ] {
            let r = lancer_outil(&c, "read", json!({"path": chemin})).await;
            assert_eq!(r, echec(phrase), "{chemin}");
        }
    }

    #[tokio::test]
    async fn REQ057_AC2_write_cree_les_parents_et_refuse_hors_projet() {
        let d = dossier("write");
        let c = ctx(&d);
        let r = lancer_outil(
            &c,
            "write",
            json!({"path": "a/b/c.txt", "content": "salut"}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        assert_eq!(fs::read_to_string(d.join("a/b/c.txt")).unwrap(), "salut");
        let r = lancer_outil(&c, "write", json!({"path": "a/b/c.txt", "content": "neuf"})).await;
        assert!(!r.echec);
        assert_eq!(fs::read_to_string(d.join("a/b/c.txt")).unwrap(), "neuf");
        let r = lancer_outil(
            &c,
            "write",
            json!({"path": "../hors-write.txt", "content": "x"}),
        )
        .await;
        assert_eq!(r, echec("The path is outside the project."));
        assert!(!d.parent().unwrap().join("hors-write.txt").exists());
        let r = lancer_outil(&c, "write", json!({"path": "a", "content": "x"})).await;
        assert_eq!(r, echec("The path is a directory."));
    }

    #[tokio::test]
    async fn REQ057_AC3_edit_unique_absent_multiple() {
        let d = dossier("edit");
        fs::write(d.join("f.txt"), "alpha beta alpha gamma").unwrap();
        let c = ctx(&d);
        let r = lancer_outil(
            &c,
            "edit",
            json!({"path": "f.txt", "old": "beta", "new": "BETA"}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        assert_eq!(
            fs::read_to_string(d.join("f.txt")).unwrap(),
            "alpha BETA alpha gamma"
        );
        let r = lancer_outil(
            &c,
            "edit",
            json!({"path": "f.txt", "old": "zzz", "new": "x"}),
        )
        .await;
        assert_eq!(r, echec("The passage was not found in the file."));
        let r = lancer_outil(
            &c,
            "edit",
            json!({"path": "f.txt", "old": "alpha", "new": "x"}),
        )
        .await;
        assert!(r.echec && r.contenu.contains("2 times"), "{r:?}");
        assert_eq!(
            fs::read_to_string(d.join("f.txt")).unwrap(),
            "alpha BETA alpha gamma"
        );
    }

    #[tokio::test]
    async fn REQ057_AC8_write_et_edit_refusent_dot_git() {
        let d = dossier("dotgit");
        let (projet, wt) = (d.join("projet"), d.join("wt"));
        fs::create_dir_all(&projet).unwrap();
        git(&projet, &["init", "-q"]);
        git(&projet, &["commit", "-q", "--allow-empty", "-m", "un"]);
        git(&projet, &["worktree", "add", "-q", "../wt"]);
        // Sous-module : son dépôt, donné comme worktree, est sous le `.git` du parent.
        let sup = d.join("sup");
        fs::create_dir_all(&sup).unwrap();
        git(&sup, &["init", "-q"]);
        let ajout = ["submodule", "add", "-q", "../projet", "sub"];
        git(
            &sup,
            &[&["-c", "protocol.file.allow=always"], &ajout[..]].concat(),
        );
        let module = sup.join(".git/modules/sub");
        let config_module = fs::read_to_string(module.join("config")).unwrap();
        let absolu = projet.join(".git/config").display().to_string();
        std::os::unix::fs::symlink(".git", projet.join("lien")).unwrap();
        std::os::unix::fs::symlink(".git/config", projet.join("lien-config")).unwrap();
        let config = fs::read_to_string(projet.join(".git/config")).unwrap();
        let fichier_git = fs::read_to_string(wt.join(".git")).unwrap();
        let refus = echec("Writing inside .git is not allowed.");

        let principal = ctx(&projet);
        let autre = ctx(&wt);
        let sous_module = ctx(&sup.join("sub"));
        for (c, chemin) in [
            (&principal, ".git/config"),
            (&principal, "./.git/config"),
            (&principal, "sous/.git/hooks/pre-commit"),
            (&principal, ".GIT/config"),
            (&principal, "lien/config"),
            (&principal, "lien-config"),
            (&autre, ".git"),
            (&autre, "../projet/.git/config"),
            (&sous_module, "../.git/modules/sub/config"),
            (&sous_module, "../.GIT/modules/sub/config"),
            (&sous_module, "../.git/modules/sub/hooks/pre-commit"),
            (&principal, absolu.as_str()),
        ] {
            let r = lancer_outil(c, "write", json!({"path": chemin, "content": "x"})).await;
            assert_eq!(r, refus, "write {chemin}");
            let a = json!({"path": chemin, "old": "[core]", "new": "x"});
            let r = lancer_outil(c, "edit", a).await;
            assert_eq!(r, refus, "edit {chemin}");
        }
        assert_eq!(
            fs::read_to_string(projet.join(".git/config")).unwrap(),
            config
        );
        assert_eq!(fs::read_to_string(wt.join(".git")).unwrap(), fichier_git);
        assert_eq!(
            fs::read_to_string(module.join("config")).unwrap(),
            config_module
        );
        assert!(!module.join("hooks/pre-commit").exists());
        assert!(!projet.join("sous").exists());
        assert!(!projet.join(".GIT").exists());

        for chemin in [".gitignore", ".github/ci.yml", "depot.git/a.txt"] {
            let a = json!({"path": chemin, "content": "un"});
            let r = lancer_outil(&principal, "write", a).await;
            assert!(!r.echec, "write {chemin}: {r:?}");
            let a = json!({"path": chemin, "old": "un", "new": "deux"});
            let r = lancer_outil(&principal, "edit", a).await;
            assert!(!r.echec, "edit {chemin}: {r:?}");
            assert_eq!(fs::read_to_string(projet.join(chemin)).unwrap(), "deux");
        }
    }

    #[tokio::test]
    async fn REQ057_AC4_bash_sortie_ordonnee_et_code() {
        let d = dossier("bash");
        fs::write(d.join("marque"), "").unwrap();
        let c = ctx(&d);
        let r = lancer_outil(
            &c,
            "bash",
            json!({"command": "echo un; echo deux >&2; echo trois; ls"}),
        )
        .await;
        assert!(
            r.contenu.eq("un\ndeux\ntrois\nmarque\nExit code: 0"),
            "{r:?}"
        );
        let r = lancer_outil(&c, "bash", json!({"command": "echo ok"})).await;
        assert_eq!(r, ok("ok\nExit code: 0".into()));
        let r = lancer_outil(&c, "bash", json!({"command": "echo mal >&2; exit 3"})).await;
        assert_eq!(r, echec("mal\nExit code: 3"));
        let r = lancer_outil(&c, "bash", json!({"command": "pwd"})).await;
        assert_eq!(r, ok(format!("{}\nExit code: 0", d.display())));
    }

    #[tokio::test]
    async fn REQ057_AC4_bash_tue_apres_la_limite_avec_ses_enfants() {
        let d = dossier("limite");
        let mut c = ctx(&d);
        c.limites.bash = Duration::from_secs(1);
        let r = lancer_outil(
            &c,
            "bash",
            json!({"command": "echo debut; sleep 30 & echo $! > enfant; echo $$ > shell; sleep 30"}),
        )
        .await;
        assert_eq!(r, echec("debut\nCommand killed after 1 s."));
        for f in ["enfant", "shell"] {
            let pid: i32 = fs::read_to_string(d.join(f))
                .unwrap()
                .trim()
                .parse()
                .unwrap();
            tokio::time::sleep(Duration::from_millis(100)).await;
            assert!(!vivant(pid), "{f} ({pid}) vit encore");
        }
    }

    #[tokio::test]
    async fn REQ057_AC4_bash_abandon_tue_le_groupe() {
        let d = dossier("abandon");
        let c = ctx(&d);
        let projet = d.clone();
        let tache = tokio::spawn(async move {
            executer(
                "bash",
                &json!({"command": "sleep 30 & echo $! > enfant; sleep 30"}),
                &c,
            )
            .await
        });
        let mut pid = None;
        for _ in 0..100 {
            if let Ok(s) = fs::read_to_string(projet.join("enfant")) {
                if let Ok(p) = s.trim().parse::<i32>() {
                    pid = Some(p);
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let pid = pid.expect("la commande n'a pas démarré");
        assert!(vivant(pid));
        tache.abort();
        let _ = tache.await;
        for _ in 0..40 {
            if !vivant(pid) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("l'enfant {pid} vit encore après l'abandon");
    }

    #[tokio::test]
    async fn REQ057_AC4_sortie_coupee_garde_la_fin() {
        let d = dossier("coupe");
        let c = ctx(&d);
        let r = lancer_outil(&c, "bash", json!({"command": "seq 1 20000"})).await;
        assert!(!r.echec);
        let corps = r.contenu.strip_suffix("\nExit code: 0").unwrap();
        let (tete, reste) = corps.split_once('\n').unwrap();
        assert_eq!(tete, "[output truncated: last 30000 characters]");
        // 30 000 caractères de sortie, dont le saut de ligne final retiré avec « Exit code ».
        assert_eq!(reste.chars().count(), 29_999);
        assert!(
            reste.ends_with("\n19999\n20000"),
            "{:?}",
            &reste[reste.len() - 20..]
        );
        let r = lancer_outil(&c, "bash", json!({"command": "seq 1 100"})).await;
        assert!(!r.contenu.contains("truncated"));
    }

    #[tokio::test]
    async fn REQ236_AC1_a_AC5_grep() {
        let d = dossier("grep");
        git(&d, &["init", "-q"]);
        fs::create_dir_all(d.join("src")).unwrap();
        fs::create_dir_all(d.join("cible")).unwrap();
        fs::write(d.join("src/main.rs"), "// a\n\nfn main() {\n}\n").unwrap();
        fs::write(d.join("notes.md"), "x\nbla FN MAIN\n").unwrap();
        fs::write(d.join("src/lisez.md"), "fn main\n").unwrap();
        fs::write(d.join("cible/i.rs"), "fn main\n").unwrap();
        fs::write(d.join(".gitignore"), "cible/\n").unwrap();
        fs::write(d.join("bin.dat"), b"fn main\0").unwrap();
        fs::write(
            d.join("gros.txt"),
            format!("fn main{}", " ".repeat(5_300_000)),
        )
        .unwrap();
        let c = ctx(&d);
        let g = |v: Value| {
            let c = &c;
            async move { lancer_outil(c, "grep", v).await }
        };
        // REQ236_AC1 et AC3 : casse, ignorés, binaire, gros fichier
        let r = g(json!({"pattern": "fn main"})).await;
        assert_eq!(
            r,
            ok("notes.md:2:5: bla FN MAIN\nsrc/lisez.md:1:1: fn main\nsrc/main.rs:3:1: fn main() {"
                .into())
        );
        let r = g(json!({"pattern": "fn main", "case_sensitive": true})).await;
        assert_eq!(
            r,
            ok("src/lisez.md:1:1: fn main\nsrc/main.rs:3:1: fn main() {".into())
        );
        // REQ236_AC3 : filtre
        let r = g(json!({"pattern": "fn main", "glob": "src/**/*.rs"})).await;
        assert_eq!(r, ok("src/main.rs:3:1: fn main() {".into()));
        let r = g(json!({"pattern": "fn main", "glob": "src/["})).await;
        assert!(r.echec && r.contenu.starts_with("Invalid glob: "), "{r:?}");
        // REQ236_AC2
        let r = g(json!({"pattern": r"fn\s+\w+\(", "regex": true})).await;
        assert_eq!(r, ok("src/main.rs:3:1: fn main() {".into()));
        let r = g(json!({"pattern": "(", "regex": true})).await;
        assert!(
            r.echec && r.contenu.starts_with("Invalid regular expression: "),
            "{r:?}"
        );
        fs::write(d.join("pts.txt"), "axb(\nz a.b( z\n").unwrap();
        let r = g(json!({"pattern": "a.b(", "glob": "pts.txt"})).await;
        assert_eq!(r, ok("pts.txt:2:3: z a.b( z".into()));
        // REQ236_AC4
        let r = g(json!({"pattern": "introuvable"})).await;
        assert_eq!(r, ok("No matches.".into()));
        for p in [json!({"pattern": ""}), json!({})] {
            assert_eq!(g(p).await, echec("Missing or invalid argument: pattern."));
        }
        let mille = "ok\n".repeat(501);
        fs::write(d.join("beaucoup.txt"), mille).unwrap();
        let r = g(json!({"pattern": "ok", "glob": "beaucoup.txt"})).await;
        let lignes: Vec<&str> = r.contenu.lines().collect();
        assert_eq!(lignes.len(), 501);
        assert_eq!(lignes[499], "beaucoup.txt:500:1: ok");
        assert_eq!(
            lignes[500],
            "Only the first 500 matching lines are shown. Narrow the search."
        );
        // REQ236_AC5
        fs::write(d.join("u.txt"), "let é = \"fn main\";\n").unwrap();
        let r = g(json!({"pattern": "fn main", "glob": "u.txt"})).await;
        assert_eq!(r, ok("u.txt:1:10: let é = \"fn main\";".into()));
        fs::write(
            d.join("l.txt"),
            format!("{}fn main{}\n", "a".repeat(500), "b".repeat(500)),
        )
        .unwrap();
        let r = g(json!({"pattern": "fn main", "glob": "l.txt"})).await;
        let (_, texte) = r.contenu.split_once(": ").unwrap();
        assert!(r.contenu.starts_with("l.txt:1:501: "), "{r:?}");
        assert_eq!(texte.chars().count(), 300);
        assert!(texte.contains("fn main"));
    }

    #[tokio::test]
    async fn REQ057_AC5_glob_motif_sans_ignores_et_limite() {
        let d = dossier("glob");
        git(&d, &["init", "-q"]);
        fs::create_dir_all(d.join("src/sous")).unwrap();
        fs::create_dir_all(d.join("cible")).unwrap();
        for f in [
            "src/a.rs",
            "src/sous/b.rs",
            "src/c.txt",
            "cible/x.rs",
            "racine.rs",
        ] {
            fs::write(d.join(f), "").unwrap();
        }
        fs::write(d.join(".gitignore"), "cible/\n").unwrap();
        let c = ctx(&d);
        let r = lancer_outil(&c, "glob", json!({"pattern": "src/**/*.rs"})).await;
        assert_eq!(r, ok("src/a.rs\nsrc/sous/b.rs".into()));
        let r = lancer_outil(&c, "glob", json!({"pattern": "**/*.rs"})).await;
        assert_eq!(r, ok("racine.rs\nsrc/a.rs\nsrc/sous/b.rs".into()));
        let r = lancer_outil(&c, "glob", json!({"pattern": "*.zzz"})).await;
        assert_eq!(r, ok("No matching files.".into()));
        let r = lancer_outil(&c, "glob", json!({"pattern": "[a"})).await;
        assert_eq!(r, echec("Invalid glob pattern."));
        fs::create_dir_all(d.join("beaucoup")).unwrap();
        for i in 0..501 {
            fs::write(d.join(format!("beaucoup/f{i:03}.dat")), "").unwrap();
        }
        let r = lancer_outil(&c, "glob", json!({"pattern": "beaucoup/*.dat"})).await;
        let lignes: Vec<&str> = r.contenu.lines().collect();
        assert_eq!(lignes.len(), 501);
        assert_eq!(lignes[500], "[500 first matches]");
        assert_eq!(lignes[499], "beaucoup/f499.dat");
    }

    #[tokio::test]
    async fn outils_web_par_executer() {
        let d = dossier("web");
        let mut c = ctx(&d);
        let ferme = crate::opencode::port_libre().unwrap();
        c.limites.recherche = format!("http://127.0.0.1:{ferme}/html/");
        let r = lancer_outil(&c, "webfetch", json!({"url": "ftp://x"})).await;
        assert!(r.echec);
        let r = lancer_outil(&c, "websearch", json!({"query": "x"})).await;
        assert!(r.echec && r.contenu.starts_with("Request failed"), "{r:?}");
    }

    fn agent_json(d: &Path, dossier: &str) -> Value {
        let o = fs::read(d.join(".yaide/agents").join(dossier).join("agent.json")).unwrap();
        serde_json::from_slice(&o).unwrap()
    }

    fn md(d: &Path, dossier: &str, f: &str) -> String {
        fs::read_to_string(d.join(".yaide/agents").join(dossier).join(f)).unwrap()
    }

    #[tokio::test]
    async fn REQ097_AC2_list_agents() {
        let d = dossier("list-agents");
        let c = ctx(&d);
        let r = lancer_outil(&c, "list_agents", json!({})).await;
        let v: Value = serde_json::from_str(&r.contenu).unwrap();
        assert!(!r.echec);
        assert_eq!(v["agents"], json!([]));
        assert_eq!(
            v["colors"],
            json!(["violet", "vert", "orange", "rose", "sarcelle", "gris"])
        );
        assert!(!d.join(".yaide").exists());
        c.reglages
            .enregistrer_profil(
                &json!({"nom": "Rapide", "provider": "openai", "modele": "m1", "defaut": true}),
            )
            .unwrap();
        for (n, couleur) in [("Zèbre", "vert"), ("alpha", "rose")] {
            let r = lancer_outil(
                &c,
                "save_agent",
                json!({"name": n, "color": couleur, "avatar": "🦉"}),
            )
            .await;
            assert!(!r.echec, "{r:?}");
        }
        fs::create_dir_all(d.join(".yaide/agents/casse")).unwrap();
        fs::write(d.join(".yaide/agents/casse/agent.json"), "{").unwrap();
        let r = lancer_outil(&c, "list_agents", json!({})).await;
        let v: Value = serde_json::from_str(&r.contenu).unwrap();
        let a = v["agents"].as_array().unwrap();
        assert_eq!(a.len(), 2);
        assert_eq!(
            a[0],
            json!({"folder": "alpha", "name": "alpha", "avatar": "🦉", "color": "rose", "profile": "",
                "persona": ".yaide/agents/alpha/PERSONA.md", "instructions": ".yaide/agents/alpha/AGENTS.md"})
        );
        assert_eq!(a[1]["name"], "Zèbre");
        assert_eq!(v["unreadable"], json!([".yaide/agents/casse/agent.json"]));
        let p = &v["profiles"][0];
        assert_eq!(
            (p["name"].as_str(), p["model"].as_str()),
            (Some("Rapide"), Some("m1"))
        );
        assert_eq!(p["default"], true);
        assert!(p["id"].is_string());
        assert!(!r.contenu.contains("cle") && !r.contenu.contains("key"));
    }

    #[tokio::test]
    async fn REQ254_AC2_list_agent_templates() {
        let d = dossier("list-templates");
        let c = ctx(&d);
        let r = lancer_outil(&c, "list_agent_templates", json!({})).await;
        assert!(!r.echec, "{r:?}");
        let v: Value = serde_json::from_str(&r.contenu).unwrap();
        let l = v["templates"].as_array().unwrap();
        assert_eq!(l.len(), 24);
        for (e, t) in l.iter().zip(templates::TEMPLATES) {
            assert_eq!(
                *e,
                json!({"id": t.id, "name": t.nom, "category": t.categorie,
                    "description": t.description, "avatar": t.avatar, "color": t.couleur})
            );
        }
        assert!(!r
            .contenu
            .contains(templates::trouver("juriste").unwrap().persona));
        assert!(!d.join(".yaide").exists());
    }

    #[tokio::test]
    async fn REQ254_AC3_AC4_save_agent_avec_template() {
        let d = dossier("save-template");
        let c = ctx(&d);
        let t = templates::trouver("juriste").unwrap();
        let r = lancer_outil(&c, "save_agent", json!({"template": "juriste"})).await;
        assert!(!r.echec, "{r:?}");
        let v: Value = serde_json::from_str(&r.contenu).unwrap();
        assert_eq!(v["folder"], "juriste");
        let j = agent_json(&d, "juriste");
        assert_eq!(
            (
                j["nom"].as_str(),
                j["avatar"].as_str(),
                j["couleur"].as_str()
            ),
            (Some(t.nom), Some(t.avatar), Some(t.couleur))
        );
        assert!(j.get("profil").is_none());
        assert_eq!(md(&d, "juriste", "AGENTS.md"), t.instructions);
        assert_eq!(md(&d, "juriste", "PERSONA.md"), t.persona);
        let r = lancer_outil(
            &c,
            "save_agent",
            json!({"template": "juriste", "name": "Conseil", "color": "gris", "persona": "persona-9"}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        let v: Value = serde_json::from_str(&r.contenu).unwrap();
        assert_eq!(
            (v["folder"].as_str(), v["color"].as_str()),
            (Some("conseil"), Some("gris"))
        );
        let j = agent_json(&d, "conseil");
        assert_eq!(
            (j["nom"].as_str(), j["couleur"].as_str()),
            (Some("Conseil"), Some("gris"))
        );
        assert_eq!(j["avatar"], t.avatar);
        assert_eq!(md(&d, "conseil", "PERSONA.md"), "persona-9");
        assert_eq!(md(&d, "conseil", "AGENTS.md"), t.instructions);
    }

    #[tokio::test]
    async fn REQ254_AC5_refus_du_template() {
        let d = dossier("save-template-refus");
        let c = ctx(&d);
        let r = lancer_outil(&c, "save_agent", json!({"template": "inconnu"})).await;
        assert!(r.echec);
        let ids: Vec<&str> = templates::TEMPLATES.iter().map(|t| t.id).collect();
        assert_eq!(
            r.contenu,
            format!("Unknown template; allowed templates: {}.", ids.join(", "))
        );
        assert!(!d.join(".yaide").exists());
        let r = lancer_outil(&c, "save_agent", json!({"name": "Un"})).await;
        assert!(!r.echec, "{r:?}");
        let r = lancer_outil(
            &c,
            "save_agent",
            json!({"template": "juriste", "folder": "un"}),
        )
        .await;
        assert!(r.echec && r.contenu.contains("not with folder"), "{r:?}");
        let r = lancer_outil(
            &c,
            "save_agent",
            json!({"template": "juriste", "name": "UN"}),
        )
        .await;
        assert!(r.echec, "{r:?}");
        assert_eq!(
            r.contenu,
            "The name is empty or already used by another agent."
        );
        let r = lancer_outil(&c, "save_agent", json!({"template": "juriste"})).await;
        assert!(!r.echec, "{r:?}");
        let r = lancer_outil(&c, "save_agent", json!({"template": "juriste"})).await;
        assert!(r.echec, "{r:?}");
        assert_eq!(
            r.contenu,
            "The name is empty or already used by another agent."
        );
        assert!(!d.join(".yaide/agents/juriste-2").exists());
        let dossiers: Vec<_> = fs::read_dir(d.join(".yaide/agents")).unwrap().collect();
        assert_eq!(dossiers.len(), 2);
    }

    #[tokio::test]
    async fn REQ097_AC3_creation() {
        let d = dossier("save-creation");
        let c = ctx(&d);
        let r = lancer_outil(
            &c,
            "save_agent",
            json!({"name": "Relecteur", "persona": "persona-1", "instructions": "memoire-2"}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        let v: Value = serde_json::from_str(&r.contenu).unwrap();
        assert_eq!(v["folder"], "relecteur");
        let j = agent_json(&d, "relecteur");
        assert_eq!(
            (j["nom"].as_str(), j["couleur"].as_str()),
            (Some("Relecteur"), Some("violet"))
        );
        assert_eq!(j["avatar"], "");
        assert!(j.get("profil").is_none());
        assert_eq!(md(&d, "relecteur", "PERSONA.md"), "persona-1");
        assert_eq!(md(&d, "relecteur", "AGENTS.md"), "memoire-2");
        let r = lancer_outil(&c, "save_agent", json!({"name": "Autre"})).await;
        assert!(!r.echec, "{r:?}");
        assert_eq!(md(&d, "autre", "PERSONA.md"), "");
        assert_eq!(md(&d, "autre", "AGENTS.md"), "");
    }

    #[tokio::test]
    async fn REQ163_AC4_save_agent_garde_les_declencheurs_et_list_agents_ne_les_rend_pas() {
        let d = dossier("save-declencheurs");
        let c = ctx(&d);
        let decl = json!([{"type": "fichier", "chemin": "docs/a.md"}, {"type": "commit"}]);
        c.agents
            .enregistrer(
                &json!({"nom": "Relecteur", "couleur": "violet", "declencheurs": decl}),
                true,
            )
            .unwrap();
        let r = lancer_outil(
            &c,
            "save_agent",
            json!({"folder": "relecteur", "color": "vert"}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        let j = agent_json(&d, "relecteur");
        assert_eq!(j["couleur"], "vert");
        assert_eq!(j["declencheurs"], decl);
        let r = lancer_outil(&c, "list_agents", json!({})).await;
        assert!(!r.contenu.contains("declencheurs") && !r.contenu.contains("docs/a.md"));
    }

    #[tokio::test]
    async fn REQ288_AC7_save_agent_ne_donne_jamais_l_accord() {
        let d = dossier("save-accord");
        let c = ctx(&d);
        let decl = json!([{"type": "commit"}]);
        c.agents
            .enregistrer(
                &json!({"nom": "Relecteur", "couleur": "violet", "declencheurs": decl}),
                false,
            )
            .unwrap();
        assert!(c.agents.en_attente(&c.agents.lire("relecteur").unwrap()));
        let r = lancer_outil(
            &c,
            "save_agent",
            json!({"folder": "relecteur", "color": "vert"}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        let a = c.agents.lire("relecteur").unwrap();
        assert_eq!(a.couleur, "vert");
        assert!(c.agents.en_attente(&a));
    }

    #[tokio::test]
    async fn REQ174_AC5_save_agent_garde_le_declencheur_planification() {
        let d = dossier("save-planification");
        let c = ctx(&d);
        let decl = json!([{"type": "planification", "cron": "0 9 * * 1-5"}]);
        c.agents
            .enregistrer(
                &json!({"nom": "Relecteur", "couleur": "violet", "declencheurs": decl}),
                true,
            )
            .unwrap();
        let r = lancer_outil(
            &c,
            "save_agent",
            json!({"folder": "relecteur", "color": "vert"}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        let j = agent_json(&d, "relecteur");
        assert_eq!(j["couleur"], "vert");
        assert_eq!(j["declencheurs"], decl);
    }

    #[tokio::test]
    async fn REQ097_AC4_modification() {
        let d = dossier("save-modif");
        let c = ctx(&d);
        c.reglages
            .enregistrer_profil(&json!({"nom": "P", "provider": "openai", "modele": "m"}))
            .unwrap();
        let pid = c.reglages.ids_profils().remove(0);
        lancer_outil(
            &c,
            "save_agent",
            json!({"name": "Relecteur", "avatar": "QA", "profile": pid, "persona": "p", "instructions": "i"}),
        )
        .await;
        let avant = agent_json(&d, "relecteur");
        let r = lancer_outil(
            &c,
            "save_agent",
            json!({"folder": "relecteur", "color": "vert"}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        let mut attendu = avant.clone();
        attendu["couleur"] = "vert".into();
        assert_eq!(agent_json(&d, "relecteur"), attendu);
        assert_eq!(md(&d, "relecteur", "PERSONA.md"), "p");
        assert_eq!(md(&d, "relecteur", "AGENTS.md"), "i");
        let r = lancer_outil(
            &c,
            "save_agent",
            json!({"folder": "relecteur", "name": "Correcteur"}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        assert!(d.join(".yaide/agents/relecteur").is_dir());
        assert!(!d.join(".yaide/agents/correcteur").exists());
        assert_eq!(agent_json(&d, "relecteur")["nom"], "Correcteur");
        lancer_outil(
            &c,
            "save_agent",
            json!({"folder": "relecteur", "persona": "neuf"}),
        )
        .await;
        assert_eq!(md(&d, "relecteur", "PERSONA.md"), "neuf");
        assert_eq!(md(&d, "relecteur", "AGENTS.md"), "i");
        let r = lancer_outil(
            &c,
            "save_agent",
            json!({"folder": "relecteur", "profile": ""}),
        )
        .await;
        assert!(!r.echec, "{r:?}");
        assert!(agent_json(&d, "relecteur").get("profil").is_none());
    }

    #[tokio::test]
    async fn REQ097_AC5_refus_sans_rien_ecrire() {
        let d = dossier("save-refus");
        let c = ctx(&d);
        let r = lancer_outil(&c, "save_agent", json!({"name": "Relecteur"})).await;
        assert!(!r.echec);
        let instantane = |d: &Path| {
            let mut v = Vec::new();
            for e in walk(&d.join(".yaide")) {
                v.push((e.clone(), fs::read(&e).unwrap_or_default()));
            }
            v.sort();
            v
        };
        let avant = instantane(&d);
        let refus = [
            (json!({"persona": "x"}), "required"),
            (json!({"name": "  "}), "required"),
            (json!({"name": "RELECTEUR", "persona": "x"}), "already used"),
            (
                json!({"name": "N", "avatar": "ABC", "persona": "x"}),
                "avatar",
            ),
            (
                json!({"name": "N", "color": "bleu", "persona": "x"}),
                "violet, vert, orange, rose, sarcelle, gris",
            ),
            (
                json!({"name": "N", "profile": "zzz", "persona": "x"}),
                "Unknown profile",
            ),
            (
                json!({"folder": "inconnu", "persona": "x"}),
                "Unknown agent folder",
            ),
            (
                json!({"folder": "../x", "persona": "x"}),
                "Unknown agent folder",
            ),
            (
                json!({"folder": "relecteur", "name": 3}),
                "Invalid argument",
            ),
            (
                json!({"folder": "relecteur", "avatar": "ABC", "persona": "x"}),
                "avatar",
            ),
        ];
        for (a, mot) in refus {
            let r = lancer_outil(&c, "save_agent", a.clone()).await;
            assert!(r.echec && r.contenu.contains(mot), "{a} : {r:?}");
        }
        assert_eq!(instantane(&d), avant);
        assert!(!d.join(".yaide/agents/n").exists());
        for av in ["🦉", "QA", "👨‍👩‍👧", "🇫🇷", "👍🏽", "é"] {
            let r = lancer_outil(
                &c,
                "save_agent",
                json!({"name": format!("a{av}"), "avatar": av}),
            )
            .await;
            assert!(!r.echec, "{av} : {r:?}");
        }
        for av in ["🇫🇷🇫🇷🇫", "🦉🦉🦉", "ABC"] {
            let r = lancer_outil(&c, "save_agent", json!({"name": "z", "avatar": av})).await;
            assert!(r.echec, "{av}");
        }
    }

    fn walk(d: &Path) -> Vec<PathBuf> {
        let mut v = Vec::new();
        for e in fs::read_dir(d).into_iter().flatten().flatten() {
            if e.path().is_dir() {
                v.extend(walk(&e.path()));
            } else {
                v.push(e.path());
            }
        }
        v
    }

    use super::jkbn::exemples::{autre, KB_DEUX, KB_LANES, KB_VIDE};

    async fn kb_ecrire(c: &Contexte, chemin: &str, k: Value) -> Resultat {
        lancer_outil(c, "kanban_write", json!({"path": chemin, "kanban": k})).await
    }

    #[tokio::test]
    async fn REQ214_AC2_ecriture_avec_dossiers_et_nombres() {
        let d = dossier("kb2");
        let c = ctx(&d);
        let k: Value = serde_json::from_str(KB_DEUX).unwrap();
        let r = kb_ecrire(&c, "docs/suivi.jkbn", k).await;
        assert_eq!(
            r,
            ok("Wrote docs/suivi.jkbn: 2 columns, 0 lanes, 2 cards.".into())
        );
        assert_eq!(
            fs::read_to_string(d.join("docs/suivi.jkbn")).unwrap(),
            KB_DEUX
        );
        let k: Value = serde_json::from_str(KB_LANES).unwrap();
        let r = kb_ecrire(&c, "docs/suivi.jkbn", k).await;
        assert_eq!(
            r,
            ok("Wrote docs/suivi.jkbn: 2 columns, 2 lanes, 2 cards.".into())
        );
        assert_eq!(
            fs::read_to_string(d.join("docs/suivi.jkbn")).unwrap(),
            KB_LANES
        );
    }

    #[tokio::test]
    async fn REQ214_AC3_defauts_autre_ordre_cle_inconnue_et_lecture() {
        let d = dossier("kb3");
        let c = ctx(&d);
        let autre = autre();
        assert!(!kb_ecrire(&c, "a.jkbn", autre.clone()).await.echec);
        assert_eq!(fs::read_to_string(d.join("a.jkbn")).unwrap(), KB_DEUX);
        let lire = |p: &'static str| lancer_outil(&c, "kanban_read", json!({"path": p}));
        assert_eq!(lire("a.jkbn").await, ok(KB_DEUX.into()));
        fs::write(d.join("b.jkbn"), autre.to_string()).unwrap();
        assert_eq!(lire("b.jkbn").await, ok(KB_DEUX.into()));
        fs::write(d.join("c.jkbn"), "").unwrap();
        assert_eq!(lire("c.jkbn").await, ok(KB_VIDE.into()));
    }

    #[tokio::test]
    async fn REQ214_AC4_refus_de_kanbans_illisibles() {
        let d = dossier("kb4");
        let c = ctx(&d);
        fs::write(d.join("a.jkbn"), KB_DEUX).unwrap();
        let col = r#""columns":[{"id":"c","name":"A"}]"#;
        let carte = |c: &str| format!(r#"{{"version":1,{col},"cards":[{c}]}}"#);
        let lane = |c: &str| {
            format!(r#"{{"version":1,{col},"lanes":[{{"id":"lane1","name":"L"}}],"cards":[{c}]}}"#)
        };
        let cas = [
            (
                r#"{"version":2,"columns":[],"cards":[]}"#.to_string(),
                "version must be 1.",
            ),
            (
                carte(r#"{"id":"k","column":"c"}"#),
                "cards[0]: missing or invalid name.",
            ),
            (
                carte(r#"{"id":"k","column":"c","name":3}"#),
                "cards[0]: missing or invalid name.",
            ),
            (
                carte(r#"{"id":"k","column":"c","name":"x","description":1}"#),
                "cards[0]: invalid description.",
            ),
            (
                carte(r#"{"id":"k","column":"col9","name":"x"}"#),
                "cards[0]: unknown column col9.",
            ),
            (
                carte(
                    r#"{"id":"card1","column":"c","name":"x"},{"id":"card1","column":"c","name":"y"}"#,
                ),
                "duplicate id card1.",
            ),
            (
                carte(r#"{"id":"k","column":"c","name":"x","color":"pink"}"#),
                "cards[0]: invalid color.",
            ),
            (
                lane(r#"{"id":"k","column":"c","name":"x"}"#),
                "cards[0]: missing or invalid lane.",
            ),
            (
                carte(r#"{"id":"k","column":"c","lane":"lane1","name":"x"}"#),
                "cards[0]: lane given but the kanban has no lanes.",
            ),
            (
                r#"{"version":1,"columns":[],"lanes":{},"cards":[]}"#.to_string(),
                "lanes must be a list.",
            ),
        ];
        for (texte, cause) in cas {
            let k: Value = serde_json::from_str(&texte).unwrap();
            assert_eq!(kb_ecrire(&c, "a.jkbn", k).await, echec(cause), "{texte}");
            assert_eq!(fs::read_to_string(d.join("a.jkbn")).unwrap(), KB_DEUX);
            fs::write(d.join("m.jkbn"), &texte).unwrap();
            let r = lancer_outil(&c, "kanban_read", json!({"path": "m.jkbn"})).await;
            assert_eq!(r, echec(cause), "{texte}");
        }
        for k in [json!([]), json!("pas du json")] {
            assert_eq!(
                kb_ecrire(&c, "a.jkbn", k).await,
                echec("The kanban must be an object.")
            );
        }
        fs::write(d.join("m.jkbn"), "[]").unwrap();
        let r = lancer_outil(&c, "kanban_read", json!({"path": "m.jkbn"})).await;
        assert_eq!(r, echec("The kanban must be an object."));
        fs::write(d.join("m.jkbn"), "pas du json").unwrap();
        let r = lancer_outil(&c, "kanban_read", json!({"path": "m.jkbn"})).await;
        assert_eq!(r, echec("The file is not valid JSON."));
        assert_eq!(fs::read_to_string(d.join("a.jkbn")).unwrap(), KB_DEUX);
    }

    #[tokio::test]
    async fn REQ214_AC5_refus_de_chemins_et_argument_principal() {
        let d = dossier("kb5");
        let c = ctx(&d);
        let k: Value = serde_json::from_str(KB_DEUX).unwrap();
        fs::create_dir(d.join("dos.jkbn")).unwrap();
        let ecr = |a: Value| lancer_outil(&c, "kanban_write", a);
        let lec = |a: Value| lancer_outil(&c, "kanban_read", a);
        let manque = "Missing or invalid argument: path.";
        assert_eq!(ecr(json!({"kanban": k})).await, echec(manque));
        assert_eq!(lec(json!({})).await, echec(manque));
        let ext = echec("The path must end with .jkbn.");
        assert_eq!(ecr(json!({"path": "suivi.json", "kanban": k})).await, ext);
        assert_eq!(lec(json!({"path": "suivi.json"})).await, ext);
        let hors = echec("The path is outside the project.");
        assert_eq!(ecr(json!({"path": "../x.jkbn", "kanban": k})).await, hors);
        assert_eq!(lec(json!({"path": "../x.jkbn"})).await, hors);
        assert_eq!(
            ecr(json!({"path": "dos.jkbn", "kanban": k})).await,
            echec("The path is a directory.")
        );
        assert_eq!(
            lec(json!({"path": "dos.jkbn"})).await,
            echec("Invalid path, or a directory.")
        );
        assert_eq!(
            lec(json!({"path": "absent.jkbn"})).await,
            echec("File not found.")
        );
        let gros = fs::File::create(d.join("gros.jkbn")).unwrap();
        gros.set_len(5 * 1024 * 1024 + 1).unwrap();
        assert_eq!(
            lec(json!({"path": "gros.jkbn"})).await,
            echec("The file is larger than 5 MB.")
        );
        assert_eq!(
            ecr(json!({"path": "sans.jkbn"})).await,
            echec("Missing or invalid argument: kanban.")
        );
        assert!(
            !d.join("suivi.json").exists()
                && !d.join("sans.jkbn").exists()
                && !d.join("../x.jkbn").exists()
        );
        assert!(!ecr(json!({"path": "SUIVI.JKBN", "kanban": k})).await.echec);
        assert_eq!(fs::read_to_string(d.join("SUIVI.JKBN")).unwrap(), KB_DEUX);
        for nom in ["kanban_read", "kanban_write"] {
            assert_eq!(
                argument_principal(nom, &json!({"path": "docs/suivi.jkbn"})),
                "docs/suivi.jkbn"
            );
        }
    }

    const CHEVAUCHES: &str = "{\"version\": 1, \"boxes\": [{\"id\": \"b1\", \"x\": 200, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"\"}, {\"id\": \"b2\", \"x\": 0, \"y\": 200, \"width\": 160, \"height\": 80, \"text\": \"\"}, {\"id\": \"b3\", \"x\": 400, \"y\": 200, \"width\": 160, \"height\": 80, \"text\": \"\"}], \"links\": [{\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\", \"fromSide\": \"bottom\", \"toSide\": \"top\", \"route\": \"orthogonal\", \"color\": \"red\", \"text\": \"oui\"}, {\"id\": \"l2\", \"from\": \"b1\", \"to\": \"b3\", \"fromSide\": \"bottom\", \"toSide\": \"top\", \"route\": \"orthogonal\"}]}";

    #[tokio::test]
    async fn REQ242_AC7_resultat_fichier_definition_et_argument_principal() {
        let d = dossier("wb242a");
        let c = ctx(&d);
        fs::create_dir_all(d.join("docs")).unwrap();
        fs::write(d.join("docs/plan.jdiag"), CHEVAUCHES).unwrap();
        let r = lancer_outil(
            &c,
            "whiteboard_layout",
            json!({"path": "docs/plan.jdiag", "mode": "route_links"}),
        )
        .await;
        assert_eq!(r, ok("Routed 2 links in docs/plan.jdiag.".into()));
        let ecrit = fs::read_to_string(d.join("docs/plan.jdiag")).unwrap();
        assert_eq!(ecrit, jdiag_routage::router_texte(CHEVAUCHES).unwrap().0);
        assert!(ecrit.contains("\"text\": \"oui\""));
        assert_ne!(ecrit, jdiag::relire(CHEVAUCHES).unwrap());
        assert_eq!(
            argument_principal("whiteboard_layout", &json!({"path": "docs/plan.jdiag"})),
            "docs/plan.jdiag"
        );
        let defs = definitions();
        let layout = defs.iter().find(|d| d.nom == "whiteboard_layout").unwrap();
        assert_eq!(layout.schema["required"], json!(["path", "mode"]));
        assert_eq!(
            layout.schema["properties"]["mode"]["enum"],
            json!(["route_links", "arrange_boxes"])
        );
        let n: Vec<&str> = defs.iter().map(|d| d.nom.as_str()).collect();
        assert_eq!(n[4..6], ["whiteboard_write", "whiteboard_layout"]);
        assert!(description_whiteboard_write().contains("whiteboard_layout"));
    }

    const SEL242: &str = "{\"version\": 1, \"boxes\": [{\"id\": \"A\", \"x\": 40, \"y\": 80, \"width\": 160, \"height\": 80, \"text\": \"A\"}, {\"id\": \"B\", \"x\": 500, \"y\": 80, \"width\": 160, \"height\": 80, \"text\": \"B\"}, {\"id\": \"M\", \"x\": 260, \"y\": 90, \"width\": 80, \"height\": 40, \"text\": \"M\"}, {\"id\": \"C\", \"x\": 40, \"y\": 480, \"width\": 160, \"height\": 80, \"text\": \"C\"}, {\"id\": \"D\", \"x\": 500, \"y\": 480, \"width\": 160, \"height\": 80, \"text\": \"D\"}, {\"id\": \"N\", \"x\": 260, \"y\": 490, \"width\": 80, \"height\": 40, \"text\": \"N\"}], \"links\": [{\"id\": \"l1\", \"from\": \"A\", \"to\": \"B\"}, {\"id\": \"l2\", \"from\": \"C\", \"to\": \"D\"}]}";

    fn sel(l: &[&str]) -> std::collections::HashSet<String> {
        l.iter().map(|s| s.to_string()).collect()
    }

    #[tokio::test]
    async fn REQ242_AC22_selection_de_whiteboard_layout_route_links() {
        let d = dossier("wb242sel");
        let c = ctx(&d);
        fs::create_dir_all(d.join("docs")).unwrap();
        let lancer = |a: Value| lancer_outil(&c, "whiteboard_layout", a);
        fs::write(d.join("docs/plan.jdiag"), SEL242).unwrap();
        let r =
            lancer(json!({"path": "docs/plan.jdiag", "mode": "route_links", "selection": ["A"]}))
                .await;
        assert!(
            !r.echec && r.contenu.starts_with("Routed 1 links in docs/plan.jdiag."),
            "{r:?}"
        );
        let ecrit = fs::read_to_string(d.join("docs/plan.jdiag")).unwrap();
        assert_eq!(
            ecrit,
            jdiag_routage::router_texte_selection(SEL242, Some(&sel(&["A"])))
                .unwrap()
                .0
        );
        assert_ne!(ecrit, jdiag::relire(SEL242).unwrap());
        let avant: Value = serde_json::from_str(&jdiag::relire(SEL242).unwrap()).unwrap();
        let apres: Value = serde_json::from_str(&ecrit).unwrap();
        assert_eq!(apres["links"][1], avant["links"][1]);
        assert_ne!(apres["links"][0], avant["links"][0]);
        // « M » seule, sur laquelle « l1 » passe : le même fichier et le même résultat que « A ».
        fs::write(d.join("docs/plan.jdiag"), SEL242).unwrap();
        let rm =
            lancer(json!({"path": "docs/plan.jdiag", "mode": "route_links", "selection": ["M"]}))
                .await;
        assert_eq!(rm, r);
        assert_eq!(
            fs::read_to_string(d.join("docs/plan.jdiag")).unwrap(),
            ecrit
        );
        // vide ou null : comme sans selection
        fs::write(d.join("docs/plan.jdiag"), SEL242).unwrap();
        let r0 = lancer(json!({"path": "docs/plan.jdiag", "mode": "route_links"})).await;
        let f0 = fs::read_to_string(d.join("docs/plan.jdiag")).unwrap();
        for s in [json!([]), Value::Null] {
            fs::write(d.join("docs/plan.jdiag"), SEL242).unwrap();
            let r =
                lancer(json!({"path": "docs/plan.jdiag", "mode": "route_links", "selection": s}))
                    .await;
            assert_eq!(r, r0);
            assert_eq!(fs::read_to_string(d.join("docs/plan.jdiag")).unwrap(), f0);
        }
        assert_eq!(r0, ok("Routed 2 links in docs/plan.jdiag.".into()));
        // refus
        fs::write(d.join("docs/plan.jdiag"), SEL242).unwrap();
        for mauvais in [json!("A"), json!([1]), json!({})] {
            let r = lancer(
                json!({"path": "docs/plan.jdiag", "mode": "route_links", "selection": mauvais}),
            )
            .await;
            assert_eq!(r, echec("selection must be a list of box and link ids."));
        }
        let r =
            lancer(json!({"path": "docs/plan.jdiag", "mode": "route_links", "selection": ["zz"]}))
                .await;
        assert_eq!(
            r,
            echec("No box or link of the selection is in docs/plan.jdiag; nothing was written.")
        );
        assert_eq!(
            fs::read_to_string(d.join("docs/plan.jdiag")).unwrap(),
            SEL242
        );
    }

    #[test]
    fn REQ242_AC21_schema_et_description_de_selection() {
        let defs = definitions();
        let l = defs.iter().find(|d| d.nom == "whiteboard_layout").unwrap();
        assert_eq!(l.schema["required"], json!(["path", "mode"]));
        let s = &l.schema["properties"]["selection"];
        assert_eq!(s["type"], "array");
        assert_eq!(s["items"], json!({"type": "string"}));
        assert!(s["description"]
            .as_str()
            .unwrap()
            .contains("whole whiteboard"));
        for m in [
            "arrange_boxes",
            "moves the boxes",
            "routes the links",
            "keeps sizes",
            "With route_links, only",
            "With arrange_boxes, only",
            "prefer arrange_boxes",
        ] {
            assert!(l.description.contains(m), "{m}");
        }
        assert!(!l.description.contains("curved link becomes"));
        assert!(l.description.contains("fromOffset, toOffset"));
        assert!(l
            .description
            .contains("in a whiteboard of 60 links at most"));
        assert!(l.description.contains(
            "links over boxes, overlapping lines, last bends too close to a box (on an orthogonal link, the last bend before an arrowhead stays at least 20, 28 or 36 px from any box, depending on weight), covered texts, crossings, links too close to a box, links too close to another link"
        ));
        assert!(l.schema["properties"]["mode"]["description"]
            .as_str()
            .unwrap()
            .contains("arrange_boxes"));
        assert!(description_whiteboard_write().contains("mode arrange_boxes"));
    }

    const SEL243: &str = "{\"version\": 1, \"boxes\": [{\"id\": \"A\", \"x\": 0, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"A\"}, {\"id\": \"B\", \"x\": 300, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"B\"}, {\"id\": \"C\", \"x\": 0, \"y\": 400, \"width\": 160, \"height\": 80, \"text\": \"C\"}, {\"id\": \"D\", \"x\": 300, \"y\": 400, \"width\": 160, \"height\": 80, \"text\": \"D\"}, {\"id\": \"E\", \"x\": 800, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"E\"}, {\"id\": \"F\", \"x\": 800, \"y\": 400, \"width\": 160, \"height\": 80, \"text\": \"F\"}], \"links\": [{\"id\": \"l1\", \"from\": \"A\", \"to\": \"D\"}, {\"id\": \"l2\", \"from\": \"B\", \"to\": \"C\"}, {\"id\": \"l3\", \"from\": \"E\", \"to\": \"F\"}, {\"id\": \"l4\", \"from\": \"A\", \"to\": \"E\"}]}";

    #[test]
    fn REQ242_AC33_description_des_fleches_libres_et_des_boites_choisies() {
        let defs = definitions();
        let l = defs.iter().find(|d| d.nom == "whiteboard_layout").unwrap();
        for m in [
            "Links also avoid the free arrows, which never move.",
            "In both modes, the selection also takes the links that pass over a chosen box.",
        ] {
            assert!(l.description.contains(m), "{m}");
        }
        assert!(l.schema["properties"]["selection"]["description"]
            .as_str()
            .unwrap()
            .contains("passing over them"));
    }

    #[tokio::test]
    async fn REQ243_AC13_selection_de_whiteboard_layout_arrange_boxes() {
        let d = dossier("wb243sel");
        let c = ctx(&d);
        fs::create_dir_all(d.join("docs")).unwrap();
        fs::write(d.join("docs/plan.jdiag"), SEL243).unwrap();
        let lancer = |a: Value| lancer_outil(&c, "whiteboard_layout", a);
        let r = lancer(json!({"path": "docs/plan.jdiag", "mode": "arrange_boxes", "selection": ["A", "B", "C", "D"]})).await;
        assert_eq!(
            r,
            ok("Arranged 4 boxes and routed 3 links in docs/plan.jdiag.".into())
        );
        let ecrit = fs::read_to_string(d.join("docs/plan.jdiag")).unwrap();
        let attendu =
            jdiag_couches::reorganiser_texte_selection(SEL243, Some(&sel(&["A", "B", "C", "D"])))
                .unwrap()
                .0;
        assert_eq!(ecrit, attendu);
        let w: Value = serde_json::from_str(&ecrit).unwrap();
        assert_eq!(
            (w["boxes"][4]["x"].clone(), w["boxes"][4]["y"].clone()),
            (json!(800), json!(0))
        );
        assert_eq!(
            (w["boxes"][5]["x"].clone(), w["boxes"][5]["y"].clone()),
            (json!(800), json!(400))
        );
        assert_eq!(
            (w["boxes"][1]["x"].clone(), w["boxes"][1]["y"].clone()),
            (json!(200), json!(0))
        );
        fs::write(d.join("docs/plan.jdiag"), SEL243).unwrap();
        let r = lancer(
            json!({"path": "docs/plan.jdiag", "mode": "arrange_boxes", "selection": ["A", "B"]}),
        )
        .await;
        assert!(
            !r.echec
                && r.contenu
                    .starts_with("Arranged 0 boxes and routed 0 links in docs/plan.jdiag."),
            "{r:?}"
        );
        assert_eq!(
            fs::read_to_string(d.join("docs/plan.jdiag")).unwrap(),
            jdiag_couches::reorganiser_texte_selection(SEL243, Some(&sel(&["A", "B"])))
                .unwrap()
                .0
        );
        assert_eq!(
            fs::read_to_string(d.join("docs/plan.jdiag")).unwrap(),
            jdiag::relire(SEL243).unwrap()
        );
    }

    const CROISEES: &str = "{\"version\": 1, \"boxes\": [{\"id\": \"A\", \"x\": 0, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"A\"}, {\"id\": \"B\", \"x\": 300, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"B\"}, {\"id\": \"C\", \"x\": 0, \"y\": 400, \"width\": 160, \"height\": 80, \"text\": \"C\"}, {\"id\": \"D\", \"x\": 300, \"y\": 400, \"width\": 160, \"height\": 80, \"text\": \"D\"}], \"links\": [{\"id\": \"l1\", \"from\": \"A\", \"to\": \"D\"}, {\"id\": \"l2\", \"from\": \"B\", \"to\": \"C\"}]}";

    #[tokio::test]
    async fn REQ243_AC6_arrange_boxes_ecrit_le_texte_de_la_reorganisation() {
        let d = dossier("wb243");
        let c = ctx(&d);
        fs::create_dir_all(d.join("docs")).unwrap();
        fs::write(d.join("docs/plan.jdiag"), CROISEES).unwrap();
        let r = lancer_outil(
            &c,
            "whiteboard_layout",
            json!({"path": "docs/plan.jdiag", "mode": "arrange_boxes"}),
        )
        .await;
        assert_eq!(
            r,
            ok("Arranged 4 boxes and routed 2 links in docs/plan.jdiag.".into())
        );
        let ecrit = fs::read_to_string(d.join("docs/plan.jdiag")).unwrap();
        assert_eq!(ecrit, jdiag_couches::reorganiser_texte(CROISEES).unwrap().0);
        assert!(ecrit.contains("\"x\": 200"));
    }

    #[tokio::test]
    async fn REQ242_AC8_refus_et_avertissements_restants() {
        let d = dossier("wb242b");
        fs::create_dir_all(d.join("dossier.jdiag")).unwrap();
        let c = ctx(&d);
        fs::write(d.join("a.jdiag"), DEUX).unwrap();
        let lancer = |a: Value| lancer_outil(&c, "whiteboard_layout", a);
        let mode = "route_links";
        assert_eq!(
            lancer(json!({"mode": mode})).await,
            echec("Missing or invalid argument: path.")
        );
        assert_eq!(
            lancer(json!({"path": "plan.json", "mode": mode})).await,
            echec("The path must end with .jdiag.")
        );
        assert_eq!(
            lancer(json!({"path": "../x.jdiag", "mode": mode})).await,
            echec("The path is outside the project.")
        );
        assert_eq!(
            lancer(json!({"path": "absent.jdiag", "mode": mode})).await,
            echec("File not found.")
        );
        assert!(
            lancer(json!({"path": "dossier.jdiag", "mode": mode}))
                .await
                .echec
        );
        for m in [json!({}), json!({"mode": "tidy"})] {
            let mut a = json!({"path": "a.jdiag"});
            a.as_object_mut()
                .unwrap()
                .extend(m.as_object().unwrap().clone());
            assert_eq!(
                lancer(a).await,
                echec("mode must be route_links or arrange_boxes.")
            );
        }
        assert_eq!(fs::read_to_string(d.join("a.jdiag")).unwrap(), DEUX);
        for (texte, cause) in illisibles() {
            fs::write(d.join("m.jdiag"), texte).unwrap();
            let r = lancer(json!({"path": "m.jdiag", "mode": mode})).await;
            assert!(r.echec && r.contenu.starts_with(cause), "{texte} -> {r:?}");
            assert_eq!(fs::read_to_string(d.join("m.jdiag")).unwrap(), texte);
        }
        // Neuf liens entre deux rangées de trois boîtes : un croisement reste signalé après la première ligne.
        let croix = "{\"version\": 1, \"boxes\": [{\"id\": \"b1\", \"x\": 0, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"\"}, {\"id\": \"b2\", \"x\": 300, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"\"}, {\"id\": \"b3\", \"x\": 600, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"\"}, {\"id\": \"b4\", \"x\": 0, \"y\": 300, \"width\": 160, \"height\": 80, \"text\": \"\"}, {\"id\": \"b5\", \"x\": 300, \"y\": 300, \"width\": 160, \"height\": 80, \"text\": \"\"}, {\"id\": \"b6\", \"x\": 600, \"y\": 300, \"width\": 160, \"height\": 80, \"text\": \"\"}], \"links\": [{\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b4\"}, {\"id\": \"l2\", \"from\": \"b1\", \"to\": \"b5\"}, {\"id\": \"l3\", \"from\": \"b1\", \"to\": \"b6\"}, {\"id\": \"l4\", \"from\": \"b2\", \"to\": \"b4\"}, {\"id\": \"l5\", \"from\": \"b2\", \"to\": \"b5\"}, {\"id\": \"l6\", \"from\": \"b2\", \"to\": \"b6\"}, {\"id\": \"l7\", \"from\": \"b3\", \"to\": \"b4\"}, {\"id\": \"l8\", \"from\": \"b3\", \"to\": \"b5\"}, {\"id\": \"l9\", \"from\": \"b3\", \"to\": \"b6\"}]}";
        fs::write(d.join("c.jdiag"), croix).unwrap();
        let r = lancer(json!({"path": "c.jdiag", "mode": mode})).await;
        assert!(!r.echec, "{r:?}");
        let (premiere, reste) = r.contenu.split_once('\n').unwrap_or((&r.contenu, ""));
        assert_eq!(premiere, "Routed 9 links in c.jdiag.");
        let w: Value =
            serde_json::from_str(&fs::read_to_string(d.join("c.jdiag")).unwrap()).unwrap();
        assert_eq!(reste, jdiag_controle::bloc(&w).trim_start_matches('\n'));
        assert!(
            reste
                .contains("Link crossings and overlaps (information only, not errors):\n- Links l"),
            "{reste}"
        );
        assert!(reste.contains(") cross at ("), "{reste}");
    }
}
