#![allow(non_snake_case)]
use crate::commun;
use commun::lsp::*;
use serde_json::{json, Value};
use std::time::Duration;

#[test]
fn REQ223_AC1_un_processus_dans_la_racine_initialize_didopen_et_ligne_de_demarrage() {
    let s = lancer("ac1", &[]);
    let mut page = s.ouvrir("src/main.rs", "");
    let racine = format!("file://{}", s.projet.display());
    assert_eq!(
        page.pret,
        json!({"yaide": "pret", "racine": racine, "serveur": "rust-analyzer"})
    );
    page.initialiser();
    page.ouvrir_document(&uri(&s, "src/main.rs"), "fn main() { /* onglet */ }");
    assert!(attendre(|| !s.recus("textDocument/didOpen").is_empty(), 10));
    let lancements = s.lancements();
    assert_eq!(lancements.len(), 1);
    assert_eq!(lancements[0]["programme"], "rust-analyzer");
    assert_eq!(lancements[0]["cwd"], json!(s.projet.display().to_string()));
    let init = s.recus("initialize");
    assert_eq!(init.len(), 1);
    assert_eq!(init[0]["rootUri"], json!(racine));
    let ouverts = s.recus("textDocument/didOpen");
    assert_eq!(ouverts[0]["uri"], json!(uri(&s, "src/main.rs")));
    assert_eq!(ouverts[0]["text"], "fn main() { /* onglet */ }");
    assert!(s.a_journal("Information", "rust-analyzer démarré (projet)."));
}

#[test]
fn REQ223_AC2_deux_pages_un_processus_reponses_separees_diagnostics_aux_deux() {
    let s = lancer("ac2", &[]);
    let mut a = s.ouvrir("src/main.rs", "");
    a.initialiser();
    a.ouvrir_document(&uri(&s, "src/main.rs"), "fn main() {}");
    let mut a2 = s.ouvrir("src/lib.rs", "");
    a2.initialiser();
    a2.ouvrir_document(&uri(&s, "src/lib.rs"), "pub fn f() {}");
    let mut b = s.ouvrir("src/main.rs", "");
    b.initialiser();
    b.ouvrir_document(&uri(&s, "src/main.rs"), "fn main() {}");
    // Une requête par page : chacune reçoit sa propre réponse (mêmes ids d'origine).
    let ia = a.requete("textDocument/hover", json!({"page": "a"}));
    let ib = b.requete("textDocument/hover", json!({"page": "b"}));
    assert_eq!(a.reponse(ia)["result"]["params"]["page"], "a");
    assert_eq!(b.reponse(ib)["result"]["params"]["page"], "b");
    // Un document ouvert après coup : les diagnostics du serveur arrivent aux deux pages.
    let diag = uri(&s, "src/nouveau.rs");
    a.ouvrir_document(&diag, "");
    for page in [&mut a, &mut b] {
        let m = lire(&mut page.ws, 10, |m| {
            m["method"] == "textDocument/publishDiagnostics" && m["params"]["uri"] == json!(diag)
        });
        assert!(m.is_some(), "diagnostics manquants");
    }
    assert_eq!(s.lancements().len(), 1);
    assert_eq!(s.recus("initialize").len(), 1);
    let ouverts: Vec<Value> = s
        .recus("textDocument/didOpen")
        .iter()
        .map(|e| e["uri"].clone())
        .collect();
    assert!(ouverts.contains(&json!(uri(&s, "src/lib.rs"))));
}

#[test]
fn REQ223_AC3_worktree_second_processus_ts_et_js_un_seul_markdown_et_csv_aucun() {
    let s = lancer("ac3", &[]);
    let mut p = s.ouvrir("src/main.rs", "");
    p.initialiser();
    let mut w = s.ouvrir("../essai/src/lib.rs", "");
    let essai = s.dir.join("essai");
    assert_eq!(
        w.pret["racine"],
        json!(format!("file://{}", essai.display()))
    );
    w.initialiser();
    let rs: Vec<Value> = s.lancements();
    assert_eq!(rs.len(), 2);
    assert_eq!(rs[1]["cwd"], json!(essai.display().to_string()));
    let racines: Vec<Value> = s
        .recus("initialize")
        .iter()
        .map(|e| e["rootUri"].clone())
        .collect();
    assert!(racines.contains(&json!(format!("file://{}", essai.display()))));
    let mut ts = s.ouvrir("a.ts", "");
    ts.initialiser();
    let mut js = s.ouvrir("b.js", "");
    assert_eq!(js.pret["serveur"], "typescript-language-server");
    js.initialiser();
    let progs: Vec<Value> = s
        .lancements()
        .iter()
        .map(|e| e["programme"].clone())
        .collect();
    assert_eq!(
        progs
            .iter()
            .filter(|p| *p == "typescript-language-server")
            .count(),
        1
    );
    assert_eq!(s.lancements().last().unwrap()["args"], json!(["--stdio"]));
    let avant = s.lancements().len();
    let origine = format!("https://127.0.0.1:{}", s.port);
    for f in ["notes.md", "data.csv"] {
        let r = essayer_ws(s.port, &s.cookie, &origine, &s.url_ws(f, "")).err();
        assert_eq!(r, Some(404), "{f}");
    }
    assert_eq!(s.lancements().len(), avant);
}

