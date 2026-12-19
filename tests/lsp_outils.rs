//! Outils `lsp_*` des agents et du serveur MCP (REQ-237, DEC-142) : un faux serveur de langage
//! partagé avec les pages, interrogé par le serveur MCP de Yaide.
#![allow(non_snake_case)]
use crate::commun;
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
    lancer_avec(nom, capacites, reponses, erreurs, &[])
}

/// Comme `lancer_outils`, avec d'autres variables de scénario.
fn lancer_avec(
    nom: &str,
    capacites: Value,
    reponses: Value,
    erreurs: Value,
    autres: &[(&str, &str)],
) -> Serveur {
    let (c, r, e) = (
        capacites.to_string(),
        reponses.to_string(),
        erreurs.to_string(),
    );
    let mut env = vec![
        ("FAUX_LSP_CAPACITES", c.as_str()),
        ("FAUX_LSP_REPONSES", r.as_str()),
        ("FAUX_LSP_ERREURS", e.as_str()),
    ];
    env.extend_from_slice(autres);
    let s = lancer(nom, &env);
    // Seul le langage Rust a un serveur dans ces projets : un faux serveur, une seule réponse.
    for f in ["a.ts", "b.js"] {
        std::fs::remove_file(s.projet.join(f)).unwrap();
    }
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
    for n in [
        "lsp_definition",
        "lsp_implementation",
        "lsp_references",
        "lsp_symbols",
        "lsp_diagnostics",
        "lsp_hover",
    ] {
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

#[test]
fn REQ237_AC4_references_triees_include_declaration_et_reponse_vide() {
    let s = lancer_outils(
        "outils-refs",
        json!({"referencesProvider": true}),
        json!({"textDocument/references": [
            lieu("src/outils.rs", 3, 7), lieu("tests/aide.rs", 1, 4), lieu("src/main.rs", 4, 8)]}),
        json!({}),
    );
    std::fs::create_dir_all(s.projet.join("tests")).unwrap();
    std::fs::write(s.projet.join("tests/aide.rs"), "// 1\n    aide();\n").unwrap();
    let mut c = s.client_mcp();
    let (erreur, texte) = c.appeler(
        "lsp_references",
        json!({"path": "src/main.rs", "line": 5, "column": 9}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(
        texte,
        "src/main.rs:5:9: let é = aide();\nsrc/outils.rs:4:8: pub fn aide() {\ntests/aide.rs:2:5:     aide();"
    );
    let r = s.recus("textDocument/references");
    assert_eq!(r.len(), 1);
    assert_eq!(
        r[0]["params"]["context"],
        json!({"includeDeclaration": true})
    );
    assert_eq!(
        r[0]["params"]["position"],
        json!({"line": 4, "character": 8})
    );

    let vide = lancer_outils(
        "outils-refs-vide",
        json!({"referencesProvider": true}),
        json!({"textDocument/references": null}),
        json!({}),
    );
    let (erreur, texte) = vide.client_mcp().appeler(
        "lsp_references",
        json!({"path": "src/main.rs", "line": 1, "column": 1}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "No references found.");
}

#[test]
fn REQ237_AC5_symboles_du_fichier_en_arbre_recherche_du_projet_et_reponses_vides() {
    let p = |l: u32, c: u32| json!({"line": l, "character": c});
    let intervalle = |l: u32, c: u32| json!({"start": p(l, c), "end": p(l, c + 4)});
    let s = lancer_outils(
        "outils-symboles",
        json!({"documentSymbolProvider": true, "workspaceSymbolProvider": true}),
        json!({
            "textDocument/documentSymbol": [{
                "name": "Outils", "kind": 23, "range": intervalle(1, 7), "selectionRange": intervalle(1, 7),
                "children": [{"name": "aide", "kind": 6, "range": intervalle(2, 11), "selectionRange": intervalle(2, 11)}],
            }],
            "workspace/symbol": [{"name": "aide", "kind": 12, "location": {"uri": "$RACINE/src/outils.rs", "range": intervalle(3, 7)}}],
        }),
        json!({}),
    );
    std::fs::write(
        s.projet.join("src/main.rs"),
        "// 1\nstruct Outils;\n    pub fn aide() {}\n",
    )
    .unwrap();
    let mut c = s.client_mcp();
    let (erreur, texte) = c.appeler("lsp_symbols", json!({"path": "src/main.rs"}));
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "Outils (struct) 2:8\n  aide (method) 3:12");
    let (erreur, texte) = c.appeler("lsp_symbols", json!({"query": "aid"}));
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "aide (function) src/outils.rs:4:8");
    assert_eq!(
        s.recus("workspace/symbol")[0]["params"]["query"],
        json!("aid")
    );
    let (erreur, texte) = c.appeler("lsp_symbols", json!({}));
    assert!(erreur);
    assert_eq!(texte, "Give path, or query.");

    let vide = lancer_outils(
        "outils-symboles-vide",
        json!({"documentSymbolProvider": true, "workspaceSymbolProvider": true}),
        json!({"textDocument/documentSymbol": null, "workspace/symbol": []}),
        json!({}),
    );
    let mut c = vide.client_mcp();
    for arguments in [json!({"path": "src/main.rs"}), json!({"query": "x"})] {
        let (erreur, texte) = c.appeler("lsp_symbols", arguments);
        assert!(!erreur, "{texte}");
        assert_eq!(texte, "No symbols found.");
    }
}

fn diag(gravite: u32, ligne: u32, car: u32, message: &str) -> Value {
    json!({"severity": gravite, "message": message, "source": "rustc",
        "range": {"start": {"line": ligne, "character": car}, "end": {"line": ligne, "character": car + 1}}})
}

#[test]
fn REQ237_AC6_diagnostics_erreur_et_avertissement_sans_information_projet_trie_et_aucun() {
    let publies = json!({
        "src/main.rs": [diag(2, 4, 8, "attention"), diag(3, 1, 0, "info"), diag(1, 0, 3, "oups")],
        "src/outils.rs": [diag(2, 3, 7, "vieux")],
    })
    .to_string();
    let s = lancer_avec(
        "outils-diag",
        json!({}),
        json!({}),
        json!({}),
        &[
            ("FAUX_LSP_DIAGNOSTICS", &publies),
            ("YAIDE_LSP_SECONDE_MS", "50"),
        ],
    );
    let mut c = s.client_mcp();
    // Serveur neuf, sans `path` : on attend ses publications, des deux fichiers, triées.
    let (erreur, texte) = c.appeler("lsp_diagnostics", json!({}));
    assert!(!erreur, "{texte}");
    assert_eq!(
        texte,
        "src/main.rs:1:4: error: oups (rustc)\nsrc/main.rs:5:9: warning: attention (rustc)\nsrc/outils.rs:4:8: warning: vieux (rustc)"
    );
    // Avec `path` : l'erreur puis l'avertissement, sans l'information.
    let (erreur, texte) = c.appeler("lsp_diagnostics", json!({"path": "src/main.rs"}));
    assert!(!erreur, "{texte}");
    assert_eq!(
        texte,
        "src/main.rs:1:4: error: oups (rustc)\nsrc/main.rs:5:9: warning: attention (rustc)"
    );
    assert_eq!(s.lancements().len(), 1);

    // Rien d'important publié : seul un diagnostic sans gravité (le faux serveur en publie un au `didOpen`).
    let aucun = lancer_avec(
        "outils-diag-aucun",
        json!({}),
        json!({}),
        json!({}),
        &[("YAIDE_LSP_SECONDE_MS", "50")],
    );
    let mut c = aucun.client_mcp();
    for arguments in [json!({}), json!({"path": "src/main.rs"})] {
        let (erreur, texte) = c.appeler("lsp_diagnostics", arguments);
        assert!(!erreur, "{texte}");
        assert_eq!(texte, "No errors or warnings.");
    }
}

// Intégration à délai réduit (`YAIDE_LSP_SECONDE_MS`) plutôt qu'une fausse horloge : la limite
// de 30 s se joue dans le vrai processus du faux serveur, qui publie sans arrêt ; elle dure 1,5 s.
#[test]
fn REQ237_AC6_publication_continue_coupee_par_la_limite_avec_sa_mention() {
    let s = lancer_avec(
        "outils-diag-continu",
        json!({}),
        json!({}),
        json!({}),
        &[
            ("FAUX_LSP_CONTINU", "src/main.rs"),
            ("YAIDE_LSP_SECONDE_MS", "50"),
        ],
    );
    let debut = std::time::Instant::now();
    let (erreur, texte) = s.client_mcp().appeler("lsp_diagnostics", json!({}));
    assert!(!erreur, "{texte}");
    assert!(debut.elapsed() >= std::time::Duration::from_millis(1500));
    let lignes: Vec<&str> = texte.lines().collect();
    assert_eq!(lignes.len(), 2, "{texte}");
    assert!(
        lignes[0].starts_with("src/main.rs:1:1: error: encore "),
        "{texte}"
    );
    assert_eq!(
        lignes[1],
        "rust-analyzer was still publishing after 30 s: the list may be incomplete."
    );
}

#[test]
fn REQ237_AC7_projet_sans_fichier_de_langage_reconnu() {
    let s = lancer_avec("outils-sans-langage", json!({}), json!({}), json!({}), &[]);
    for f in ["src/main.rs", "src/outils.rs", "src/lib.rs"] {
        std::fs::remove_file(s.projet.join(f)).unwrap();
    }
    let (erreur, texte) = s.client_mcp().appeler("lsp_diagnostics", json!({}));
    assert!(erreur);
    assert_eq!(texte, "No file of the project has a language server.");
    assert!(s.lancements().is_empty());
}

// ---- REQ-238 : renommage et formatage écrits sur le disque ----

const PRINCIPAL_10: &str =
    "fn main() {\n// 2\n// 3\n// 4\nlet é = aide();\n// 6\n// 7\n// 8\naide();\n}\n";

fn edition(ligne: u32, debut: u32, fin: u32, texte: &str) -> Value {
    json!({"range": {"start": {"line": ligne, "character": debut}, "end": {"line": ligne, "character": fin}}, "newText": texte})
}

fn lire_fichier(s: &Serveur, rel: &str) -> String {
    std::fs::read_to_string(s.projet.join(rel)).unwrap()
}

fn renommage() -> Value {
    json!({"changes": {
        "$RACINE/src/main.rs": [edition(4, 8, 12, "aider"), edition(8, 0, 4, "aider")],
        "$RACINE/src/outils.rs": [edition(3, 7, 11, "aider")],
    }})
}

#[test]
fn REQ238_AC1_AC8_rename_changes_puis_document_changes_fichiers_ecrits_resultat_exact() {
    let attendu = "Modified 2 files (3 edits):\nsrc/main.rs: lines 5, 9\nsrc/outils.rs: line 4";
    let document_changes = json!({"documentChanges": [
        {"textDocument": {"uri": "$RACINE/src/main.rs", "version": null}, "edits": [edition(4, 8, 12, "aider"), edition(8, 0, 4, "aider")]},
        {"textDocument": {"uri": "$RACINE/src/outils.rs", "version": null}, "edits": [edition(3, 7, 11, "aider")]},
    ]});
    for (nom, reponse) in [
        ("rename-changes", renommage()),
        ("rename-doc", document_changes),
    ] {
        let s = lancer_outils(
            nom,
            json!({"renameProvider": true}),
            json!({"textDocument/rename": reponse}),
            json!({}),
        );
        std::fs::write(s.projet.join("src/main.rs"), PRINCIPAL_10).unwrap();
        let mut c = s.client_mcp();
        // AC8 : les deux outils sont dans `tools/list`, avec leurs arguments obligatoires.
        let outils = c.outils();
        let trouve = |n: &str| outils.iter().find(|t| t["name"] == n).cloned();
        let rename = trouve("lsp_rename").expect("lsp_rename absent de tools/list");
        assert_eq!(
            rename["inputSchema"]["required"],
            json!(["path", "new_name"])
        );
        assert!(trouve("lsp_format").is_some(), "lsp_format absent");
        // AC1 : appel `tools/call` ; position LSP (4, 8) et `newName`.
        let (erreur, texte) = c.appeler(
            "lsp_rename",
            json!({"path": "src/main.rs", "line": 5, "column": 9, "new_name": "aider"}),
        );
        assert!(!erreur, "{nom} : {texte}");
        assert_eq!(texte, attendu, "{nom}");
        let r = s.recus("textDocument/rename");
        assert_eq!(r.len(), 1);
        assert_eq!(r[0]["params"]["newName"], "aider");
        assert_eq!(
            r[0]["params"]["position"],
            json!({"line": 4, "character": 8})
        );
        assert_eq!(
            lire_fichier(&s, "src/main.rs"),
            "fn main() {\n// 2\n// 3\n// 4\nlet é = aider();\n// 6\n// 7\n// 8\naider();\n}\n"
        );
        assert_eq!(
            lire_fichier(&s, "src/outils.rs"),
            "// 1\n// 2\n// 3\npub fn aider() {\n}\n"
        );
    }
}

#[test]
fn REQ238_AC2_onglet_modifie_disque_recoit_texte_de_l_onglet_et_fichier_sans_onglet_vient_du_disque(
) {
    let s = lancer_outils(
        "rename-onglet",
        json!({"renameProvider": true}),
        json!({"textDocument/rename": {"changes": {
            "$RACINE/src/main.rs": [edition(6, 8, 12, "aider")],
            "$RACINE/src/outils.rs": [edition(3, 7, 11, "aider")],
        }}}),
        json!({}),
    );
    let mut page = s.ouvrir("src/main.rs", "");
    page.initialiser();
    let u = uri(&s, "src/main.rs");
    page.ouvrir_document(&u, PRINCIPAL);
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
    let (erreur, texte) = c.appeler(
        "lsp_rename",
        json!({"path": "src/main.rs", "line": 7, "column": 9, "new_name": "aider"}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(
        texte,
        "Modified 2 files (2 edits):\nsrc/main.rs: line 7\nsrc/outils.rs: line 4"
    );
    assert_eq!(
        lire_fichier(&s, "src/main.rs"),
        "// ajout 1\n// ajout 2\nfn main() {\n// 2\n// 3\n// 4\nlet é = aider();\n}\n"
    );
    assert_eq!(
        lire_fichier(&s, "src/outils.rs"),
        "// 1\n// 2\n// 3\npub fn aider() {\n}\n"
    );
    page.fermer();
}

#[test]
fn REQ238_AC3_serveur_sans_rename_n_ecrit_rien() {
    let appel = json!({"path": "src/main.rs", "line": 5, "column": 9, "new_name": "aider"});
    // Serveur sans `renameProvider`.
    let s = lancer_outils(
        "rename-sans",
        json!({"hoverProvider": true}),
        json!({}),
        json!({}),
    );
    let (erreur, texte) = s.client_mcp().appeler("lsp_rename", appel);
    assert!(erreur);
    assert_eq!(texte, "rust-analyzer does not support rename.");
    assert!(s.recus("textDocument/rename").is_empty());
}

#[test]
fn REQ238_AC7_format_document_avec_options_format_plage_et_capacite_absente() {
    let s = lancer_outils(
        "format",
        json!({"documentFormattingProvider": true, "documentRangeFormattingProvider": true}),
        json!({
            "textDocument/formatting": [edition(1, 0, 4, "// deux")],
            "textDocument/rangeFormatting": [edition(2, 0, 4, "// trois\n// bis")],
        }),
        json!({}),
    );
    let mut c = s.client_mcp();
    let (erreur, texte) = c.appeler("lsp_format", json!({"path": "src/main.rs"}));
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "Modified 1 file (1 edit):\nsrc/main.rs: line 2");
    let f = s.recus("textDocument/formatting");
    assert_eq!(f.len(), 1);
    assert_eq!(
        f[0]["params"]["options"],
        json!({"tabSize": 2, "insertSpaces": true})
    );
    assert_eq!(
        lire_fichier(&s, "src/main.rs"),
        "fn main() {\n// deux\n// 3\n// 4\nlet é = aide();\n}\n"
    );
    // Lignes 3 à 5 : du début de la ligne 3 à la fin de la ligne 5 (`let é = aide();`, 15).
    std::fs::write(s.projet.join("src/main.rs"), PRINCIPAL).unwrap();
    let (erreur, texte) = c.appeler(
        "lsp_format",
        json!({"path": "src/main.rs", "start_line": 3, "end_line": 5}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "Modified 1 file (1 edit):\nsrc/main.rs: lines 3-4");
    let p = s.recus("textDocument/rangeFormatting");
    assert_eq!(p.len(), 1);
    assert_eq!(
        p[0]["params"]["range"],
        json!({"start": {"line": 2, "character": 0}, "end": {"line": 4, "character": 15}})
    );
    assert_eq!(
        p[0]["params"]["options"],
        json!({"tabSize": 2, "insertSpaces": true})
    );
    assert_eq!(
        lire_fichier(&s, "src/main.rs"),
        "fn main() {\n// 2\n// trois\n// bis\n// 4\nlet é = aide();\n}\n"
    );
    // Capacité absente.
    let sans = lancer_outils(
        "format-sans",
        json!({"documentFormattingProvider": true}),
        json!({}),
        json!({}),
    );
    let (erreur, texte) = sans.client_mcp().appeler(
        "lsp_format",
        json!({"path": "src/main.rs", "start_line": 1, "end_line": 2}),
    );
    assert!(erreur);
    assert_eq!(texte, "rust-analyzer does not support range formatting.");
}

const CAPACITES_ACTIONS: fn() -> Value = || json!({"codeActionProvider": true});

fn modification_aide() -> Value {
    json!({"changes": {
        "$RACINE/src/main.rs": [edition(4, 8, 12, "aider")],
        "$RACINE/src/outils.rs": [edition(3, 7, 11, "aider")],
    }})
}

#[test]
fn REQ238_AC4_AC8_actions_ordonnees_desactivee_retiree_plage_diagnostic_et_aucune_action() {
    let publies = json!({"src/main.rs": [diag(1, 4, 8, "foo introuvable"), diag(1, 0, 0, "loin")]})
        .to_string();
    let actions = json!([
        {"title": "Ignore", "kind": "quickfix"},
        {"title": "Désactivée", "kind": "quickfix", "disabled": {"reason": "non"}},
        {"title": "Import foo", "kind": "quickfix", "isPreferred": true, "edit": modification_aide()},
        {"title": "Sans genre"},
    ]);
    let s = lancer_avec(
        "actions-liste",
        CAPACITES_ACTIONS(),
        json!({"textDocument/codeAction": actions}),
        json!({}),
        &[
            ("FAUX_LSP_DIAGNOSTICS", &publies),
            ("YAIDE_LSP_SECONDE_MS", "50"),
        ],
    );
    let mut c = s.client_mcp();
    // Le serveur a publié ses diagnostics (le relais les garde) avant la demande d'actions.
    let (erreur, texte) = c.appeler("lsp_diagnostics", json!({"path": "src/main.rs"}));
    assert!(!erreur && texte.contains("foo introuvable"), "{texte}");
    // AC8 : `tools/list` offre l'outil avec le seul `path` obligatoire.
    let outils = c.outils();
    let o = outils
        .iter()
        .find(|t| t["name"] == "lsp_code_actions")
        .expect("lsp_code_actions absent de tools/list");
    assert_eq!(o["inputSchema"]["required"], json!(["path"]));
    assert!(o["inputSchema"]["properties"]["apply"].is_object());
    let (erreur, texte) = c.appeler(
        "lsp_code_actions",
        json!({"path": "src/main.rs", "line": 5, "column": 9}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(
        texte,
        "1. Import foo (quickfix, preferred)\n2. Ignore (quickfix)\n3. Sans genre"
    );
    let r = s.recus("textDocument/codeAction");
    assert_eq!(r.len(), 1);
    assert_eq!(
        r[0]["params"]["range"],
        json!({"start": {"line": 4, "character": 8}, "end": {"line": 4, "character": 8}})
    );
    let d = r[0]["params"]["context"]["diagnostics"].as_array().unwrap();
    assert_eq!(d.len(), 1, "{d:?}");
    assert_eq!(d[0]["message"], "foo introuvable");
    // Une plage : fin donnée en lignes et colonnes depuis 1.
    let (erreur, _) = c.appeler(
        "lsp_code_actions",
        json!({"path": "src/main.rs", "line": 1, "column": 1, "end_line": 5, "end_column": 13}),
    );
    assert!(!erreur);
    let r = s.recus("textDocument/codeAction");
    assert_eq!(
        r[1]["params"]["range"],
        json!({"start": {"line": 0, "character": 0}, "end": {"line": 4, "character": 12}})
    );
    assert_eq!(
        r[1]["params"]["context"]["diagnostics"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert!(s.recus("workspace/applyEdit").is_empty());
    assert_eq!(lire_fichier(&s, "src/main.rs"), PRINCIPAL);

    // Aucune action : réponse vide, puis réponse nulle.
    for (nom, reponse) in [("vide", json!([])), ("nulle", Value::Null)] {
        let s = lancer_outils(
            &format!("actions-{nom}"),
            CAPACITES_ACTIONS(),
            json!({"textDocument/codeAction": reponse}),
            json!({}),
        );
        let (erreur, texte) = s.client_mcp().appeler(
            "lsp_code_actions",
            json!({"path": "src/main.rs", "line": 5, "column": 9}),
        );
        assert!(!erreur, "{texte}");
        assert_eq!(texte, "No code actions available.", "{nom}");
    }
}

#[test]
fn REQ238_AC5_apply_edit_commande_avec_apply_edit_resolve_et_numero_absent() {
    let appel = |n: u32| json!({"path": "src/main.rs", "line": 5, "column": 9, "apply": n});
    let commande = json!({"command": "yaide.corriger", "arguments": [modification_aide()]});
    let s = lancer_outils(
        "actions-apply",
        CAPACITES_ACTIONS(),
        json!({
            "textDocument/codeAction": [
                {"title": "Import foo", "kind": "quickfix", "isPreferred": true, "edit": {"changes": {"$RACINE/src/outils.rs": [edition(3, 7, 11, "aider")]}}},
                {"title": "Lancer", "command": commande},
                {"title": "À résoudre", "data": 7},
            ],
            "codeAction/resolve": {"title": "À résoudre", "edit": {"changes": {"$RACINE/src/main.rs": [edition(4, 8, 12, "aider")]}}},
        }),
        json!({}),
    );
    let mut page = s.ouvrir("src/main.rs", "");
    page.initialiser();
    let mut c = s.client_mcp();

    // Action à `edit` : écrite, résultat précédé de `Applied:`.
    let (erreur, texte) = c.appeler("lsp_code_actions", appel(1));
    assert!(!erreur, "{texte}");
    assert_eq!(
        texte,
        "Applied: Import foo.\nModified 1 file (1 edit):\nsrc/outils.rs: line 4"
    );
    assert_eq!(
        lire_fichier(&s, "src/outils.rs"),
        "// 1\n// 2\n// 3\npub fn aider() {\n}\n"
    );
    assert!(s.recus("workspace/executeCommand").is_empty());
    assert!(s.recus("codeAction/resolve").is_empty());

    // Action à `command` seule : `workspace/executeCommand`, puis `workspace/applyEdit` appliqué.
    std::fs::write(s.projet.join("src/outils.rs"), OUTILS).unwrap();
    let (erreur, texte) = c.appeler("lsp_code_actions", appel(2));
    assert!(!erreur, "{texte}");
    assert_eq!(
        texte,
        "Applied: Lancer.\nModified 2 files (2 edits):\nsrc/main.rs: line 5\nsrc/outils.rs: line 4"
    );
    let e = s.recus("workspace/executeCommand");
    assert_eq!(e.len(), 1);
    assert_eq!(e[0]["params"]["command"], "yaide.corriger");
    assert_eq!(e[0]["params"]["arguments"][0], {
        let mut m = modification_aide();
        // Le faux serveur remplace `$RACINE` dans ses réponses : compare avec les URI reçues.
        let racine = format!("file://{}", s.projet.display());
        for (k, v) in m["changes"].clone().as_object().unwrap() {
            m["changes"].as_object_mut().unwrap().remove(k);
            m["changes"][k.replace("$RACINE", &racine)] = v.clone();
        }
        m
    });
    let reponses: Vec<Value> = s
        .evenements()
        .into_iter()
        .filter(|e| e["evt"] == "reponse")
        .collect();
    assert_eq!(reponses.len(), 1);
    assert_eq!(reponses[0]["result"], json!({"applied": true}));
    assert!(lire_fichier(&s, "src/main.rs").contains("let é = aider();"));
    assert_eq!(
        lire_fichier(&s, "src/outils.rs"),
        "// 1\n// 2\n// 3\npub fn aider() {\n}\n"
    );
    // La page reliée au même serveur ne reçoit pas le `workspace/applyEdit`.
    assert!(lire(&mut page.ws, 1, |m| m["method"] == "workspace/applyEdit").is_none());

    // Action sans `edit` ni `command` : `codeAction/resolve`, puis sa modification.
    std::fs::write(s.projet.join("src/main.rs"), PRINCIPAL).unwrap();
    let (erreur, texte) = c.appeler("lsp_code_actions", appel(3));
    assert!(!erreur, "{texte}");
    assert_eq!(
        texte,
        "Applied: À résoudre.\nModified 1 file (1 edit):\nsrc/main.rs: line 5"
    );
    assert_eq!(s.recus("codeAction/resolve").len(), 1);

    // Numéro absent : l'erreur et la liste.
    let (erreur, texte) = c.appeler("lsp_code_actions", appel(4));
    assert!(erreur);
    assert_eq!(
        texte,
        "No code action 4 here.\n1. Import foo (quickfix, preferred)\n2. Lancer\n3. À résoudre"
    );
    page.fermer();
}

#[test]
fn REQ238_AC6_apply_edit_hors_du_projet_refuse_et_erreur_de_execute_command() {
    let hors = json!({"changes": {
        "$RACINE/src/main.rs": [edition(4, 8, 12, "aider")],
        "file:///usr/lib/rust/lib.rs": [edition(0, 0, 1, "x")],
    }});
    let s = lancer_outils(
        "actions-hors",
        CAPACITES_ACTIONS(),
        json!({"textDocument/codeAction": [{"title": "Lancer", "command": {"command": "x", "arguments": [hors]}}]}),
        json!({}),
    );
    let (erreur, texte) = s.client_mcp().appeler(
        "lsp_code_actions",
        json!({"path": "src/main.rs", "line": 5, "column": 9, "apply": 1}),
    );
    assert!(erreur);
    assert_eq!(
        texte,
        "Not applied: /usr/lib/rust/lib.rs is outside the project and its worktrees."
    );
    let reponses: Vec<Value> = s
        .evenements()
        .into_iter()
        .filter(|e| e["evt"] == "reponse")
        .collect();
    assert_eq!(reponses.len(), 1);
    assert_eq!(reponses[0]["result"], json!({"applied": false}));
    assert_eq!(lire_fichier(&s, "src/main.rs"), PRINCIPAL);

    // Erreur du serveur à `workspace/executeCommand`.
    let s = lancer_outils(
        "actions-boom",
        CAPACITES_ACTIONS(),
        json!({"textDocument/codeAction": [{"title": "Lancer", "command": {"command": "x"}}]}),
        json!({"workspace/executeCommand": "boom"}),
    );
    let (erreur, texte) = s.client_mcp().appeler(
        "lsp_code_actions",
        json!({"path": "src/main.rs", "line": 5, "column": 9, "apply": 1}),
    );
    assert!(erreur);
    assert_eq!(texte, "rust-analyzer: boom.");
}

#[test]
fn REQ290_AC4_sans_accord_les_neuf_outils_rendent_l_erreur_sans_rien_lancer_puis_reussissent() {
    let (c, r) = (
        json!({"hoverProvider": true}).to_string(),
        json!({"textDocument/hover": {"contents": {"kind": "markdown", "value": "Doc."}}})
            .to_string(),
    );
    let s = lancer_sans_accord(
        "outils-290",
        &[("FAUX_LSP_CAPACITES", &c), ("FAUX_LSP_REPONSES", &r)],
    );
    std::fs::write(s.projet.join("src/main.rs"), PRINCIPAL).unwrap();
    let lance = espions(&s);
    let mut client = s.client_mcp();
    let place = json!({"path": "src/main.rs", "line": 5, "column": 9});
    let appels = [
        ("lsp_definition", place.clone()),
        ("lsp_implementation", place.clone()),
        ("lsp_references", place.clone()),
        ("lsp_hover", place.clone()),
        (
            "lsp_rename",
            json!({"path": "src/main.rs", "line": 5, "column": 9, "new_name": "x"}),
        ),
        ("lsp_format", json!({"path": "src/main.rs"})),
        ("lsp_code_actions", place),
        ("lsp_symbols", json!({"query": "aid"})),
        ("lsp_diagnostics", json!({})),
    ];
    for (nom, arguments) in appels {
        let (erreur, texte) = client.appeler(nom, arguments);
        assert!(erreur, "{nom} : {texte}");
        assert_eq!(texte, SANS_CONFIANCE, "{nom}");
    }
    // Aucun programme lancé, pas même pour sa version.
    assert!(!lance.exists());
    assert!(s.lancements().is_empty());
    // Accord donné : le même appel réussit, sans relancer Yaide.
    faux_programme(&s.dir, "rust-analyzer");
    commun::donner_confiance(&s.dir.join("cfg"), &s.projet);
    let (erreur, texte) = client.appeler(
        "lsp_hover",
        json!({"path": "src/main.rs", "line": 5, "column": 9}),
    );
    assert!(!erreur, "{texte}");
    assert!(texte.contains("Doc."), "{texte}");
    assert_eq!(s.lancements().len(), 1);
}

const SANS_CONFIANCE: &str = "Language servers are off: the user has not trusted this project in Yaide. Ask the user to open a code file in Yaide, or to reload the page, and to accept.";
