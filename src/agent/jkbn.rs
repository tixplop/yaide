//! Format `.jkbn` (REQ-210) côté Rust, pour les outils `kanban_read` et `kanban_write` (REQ-214).
//! Calqué sur `web/src/jkbn.js` : mêmes clés dans le même ordre, mêmes valeurs admises, défauts
//! non écrits, `lanes` vide non écrite, mêmes refus ; chaque refus dit sa cause.

use super::jdiag::{entier, liste, partie, Objet};
use serde_json::{json, Map, Value};
use std::collections::HashSet;

pub const COULEURS: [&str; 7] = ["none", "blue", "green", "yellow", "orange", "red", "purple"];

/// Colonne ou swimlane.
pub struct Nomme {
    pub id: String,
    pub name: String,
}

pub struct Carte {
    pub id: String,
    pub column: String,
    pub lane: Option<String>,
    pub name: String,
    pub description: String,
    pub color: String,
}

/// Un kanban lisible ; `lanes` vide : pas de swimlanes.
pub struct Kanban {
    pub columns: Vec<Nomme>,
    pub lanes: Vec<Nomme>,
    pub cards: Vec<Carte>,
}

fn texte<'a>(o: &'a Map<String, Value>, cle: &str, pre: &str) -> Result<&'a str, String> {
    o.get(cle)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("{pre}: missing or invalid {cle}."))
}

fn nommes(nom: &str, brut: &[Value]) -> Result<Vec<Nomme>, String> {
    brut.iter()
        .enumerate()
        .map(|(i, v)| {
            let pre = format!("{nom}[{i}]");
            let o = v
                .as_object()
                .ok_or_else(|| format!("{pre}: not an object."))?;
            Ok(Nomme {
                id: texte(o, "id", &pre)?.into(),
                name: texte(o, "name", &pre)?.into(),
            })
        })
        .collect()
}

fn carte(i: usize, v: &Value, avec_lanes: bool) -> Result<Carte, String> {
    let pre = format!("cards[{i}]");
    let o = v
        .as_object()
        .ok_or_else(|| format!("{pre}: not an object."))?;
    let (id, column, name) = (
        texte(o, "id", &pre)?,
        texte(o, "column", &pre)?,
        texte(o, "name", &pre)?,
    );
    let description = match o.get("description") {
        None => "",
        Some(Value::String(d)) => d,
        Some(_) => return Err(format!("{pre}: invalid description.")),
    };
    let color = match o.get("color") {
        None => "none",
        Some(Value::String(c)) if COULEURS.contains(&c.as_str()) => c,
        Some(_) => return Err(format!("{pre}: invalid color.")),
    };
    let lane = match (avec_lanes, o.get("lane")) {
        (false, None) => None,
        (false, Some(_)) => return Err(format!("{pre}: lane given but the kanban has no lanes.")),
        (true, _) => Some(texte(o, "lane", &pre)?.to_string()),
    };
    Ok(Carte {
        id: id.into(),
        column: column.into(),
        lane,
        name: name.into(),
        description: description.into(),
        color: color.into(),
    })
}

/// Valeur JSON → kanban, ou la cause du refus (l'objet et la clé en cause).
pub fn relire(brut: &Value) -> Result<Kanban, String> {
    if !brut.is_object() {
        return Err("The kanban must be an object.".into());
    }
    if brut.get("version").and_then(entier) != Some(1) {
        return Err("version must be 1.".into());
    }
    let columns = nommes("columns", liste(brut, "columns", false)?)?;
    let lanes = nommes("lanes", liste(brut, "lanes", true)?)?;
    let cards = liste(brut, "cards", false)?
        .iter()
        .enumerate()
        .map(|(i, v)| carte(i, v, !lanes.is_empty()))
        .collect::<Result<Vec<_>, _>>()?;
    let mut ids = HashSet::new();
    let tous = columns
        .iter()
        .map(|c| &c.id)
        .chain(lanes.iter().map(|l| &l.id))
        .chain(cards.iter().map(|c| &c.id));
    for id in tous {
        if !ids.insert(id) {
            return Err(format!("duplicate id {id}."));
        }
    }
    for (i, c) in cards.iter().enumerate() {
        if !columns.iter().any(|x| x.id == c.column) {
            return Err(format!("cards[{i}]: unknown column {}.", c.column));
        }
        if let Some(l) = &c.lane {
            if !lanes.iter().any(|x| &x.id == l) {
                return Err(format!("cards[{i}]: unknown lane {l}."));
            }
        }
    }
    Ok(Kanban {
        columns,
        lanes,
        cards,
    })
}