#[test]
fn REQ223_AC4_environnement_par_defaut_variables_et_ligne_du_journal() {
    let s = lancer("ac4", &[]);
    s.definir_environnements(
        r#"{"environnements":[{"nom":"dev","variables":{"YA_ENV":"dev"},"defaut":true}]}"#,
    );
    let mut p = s.ouvrir("src/main.rs", "dev");
    p.initialiser();
    assert_eq!(s.lancements()[0]["YA_ENV"], "dev");
    assert!(s.a_journal(
        "Information",
        "rust-analyzer démarré (projet, environnement dev)."
    ));
    // `dev` n'est plus par défaut : la page ne le demande plus ; autre racine, sans `YA_ENV`.
    s.definir_environnements(r#"{"environnements":[{"nom":"dev","variables":{"YA_ENV":"dev"}}]}"#);
    let mut w = s.ouvrir("../essai/src/lib.rs", "");
    w.initialiser();
    let l = s.lancements();
    assert_eq!(l.len(), 2);
    assert_eq!(l[1]["YA_ENV"], Value::Null);
    assert_eq!(l[0]["YA_ENV"], "dev");
    assert!(s.a_journal("Information", "rust-analyzer démarré (essai)."));
}

#[test]
fn REQ223_AC5_arret_apres_inactivite_et_reprise_avant_le_delai() {
    let s = lancer("ac5", &[("YAIDE_LSP_INACTIVITE", "1")]);
    let mut p = s.ouvrir("src/main.rs", "");
    p.initialiser();
    p.ouvrir_document(&uri(&s, "src/main.rs"), "");
    p.fermer();
    assert!(attendre(
        || !s.recus("textDocument/didClose").is_empty(),
        10
    ));
    // Rouvert avant la fin du délai : même processus, un seul `initialize`.
    let mut q = s.ouvrir("src/lib.rs", "");
    q.initialiser();
    std::thread::sleep(Duration::from_millis(1500));
    assert_eq!(s.lancements().len(), 1);
    assert_eq!(s.recus("initialize").len(), 1);
    assert!(s.recus("shutdown").is_empty(), "arrêté trop tôt");
    // Dernière page fermée : `shutdown` puis `exit` à la fin du délai.
    q.fermer();
    assert!(attendre(|| !s.recus("exit").is_empty(), 10));
    let methodes: Vec<Value> = s
        .evenements()
        .iter()
        .filter(|e| e["evt"] == "recu" && (e["method"] == "shutdown" || e["method"] == "exit"))
        .map(|e| e["method"].clone())
        .collect();
    assert_eq!(methodes, vec![json!("shutdown"), json!("exit")]);
    assert!(attendre(
        || s.a_journal(
            "Information",
            "rust-analyzer arrêté après inactivité (projet)."
        ),
        10
    ));
    // Un fichier ouvert ensuite relance un processus.
    let mut r = s.ouvrir("src/main.rs", "");
    r.initialiser();
    assert_eq!(s.lancements().len(), 2);
}

#[test]
fn REQ223_AC6_processus_qui_quitte_erreur_au_journal_et_relance_a_la_connexion_suivante() {
    let s = lancer("ac6", &[]);
    let mut p = s.ouvrir("src/main.rs", "");
    p.initialiser();
    p.notification("yaide/quitter", json!({}));
    assert!(attendre(
        || s.a_journal(
            "Erreur",
            "rust-analyzer s'est arrêté avec le code 1 (projet)."
        ),
        10
    ));
    // La page voit la connexion se fermer.
    assert!(lire(&mut p.ws, 10, |_| true).is_none());
    assert_eq!(s.lancements().len(), 1);
    let mut q = s.ouvrir("src/lib.rs", "");
    q.initialiser();
    assert_eq!(s.lancements().len(), 2);
    assert!(vivant(s.lancements()[1]["pid"].as_i64().unwrap()));
}

#[test]
fn REQ223_AC9_sortie_d_erreur_de_la_ligne_juste_apres_le_lancement_deux_lignes_dans_l_ordre() {
    let s = lancer("ac9", &[]);
    // Un faux du `PATH` en script shell : répond à `--version`, puis écrit « boum » et quitte avec 1.
    let f = s.dir.join("bin/rust-analyzer");
    std::fs::write(
        &f,
        "#!/bin/sh\n[ \"$1\" = --version ] && exit 0\necho boum >&2\nexit 1\n",
    )
    .unwrap();
    let mut page = s.ouvrir("src/main.rs", "");
    let _ = lire(&mut page.ws, 10, |_| false);
    assert!(attendre(
        || s.a_journal(
            "Erreur",
            "rust-analyzer s'est arrêté juste après son lancement (projet). Sortie d'erreur : boum"
        ),
        10
    ));
    let erreurs: Vec<String> = s
        .journal()
        .into_iter()
        .filter(|(sev, m)| sev == "Erreur" && m.starts_with("rust-analyzer s'est arrêté"))
        .map(|(_, m)| m)
        .collect();
    assert_eq!(
        erreurs,
        [
            "rust-analyzer s'est arrêté avec le code 1 (projet).",
            "rust-analyzer s'est arrêté juste après son lancement (projet). Sortie d'erreur : boum"
        ]
    );
}

#[test]
fn REQ223_AC7_arret_de_yaide_aucun_processus_ne_reste() {
    let s = lancer("ac7", &[]);
    let mut p = s.ouvrir("src/main.rs", "");
    p.initialiser();
    let mut t = s.ouvrir("a.ts", "");
    t.initialiser();
    let pids: Vec<i64> = s
        .lancements()
        .iter()
        .map(|e| e["pid"].as_i64().unwrap())
        .collect();
    assert_eq!(pids.len(), 2);
    assert!(pids.iter().all(|p| vivant(*p)));
    assert_eq!(appel_http(s.port, "POST", "/api/arret", &s.cookie), 204);
    assert!(attendre(|| pids.iter().all(|p| !vivant(*p)), 15));
}

#[test]
fn REQ223_AC8_refus_sans_session_origine_etrangere_et_racine_hors_du_projet() {
    let s = lancer("ac8", &[]);
    let origine = format!("https://127.0.0.1:{}", s.port);
    let url = s.url_ws("src/main.rs", "");
    assert_eq!(essayer_ws(s.port, "", &origine, &url).err(), Some(401));
    assert_eq!(
        essayer_ws(s.port, &s.cookie, "https://exemple.org", &url).err(),
        Some(403)
    );
    let hors = s.url_ws("../dehors/a.rs", "");
    assert_eq!(
        essayer_ws(s.port, &s.cookie, &origine, &hors).err(),
        Some(403)
    );
    assert!(s.lancements().is_empty());
}

#[test]
fn REQ231_AC2_apply_edit_a_la_page_qui_a_lance_la_commande_sa_reponse_revient_au_processus() {
    let s = lancer("ac231", &[]);
    let mut a = s.ouvrir("src/main.rs", "");
    a.initialiser();
    a.ouvrir_document(&uri(&s, "src/main.rs"), "fn main() {}");
    let mut b = s.ouvrir("src/main.rs", "");
    b.initialiser();
    b.ouvrir_document(&uri(&s, "src/main.rs"), "fn main() {}");
    let edition = json!({"changes": {uri(&s, "src/main.rs"): [
        {"range": {"start": {"line": 0, "character": 3}, "end": {"line": 0, "character": 7}}, "newText": "principal"}
    ]}});
    let id = b.requete(
        "workspace/executeCommand",
        json!({"command": "x", "arguments": [edition]}),
    );
    // Seule la seconde page, qui a lancé la commande, reçoit la requête du serveur.
    let recu =
        lire(&mut b.ws, 10, |m| m["method"] == "workspace/applyEdit").expect("applyEdit à b");
    assert_eq!(recu["params"]["edit"], edition);
    assert!(lire(&mut a.ws, 1, |m| m["method"] == "workspace/applyEdit").is_none());
    b.envoyer(json!({"jsonrpc": "2.0", "id": recu["id"], "result": {"applied": true}}));
    assert!(attendre(
        || s.evenements()
            .iter()
            .any(|e| e["evt"] == "reponse" && e["result"] == json!({"applied": true})),
        10
    ));
    b.reponse(id);
}
