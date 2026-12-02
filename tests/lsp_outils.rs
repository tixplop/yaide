//! Outils `lsp_*` des agents et du serveur MCP (REQ-237, DEC-142) : un faux serveur de langage
//! partagé avec les pages, interrogé par le serveur MCP de Yaide.
#![allow(non_snake_case)]
mod commun;
use commun::lsp::*;
use serde_json::{json, Value};

const PRINCIPAL: &str = "fn main() {\n// 2\n// 3\n// 4\nlet é = aide();\n}\n";
const OUTILS: &str = "// 1\n// 2\n// 3\npub fn aide() {\n}\n";
const CAPACITES: &str = include_str!("../src/lsp/capacites.json");

fn lieu(fichier: &str, ligne: u32, car: u32) -> Value {
    json!({"uri": format!("$RACINE/{fichier}"), "range": {
        "start": {"line": ligne, "character": car}, "end": {"line": ligne, "character": car + 4}}})
}

/// Lance Yaide avec un faux `rust-analyzer` qui sait `capacites` et répond `reponses`, `erreurs`.
fn lancer_outils(nom: &str, capacites: Value, reponses: Value, erreurs: Value) -> Serveur {
    let s = lancer(
        nom,
        &[
            ("FAUX_LSP_CAPACITES", &capacites.to_string()),
            ("FAUX_LSP_REPONSES", &reponses.to_string()),
            ("FAUX_LSP_ERREURS", &erreurs.to_string()),
        ],
    );
    std::fs::write(s.projet.join("src/main.rs"), PRINCIPAL).unwrap();
    std::fs::write(s.projet.join("src/outils.rs"), OUTILS).unwrap();
    s
}

/// Index, dans les événements du faux serveur, du premier `recu` de `methode`.
fn rang(s: &Serveur, methode: &str) -> Option<usize> {
    s.evenements()
        .iter()
        .position(|e| e["evt"] == "recu" && e["method"] == methode)
}