/// Texte d'un fichier → kanban. Un texte vide est le kanban vide.
pub fn relire_texte(texte: &str) -> Result<Kanban, String> {
    if texte.trim().is_empty() {
        return relire(&json!({"version": 1, "columns": [], "cards": []}));
    }
    let brut: Value =
        serde_json::from_str(texte).map_err(|_| "The file is not valid JSON.".to_string())?;
    relire(&brut)
}

fn objet_nomme(o: &Nomme) -> Objet {
    vec![("id".into(), json!(o.id)), ("name".into(), json!(o.name))]
}

fn objet_carte(c: &Carte) -> Objet {
    let mut o: Objet = vec![
        ("id".into(), json!(c.id)),
        ("column".into(), json!(c.column)),
    ];
    if let Some(l) = &c.lane {
        o.push(("lane".into(), json!(l)));
    }
    o.push(("name".into(), json!(c.name)));
    if !c.description.is_empty() {
        o.push(("description".into(), json!(c.description)));
    }
    if c.color != "none" {
        o.push(("color".into(), json!(c.color)));
    }
    o
}

/// Kanban → texte du fichier, toujours écrit de la même façon.
pub fn en_texte(k: &Kanban) -> String {
    let nommes = |l: &[Nomme]| l.iter().map(objet_nomme).collect::<Vec<_>>();
    let mut parties = vec![partie("columns", &nommes(&k.columns))];
    if !k.lanes.is_empty() {
        parties.push(partie("lanes", &nommes(&k.lanes)));
    }
    let cartes: Vec<Objet> = k.cards.iter().map(objet_carte).collect();
    parties.push(partie("cards", &cartes));
    format!("{{\n  \"version\": 1,\n{}\n}}\n", parties.join(",\n"))
}

/// Textes et objets d'AC-210, communs aux tests de ce module et de `outils`.
#[cfg(test)]
pub(crate) mod exemples {
    use serde_json::{json, Value};

    pub const KB_VIDE: &str = "{\n  \"version\": 1,\n  \"columns\": [],\n  \"cards\": []\n}\n";
    pub const KB_DEUX: &str = "{\n  \"version\": 1,\n  \"columns\": [\n    {\"id\": \"col1\", \"name\": \"À faire\"},\n    {\"id\": \"col2\", \"name\": \"Fait\"}\n  ],\n  \"cards\": [\n    {\"id\": \"card1\", \"column\": \"col1\", \"name\": \"Écrire la doc\", \"description\": \"Partie 1\\nPartie 2\", \"color\": \"blue\"},\n    {\"id\": \"card2\", \"column\": \"col2\", \"name\": \"Relire\"}\n  ]\n}\n";
    pub const KB_LANES: &str = "{\n  \"version\": 1,\n  \"columns\": [\n    {\"id\": \"col1\", \"name\": \"À faire\"},\n    {\"id\": \"col2\", \"name\": \"Fait\"}\n  ],\n  \"lanes\": [\n    {\"id\": \"lane1\", \"name\": \"Équipe A\"},\n    {\"id\": \"lane2\", \"name\": \"Équipe B\"}\n  ],\n  \"cards\": [\n    {\"id\": \"card1\", \"column\": \"col1\", \"lane\": \"lane1\", \"name\": \"Écrire la doc\", \"description\": \"Partie 1\\nPartie 2\", \"color\": \"blue\"},\n    {\"id\": \"card2\", \"column\": \"col2\", \"lane\": \"lane2\", \"name\": \"Relire\"}\n  ]\n}\n";

    /// Le kanban d'AC-210-4 : valeurs par défaut écrites, autre ordre des clés, clé inconnue.
    pub fn autre() -> Value {
        json!({
            "cards": [
                {"name": "Écrire la doc", "color": "blue", "column": "col1", "id": "card1", "description": "Partie 1\nPartie 2", "priorite": 3},
                {"color": "none", "description": "", "name": "Relire", "column": "col2", "id": "card2"}],
            "lanes": [],
            "columns": [{"name": "À faire", "id": "col1"}, {"name": "Fait", "id": "col2"}],
            "version": 1})
    }
}

