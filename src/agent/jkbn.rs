//! Format `.jkbn` (REQ-210) côté Rust, pour les outils `kanban_read` et `kanban_write` (REQ-214).
//! Calqué sur `web/src/jkbn.js` : mêmes clés dans le même ordre, mêmes valeurs admises, défauts
//! non écrits, `lanes` vide non écrite, mêmes refus ; chaque refus dit sa cause.

use super::jdiag::{entier, liste, partie, Objet};
use serde_json::{json, Map, Value};
use std::collections::HashSet;

pub const COULEURS: [&str; 7] = ["none", "blue", "green", "yellow", "orange", "red", "purple"];

pub const COMPLEXITES: [&str; 6] = ["XS", "S", "M", "L", "XL", "XXL"];

/// Colonne ou swimlane.
pub struct Nomme {
    pub id: String,
    pub name: String,
}

pub struct Carte {
    pub id: String,
    pub number: Option<u64>,
    pub column: String,
    pub lane: Option<String>,
    pub name: String,
    pub description: String,
    pub color: String,
    pub complexity: Option<String>,
    pub due: Option<String>,
}

/// Un kanban lisible ; `lanes` vide : pas de swimlanes.
pub struct Kanban {
    /// Modèle des identifiants affichés (REQ-222) ; `None` : pas de numérotation.
    pub numbering: Option<String>,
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

/// « AAAA-MM-JJ » qui existe au calendrier.
fn date_valide(d: &str) -> bool {
    let b = d.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        })
        && chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_ok()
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
    let number = match o.get("number") {
        None => None,
        Some(n) => match entier(n) {
            Some(n) if n >= 1 => Some(n as u64),
            _ => return Err(format!("{pre}: invalid number.")),
        },
    };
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
    let complexity = match o.get("complexity") {
        None => None,
        Some(Value::String(c)) if COMPLEXITES.contains(&c.as_str()) => Some(c.clone()),
        Some(_) => return Err(format!("{pre}: invalid complexity.")),
    };
    let due = match o.get("due") {
        None => None,
        Some(Value::String(d)) if date_valide(d) => Some(d.clone()),
        Some(_) => return Err(format!("{pre}: invalid due date.")),
    };
    let lane = match (avec_lanes, o.get("lane")) {
        (false, None) => None,
        (false, Some(_)) => return Err(format!("{pre}: lane given but the kanban has no lanes.")),
        (true, _) => Some(texte(o, "lane", &pre)?.to_string()),
    };
    Ok(Carte {
        id: id.into(),
        number,
        column: column.into(),
        lane,
        name: name.into(),
        description: description.into(),
        color: color.into(),
        complexity,
        due,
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
    let numbering = match brut.get("numbering") {
        None => None,
        Some(Value::String(m)) => (!m.is_empty()).then(|| m.clone()),
        Some(_) => return Err("numbering: must be a string.".into()),
    };
    let columns = nommes("columns", liste(brut, "columns", false)?)?;
    let lanes = nommes("lanes", liste(brut, "lanes", true)?)?;
    let cards = liste(brut, "cards", false)?
        .iter()
        .enumerate()
        .map(|(i, v)| carte(i, v, !lanes.is_empty()))
        .collect::<Result<Vec<_>, _>>()?;
    let mut numeros = HashSet::new();
    for n in cards.iter().filter_map(|c| c.number) {
        if !numeros.insert(n) {
            return Err(format!("duplicate number {n}."));
        }
    }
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
        numbering,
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
    let mut o: Objet = vec![("id".into(), json!(c.id))];
    if let Some(n) = c.number {
        o.push(("number".into(), json!(n)));
    }
    o.push(("column".into(), json!(c.column)));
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
    if let Some(x) = &c.complexity {
        o.push(("complexity".into(), json!(x)));
    }
    if let Some(d) = &c.due {
        o.push(("due".into(), json!(d)));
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
    let numbering = k.numbering.as_ref().map_or(String::new(), |m| {
        format!("  \"numbering\": {},\n", json!(m))
    });
    format!(
        "{{\n  \"version\": 1,\n{numbering}{}\n}}\n",
        parties.join(",\n")
    )
}

/// Numérote les cartes sans numéro, dans l'ordre de `cards` : le plus grand numéro du kanban plus 1.
/// Sans modèle (vide hors espaces), rien ne change (REQ-222).
pub fn numeroter(k: &mut Kanban) {
    if k.numbering.as_deref().is_none_or(|m| m.trim().is_empty()) {
        return;
    }
    let premier = k.cards.iter().filter_map(|c| c.number).max().unwrap_or(0) + 1;
    for (n, c) in (premier..).zip(k.cards.iter_mut().filter(|c| c.number.is_none())) {
        c.number = Some(n);
    }
}

/// Le nom de la case d'une carte : « « À faire » » ou, avec des swimlanes, « « À faire » / « Équipe A » ».
fn case(k: &Kanban, c: &Carte) -> String {
    let nom = |l: &[Nomme], id: &str| {
        l.iter()
            .find(|x| x.id == id)
            .map_or(String::new(), |x| x.name.clone())
    };
    let mut t = format!("« {} »", nom(&k.columns, &c.column));
    if let Some(l) = &c.lane {
        t.push_str(&format!(" / « {} »", nom(&k.lanes, l)));
    }
    t
}

fn ids_nommes(l: &[Nomme]) -> Vec<(&str, &str)> {
    l.iter().map(|x| (x.id.as_str(), x.name.as_str())).collect()
}

/// Les cartes restées dans la même case, dans l'ordre de `cards`, par case.
fn ordres<'a>(k: &'a Kanban, restees: &[&'a str]) -> Vec<(&'a str, Option<&'a str>, &'a str)> {
    let mut v: Vec<_> = k
        .cards
        .iter()
        .filter(|c| restees.contains(&c.id.as_str()))
        .map(|c| (c.column.as_str(), c.lane.as_deref(), c.id.as_str()))
        .collect();
    // Tri stable : l'ordre relatif des cartes d'une même case est gardé.
    v.sort_by(|a, b| (a.0, a.1).cmp(&(b.0, b.1)));
    v
}

/// Ce qui a changé entre deux états, carte par carte selon leur `id` (REQ-215, DEC-132) : une
/// ligne par carte créée, modifiée ou déplacée, puis supprimée ; puis, s'il y a autre chose,
/// la ligne des colonnes, swimlanes et ordre. Vide si rien n'a changé.
pub fn comparer(avant: &Kanban, apres: &Kanban) -> Vec<String> {
    let ancienne = |id: &str| avant.cards.iter().find(|c| c.id == id);
    let mut lignes = Vec::new();
    let mut restees = Vec::new();
    for c in &apres.cards {
        let intro = format!("- carte {} « {} »", c.id, c.name);
        let Some(a) = ancienne(&c.id) else {
            lignes.push(format!("{intro} créée dans {}", case(apres, c)));
            continue;
        };
        let deplacee = a.column != c.column || a.lane != c.lane;
        if !deplacee {
            restees.push(c.id.as_str());
        }
        let champs: Vec<&str> = [
            (a.name != c.name, "nom"),
            (a.description != c.description, "description"),
            (a.color != c.color, "couleur"),
            (a.complexity != c.complexity, "complexité"),
            (a.due != c.due, "échéance"),
        ]
        .into_iter()
        .filter_map(|(change, nom)| change.then_some(nom))
        .collect();
        let mut ligne = intro;
        if deplacee {
            ligne.push_str(&format!(
                " déplacée de {} vers {}",
                case(avant, a),
                case(apres, c)
            ));
        }
        if !champs.is_empty() {
            ligne.push_str(if deplacee {
                ", modifiée : "
            } else {
                " modifiée : "
            });
            ligne.push_str(&champs.join(", "));
        }
        if deplacee || !champs.is_empty() {
            lignes.push(ligne);
        }
    }
    for a in &avant.cards {
        if !apres.cards.iter().any(|c| c.id == a.id) {
            lignes.push(format!(
                "- carte {} « {} » supprimée de {}",
                a.id,
                a.name,
                case(avant, a)
            ));
        }
    }
    if ids_nommes(&avant.columns) != ids_nommes(&apres.columns)
        || ids_nommes(&avant.lanes) != ids_nommes(&apres.lanes)
        || ordres(avant, &restees) != ordres(apres, &restees)
    {
        lignes.push("- colonnes, swimlanes ou ordre des cartes changés".into());
    }
    lignes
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

    const KB_ECHEANCE: &str = "{\n  \"version\": 1,\n  \"columns\": [\n    {\"id\": \"col1\", \"name\": \"À faire\"},\n    {\"id\": \"col2\", \"name\": \"Fait\"}\n  ],\n  \"cards\": [\n    {\"id\": \"card1\", \"column\": \"col1\", \"name\": \"Écrire la doc\", \"description\": \"Partie 1\\nPartie 2\", \"color\": \"blue\", \"complexity\": \"M\", \"due\": \"2026-03-12\"},\n    {\"id\": \"card2\", \"column\": \"col2\", \"name\": \"Relire\"}\n  ]\n}\n";

    #[test]
    fn REQ218_AC1_AC2_complexite_et_echeance_lues_ecrites_et_refusees() {
        assert_eq!(relu(KB_ECHEANCE), KB_ECHEANCE);
        let k = relire_texte(KB_ECHEANCE).unwrap();
        assert_eq!(k.cards[0].complexity.as_deref(), Some("M"));
        assert_eq!(k.cards[0].due.as_deref(), Some("2026-03-12"));
        assert!(k.cards[1].complexity.is_none() && k.cards[1].due.is_none());
        let autre = KB_ECHEANCE.replace(
            "\"color\": \"blue\", \"complexity\": \"M\", \"due\": \"2026-03-12\"",
            "\"due\": \"2026-03-12\", \"complexity\": \"M\", \"color\": \"blue\"",
        );
        assert_eq!(relu(&autre), KB_ECHEANCE);
        for t in COMPLEXITES {
            assert!(relire_texte(&KB_ECHEANCE.replace("\"M\"", &format!("\"{t}\""))).is_ok());
        }
        assert!(relire_texte(&KB_ECHEANCE.replace("2026-03-12", "2024-02-29")).is_ok());
        let cas = [
            (
                "\"complexity\": \"M\"",
                "\"complexity\": \"XXXL\"",
                "cards[0]: invalid complexity.",
            ),
            (
                "\"complexity\": \"M\"",
                "\"complexity\": 2",
                "cards[0]: invalid complexity.",
            ),
            (
                "\"due\": \"2026-03-12\"",
                "\"due\": \"12/03/2026\"",
                "cards[0]: invalid due date.",
            ),
            (
                "\"due\": \"2026-03-12\"",
                "\"due\": \"2026-02-30\"",
                "cards[0]: invalid due date.",
            ),
            (
                "\"due\": \"2026-03-12\"",
                "\"due\": \"2026-3-12\"",
                "cards[0]: invalid due date.",
            ),
            (
                "\"due\": \"2026-03-12\"",
                "\"due\": \"2026-02-29\"",
                "cards[0]: invalid due date.",
            ),
            (
                "\"due\": \"2026-03-12\"",
                "\"due\": 20260312",
                "cards[0]: invalid due date.",
            ),
        ];
        for (de, vers, cause) in cas {
            assert_eq!(
                relire_texte(&KB_ECHEANCE.replace(de, vers))
                    .err()
                    .as_deref(),
                Some(cause)
            );
        }
    }

    #[test]
    fn REQ218_AC6_comparer_complexite_et_echeance() {
        let lu = |t: &str| relire_texte(t).unwrap();
        let avant = lu(KB_DEUX);
        let mut k = lu(KB_DEUX);
        k.cards[1].complexity = Some("S".into());
        k.cards[1].due = Some("2026-04-01".into());
        assert_eq!(
            comparer(&avant, &k),
            ["- carte card2 « Relire » modifiée : complexité, échéance"]
        );
        assert!(comparer(&lu(KB_ECHEANCE), &lu(KB_ECHEANCE)).is_empty());
    }

    #[test]
    fn REQ222_AC1_AC5_AC6_numerotation_lue_ecrite_refusee_numerotee_et_comparee() {
        let kb = KB_DEUX
            .replace(
                "  \"columns\"",
                "  \"numbering\": \"T-{n}\",\n  \"columns\"",
            )
            .replace("\"id\": \"card1\", ", "\"id\": \"card1\", \"number\": 1, ")
            .replace("\"id\": \"card2\", ", "\"id\": \"card2\", \"number\": 2, ");
        assert!(kb.contains("  \"version\": 1,\n  \"numbering\": \"T-{n}\",\n  \"columns\""));
        assert_eq!(relu(&kb), kb);
        let k = relire_texte(&kb).unwrap();
        assert_eq!((k.cards[0].number, k.cards[1].number), (Some(1), Some(2)));
        assert_eq!(
            relu(&KB_DEUX.replace("  \"columns\"", "  \"numbering\": \"\",\n  \"columns\"")),
            KB_DEUX
        );
        let cas = [
            (kb.replace("\"T-{n}\"", "3"), "numbering: must be a string."),
            (
                kb.replace("\"number\": 1", "\"number\": 0"),
                "cards[0]: invalid number.",
            ),
            (
                kb.replace("\"number\": 1", "\"number\": \"1\""),
                "cards[0]: invalid number.",
            ),
            (
                kb.replace("\"number\": 1", "\"number\": 1.5"),
                "cards[0]: invalid number.",
            ),
            (
                kb.replace("\"number\": 1", "\"number\": 2"),
                "duplicate number 2.",
            ),
        ];
        for (t, cause) in cas {
            assert_eq!(relire_texte(&t).err().as_deref(), Some(cause), "{t}");
        }
        // Numérotation : 6 et 7 après 5, dans l'ordre de `cards`.
        let mut n = relire(&json!({"version": 1, "numbering": "T-{n}",
            "columns": [{"id": "col1", "name": "A"}],
            "cards": [{"id": "card1", "column": "col1", "name": "a"},
                      {"id": "card2", "column": "col1", "name": "b", "number": 5},
                      {"id": "card3", "column": "col1", "name": "c"}]}))
        .unwrap();
        numeroter(&mut n);
        let nums: Vec<_> = n.cards.iter().map(|c| c.number).collect();
        assert_eq!(nums, [Some(6), Some(5), Some(7)]);
        // Modèle vide ou d'espaces : rien n'est numéroté.
        let mut v = relire_texte(KB_DEUX).unwrap();
        v.numbering = Some("  ".into());
        numeroter(&mut v);
        assert!(v.cards.iter().all(|c| c.number.is_none()));
        // comparer ignore `numbering` et `number`.
        let avant = relire_texte(KB_DEUX).unwrap();
        assert!(comparer(&avant, &relire_texte(&kb).unwrap()).is_empty());
        let mut r = relire_texte(&kb).unwrap();
        r.cards[1].name = "Relire tout".into();
        assert_eq!(
            comparer(&avant, &r),
            ["- carte card2 « Relire tout » modifiée : nom"]
        );
    }

    #[test]
    fn REQ215_AC3_comparer_modifiee_supprimee_colonne_renommee_et_swimlanes() {
        let lu = |t: &str| relire_texte(t).unwrap();
        let avant = lu(KB_DEUX);
        assert!(comparer(&avant, &lu(KB_DEUX)).is_empty());
        // Autre mise en forme, clé inconnue : rien.
        assert!(comparer(&avant, &relire(&autre()).unwrap()).is_empty());
        let mut k = lu(KB_DEUX);
        k.cards[1].name = "Relire tout".into();
        k.cards[1].color = "red".into();
        assert_eq!(
            comparer(&avant, &k),
            ["- carte card2 « Relire tout » modifiée : nom, couleur"]
        );
        let mut s = lu(KB_DEUX);
        s.cards.remove(1);
        assert_eq!(
            comparer(&avant, &s),
            ["- carte card2 « Relire » supprimée de « Fait »"]
        );
        let mut c = lu(KB_DEUX);
        c.columns[0].name = "Plus tard".into();
        assert_eq!(
            comparer(&avant, &c),
            ["- colonnes, swimlanes ou ordre des cartes changés"]
        );
        // Une carte de plus, une carte passée devant l'autre.
        let mut m = lu(KB_DEUX);
        let mut card1 = m.cards.remove(0);
        card1.column = "col2".into();
        card1.description = "autre".into();
        m.cards.insert(0, card1);
        m.cards.push(Carte {
            id: "card3".into(),
            number: None,
            column: "col1".into(),
            lane: None,
            name: "Tester".into(),
            description: String::new(),
            color: "none".into(),
            complexity: None,
            due: None,
        });
        assert_eq!(
            comparer(&avant, &m),
            [
                "- carte card1 « Écrire la doc » déplacée de « À faire » vers « Fait », modifiée : description",
                "- carte card3 « Tester » créée dans « À faire »"
            ]
        );
        // Ordre seul, dans une même case.
        let mut o = lu(KB_DEUX);
        o.cards[1].column = "col1".into();
        let mut p = lu(KB_DEUX);
        p.cards[1].column = "col1".into();
        p.cards.reverse();
        assert_eq!(
            comparer(&o, &p),
            ["- colonnes, swimlanes ou ordre des cartes changés"]
        );
        // Swimlanes.
        let al = lu(KB_LANES);
        let mut l = lu(KB_LANES);
        l.cards[0].column = "col2".into();
        l.cards[0].lane = Some("lane2".into());
        assert_eq!(
            comparer(&al, &l),
            ["- carte card1 « Écrire la doc » déplacée de « À faire » / « Équipe A » vers « Fait » / « Équipe B »"]
        );
    }
}