#[test]
fn REQ237_AC1_AC4_AC8_un_processus_initialize_didopen_position_resultat_didclose() {
    let s = lancer_outils(
        "outils-ac1",
        json!({"definitionProvider": true, "implementationProvider": true, "hoverProvider": true}),
        json!({
            "textDocument/definition": [lieu("src/outils.rs", 3, 7)],
            "textDocument/implementation": [lieu("src/outils.rs", 3, 7), lieu("src/main.rs", 0, 3)],
            "textDocument/hover": {"contents": {"kind": "markdown", "value": "```rust\nfn aide()\n```\nDoc."}},
        }),
        json!({}),
    );
    let mut c = s.client_mcp();
    // AC8 : les trois outils de la tâche sont dans `tools/list`.
    let noms: Vec<String> = c
        .outils()
        .iter()
        .map(|t| t["name"].as_str().unwrap().to_string())
        .collect();
    for n in ["lsp_definition", "lsp_implementation", "lsp_hover"] {
        assert!(noms.iter().any(|x| x == n), "{n} absent de {noms:?}");
    }
    // AC1 : ligne 5, colonne 9 → position LSP (4, 8) ; résultat `chemin:ligne:colonne: texte`.
    let (erreur, texte) = c.appeler(
        "lsp_definition",
        json!({"path": "src/main.rs", "line": 5, "column": 9}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "src/outils.rs:4:8: pub fn aide() {");
    assert!(attendre(
        || !s.recus("textDocument/didClose").is_empty(),
        10
    ));
    let lancements = s.lancements();
    assert_eq!(lancements.len(), 1);
    assert_eq!(lancements[0]["cwd"], json!(s.projet.display().to_string()));
    let init = s.recus("initialize");
    assert_eq!(init.len(), 1);
    assert_eq!(
        init[0]["rootUri"],
        json!(format!("file://{}", s.projet.display()))
    );
    // Le processus lancé par un outil reçoit les capacités que la page envoie.
    assert_eq!(
        init[0]["params"]["capabilities"],
        serde_json::from_str::<Value>(CAPACITES).unwrap()
    );
    let uri_principal = uri(&s, "src/main.rs");
    let ouvertures = s.recus("textDocument/didOpen");
    assert_eq!(ouvertures.len(), 1);
    assert_eq!(ouvertures[0]["uri"], json!(uri_principal));
    assert_eq!(ouvertures[0]["text"], PRINCIPAL);
    let definitions = s.recus("textDocument/definition");
    assert_eq!(definitions.len(), 1);
    assert_eq!(
        definitions[0]["params"]["position"],
        json!({"line": 4, "character": 8})
    );
    assert_eq!(definitions[0]["uri"], json!(uri_principal));
    let ordre: Vec<usize> = [
        "initialize",
        "textDocument/didOpen",
        "textDocument/definition",
        "textDocument/didClose",
    ]
    .iter()
    .map(|m| rang(&s, m).unwrap_or(usize::MAX))
    .collect();
    assert!(ordre.windows(2).all(|w| w[0] < w[1]), "{ordre:?}");

    // AC4 : l'implémentation rend ses emplacements ; le survol, le markdown tel quel (AC8 : par MCP).
    let (erreur, texte) = c.appeler(
        "lsp_implementation",
        json!({"path": "src/main.rs", "line": 5, "column": 9}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(
        texte,
        "src/outils.rs:4:8: pub fn aide() {\nsrc/main.rs:1:4: fn main() {"
    );
    let (erreur, texte) = c.appeler(
        "lsp_hover",
        json!({"path": "src/main.rs", "line": 5, "column": 9}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "```rust\nfn aide()\n```\nDoc.");
    // Un second appel ne lance pas de second processus ; chaque appel referme son document.
    assert_eq!(s.lancements().len(), 1);
    assert_eq!(s.recus("initialize").len(), 1);
    assert!(attendre(|| s.recus("textDocument/didClose").len() == 3, 10));
    assert_eq!(s.recus("textDocument/didOpen").len(), 3);
}

#[test]
fn REQ237_AC2_onglet_d_une_page_meme_processus_texte_de_l_onglet_sans_didopen_ni_didclose() {
    let s = lancer_outils(
        "outils-ac2",
        json!({"definitionProvider": true}),
        json!({"textDocument/definition": [lieu("src/main.rs", 1, 0)]}),
        json!({}),
    );
    let mut page = s.ouvrir("src/main.rs", "");
    page.initialiser();
    let u = uri(&s, "src/main.rs");
    page.ouvrir_document(&u, PRINCIPAL);
    // Onglet modifié sans enregistrer : deux lignes ajoutées en tête.
    let modifie = format!("// ajout 1\n// ajout 2\n{PRINCIPAL}");
    page.notification(
        "textDocument/didChange",
        json!({"textDocument": {"uri": u, "version": 2}, "contentChanges": [{"text": modifie}]}),
    );
    assert!(attendre(
        || !s.recus("textDocument/didChange").is_empty(),
        10
    ));

    let mut c = s.client_mcp();
    // Dans l'onglet, `let é = aide();` est ligne 7 : position (6, 8) ; la ligne rendue est celle de l'onglet.
    let (erreur, texte) = c.appeler(
        "lsp_definition",
        json!({"path": "src/main.rs", "line": 7, "column": 9}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "src/main.rs:2:1: // ajout 2");
    let defs = s.recus("textDocument/definition");
    assert_eq!(defs.len(), 1);
    assert_eq!(
        defs[0]["params"]["position"],
        json!({"line": 6, "character": 8})
    );
    // Même processus : ni second `initialize`, ni `didOpen` ou `didClose` de plus.
    assert_eq!(s.lancements().len(), 1);
    assert_eq!(s.recus("initialize").len(), 1);
    assert_eq!(s.recus("textDocument/didOpen").len(), 1);
    assert!(s.recus("textDocument/didClose").is_empty());
    page.fermer();
}

#[test]
fn REQ237_AC4_reponses_vides() {
    let s = lancer_outils(
        "outils-vide",
        json!({"definitionProvider": true, "implementationProvider": true, "hoverProvider": true}),
        json!({
            "textDocument/definition": null,
            "textDocument/implementation": [],
            "textDocument/hover": null,
        }),
        json!({}),
    );
    let mut c = s.client_mcp();
    let position = json!({"path": "src/main.rs", "line": 1, "column": 1});
    for (outil, attendu) in [
        ("lsp_definition", "No definition found."),
        ("lsp_implementation", "No implementation found."),
        ("lsp_hover", "No hover information."),
    ] {
        let (erreur, texte) = c.appeler(outil, position.clone());
        assert!(!erreur, "{texte}");
        assert_eq!(texte, attendu);
    }
}

#[test]
fn REQ237_AC7_sans_serveur_sans_capacite_refus_du_serveur_et_position_manquante() {
    let s = lancer_outils(
        "outils-ac7",
        json!({"hoverProvider": true}),
        json!({}),
        json!({"textDocument/hover": "boom"}),
    );
    let mut c = s.client_mcp();
    let position = json!({"path": "src/main.rs", "line": 1, "column": 1});
    let (erreur, texte) = c.appeler(
        "lsp_hover",
        json!({"path": "notes.md", "line": 1, "column": 1}),
    );
    assert!(erreur);
    assert_eq!(
        texte,
        "No language server for .md files. Language servers: .rs (rust-analyzer), .js .ts (typescript-language-server), .c .cpp (clangd), .java (jdtls), .py (pyright), .go (gopls)."
    );
    let (erreur, texte) = c.appeler("lsp_implementation", position.clone());
    assert!(erreur);
    assert_eq!(texte, "rust-analyzer does not support implementation.");
    let (erreur, texte) = c.appeler("lsp_hover", position);
    assert!(erreur);
    assert_eq!(texte, "rust-analyzer: boom.");
    let (erreur, texte) = c.appeler("lsp_hover", json!({"path": "src/main.rs"}));
    assert!(erreur);
    assert_eq!(texte, "Give line and column, or symbol.");
    // Un fichier qui n'existe pas : l'erreur des fichiers, document refermé sans `didOpen`.
    let (erreur, texte) = c.appeler(
        "lsp_hover",
        json!({"path": "src/absent.rs", "line": 1, "column": 1}),
    );
    assert!(erreur);
    assert_eq!(texte, "File not found.");
}