#[cfg(test)]
mod tests {
    #![allow(non_snake_case)]
    use super::exemples::*;
    use super::*;

    fn relu(t: &str) -> String {
        en_texte(&relire_texte(t).unwrap())
    }

    #[test]
    fn REQ210_AC1_kanban_vide() {
        assert_eq!(
            en_texte(&relire(&json!({"version": 1, "columns": [], "cards": []})).unwrap()),
            KB_VIDE
        );
        assert_eq!(relu(KB_VIDE), KB_VIDE);
        assert_eq!(relu(""), KB_VIDE);
    }

    #[test]
    fn REQ210_AC2_colonnes_et_cartes_a_l_identique() {
        assert_eq!(relu(KB_DEUX), KB_DEUX);
    }

    #[test]
    fn REQ210_AC3_swimlanes_a_l_identique() {
        assert_eq!(relu(KB_LANES), KB_LANES);
        let k = relire_texte(KB_LANES).unwrap();
        assert_eq!(k.cards[1].lane.as_deref(), Some("lane2"));
    }

    #[test]
    fn REQ210_AC5_refus_avec_la_cause() {
        let carte = |c: &str| {
            format!(
                "{{\"version\":1,\"columns\":[{{\"id\":\"c\",\"name\":\"A\"}}],\"cards\":[{c}]}}"
            )
        };
        let cas = [
            ("[]", "The kanban must be an object."),
            ("pas du json", "The file is not valid JSON."),
            ("{\"version\": 2, \"columns\": [], \"cards\": []}", "version must be 1."),
            (&carte("{\"id\":\"k\",\"column\":\"c\"}"), "cards[0]: missing or invalid name."),
            (&carte("{\"id\":\"k\",\"column\":\"c\",\"name\":3}"), "cards[0]: missing or invalid name."),
            (&carte("{\"id\":\"k\",\"column\":\"c\",\"name\":\"x\",\"description\":1}"), "cards[0]: invalid description."),
            (&carte("{\"id\":\"k\",\"column\":\"c\",\"name\":\"x\",\"color\":\"pink\"}"), "cards[0]: invalid color."),
            (&carte("{\"id\":\"card1\",\"column\":\"c\",\"name\":\"x\"},{\"id\":\"card1\",\"column\":\"c\",\"name\":\"y\"}"), "duplicate id card1."),
            (&carte("{\"id\":\"k\",\"column\":\"col9\",\"name\":\"x\"}"), "cards[0]: unknown column col9."),
            ("{\"version\":1,\"columns\":[{\"id\":\"c\",\"name\":\"A\"}],\"lanes\":[{\"id\":\"lane1\",\"name\":\"L\"}],\"cards\":[{\"id\":\"k\",\"column\":\"c\",\"name\":\"x\"}]}", "cards[0]: missing or invalid lane."),
            (&carte("{\"id\":\"k\",\"column\":\"c\",\"lane\":\"lane1\",\"name\":\"x\"}"), "cards[0]: lane given but the kanban has no lanes."),
            ("{\"version\":1,\"columns\":[],\"lanes\":{},\"cards\":[]}", "lanes must be a list."),
            ("{\"version\":1,\"columns\":[{\"id\":\"c\",\"name\":\"A\"}],\"lanes\":[{\"id\":\"lane1\",\"name\":\"L\"}],\"cards\":[{\"id\":\"k\",\"column\":\"c\",\"lane\":\"lane9\",\"name\":\"x\"}]}", "cards[0]: unknown lane lane9."),
        ];
        for (t, cause) in cas {
            assert_eq!(relire_texte(t).err().as_deref(), Some(cause), "{t}");
        }
        assert!(relire_texte(
            "{\"version\":1,\"columns\":[{\"id\":\"c\",\"name\":\"\"}],\"cards\":[]}"
        )
        .is_ok());
    }

    #[test]
    fn REQ210_AC4_autre_ordre_valeurs_par_defaut_et_cle_inconnue() {
        let autre = autre();
        assert_eq!(en_texte(&relire(&autre).unwrap()), KB_DEUX);
    }
}
