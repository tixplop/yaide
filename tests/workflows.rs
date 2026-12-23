#![allow(non_snake_case)]
//! Workflows (REQ-190 à REQ-195) : routes, fichiers et vérification de la publication.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

const EXE: &str = env!("CARGO_BIN_EXE_yaide");

struct Serveur {
    child: Child,
    /// Passes de surveillance finies (lignes `Passe de surveillance finie` du serveur).
    passes: std::sync::Arc<std::sync::atomic::AtomicUsize>,
    port: u16,
    cookie: String,
    projet: PathBuf,
}

impl Drop for Serveur {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct Rep {
    code: u16,
    corps: String,
}

impl Rep {
    fn json(&self) -> Value {
        serde_json::from_str(&self.corps).unwrap_or_else(|_| panic!("pas du JSON : {}", self.corps))
    }
}

use crate::commun::port_libre;

struct RepBrute {
    code: u16,
    entetes: String,
    corps: String,
}

fn requete(
    port: u16,
    methode: &str,
    chemin: &str,
    cookie: &str,
    origine: &str,
    corps: &[u8],
) -> RepBrute {
    let rep = crate::commun::http::requete_locale(
        port,
        methode,
        chemin,
        cookie,
        origine,
        corps,
        Duration::from_secs(20),
    );
    RepBrute {
        code: rep.code,
        corps: rep.texte(),
        entetes: rep.entetes,
    }
}

impl Serveur {
    fn appel(&self, methode: &str, chemin: &str, corps: &Value) -> Rep {
        let origine = format!("https://127.0.0.1:{}", self.port);
        let corps = if corps.is_null() {
            String::new()
        } else {
            corps.to_string()
        };
        let r = requete(
            self.port,
            methode,
            chemin,
            &self.cookie,
            &origine,
            corps.as_bytes(),
        );
        Rep {
            code: r.code,
            corps: r.corps,
        }
    }
    fn yaide(&self) -> PathBuf {
        self.projet.join(".yaide")
    }
}

/// Dossier de test avec mot de passe défini ; renvoie la racine.
fn preparer(nom: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("workflows-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let d = d.canonicalize().unwrap();
    crate::commun::definir_mot_de_passe(&d.join("cfg"));
    d
}

/// Lance Yaide sur `racine/<projet>` (le dossier est créé s'il manque).
fn demarrer(racine: &Path, projet: &str) -> Serveur {
    demarrer_avec_env(racine, projet, &[])
}

/// Comme `demarrer`, avec des variables d'environnement en plus pour Yaide.
fn demarrer_avec_env(racine: &Path, projet: &str, env: &[(&str, &str)]) -> Serveur {
    demarrer_au_port(racine, projet, env, port_libre)
}

/// Comme `demarrer_avec_env`, avec le port choisi par `choisir` (rappelé à chaque essai).
fn demarrer_au_port(
    racine: &Path,
    projet: &str,
    env: &[(&str, &str)],
    choisir: impl Fn() -> u16,
) -> Serveur {
    let projet = racine.join(projet);
    std::fs::create_dir_all(&projet).unwrap();
    // Un autre test peut prendre le port entre `port_libre` et le lancement : on réessaie.
    for _ in 0..5 {
        let port = choisir();
        let mut child = Command::new(EXE)
            .arg(&projet)
            .args(["--port", &port.to_string()])
            .env("XDG_CONFIG_HOME", racine.join("cfg"))
            .env("HOME", racine)
            .env("GIT_CEILING_DIRECTORIES", racine)
            .env("YAIDE_INTERVALLE_BASE_MS", "100")
            .env("YAIDE_TRACE_PASSES", "1")
            .envs(env.iter().copied())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        // Prêt = la ligne « Yaide écoute sur le port » de notre propre processus ; la sortie
        // continue d'être lue ensuite pour que le tube ne se remplisse pas.
        let (tx, rx) = std::sync::mpsc::channel();
        let sortie = std::io::BufReader::new(child.stdout.take().unwrap());
        let passes = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let compte = passes.clone();
        std::thread::spawn(move || {
            use std::io::BufRead;
            let mut envoye = false;
            for ligne in sortie.lines().map_while(Result::ok) {
                if ligne == "Passe de surveillance finie" {
                    compte.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                }
                if !envoye {
                    if let Some(reste) = ligne.strip_prefix("Yaide écoute sur le port ") {
                        let pris: u16 = reste.split(',').next().unwrap().parse().unwrap_or(0);
                        let _ = tx.send(pris);
                        envoye = true;
                    }
                }
            }
        });
        let mut s = Serveur {
            child,
            passes,
            port,
            cookie: String::new(),
            projet: projet.clone(),
        };
        // Un processus sorti avant la ligne, ou un autre port pris : on en reprend un autre.
        if rx.recv_timeout(Duration::from_secs(20)) != Ok(port) {
            continue;
        }
        let origine = format!("https://127.0.0.1:{port}");
        let r = requete(port, "POST", "/api/connexion", "", &origine, b"mdp");
        let ligne = r
            .entetes
            .lines()
            .find(|l| l.to_lowercase().starts_with("set-cookie:"))
            .expect("pas de Set-Cookie");
        s.cookie = ligne[11..].trim().split(';').next().unwrap().to_string();
        return s;
    }
    panic!("le serveur ne répond pas");
}

fn noeud(id: &str, genre: &str, titre: &str, reglages: Value) -> Value {
    json!({ "id": id, "type": genre, "titre": titre, "x": 10.5, "y": 20.0, "reglages": reglages })
}

fn dossier_ok() -> Value {
    json!({ "dossier": "notes", "evenements": ["cree", "modifie", "supprime"] })
}

/// Crée un workflow vide et l'enregistre avec ces nœuds et ces liens.
fn creer(s: &Serveur, nom: &str, noeuds: Value, liens: Value) -> String {
    let r = s.appel("POST", "/api/workflows", &json!({ "nom": nom }));
    assert_eq!(r.code, 200, "{}", r.corps);
    let fichier = r.json()["fichier"].as_str().unwrap().to_string();
    let r = s.appel(
        "PUT",
        &format!("/api/workflows/{fichier}"),
        &json!({ "noeuds": noeuds, "liens": liens }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    fichier
}

fn messages(s: &Serveur, fichier: &str) -> Vec<String> {
    let r = publier_brut(s, fichier);
    assert_eq!(r.code, 422, "{}", r.corps);
    r.json()["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m.as_str().unwrap().to_string())
        .collect()
}

/// « Publier » pour le contenu que le fichier a maintenant : lit son empreinte, puis publie.
fn publier_brut(s: &Serveur, fichier: &str) -> Rep {
    let l = s.appel("GET", &format!("/api/workflows/{fichier}"), &Value::Null);
    assert_eq!(l.code, 200, "{}", l.corps);
    s.appel(
        "POST",
        &format!("/api/workflows/{fichier}/publier"),
        &json!({ "empreinte": l.json()["empreinte"] }),
    )
}

fn lire_fichier(s: &Serveur, fichier: &str) -> Vec<u8> {
    std::fs::read(s.yaide().join(format!("workflows/{fichier}.json"))).unwrap()
}

#[test]
fn REQ190_AC2_liste_vide_ne_cree_pas_yaide() {
    let racine = preparer("ac2");
    let s = demarrer(&racine, "p");
    let r = s.appel("GET", "/api/workflows", &Value::Null);
    assert_eq!(r.code, 200);
    assert_eq!(r.json()["workflows"], json!([]));
    assert_eq!(r.json()["erreurs"], json!([]));
    assert!(!s.yaide().exists());
}

#[test]
fn REQ190_AC3_creation_brouillon_sans_noeud() {
    let racine = preparer("ac3");
    let s = demarrer(&racine, "p");
    let r = s.appel(
        "POST",
        "/api/workflows",
        &json!({ "nom": "Revue des notes" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(r.json()["fichier"], "revue-des-notes");
    let f: Value = serde_json::from_slice(&lire_fichier(&s, "revue-des-notes")).unwrap();
    assert_eq!(
        f,
        json!({ "nom": "Revue des notes", "publie": false, "noeuds": [], "liens": [] })
    );
    let mut l = s.appel("GET", "/api/workflows", &Value::Null).json();
    assert_eq!(l["workflows"][0]["empreinte"].as_str().unwrap().len(), 64);
    l["workflows"][0]
        .as_object_mut()
        .unwrap()
        .remove("empreinte");
    assert_eq!(
        l["workflows"],
        json!([{ "nom": "Revue des notes", "fichier": "revue-des-notes", "publie": false, "aPublier": false, "enCours": null }])
    );
    // Un nom qui donne le même fichier reçoit un suffixe.
    let r = s.appel(
        "POST",
        "/api/workflows",
        &json!({ "nom": "Revue des notes!" }),
    );
    assert_eq!(r.json()["fichier"], "revue-des-notes-2");
}

#[test]
fn REQ190_AC4_nom_vide_ou_pris_refuse_sans_ecrire() {
    let racine = preparer("ac4");
    let s = demarrer(&racine, "p");
    let r = s.appel("POST", "/api/workflows", &json!({ "nom": "  " }));
    assert_eq!(r.code, 400);
    assert_eq!(r.json()["message"], "Donnez un nom au workflow.");
    assert!(!s.yaide().exists());
    s.appel("POST", "/api/workflows", &json!({ "nom": "Revue" }));
    let r = s.appel("POST", "/api/workflows", &json!({ "nom": "rEVUE" }));
    assert_eq!(r.code, 400);
    assert_eq!(
        r.json()["message"],
        "Ce nom est déjà pris. Choisissez-en un autre."
    );
    let n = std::fs::read_dir(s.yaide().join("workflows"))
        .unwrap()
        .count();
    assert_eq!(n, 1);
}

#[test]
fn REQ190_AC6_fichier_illisible_signale_et_liste_les_autres() {
    let racine = preparer("ac6");
    let s = demarrer(&racine, "p");
    s.appel("POST", "/api/workflows", &json!({ "nom": "b" }));
    s.appel("POST", "/api/workflows", &json!({ "nom": "A" }));
    std::fs::write(s.yaide().join("workflows/x.json"), "pas du json").unwrap();
    let l = s.appel("GET", "/api/workflows", &Value::Null).json();
    assert_eq!(
        l["erreurs"],
        json!([".yaide/workflows/x.json est illisible. Corrigez-le, puis rouvrez Workflows."])
    );
    let noms: Vec<_> = l["workflows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|w| w["nom"].as_str().unwrap())
        .collect();
    assert_eq!(noms, ["A", "b"]);
}

#[test]
fn REQ191_AC2_enregistrement_garde_noeuds_reglages_positions_et_liens_apres_redemarrage() {
    let racine = preparer("191ac2");
    let noeuds = json!([
        noeud("n1", "dossier", "Fichiers d'un dossier 1", dossier_ok()),
        noeud(
            "n2",
            "shell",
            "Commande shell 1",
            json!({ "commande": "ls" })
        ),
    ]);
    let liens = json!([{ "de": "n1", "vers": "n2" }]);
    {
        let s = demarrer(&racine, "p");
        let f = creer(&s, "Revue", noeuds.clone(), liens.clone());
        let fichier: Value = serde_json::from_slice(&lire_fichier(&s, &f)).unwrap();
        assert_eq!(fichier["noeuds"], noeuds);
        assert_eq!(fichier["liens"], liens);
        assert_eq!(fichier["publie"], false);
    }
    let s = demarrer(&racine, "p");
    let r = s.appel("GET", "/api/workflows/revue", &Value::Null).json();
    assert_eq!(r["noeuds"], noeuds);
    assert_eq!(r["liens"], liens);
    // Une saisie incohérente est refusée sans toucher au fichier.
    let avant = lire_fichier(&s, "revue");
    let r = s.appel(
        "PUT",
        "/api/workflows/revue",
        &json!({ "noeuds": noeuds, "liens": [{ "de": "n1", "vers": "absent" }] }),
    );
    assert_eq!(r.code, 400);
    assert_eq!(lire_fichier(&s, "revue"), avant);
    assert_eq!(
        s.appel("GET", "/api/workflows/inconnu", &Value::Null).code,
        404
    );
    assert_eq!(s.appel("GET", "/api/workflows/..", &Value::Null).code, 404);
}

#[test]
fn REQ192_AC2_publication_refusee_messages_dans_l_ordre() {
    let racine = preparer("192ac2");
    let s = demarrer(&racine, "p");
    // Sans nœud.
    let f = creer(&s, "Vide", json!([]), json!([]));
    assert_eq!(
        messages(&s, &f),
        ["Ajoutez un déclencheur.", "Ajoutez une action."]
    );
    // Deux déclencheurs, une action non reliée, une action au champ vide.
    let f = creer(
        &s,
        "Complet",
        json!([
            noeud("d1", "dossier", "Fichiers d'un dossier 1", dossier_ok()),
            noeud("d2", "appel", "Appel par un agent 1", json!({})),
            noeud(
                "a1",
                "shell",
                "Commande shell 1",
                json!({ "commande": " " })
            ),
            noeud(
                "a2",
                "shell",
                "Commande shell 2",
                json!({ "commande": "ls" })
            ),
            noeud(
                "a3",
                "shell",
                "Commande shell 3",
                json!({ "commande": "ls" })
            ),
        ]),
        json!([{ "de": "d1", "vers": "a1" }, { "de": "a2", "vers": "a3" }]),
    );
    let avant = lire_fichier(&s, &f);
    assert_eq!(
        messages(&s, &f),
        [
            "Un seul déclencheur par workflow.",
            "« Commande shell 2 » n'est pas relié au déclencheur.",
            "« Commande shell 3 » n'est pas relié au déclencheur.",
            "« Commande shell 1 » : donnez la commande.",
        ]
    );
    assert_eq!(lire_fichier(&s, &f), avant);
    // Relié par une chaîne : valide.
    let f = creer(
        &s,
        "Chaine",
        json!([
            noeud("d", "appel", "Appel par un agent 1", json!({})),
            noeud(
                "a",
                "shell",
                "Commande shell 1",
                json!({ "commande": "ls" })
            ),
            noeud(
                "b",
                "shell",
                "Commande shell 2",
                json!({ "commande": "ls" })
            ),
        ]),
        json!([{ "de": "d", "vers": "a" }, { "de": "a", "vers": "b" }]),
    );
    let r = publier_brut(&s, &f);
    assert_eq!(r.code, 200, "{}", r.corps);
}

#[test]
fn REQ192_AC3_workflow_publie_refuse_l_enregistrement() {
    let racine = preparer("192ac3");
    let s = demarrer(&racine, "p");
    let noeuds = json!([
        noeud("d", "appel", "Appel par un agent 1", json!({})),
        noeud(
            "a",
            "shell",
            "Commande shell 1",
            json!({ "commande": "ls" })
        ),
    ]);
    let f = creer(&s, "Pub", noeuds, json!([{ "de": "d", "vers": "a" }]));
    publier_brut(&s, &f);
    let avant = lire_fichier(&s, &f);
    let r = s.appel(
        "PUT",
        &format!("/api/workflows/{f}"),
        &json!({ "noeuds": [], "liens": [] }),
    );
    assert_eq!(r.code, 409);
    assert_eq!(lire_fichier(&s, &f), avant);
    // Dépublié, il s'enregistre de nouveau.
    let r = s.appel(
        "POST",
        &format!("/api/workflows/{f}/depublier"),
        &Value::Null,
    );
    assert_eq!(r.json()["publie"], false);
    let r = s.appel(
        "PUT",
        &format!("/api/workflows/{f}"),
        &json!({ "noeuds": [], "liens": [] }),
    );
    assert_eq!(r.code, 200);
}

#[test]
fn REQ192_AC6_etat_publie_garde_apres_redemarrage() {
    let racine = preparer("192ac6");
    {
        let s = demarrer(&racine, "p");
        let noeuds = json!([
            noeud("d", "appel", "Appel par un agent 1", json!({})),
            noeud(
                "a",
                "shell",
                "Commande shell 1",
                json!({ "commande": "ls" })
            ),
        ]);
        let liens = json!([{ "de": "d", "vers": "a" }]);
        let f = creer(&s, "Publié", noeuds, liens);
        creer(&s, "Brouillon", json!([]), json!([]));
        let r = publier_brut(&s, &f);
        assert_eq!(r.json()["publie"], true);
    }
    let s = demarrer(&racine, "p");
    let mut l = s.appel("GET", "/api/workflows", &Value::Null).json();
    for w in l["workflows"].as_array_mut().unwrap() {
        assert_eq!(w["empreinte"].as_str().unwrap().len(), 64);
        w.as_object_mut().unwrap().remove("empreinte");
    }
    assert_eq!(
        l["workflows"],
        json!([
            { "nom": "Brouillon", "fichier": "brouillon", "publie": false, "aPublier": false, "enCours": null },
            { "nom": "Publié", "fichier": "publie", "publie": true, "aPublier": false, "enCours": null },
        ])
    );
}

#[test]
fn REQ193_AC2_declencheurs_champs_refuses() {
    let racine = preparer("193ac2");
    let s = demarrer(&racine, "p");
    let action = noeud(
        "a",
        "shell",
        "Commande shell 1",
        json!({ "commande": "ls" }),
    );
    let essai = |nom: &str, declencheur: Value| {
        let f = creer(
            &s,
            nom,
            json!([declencheur, action.clone()]),
            json!([{ "de": "d", "vers": "a" }]),
        );
        messages(&s, &f)
    };
    let chemin = "« Fichiers d'un dossier 1 » : donnez un chemin dans le projet.";
    for dossier in ["", "/etc", "../dehors", "a/../../b"] {
        let m = essai(
            &format!("Chemin {dossier}"),
            noeud(
                "d",
                "dossier",
                "Fichiers d'un dossier 1",
                json!({ "dossier": dossier, "evenements": ["cree"] }),
            ),
        );
        assert_eq!(m, [chemin], "{dossier}");
    }
    let m = essai(
        "Cases",
        noeud(
            "d",
            "dossier",
            "Fichiers d'un dossier 1",
            json!({ "dossier": ".", "evenements": [] }),
        ),
    );
    assert_eq!(
        m,
        ["« Fichiers d'un dossier 1 » : cochez au moins un évènement."]
    );
    for cron in ["61 * * * *", "", "* * * *"] {
        let m = essai(
            &format!("Cron {cron}"),
            noeud(
                "d",
                "planification",
                "Planification 1",
                json!({ "cron": cron }),
            ),
        );
        assert_eq!(
            m,
            ["« Planification 1 » : donnez une expression cron à cinq champs, par exemple 0 9 * * 1-5."],
            "{cron}"
        );
    }
    // Une expression valide est acceptée.
    let f = creer(
        &s,
        "Cron bon",
        json!([
            noeud(
                "d",
                "planification",
                "Planification 1",
                json!({ "cron": "30 9 * * 1-5" })
            ),
            action.clone()
        ]),
        json!([{ "de": "d", "vers": "a" }]),
    );
    let r = publier_brut(&s, &f);
    assert_eq!(r.code, 200, "{}", r.corps);
}

#[test]
fn REQ195_AC6_champs_obligatoires_des_actions() {
    let racine = preparer("195ac6");
    let s = demarrer(&racine, "p");
    let f = creer(
        &s,
        "Actions",
        json!([
            noeud("d", "appel", "Appel par un agent 1", json!({})),
            noeud(
                "a1",
                "agent",
                "Agent 1",
                json!({ "agent": "", "message": "" })
            ),
            noeud(
                "a2",
                "agent",
                "Agent 2",
                json!({ "agent": "relecteur", "message": "" })
            ),
            noeud("a3", "claude", "Session Claude 1", json!({ "demande": "" })),
            noeud("a8", "trace", "Trace 1", json!({ "message": "" })),
            noeud(
                "a4",
                "fichier",
                "Fichier 1",
                json!({ "operation": "lire", "chemin": "" })
            ),
            // Champs d'une autre opération : non vérifiés.
            noeud(
                "a5",
                "fichier",
                "Fichier 2",
                json!({ "operation": "lire", "chemin": "a.txt", "contenu": "", "destination": "/x" }),
            ),
            noeud(
                "a6",
                "fichier",
                "Fichier 3",
                json!({ "operation": "ecrire", "chemin": "a.txt" })
            ),
            noeud(
                "a7",
                "fichier",
                "Fichier 4",
                json!({ "operation": "copier", "chemin": "a.txt", "destination": "../b" }),
            ),
        ]),
        json!([
            { "de": "d", "vers": "a1" }, { "de": "d", "vers": "a2" }, { "de": "d", "vers": "a3" },
            { "de": "d", "vers": "a4" }, { "de": "d", "vers": "a5" }, { "de": "d", "vers": "a6" },
            { "de": "d", "vers": "a7" }, { "de": "d", "vers": "a8" }
        ]),
    );
    assert_eq!(
        messages(&s, &f),
        [
            "« Agent 1 » : choisissez un agent.",
            "« Agent 2 » : donnez le message.",
            "« Session Claude 1 » : donnez la demande.",
            "« Trace 1 » : donnez le message.",
            "« Fichier 1 » : donnez un chemin dans le projet.",
            "« Fichier 3 » : donnez le contenu.",
            "« Fichier 4 » : donnez une destination dans le projet.",
        ]
    );
}

#[test]
fn REQ190_routes_exigent_session_et_origine() {
    let racine = preparer("securite");
    let s = demarrer(&racine, "p");
    let r = requete(s.port, "GET", "/api/workflows", "", "", b"");
    assert_eq!(r.code, 401);
    let r = requete(
        s.port,
        "POST",
        "/api/workflows",
        &s.cookie,
        "https://autre.example",
        br#"{"nom":"x"}"#,
    );
    assert_eq!(r.code, 403);
    assert!(!s.yaide().exists());
}

#[test]
fn REQ282_AC4_suppression_inconnu_malsain_publie_session_et_brouillon() {
    let racine = preparer("282ac4");
    let s = demarrer(&racine, "p");
    let noeuds = json!([
        noeud("d", "appel", "Appel par un agent 1", json!({})),
        noeud(
            "a",
            "shell",
            "Commande shell 1",
            json!({ "commande": "ls" })
        ),
    ]);
    let liens = json!([{ "de": "d", "vers": "a" }]);
    let pub_f = creer(&s, "Pub", noeuds, liens);
    publier_brut(&s, &pub_f);
    let brouillon = creer(&s, "Brouillon", json!([]), json!([]));
    std::fs::write(s.yaide().join("x.json"), "{}").unwrap();

    let r = s.appel("DELETE", "/api/workflows/inconnu", &Value::Null);
    assert_eq!(r.code, 404);
    let r = s.appel("DELETE", "/api/workflows/..%2Fx", &Value::Null);
    assert_eq!(r.code, 404);
    assert!(s.yaide().join("x.json").is_file());

    let r = s.appel("DELETE", &format!("/api/workflows/{pub_f}"), &Value::Null);
    assert_eq!(r.code, 409);
    assert_eq!(
        r.corps,
        "Ce workflow est publié. Dépubliez-le, puis réessayez."
    );
    assert!(s.yaide().join(format!("workflows/{pub_f}.json")).is_file());

    let r = requete(
        s.port,
        "DELETE",
        &format!("/api/workflows/{brouillon}"),
        "",
        &format!("https://127.0.0.1:{}", s.port),
        b"",
    );
    assert_eq!(r.code, 401);
    assert!(s
        .yaide()
        .join(format!("workflows/{brouillon}.json"))
        .is_file());

    let r = s.appel(
        "DELETE",
        &format!("/api/workflows/{brouillon}"),
        &Value::Null,
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    assert!(!s
        .yaide()
        .join(format!("workflows/{brouillon}.json"))
        .exists());
    let r = s.appel("GET", &format!("/api/workflows/{brouillon}"), &Value::Null);
    assert_eq!(r.code, 404);
}

#[test]
fn REQ282_AC5_dossier_en_lecture_seule_refuse_en_403_et_le_fichier_reste() {
    use std::os::unix::fs::PermissionsExt;
    let racine = preparer("282ac5");
    let s = demarrer(&racine, "p");
    let f = creer(&s, "Brouillon", json!([]), json!([]));
    let dossier = s.yaide().join("workflows");
    std::fs::set_permissions(&dossier, std::fs::Permissions::from_mode(0o555)).unwrap();
    let r = s.appel("DELETE", &format!("/api/workflows/{f}"), &Value::Null);
    std::fs::set_permissions(&dossier, std::fs::Permissions::from_mode(0o755)).unwrap();
    // Root passe outre les droits : le test ne vaut que pour un utilisateur ordinaire.
    if unsafe { libc::geteuid() } != 0 {
        assert_eq!(r.code, 403, "{}", r.corps);
        assert!(r.corps.contains("\"cause\":\"droits\""), "{}", r.corps);
        assert!(r.corps.contains("droits insuffisants"), "{}", r.corps);
        assert!(dossier.join(format!("{f}.json")).is_file());
    }
}

// ---- Exécution (REQ-193, REQ-194, REQ-195) ----

fn attendre(mut ok: impl FnMut() -> bool) -> bool {
    for _ in 0..150 {
        if ok() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

/// Trois passes de surveillance finies sans rien voir arriver : aucune exécution n'est lancée.
/// L'exécution est réservée pendant la passe, sa commande tourne après et `enCours` reste vide
/// tant qu'elle n'a pas commencé : la troisième passe laisse à une exécution réservée dans la
/// deuxième le temps de montrer son nœud ou de finir, puis on vérifie qu'aucun workflow n'est
/// en cours.
fn laisser_passer(s: &Serveur) {
    attendre_passes(s, 3);
    assert!(
        attendre_court(|| {
            let l = s.appel("GET", "/api/workflows", &Value::Null).json();
            l["workflows"]
                .as_array()
                .unwrap()
                .iter()
                .all(|w| w["enCours"].is_null())
        }),
        "une exécution est en cours"
    );
}

/// Attend que la surveillance ait fini `n` passes de plus : après deux passes, une passe entière
/// a commencé après l'appel (10 s au plus).
fn attendre_passes(s: &Serveur, n: usize) {
    crate::commun::attendre_passes(&s.passes, n);
}

fn journal(s: &Serveur) -> Vec<Value> {
    s.appel("GET", "/api/journal", &Value::Null).json()["lignes"]
        .as_array()
        .unwrap()
        .clone()
}

fn lignes_du_journal(s: &Serveur, message: &str) -> usize {
    journal(s)
        .iter()
        .filter(|l| l["message"] == message)
        .count()
}

fn ecrire_projet(s: &Serveur, rel: &str, contenu: &str) {
    let chemin = s.projet.join(rel);
    std::fs::create_dir_all(chemin.parent().unwrap()).unwrap();
    std::fs::write(chemin, contenu).unwrap();
}

fn lire_projet(s: &Serveur, rel: &str) -> String {
    std::fs::read_to_string(s.projet.join(rel)).unwrap_or_default()
}

fn nb_lignes(s: &Serveur, rel: &str) -> usize {
    lire_projet(s, rel).lines().count()
}

fn shell(id: &str, titre: &str, y: f64, commande: &str) -> Value {
    json!({ "id": id, "type": "shell", "titre": titre, "x": 0.0, "y": y,
            "reglages": { "commande": commande } })
}

fn dossier(dossier: &str, evenements: Value) -> Value {
    noeud(
        "t",
        "dossier",
        "Fichiers d'un dossier 1",
        json!({ "dossier": dossier, "evenements": evenements }),
    )
}

fn publier(s: &Serveur, fichier: &str) {
    let r = publier_brut(s, fichier);
    assert_eq!(r.code, 200, "{}", r.corps);
}

fn depublier(s: &Serveur, fichier: &str) {
    let r = s.appel(
        "POST",
        &format!("/api/workflows/{fichier}/depublier"),
        &Value::Null,
    );
    assert_eq!(r.code, 200, "{}", r.corps);
}

const MARQUE: &str = "echo x >> marque.txt";
const ENTREE: &str = "printf '%s' \"$YAIDE_ENTREE\" > entree.txt; echo x >> marque.txt";

#[test]
fn REQ192_AC1_REQ193_AC1_publie_lance_a_l_evenement_ecoute_depublie_ne_lance_rien() {
    let racine = preparer("exec1");
    let s = demarrer(&racine, "p");
    std::fs::create_dir_all(s.projet.join("notes")).unwrap();
    let f = creer(
        &s,
        "Revue des notes",
        json!([
            dossier("notes", json!(["cree"])),
            shell("a", "Commande shell 1", 0.0, ENTREE)
        ]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    publier(&s, &f);
    let fichier: Value = serde_json::from_slice(&lire_fichier(&s, &f)).unwrap();
    assert_eq!(fichier["publie"], true);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "1");
    assert!(attendre(|| nb_lignes(&s, "marque.txt") == 1));
    assert_eq!(
        lire_projet(&s, "entree.txt"),
        "Évènement : changements dans le dossier `notes/` :\nCréés :\n- `notes/a.md`"
    );
    // « Modifié » n'est pas coché : rien.
    ecrire_projet(&s, "notes/a.md", "2");
    laisser_passer(&s);
    assert_eq!(nb_lignes(&s, "marque.txt"), 1);
    // Dépublié : un fichier créé ne lance rien.
    depublier(&s, &f);
    ecrire_projet(&s, "notes/b.md", "1");
    laisser_passer(&s);
    assert_eq!(nb_lignes(&s, "marque.txt"), 1);
    // Les trois cases : modifié, puis supprimé.
    let r = s.appel(
        "PUT",
        &format!("/api/workflows/{f}"),
        &json!({
            "noeuds": [dossier("notes", json!(["cree", "modifie", "supprime"])),
                       shell("a", "Commande shell 1", 0.0, ENTREE)],
            "liens": [{ "de": "t", "vers": "a" }]
        }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    publier(&s, &f);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "3");
    assert!(attendre(|| nb_lignes(&s, "marque.txt") == 2));
    assert_eq!(
        lire_projet(&s, "entree.txt"),
        "Évènement : changements dans le dossier `notes/` :\nCréés : aucun\nModifiés :\n- `notes/a.md`\nSupprimés : aucun"
    );
    attendre_passes(&s, 2);
    std::fs::remove_file(s.projet.join("notes/a.md")).unwrap();
    assert!(attendre(|| nb_lignes(&s, "marque.txt") == 3));
    assert_eq!(
        lire_projet(&s, "entree.txt"),
        "Évènement : changements dans le dossier `notes/` :\nCréés : aucun\nModifiés : aucun\nSupprimés :\n- `notes/a.md`"
    );
}

#[test]
fn REQ192_AC5_REQ194_AC4_depublier_pendant_l_execution_elle_va_a_son_terme_et_le_journal_la_suit() {
    let racine = preparer("exec2");
    let s = demarrer(&racine, "p");
    let commande = "while [ ! -f go ]; do sleep 0.05; done; echo fin >> marque.txt";
    let f = creer(
        &s,
        "Revue des notes",
        json!([
            dossier("notes", json!(["cree"])),
            shell("a", "Commande shell 1", 0.0, commande)
        ]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    publier(&s, &f);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "1");
    assert!(attendre(|| lignes_du_journal(
        &s,
        "Workflow « Revue des notes » lancé."
    ) == 1));
    depublier(&s, &f);
    // L'onglet redevient modifiable : l'enregistrement est accepté pendant l'exécution.
    let r = s.appel(
        "PUT",
        &format!("/api/workflows/{f}"),
        &json!({ "noeuds": [], "liens": [] }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    ecrire_projet(&s, "go", "1");
    assert!(attendre(|| lignes_du_journal(
        &s,
        "Workflow « Revue des notes » terminé."
    ) == 1));
    assert_eq!(lire_projet(&s, "marque.txt"), "fin\n");
    let l = journal(&s);
    let pos = |m: &str| l.iter().position(|x| x["message"] == m).unwrap();
    let debut = pos("Workflow « Revue des notes » lancé.");
    let fin = pos("Workflow « Revue des notes » terminé.");
    assert!(debut < fin);
    assert_eq!(l[debut]["severite"], "Information");
    assert_eq!(l[fin]["severite"], "Information");
}

#[test]
fn REQ192_AC6_publie_ecoute_apres_redemarrage_brouillon_reste_brouillon() {
    let racine = preparer("exec3");
    let s = demarrer(&racine, "p");
    let noeuds = |dossier_surveille: &str, commande: &str| {
        json!([
            dossier(dossier_surveille, json!(["cree"])),
            shell("a", "Commande shell 1", 0.0, commande)
        ])
    };
    let liens = json!([{ "de": "t", "vers": "a" }]);
    let publie = creer(
        &s,
        "Publié",
        noeuds("notes", "echo x >> publie.txt"),
        liens.clone(),
    );
    let brouillon = creer(
        &s,
        "Brouillon",
        noeuds("notes", "echo x >> brouillon.txt"),
        liens,
    );
    publier(&s, &publie);
    drop(s);
    let s = demarrer(&racine, "p");
    let l = s.appel("GET", "/api/workflows", &Value::Null).json();
    let etat = |f: &str| {
        l["workflows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|w| w["fichier"] == f)
            .unwrap()["publie"]
            .clone()
    };
    assert_eq!(etat(&publie), true);
    assert_eq!(etat(&brouillon), false);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "1");
    assert!(attendre(|| nb_lignes(&s, "publie.txt") == 1));
    attendre_termine(&s, "Publié", 1);
    assert_eq!(lignes_du_journal(&s, "Workflow « Brouillon » lancé."), 0);
    assert_eq!(nb_lignes(&s, "brouillon.txt"), 0);
}

#[test]
fn REQ193_AC4_evenement_pendant_l_execution_ignore_et_rien_apres_un_arret() {
    let racine = preparer("exec4");
    let s = demarrer(&racine, "p");
    let commande = "while [ ! -f go ]; do sleep 0.05; done; echo x >> marque.txt";
    let f = creer(
        &s,
        "Revue des notes",
        json!([
            dossier("notes", json!(["cree"])),
            shell("a", "Commande shell 1", 0.0, commande)
        ]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    publier(&s, &f);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "1");
    assert!(attendre(|| lignes_du_journal(
        &s,
        "Workflow « Revue des notes » lancé."
    ) == 1));
    ecrire_projet(&s, "notes/b.md", "1");
    // Le temps que plusieurs vérifications voient b.md pendant l'exécution, puis elle finit.
    attendre_passes(&s, 2);
    ecrire_projet(&s, "go", "1");
    assert!(attendre(|| lignes_du_journal(
        &s,
        "Workflow « Revue des notes » terminé."
    ) == 1));
    laisser_passer(&s);
    assert_eq!(
        lignes_du_journal(&s, "Workflow « Revue des notes » lancé."),
        1
    );
    ecrire_projet(&s, "notes/c.md", "1");
    assert!(attendre(|| lignes_du_journal(
        &s,
        "Workflow « Revue des notes » lancé."
    ) == 2));
    // Arrêt : un fichier créé pendant l'arrêt ne lance rien au redémarrage.
    assert!(attendre(|| lignes_du_journal(
        &s,
        "Workflow « Revue des notes » terminé."
    ) == 2));
    drop(s);
    ecrire_projet_hors(&racine, "p/notes/d.md");
    let s = demarrer(&racine, "p");
    laisser_passer(&s);
    assert_eq!(nb_nouveau_lancement(&s), 0);
}

fn ecrire_projet_hors(racine: &Path, rel: &str) {
    std::fs::write(racine.join(rel), "1").unwrap();
}

fn nb_nouveau_lancement(s: &Serveur) -> usize {
    journal(s)
        .iter()
        .filter(|l| l["message"] == "Workflow « Revue des notes » lancé.")
        .count()
}

#[test]
fn REQ194_AC2_suivants_par_position_en_profondeur() {
    let racine = preparer("exec5");
    let s = demarrer(&racine, "p");
    let noeuds = |dossier_surveille: &str, fichier: &str, y_b: f64| {
        let cmd = |t: &str| format!("echo {t} >> {fichier}");
        json!([
            dossier(dossier_surveille, json!(["cree"])),
            shell("a", "A", 10.0, &cmd("A")),
            shell("b", "B", y_b, &cmd("B")),
            shell("c", "C", 30.0, &cmd("C")),
            shell("d", "D", 40.0, &cmd("D")),
        ])
    };
    let liens = json!([
        { "de": "t", "vers": "a" }, { "de": "a", "vers": "c" },
        { "de": "a", "vers": "b" }, { "de": "b", "vers": "d" }
    ]);
    let f1 = creer(
        &s,
        "Premier",
        noeuds("n1", "ordre1.txt", 20.0),
        liens.clone(),
    );
    let f2 = creer(&s, "Second", noeuds("n2", "ordre2.txt", 50.0), liens);
    publier(&s, &f1);
    publier(&s, &f2);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "n1/x.md", "1");
    ecrire_projet(&s, "n2/x.md", "1");
    assert!(attendre(
        || nb_lignes(&s, "ordre1.txt") == 4 && nb_lignes(&s, "ordre2.txt") == 4
    ));
    assert_eq!(lire_projet(&s, "ordre1.txt"), "A\nB\nD\nC\n");
    assert_eq!(lire_projet(&s, "ordre2.txt"), "A\nC\nB\nD\n");
}

#[test]
fn REQ194_AC3_echec_arrete_l_execution_et_le_journal_dit_pourquoi() {
    let racine = preparer("exec6");
    let s = demarrer(&racine, "p");
    let f = creer(
        &s,
        "Revue des notes",
        json!([
            dossier("notes", json!(["cree"])),
            shell("a", "Commande shell 1", 10.0, "echo oups >&2; exit 3"),
            shell("b", "Commande shell 2", 20.0, MARQUE)
        ]),
        json!([{ "de": "t", "vers": "a" }, { "de": "a", "vers": "b" }]),
    );
    publier(&s, &f);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "1");
    let message =
        "Workflow « Revue des notes » : échec de « Commande shell 1 » : code de sortie 3.";
    assert!(attendre(|| lignes_du_journal(&s, message) == 1));
    let l = journal(&s);
    let ligne = l.iter().find(|x| x["message"] == message).unwrap();
    assert_eq!(ligne["severite"], "Erreur");
    assert_eq!(ligne["detail"], "oups");
    laisser_passer(&s);
    assert_eq!(nb_lignes(&s, "marque.txt"), 0);
    assert_eq!(
        lignes_du_journal(&s, "Workflow « Revue des notes » terminé."),
        0
    );
}

#[test]
fn REQ194_AC5_commande_trop_longue_arretee_a_la_limite() {
    let racine = preparer("exec7");
    let s = demarrer_avec_env(&racine, "p", &[("YAIDE_LIMITE_COMMANDE_MS", "1000")]);
    let f = creer(
        &s,
        "Revue des notes",
        json!([
            dossier("notes", json!(["cree"])),
            shell(
                "a",
                "Commande shell 1",
                0.0,
                "sleep 5 & echo $! > pid.txt; wait"
            )
        ]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    publier(&s, &f);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "1");
    let debut = std::time::Instant::now();
    let message =
        "Workflow « Revue des notes » : échec de « Commande shell 1 » : limite de temps atteinte.";
    assert!(attendre(|| lignes_du_journal(&s, message) == 1));
    assert!(debut.elapsed() < Duration::from_secs(4));
    // La commande est arrêtée : son processus n'existe plus.
    let pid = lire_projet(&s, "pid.txt").trim().to_string();
    assert!(!pid.is_empty());
    assert!(attendre_court(
        || !Path::new(&format!("/proc/{pid}")).exists()
    ));
}

fn attendre_court(mut ok: impl FnMut() -> bool) -> bool {
    for _ in 0..10 {
        if ok() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

#[test]
fn REQ194_AC6_deux_workflows_sur_le_meme_dossier_tournent_en_meme_temps() {
    let racine = preparer("exec8");
    let s = demarrer(&racine, "p");
    for nom in ["Premier", "Second"] {
        let f = creer(
            &s,
            nom,
            json!([
                dossier("notes", json!(["cree"])),
                shell(
                    "a",
                    "Commande shell 1",
                    0.0,
                    "while [ ! -f go ]; do sleep 0.05; done"
                )
            ]),
            json!([{ "de": "t", "vers": "a" }]),
        );
        publier(&s, &f);
    }
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "1");
    assert!(attendre(|| {
        lignes_du_journal(&s, "Workflow « Premier » lancé.") == 1
            && lignes_du_journal(&s, "Workflow « Second » lancé.") == 1
    }));
    // Les deux sont lancés avant que l'un ait fini.
    assert_eq!(lignes_du_journal(&s, "Workflow « Premier » terminé."), 0);
    assert_eq!(lignes_du_journal(&s, "Workflow « Second » terminé."), 0);
    ecrire_projet(&s, "go", "1");
}

#[test]
fn REQ195_AC3_commande_shell_dans_la_racine_sans_ouvrir_de_shell() {
    let racine = preparer("exec9");
    let s = demarrer(&racine, "p");
    let avant = s.appel("GET", "/api/shells", &Value::Null).corps;
    let f = creer(
        &s,
        "Revue des notes",
        json!([
            dossier("notes", json!(["cree"])),
            shell(
                "a",
                "Commande shell 1",
                0.0,
                "{ pwd; echo \"$YAIDE_ENTREE\"; } > sortie.txt"
            )
        ]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    publier(&s, &f);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "1");
    assert!(attendre(|| lignes_du_journal(
        &s,
        "Workflow « Revue des notes » terminé."
    ) == 1));
    assert_eq!(
        lire_projet(&s, "sortie.txt"),
        format!(
            "{}\nÉvènement : changements dans le dossier `notes/` :\nCréés :\n- `notes/a.md`\n",
            s.projet.display()
        )
    );
    assert_eq!(s.appel("GET", "/api/shells", &Value::Null).corps, avant);
}

fn fichier_op(id: &str, titre: &str, y: f64, reglages: Value) -> Value {
    json!({ "id": id, "type": "fichier", "titre": titre, "x": 0.0, "y": y, "reglages": reglages })
}

fn attendre_termine(s: &Serveur, nom: &str, n: usize) {
    assert!(
        attendre(|| lignes_du_journal(s, &format!("Workflow « {nom} » terminé.")) == n),
        "journal : {:?}",
        journal(s)
    );
}

fn publier_sur_notes(s: &Serveur, nom: &str, noeuds: Vec<Value>, liens: Value) {
    let mut tous = vec![dossier("notes", json!(["cree"]))];
    tous.extend(noeuds);
    let f = creer(s, nom, json!(tous), liens);
    publier(s, &f);
    attendre_passes(s, 2);
}

#[test]
fn REQ194_AC1_l_entree_est_dans_l_environnement_et_remplace_dans_les_champs() {
    let racine = preparer("act1");
    let s = demarrer(&racine, "p");
    let mut noeuds = vec![dossier("notes", json!(["cree", "modifie", "supprime"]))];
    noeuds.extend([
        shell(
            "a",
            "Commande shell 1",
            10.0,
            "printf '%s\\n' \"$YAIDE_ENTREE\" | wc -l",
        ),
        fichier_op(
            "b",
            "Fichier 1",
            20.0,
            json!({ "operation": "ecrire", "chemin": "res.txt", "contenu": "lignes : {{entree}}" }),
        ),
    ]);
    let f = creer(
        &s,
        "Revue des notes",
        json!(noeuds),
        json!([{ "de": "t", "vers": "a" }, { "de": "a", "vers": "b" }]),
    );
    publier(&s, &f);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "1");
    attendre_termine(&s, "Revue des notes", 1);
    assert_eq!(lire_projet(&s, "res.txt"), "lignes : 5\n");
}

#[test]
fn REQ195_AC9_trace_une_ligne_sans_detail_puis_plusieurs_lignes_avec_detail() {
    let racine = preparer("trace");
    let s = demarrer(&racine, "p");
    let trace = |id: &str, y: f64, m: &str| {
        json!({ "id": id, "type": "trace", "titre": "Trace 1", "x": 0.0, "y": y,
                "reglages": { "message": m } })
    };
    publier_sur_notes(
        &s,
        "Revue des notes",
        vec![
            shell("a", "Commande shell 1", 10.0, "printf -- '- `notes/a.md`'"),
            trace("b", 20.0, "Reçu : {{entree}}"),
            fichier_op(
                "c",
                "Fichier 1",
                30.0,
                json!({ "operation": "ecrire", "chemin": "t.txt", "contenu": "{{entree}}" }),
            ),
            shell("d", "Commande shell 2", 40.0, "printf '1\\n2'"),
            trace("e", 50.0, "a{{entree}}"),
        ],
        json!([{ "de": "t", "vers": "a" }, { "de": "a", "vers": "b" }, { "de": "b", "vers": "c" },
               { "de": "c", "vers": "d" }, { "de": "d", "vers": "e" }]),
    );
    ecrire_projet(&s, "notes/a.md", "1");
    attendre_termine(&s, "Revue des notes", 1);
    assert_eq!(lire_projet(&s, "t.txt"), "- `notes/a.md`");
    let l = journal(&s);
    let pos = |m: &str| l.iter().position(|x| x["message"] == m).unwrap();
    let une = pos("Workflow « Revue des notes » : Reçu : - `notes/a.md`");
    let deux = pos("Workflow « Revue des notes » : a1");
    assert!(pos("Workflow « Revue des notes » lancé.") < une);
    assert!(une < deux);
    assert!(deux < pos("Workflow « Revue des notes » terminé."));
    assert_eq!(l[une]["severite"], "Information");
    assert!(l[une]["detail"].is_null(), "{}", l[une]);
    assert_eq!(l[deux]["severite"], "Information");
    assert_eq!(l[deux]["detail"], "a1\n2");
}

#[test]
fn REQ193_AC5_une_action_fichier_dans_le_dossier_surveille_ne_relance_rien() {
    let racine = preparer("act2");
    let s = demarrer(&racine, "p");
    publier_sur_notes(
        &s,
        "Revue des notes",
        vec![fichier_op(
            "a",
            "Fichier 1",
            10.0,
            json!({ "operation": "ecrire", "chemin": "notes/sortie.md", "contenu": "x" }),
        )],
        json!([{ "de": "t", "vers": "a" }]),
    );
    ecrire_projet(&s, "notes/a.md", "1");
    attendre_termine(&s, "Revue des notes", 1);
    laisser_passer(&s);
    assert_eq!(lire_projet(&s, "notes/sortie.md"), "x");
    assert_eq!(nb_nouveau_lancement(&s), 1);
}

#[test]
fn REQ195_AC5_operations_sur_les_fichiers_et_chemins_refuses() {
    let racine = preparer("act3");
    let s = demarrer(&racine, "p");
    let chaine: Vec<Value> = vec![
        fichier_op(
            "a",
            "Fichier 1",
            1.0,
            json!({ "operation": "ecrire", "chemin": "out/a.txt", "contenu": "{{entree}}" }),
        ),
        fichier_op(
            "b",
            "Fichier 2",
            2.0,
            json!({ "operation": "lire", "chemin": "out/a.txt" }),
        ),
        shell(
            "c",
            "Commande shell 1",
            3.0,
            "printf '%s' \"$YAIDE_ENTREE\" > lu.txt",
        ),
        fichier_op(
            "d",
            "Fichier 3",
            4.0,
            json!({ "operation": "copier", "chemin": "out/a.txt", "destination": "b.txt" }),
        ),
        shell("g", "Commande shell 2", 4.5, "cat b.txt > copie.txt"),
        fichier_op(
            "e",
            "Fichier 4",
            5.0,
            json!({ "operation": "deplacer", "chemin": "out/a.txt", "destination": "c/c.txt" }),
        ),
        fichier_op(
            "f",
            "Fichier 5",
            6.0,
            json!({ "operation": "supprimer", "chemin": "b.txt" }),
        ),
    ];
    let liens = json!([
        { "de": "t", "vers": "a" }, { "de": "a", "vers": "b" }, { "de": "b", "vers": "c" },
        { "de": "c", "vers": "d" }, { "de": "d", "vers": "g" }, { "de": "g", "vers": "e" }, { "de": "e", "vers": "f" }
    ]);
    publier_sur_notes(&s, "Chaine", chaine, liens);
    ecrire_projet(&s, "notes/a.md", "1");
    attendre_termine(&s, "Chaine", 1);
    let entree = "Évènement : changements dans le dossier `notes/` :\nCréés :\n- `notes/a.md`";
    // « Lire » donne le contenu écrit, que la commande suivante reçoit.
    assert_eq!(lire_projet(&s, "lu.txt"), entree);
    assert_eq!(lire_projet(&s, "c/c.txt"), entree);
    assert_eq!(lire_projet(&s, "copie.txt"), entree);
    assert!(!s.projet.join("out/a.txt").exists());
    assert!(!s.projet.join("b.txt").exists());
    assert!(s.projet.join("out").is_dir());

    // Fichier absent.
    let f = creer(
        &s,
        "Absent",
        json!([
            dossier("autre", json!(["cree"])),
            fichier_op(
                "a",
                "Fichier 1",
                1.0,
                json!({ "operation": "lire", "chemin": "out/z.txt" })
            )
        ]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    publier(&s, &f);
    // Chemin devenu `../x` après le remplacement de {{entree}}.
    let f = creer(
        &s,
        "Dehors",
        json!([
            dossier("hors", json!(["cree"])),
            shell("s", "Commande shell 1", 1.0, "printf '../x'"),
            fichier_op(
                "a",
                "Fichier 1",
                2.0,
                json!({ "operation": "ecrire", "chemin": "{{entree}}", "contenu": "secret" })
            )
        ]),
        json!([{ "de": "t", "vers": "s" }, { "de": "s", "vers": "a" }]),
    );
    publier(&s, &f);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "autre/a.md", "1");
    ecrire_projet(&s, "hors/a.md", "1");
    let m1 = "Workflow « Absent » : échec de « Fichier 1 » : le fichier out/z.txt n'existe pas.";
    let m2 = "Workflow « Dehors » : échec de « Fichier 1 » : chemin hors du projet.";
    assert!(
        attendre(|| lignes_du_journal(&s, m1) == 1 && lignes_du_journal(&s, m2) == 1),
        "journal : {:?}",
        journal(&s)
    );
    assert!(!racine.join("p/../x").exists());
    assert!(!racine.join("x").exists());
}

/// Un workflow « Fichier » (opération, chemin, destination) déclenché par `notes/`.
fn workflow_copie(
    nom: &str,
    operation: &str,
    chemin: &str,
    destination: &str,
) -> (String, Vec<Value>) {
    (
        nom.to_string(),
        vec![fichier_op(
            "a",
            "Fichier 1",
            1.0,
            json!({ "operation": operation, "chemin": chemin, "destination": destination }),
        )],
    )
}

fn publier_copies(s: &Serveur, workflows: Vec<(String, Vec<Value>)>) {
    for (nom, noeuds) in workflows {
        let mut tous = vec![dossier("notes", json!(["cree"]))];
        tous.extend(noeuds);
        let f = creer(s, &nom, json!(tous), json!([{ "de": "t", "vers": "a" }]));
        publier(s, &f);
    }
    attendre_passes(s, 2);
    ecrire_projet(s, "notes/a.md", "1");
}

fn attendre_echec(s: &Serveur, nom: &str, cause: &str) {
    let m = format!("Workflow « {nom} » : échec de « Fichier 1 » : {cause}.");
    assert!(
        attendre(|| lignes_du_journal(s, &m) == 1),
        "{m} ; journal : {:?}",
        journal(s)
    );
}

#[test]
fn REQ195_AC12_copier_ou_deplacer_vers_un_dossier_est_refuse_sans_rien_changer() {
    let racine = preparer("dest1");
    let s = demarrer(&racine, "p");
    ecrire_projet(&s, "archives/x.md", "X");
    ecrire_projet(&s, "archives/y.md", "Y");
    ecrire_projet(&s, "a.md", "A");
    ecrire_projet(&s, "docs/d.md", "D");
    let cas = [
        ("Copie fichier", "copier", "a.md"),
        ("Déplacement fichier", "deplacer", "a.md"),
        ("Copie dossier", "copier", "docs"),
        ("Déplacement dossier", "deplacer", "docs"),
        ("Copie interne", "copier", "archives/x.md"),
        ("Déplacement interne", "deplacer", "archives/x.md"),
    ];
    publier_copies(
        &s,
        cas.iter()
            .map(|(n, op, c)| workflow_copie(n, op, c, "archives"))
            .collect(),
    );
    let cause = "la destination est un dossier ; donnez le chemin complet, nom compris";
    for (nom, _, _) in cas {
        attendre_echec(&s, nom, cause);
    }
    assert_eq!(lire_projet(&s, "archives/x.md"), "X");
    assert_eq!(lire_projet(&s, "archives/y.md"), "Y");
    assert_eq!(
        std::fs::read_dir(s.projet.join("archives"))
            .unwrap()
            .count(),
        2
    );
    assert_eq!(lire_projet(&s, "a.md"), "A");
    assert_eq!(lire_projet(&s, "docs/d.md"), "D");
}

#[test]
fn REQ195_AC13_cible_fichier_remplacee_sans_perte_ni_temporaire_en_cas_d_echec() {
    use std::os::unix::fs::PermissionsExt;
    let racine = preparer("dest2");
    let s = demarrer(&racine, "p");
    for f in ["b1", "b2", "b3", "b4", "b5"] {
        ecrire_projet(&s, &format!("{f}.txt"), "ANCIEN");
    }
    ecrire_projet(&s, "s1.txt", "S1");
    ecrire_projet(&s, "s2.txt", "S2");
    ecrire_projet(&s, "dos/d.txt", "D");
    ecrire_projet(&s, "secret.txt", "SECRET");
    ecrire_projet(&s, "dossier-secret/z.txt", "Z");
    let verrou = |c: &str, mode| {
        std::fs::set_permissions(s.projet.join(c), std::fs::Permissions::from_mode(mode)).unwrap()
    };
    verrou("secret.txt", 0o000);
    verrou("dossier-secret/z.txt", 0o000);
    publier_copies(
        &s,
        vec![
            workflow_copie("Copie ok", "copier", "s1.txt", "b1.txt"),
            workflow_copie("Déplacement ok", "deplacer", "s2.txt", "b2.txt"),
            workflow_copie("Dossier ok", "copier", "dos", "b3.txt"),
            workflow_copie("Copie illisible", "copier", "secret.txt", "b4.txt"),
            workflow_copie("Déplacement illisible", "deplacer", "secret.txt", "b5.txt"),
            workflow_copie("Dossier illisible", "copier", "dossier-secret", "b5.txt"),
        ],
    );
    for nom in ["Copie ok", "Déplacement ok", "Dossier ok"] {
        attendre_termine(&s, nom, 1);
    }
    let echec = |nom: &str| {
        let debut = format!("Workflow « {nom} » : échec de « Fichier 1 » : ");
        assert!(
            attendre(|| journal(&s)
                .iter()
                .any(|l| l["message"].as_str().is_some_and(|m| m.starts_with(&debut)))),
            "{nom} ; journal : {:?}",
            journal(&s)
        );
    };
    echec("Copie illisible");
    echec("Déplacement illisible");
    echec("Dossier illisible");
    verrou("secret.txt", 0o644);
    verrou("dossier-secret/z.txt", 0o644);
    assert_eq!(lire_projet(&s, "b1.txt"), "S1");
    assert_eq!(lire_projet(&s, "s1.txt"), "S1");
    assert_eq!(lire_projet(&s, "b2.txt"), "S2");
    assert!(!s.projet.join("s2.txt").exists());
    assert_eq!(lire_projet(&s, "b3.txt/d.txt"), "D");
    assert_eq!(lire_projet(&s, "b4.txt"), "ANCIEN");
    assert_eq!(lire_projet(&s, "b5.txt"), "ANCIEN");
    assert_eq!(lire_projet(&s, "secret.txt"), "SECRET");
    assert_eq!(lire_projet(&s, "dossier-secret/z.txt"), "Z");
    let restes: Vec<_> = std::fs::read_dir(&s.projet)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .filter(|n| n.ends_with(".tmp"))
        .collect();
    assert!(restes.is_empty(), "{restes:?}");
}

/// Dossier de `PATH` avec un faux `claude` qui écrit ses arguments et son dossier de travail.
fn faux_claude(racine: &Path) -> (String, PathBuf) {
    use std::os::unix::fs::PermissionsExt;
    let bin = racine.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let temoin = racine.join("temoin.txt");
    let script = format!(
        "#!/bin/sh\n{{ for a; do echo \"arg=$a\"; done; echo \"pwd=$(pwd)\"; }} > '{}'\necho fait\n",
        temoin.display()
    );
    let f = bin.join("claude");
    std::fs::write(&f, script).unwrap();
    std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
    (format!("{}:/usr/bin:/bin", bin.display()), temoin)
}

#[test]
fn REQ195_AC4_REQ257_AC2_session_claude_avec_le_path_et_mcp_config_puis_sans_claude() {
    use std::os::unix::fs::PermissionsExt;
    let racine = preparer("act4");
    let (path, temoin) = faux_claude(&racine);
    let s = demarrer_avec_env(&racine, "p", &[("PATH", &path)]);
    ecrire_projet(&s, ".yaide/interface.json", "{ \"mcpYaide\": true }");
    publier_sur_notes(
        &s,
        "Revue des notes",
        vec![
            shell("s", "Commande shell 0", 0.5, "printf x.md"),
            json!({ "id": "a", "type": "claude", "titre": "Session Claude 1", "x": 0.0, "y": 1.0,
                    "reglages": { "demande": "Résume {{entree}}" } }),
            shell(
                "b",
                "Commande shell 1",
                2.0,
                "printf '%s' \"$YAIDE_ENTREE\" > sortie.txt",
            ),
        ],
        json!([{ "de": "t", "vers": "s" }, { "de": "s", "vers": "a" }, { "de": "a", "vers": "b" }]),
    );
    ecrire_projet(&s, "notes/a.md", "1");
    attendre_termine(&s, "Revue des notes", 1);
    let t = std::fs::read_to_string(&temoin).unwrap();
    let route = s.appel("GET", "/api/serveur-mcp", &Value::Null).json();
    let adresse = route["adresse"].as_str().unwrap().to_string();
    let jeton = std::fs::read_to_string(route["fichier_jeton"].as_str().unwrap()).unwrap();
    let jeton = jeton.trim();
    // AC-257-8 : le fichier est dans le dossier de configuration, en droits 600 ; le jeton n'est
    // pas dans les arguments.
    let m = adresse.trim_end_matches("/mcp").rsplit(':').next().unwrap();
    let fichier = racine.join(format!("cfg/yaide/mcp-claude-{m}.json"));
    assert_eq!(
        t,
        format!(
            "arg=-p\narg=Résume x.md\narg=--mcp-config\narg={}\npwd={}\n",
            fichier.display(),
            s.projet.display()
        )
    );
    assert!(!t.contains(jeton), "{t}");
    assert_eq!(
        std::fs::metadata(&fichier).unwrap().permissions().mode() & 0o777,
        0o600
    );
    let config: Value = serde_json::from_slice(&std::fs::read(&fichier).unwrap()).unwrap();
    assert_eq!(
        config,
        json!({ "mcpServers": { "yaide": { "type": "http", "url": adresse,
            "headers": { "Authorization": format!("Bearer {jeton}") } } } })
    );
    assert_eq!(lire_projet(&s, "sortie.txt"), "fait\n");
    drop(s);

    let racine = preparer("act4b");
    let s = demarrer_avec_env(&racine, "p", &[("PATH", "/usr/bin:/bin")]);
    publier_sur_notes(
        &s,
        "Revue des notes",
        vec![
            json!({ "id": "a", "type": "claude", "titre": "Session Claude 1", "x": 0.0, "y": 1.0,
                     "reglages": { "demande": "Bonjour" } }),
        ],
        json!([{ "de": "t", "vers": "a" }]),
    );
    ecrire_projet(&s, "notes/a.md", "1");
    let m = "Workflow « Revue des notes » : échec de « Session Claude 1 » : la commande claude est introuvable.";
    assert!(
        attendre(|| lignes_du_journal(&s, m) == 1),
        "{:?}",
        journal(&s)
    );
}

#[test]
fn REQ284_AC4_session_claude_d_un_workflow_trouve_claude_dans_home_local_bin() {
    let racine = preparer("ac284-4");
    let (_, temoin) = faux_claude(&racine);
    let cible = racine.join(".local/bin");
    std::fs::create_dir_all(&cible).unwrap();
    std::fs::rename(racine.join("bin/claude"), cible.join("claude")).unwrap();
    let s = demarrer_avec_env(&racine, "p", &[("PATH", "/usr/bin:/bin")]);
    publier_sur_notes(
        &s,
        "Revue des notes",
        vec![
            json!({ "id": "a", "type": "claude", "titre": "Session Claude 1", "x": 0.0, "y": 1.0,
                    "reglages": { "demande": "Bonjour" } }),
        ],
        json!([{ "de": "t", "vers": "a" }]),
    );
    ecrire_projet(&s, "notes/a.md", "1");
    attendre_termine(&s, "Revue des notes", 1);
    let t = std::fs::read_to_string(&temoin).unwrap();
    assert_eq!(
        t,
        format!("arg=-p\narg=Bonjour\npwd={}\n", s.projet.display())
    );
}

type Recues = std::sync::Arc<std::sync::Mutex<Vec<Value>>>;

/// Faux provider compatible OpenAI : répond toujours `texte` ; chaque requête est notée.
fn faux_provider(texte: &'static str) -> (String, Recues) {
    use axum::body::Bytes;
    use axum::extract::State;
    async fn rep(State(r): State<(Recues, &'static str)>, corps: Bytes) -> String {
        r.0.lock()
            .unwrap()
            .push(serde_json::from_slice::<Value>(&corps).unwrap_or(Value::Null));
        json!({"choices": [{"message": {"content": r.1}}],
               "usage": {"prompt_tokens": 7, "completion_tokens": 1}})
        .to_string()
    }
    let ecoute = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    ecoute.set_nonblocking(true).unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    let recues: Recues = Default::default();
    let etat = (recues.clone(), texte);
    std::thread::spawn(move || {
        tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(async move {
                let app = axum::Router::new().fallback(rep).with_state(etat);
                let ecoute = tokio::net::TcpListener::from_std(ecoute).unwrap();
                axum::serve(ecoute, app).await.unwrap();
            });
    });
    (adresse, recues)
}

fn configurer(s: &Serveur, adresse: &str, cle: bool) {
    let mut corps = json!({ "adresse": adresse });
    if cle {
        corps["cle"] = json!("sk-x");
    }
    let r = s.appel("PUT", "/api/agent/providers/openai", &corps);
    assert_eq!(r.code, 200, "{}", r.corps);
    let p = json!({ "nom": "p", "provider": "openai", "modele": "m" });
    let r = s.appel("PUT", "/api/agent/profils", &p);
    assert_eq!(r.code, 200, "{}", r.corps);
}

fn creer_relecteur(s: &Serveur) {
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "nom": "Relecteur", "couleur": "vert" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    std::fs::write(s.yaide().join("agents/relecteur/AGENTS.md"), "Tu relis.").unwrap();
}

fn conversations(s: &Serveur) -> Vec<Value> {
    s.appel("GET", "/api/agent/conversations", &Value::Null)
        .json()
        .as_array()
        .unwrap()
        .clone()
}

fn agent_noeud() -> Value {
    json!({ "id": "a", "type": "agent", "titre": "Agent 1", "x": 0.0, "y": 1.0,
            "reglages": { "agent": "relecteur", "nom": "Relecteur", "message": "Relis : {{entree}}" } })
}

#[test]
fn REQ195_AC1_agent_seul_puis_sortie_passee_a_l_action_suivante() {
    let (adresse, recues) = faux_provider("Rien à redire.");
    let racine = preparer("act5");
    let s = demarrer(&racine, "p");
    configurer(&s, &adresse, true);
    creer_relecteur(&s);
    publier_sur_notes(
        &s,
        "Revue des notes",
        vec![
            agent_noeud(),
            fichier_op(
                "b",
                "Fichier 1",
                2.0,
                json!({ "operation": "ecrire", "chemin": "avis.txt", "contenu": "{{entree}}" }),
            ),
        ],
        json!([{ "de": "t", "vers": "a" }, { "de": "a", "vers": "b" }]),
    );
    ecrire_projet(&s, "notes/a.md", "1");
    attendre_termine(&s, "Revue des notes", 1);
    assert_eq!(lire_projet(&s, "avis.txt"), "Rien à redire.");
    let l = conversations(&s);
    assert_eq!(l.len(), 1);
    let v = s
        .appel(
            "GET",
            &format!("/api/agent/conversations/{}", l[0]["id"].as_str().unwrap()),
            &Value::Null,
        )
        .json();
    assert_eq!(v["agents"].as_array().unwrap().len(), 1);
    assert_eq!(v["agents"][0]["dossier"], "relecteur");
    assert!(v["entrees"][0]["texte"].as_str().unwrap().starts_with(
        "Relis : Évènement : changements dans le dossier `notes/` :\nCréés :\n- `notes/a.md`"
    ));
    let reqs = recues.lock().unwrap().clone();
    let r = &reqs[0];
    assert_eq!(r["model"], "m");
    let corps = r["messages"].to_string();
    assert!(corps.contains("Tu relis."));
    assert!(corps.contains("Relis : Évènement : changements dans le dossier"));
}

#[test]
fn REQ205_AC5_l_action_agent_d_un_workflow_a_le_meta_prompt_et_la_memoire() {
    let (adresse, recues) = faux_provider("Rien à redire.");
    let racine = preparer("act5-memoire");
    let s = demarrer(&racine, "p");
    configurer(&s, &adresse, true);
    creer_relecteur(&s);
    std::fs::write(s.yaide().join("agents/relecteur/MEMOIRE.md"), "souvenir-45").unwrap();
    publier_sur_notes(
        &s,
        "Revue des notes",
        vec![agent_noeud()],
        json!([{ "de": "t", "vers": "a" }]),
    );
    ecrire_projet(&s, "notes/a.md", "1");
    attendre_termine(&s, "Revue des notes", 1);
    let reqs = recues.lock().unwrap().clone();
    let corps = reqs[0]["messages"].to_string();
    assert!(corps.contains("Your memory (MEMOIRE.md): .yaide/agents/relecteur/MEMOIRE.md."));
    assert!(corps.contains("souvenir-45"));
}

#[test]
fn REQ195_AC2_refus_enregistre_et_agent_disparu() {
    let (adresse, recues) = faux_provider("ok");
    let racine = preparer("act6");
    let s = demarrer(&racine, "p");
    configurer(&s, &adresse, false);
    creer_relecteur(&s);
    publier_sur_notes(
        &s,
        "Revue des notes",
        vec![agent_noeud()],
        json!([{ "de": "t", "vers": "a" }]),
    );
    ecrire_projet(&s, "notes/a.md", "1");
    let refus = "Aucune clé pour OpenAI. Ajoutez-la avec Ctrl+P, puis > Providers LLM";
    let m = format!("Workflow « Revue des notes » : échec de « Agent 1 » : {refus}.");
    assert!(
        attendre(|| lignes_du_journal(&s, &m) == 1),
        "{:?}",
        journal(&s)
    );
    let l = conversations(&s);
    assert_eq!(l.len(), 1);
    let v = s
        .appel(
            "GET",
            &format!("/api/agent/conversations/{}", l[0]["id"].as_str().unwrap()),
            &Value::Null,
        )
        .json();
    assert!(v["entrees"][0]["texte"]
        .as_str()
        .unwrap()
        .starts_with("Relis : "));
    assert_eq!(v["entrees"][1]["variante"], "erreur");
    assert_eq!(v["entrees"][1]["texte"], format!("{refus}."));
    assert!(recues.lock().unwrap().is_empty());

    std::fs::remove_dir_all(s.yaide().join("agents/relecteur")).unwrap();
    ecrire_projet(&s, "notes/b.md", "1");
    let m = "Workflow « Revue des notes » : échec de « Agent 1 » : l'agent « Relecteur » n'existe plus.";
    assert!(
        attendre(|| lignes_du_journal(&s, m) == 1),
        "{:?}",
        journal(&s)
    );
}

// ---- Nœud en cours et arrêt (REQ-197, REQ-198) ----

fn en_cours_liste(s: &Serveur, f: &str) -> Value {
    let l = s.appel("GET", "/api/workflows", &Value::Null).json();
    l["workflows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|w| w["fichier"] == f)
        .unwrap()["enCours"]
        .clone()
}

fn en_cours_route(s: &Serveur, f: &str) -> Value {
    s.appel(
        "GET",
        &format!("/api/workflows/{f}/execution"),
        &Value::Null,
    )
    .json()
}

fn arreter(s: &Serveur, f: &str) -> Rep {
    s.appel("POST", &format!("/api/workflows/{f}/arreter"), &Value::Null)
}

#[test]
fn REQ197_AC1_noeud_en_cours_dans_la_liste_et_la_route_puis_aucun() {
    let racine = preparer("suivi1");
    let s = demarrer(&racine, "p");
    let brouillon = creer(&s, "Brouillon", json!([]), json!([]));
    assert_eq!(en_cours_liste(&s, &brouillon), Value::Null);
    assert_eq!(en_cours_route(&s, &brouillon)["enCours"], Value::Null);
    assert_eq!(en_cours_route(&s, &brouillon)["publie"], false);
    let f = creer(
        &s,
        "Revue des notes",
        json!([
            dossier("notes", json!(["cree"])),
            shell(
                "a",
                "Commande shell 1",
                0.0,
                "while [ ! -f go ]; do sleep 0.05; done"
            )
        ]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    publier(&s, &f);
    attendre_passes(&s, 2);
    assert_eq!(en_cours_liste(&s, &f), Value::Null);
    ecrire_projet(&s, "notes/a.md", "1");
    assert!(attendre(|| en_cours_liste(&s, &f) == json!("a")));
    let r = en_cours_route(&s, &f);
    assert_eq!(r["enCours"], "a");
    assert_eq!(r["publie"], true);
    ecrire_projet(&s, "go", "1");
    attendre_termine(&s, "Revue des notes", 1);
    assert_eq!(en_cours_liste(&s, &f), Value::Null);
    assert_eq!(en_cours_route(&s, &f)["enCours"], Value::Null);
    assert_eq!(
        s.appel("GET", "/api/workflows/inconnu/execution", &Value::Null)
            .code,
        404
    );
}

#[test]
fn REQ198_AC1_AC2_AC4_arret_tue_la_commande_les_suivantes_ne_tournent_pas_et_le_workflow_reste_publie(
) {
    let racine = preparer("arret1");
    let s = demarrer(&racine, "p");
    let f = creer(
        &s,
        "Revue des notes",
        json!([
            dossier("notes", json!(["cree"])),
            shell(
                "a",
                "Commande shell 1",
                0.0,
                "sleep 30 & echo $! > pid.txt; wait; echo fin > fin.txt"
            ),
            fichier_op(
                "b",
                "Fichier 1",
                1.0,
                json!({ "operation": "ecrire", "chemin": "apres.txt", "contenu": "x" })
            )
        ]),
        json!([{ "de": "t", "vers": "a" }, { "de": "a", "vers": "b" }]),
    );
    // Sans exécution : refus, rien au journal.
    publier(&s, &f);
    attendre_passes(&s, 2);
    let avant = journal(&s).len();
    let r = arreter(&s, &f);
    assert_eq!(r.code, 409);
    assert_eq!(r.corps, "Revue des notes n'a pas d'exécution en cours.");
    assert_eq!(journal(&s).len(), avant);

    ecrire_projet(&s, "notes/a.md", "1");
    assert!(attendre(|| en_cours_liste(&s, &f) == json!("a")));
    assert!(attendre(|| !lire_projet(&s, "pid.txt").is_empty()));
    let pid = lire_projet(&s, "pid.txt").trim().to_string();
    // Un fichier créé pendant l'exécution, avant l'arrêt, ne lance rien ensuite.
    ecrire_projet(&s, "notes/b.md", "1");
    attendre_passes(&s, 2);
    let debut = std::time::Instant::now();
    assert_eq!(arreter(&s, &f).code, 200);
    assert!(attendre_court(|| en_cours_liste(&s, &f) == Value::Null));
    assert!(attendre_court(
        || !Path::new(&format!("/proc/{pid}")).exists()
    ));
    assert!(debut.elapsed() < Duration::from_secs(2));
    let m = "Workflow « Revue des notes » arrêté pendant « Commande shell 1 ».";
    assert_eq!(lignes_du_journal(&s, m), 1);
    let l = journal(&s);
    assert_eq!(
        l.iter().find(|x| x["message"] == m).unwrap()["severite"],
        "Avertissement"
    );
    std::thread::sleep(Duration::from_secs(2));
    assert!(lire_projet(&s, "fin.txt").is_empty());
    assert!(lire_projet(&s, "apres.txt").is_empty());
    assert_eq!(
        lignes_du_journal(&s, "Workflow « Revue des notes » terminé."),
        0
    );
    assert!(!journal(&s)
        .iter()
        .any(|x| x["message"].as_str().unwrap().contains("échec")));
    // Toujours publié : rien n'a été lancé par b.md, un nouveau fichier lance une exécution.
    assert_eq!(en_cours_route(&s, &f)["publie"], true);
    assert_eq!(
        lignes_du_journal(&s, "Workflow « Revue des notes » lancé."),
        1
    );
    ecrire_projet(&s, "notes/c.md", "1");
    assert!(attendre(|| lignes_du_journal(
        &s,
        "Workflow « Revue des notes » lancé."
    ) == 2));
    arreter(&s, &f);
}

#[test]
fn REQ198_AC3_arret_d_une_action_agent_arrete_le_tour_et_garde_le_message() {
    use axum::extract::State;
    async fn lent(State(()): State<()>) -> String {
        tokio::time::sleep(Duration::from_secs(20)).await;
        String::new()
    }
    let ecoute = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    ecoute.set_nonblocking(true).unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    std::thread::spawn(move || {
        tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(async move {
                let app = axum::Router::new().fallback(lent).with_state(());
                let ecoute = tokio::net::TcpListener::from_std(ecoute).unwrap();
                axum::serve(ecoute, app).await.unwrap();
            });
    });
    let racine = preparer("arret3");
    let s = demarrer(&racine, "p");
    configurer(&s, &adresse, true);
    creer_relecteur(&s);
    let suivant = fichier_op(
        "b",
        "Fichier 1",
        2.0,
        json!({ "operation": "ecrire", "chemin": "avis.txt", "contenu": "x" }),
    );
    publier_sur_notes(
        &s,
        "Revue des notes",
        vec![agent_noeud(), suivant],
        json!([{ "de": "t", "vers": "a" }, { "de": "a", "vers": "b" }]),
    );
    let l = s.appel("GET", "/api/workflows", &Value::Null).json();
    let f = l["workflows"][0]["fichier"].as_str().unwrap().to_string();
    ecrire_projet(&s, "notes/a.md", "1");
    assert!(attendre(|| en_cours_liste(&s, &f) == json!("a")));
    assert!(attendre(|| conversations(&s).len() == 1));
    let id = conversations(&s)[0]["id"].as_str().unwrap().to_string();
    let lire = |s: &Serveur| {
        s.appel(
            "GET",
            &format!("/api/agent/conversations/{id}"),
            &Value::Null,
        )
        .json()
    };
    assert_eq!(lire(&s)["enCours"], true);
    assert_eq!(arreter(&s, &f).code, 200);
    assert!(attendre(|| en_cours_liste(&s, &f) == Value::Null));
    let m = "Workflow « Revue des notes » arrêté pendant « Agent 1 ».";
    assert!(attendre(|| lignes_du_journal(&s, m) == 1));
    let l = conversations(&s);
    assert_eq!(l.len(), 1);
    let v = lire(&s);
    assert_eq!(v["enCours"], false);
    assert!(v["entrees"][0]["texte"]
        .as_str()
        .unwrap()
        .starts_with("Relis : "));
    std::thread::sleep(Duration::from_secs(1));
    assert!(lire_projet(&s, "avis.txt").is_empty());
    assert_eq!(
        lignes_du_journal(&s, "Workflow « Revue des notes » terminé."),
        0
    );
}

// ---- Déclencheur « Kanban » (REQ-215) ----

fn kanban_noeud(chemin: &str) -> Value {
    noeud("t", "kanban", "Kanban 1", json!({ "chemin": chemin }))
}

fn kb(cartes: Value) -> String {
    serde_json::to_string_pretty(&json!({
        "version": 1,
        "columns": [{ "id": "col1", "name": "À faire" }, { "id": "col2", "name": "Fait" }],
        "cards": cartes
    }))
    .unwrap()
}

#[test]
fn REQ215_AC5_workflow_kanban_entree_exacte_et_publication_refusee() {
    let racine = preparer("k5");
    let s = demarrer(&racine, "p");
    let action = fichier_op(
        "a",
        "Fichier 1",
        10.0,
        json!({ "operation": "ecrire", "chemin": "r.txt", "contenu": "{{entree}}" }),
    );
    // Publication refusée : chemin vide, `notes.md`, hors du projet.
    for chemin in ["", "notes.md", "../x.jkbn", "/a.jkbn"] {
        let f = creer(
            &s,
            &format!("Refus {chemin}"),
            json!([kanban_noeud(chemin), action.clone()]),
            json!([{ "de": "t", "vers": "a" }]),
        );
        assert_eq!(
            messages(&s, &f),
            ["« Kanban 1 » : donnez le chemin d'un fichier .jkbn du projet."],
            "{chemin}"
        );
    }
    let depart = json!([
        { "id": "card1", "column": "col1", "name": "Écrire la doc" },
        { "id": "card2", "column": "col2", "name": "Relire" }
    ]);
    ecrire_projet(&s, "suivi.jkbn", &kb(depart));
    let f = creer(
        &s,
        "Suivi",
        json!([kanban_noeud("suivi.jkbn"), action]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    publier(&s, &f);
    attendre_passes(&s, 2);
    // Rien ne part du premier regard.
    laisser_passer(&s);
    assert_eq!(lire_projet(&s, "r.txt"), "");
    ecrire_projet(
        &s,
        "suivi.jkbn",
        &kb(json!([
            { "id": "card1", "column": "col2", "name": "Écrire la doc" },
            { "id": "card2", "column": "col2", "name": "Relire" },
            { "id": "card3", "column": "col1", "name": "Tester" }
        ])),
    );
    attendre_termine(&s, "Suivi", 1);
    assert_eq!(
        lire_projet(&s, "r.txt"),
        "Évènement : kanban `suivi.jkbn` modifié :\n- carte card1 « Écrire la doc » déplacée de « À faire » vers « Fait »\n- carte card3 « Tester » créée dans « À faire »"
    );
    // Illisible, puis lisible sans changement : rien de plus.
    ecrire_projet(&s, "suivi.jkbn", "pas du json");
    // Rien ne part.
    laisser_passer(&s);
    assert_eq!(lignes_du_journal(&s, "Workflow « Suivi » terminé."), 1);
}

#[test]
fn REQ257_AC6_session_claude_d_un_workflow_sans_fichier_n_a_pas_de_mcp_config() {
    let racine = preparer("mcp-sans");
    let (path, temoin) = faux_claude(&racine);
    let s = demarrer_avec_env(&racine, "p", &[("PATH", &path)]);
    // Le serveur MCP est disponible.
    let adresse = s.appel("GET", "/api/serveur-mcp", &Value::Null).json()["adresse"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(!adresse.is_empty());
    publier_sur_notes(
        &s,
        "Revue des notes",
        vec![
            json!({ "id": "a", "type": "claude", "titre": "Session Claude 1", "x": 0.0, "y": 1.0,
                     "reglages": { "demande": "Bonjour" } }),
        ],
        json!([{ "de": "t", "vers": "a" }]),
    );
    ecrire_projet(&s, "notes/a.md", "1");
    attendre_termine(&s, "Revue des notes", 1);
    assert_eq!(
        std::fs::read_to_string(&temoin).unwrap(),
        format!("arg=-p\narg=Bonjour\npwd={}\n", s.projet.display())
    );
}

#[test]
fn REQ257_AC4_ports_mcp_occupes_claude_workflow_et_opencode_se_lancent_sans_branchement() {
    use std::os::unix::fs::PermissionsExt;
    let racine = preparer("mcp-occupe");
    let (path, temoin) = faux_claude(&racine);
    let node = std::env::split_paths(&std::env::var_os("PATH").unwrap())
        .map(|d| d.join("node"))
        .find(|c| c.is_file())
        .expect("node introuvable");
    let faux = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/faux-opencode.mjs");
    let opencode = racine.join("bin/opencode");
    std::fs::write(
        &opencode,
        format!("#!{}\nimport('{}');\n", node.display(), faux.display()),
    )
    .unwrap();
    std::fs::set_permissions(&opencode, std::fs::Permissions::from_mode(0o755)).unwrap();
    let temoin_opencode = racine.join("temoin-opencode");
    // Un port d'où les onze ports MCP (p + 1000 à p + 1010) sont tous occupés.
    let (p, _tous) = loop {
        let p = port_libre();
        if p > 20000 && p < 60000 {
            let tous: Option<Vec<_>> = (p + 1000..=p + 1010)
                .map(|m| std::net::TcpListener::bind(("127.0.0.1", m)).ok())
                .collect();
            if let Some(t) = tous {
                break (p, t);
            }
        }
    };
    let s = demarrer_au_port(
        &racine,
        "p",
        &[
            ("PATH", &path),
            ("FAUX_OPENCODE_TEMOIN", temoin_opencode.to_str().unwrap()),
        ],
        || p,
    );
    assert_eq!(s.port, p);
    ecrire_projet(&s, ".yaide/interface.json", "{ \"mcpYaide\": true }");

    // Session Claude d'un onglet.
    let r = s.appel("POST", "/api/claude", &Value::Null);
    assert_eq!(r.code, 201, "{}", r.corps);
    assert!(attendre(|| temoin.exists()
        && std::fs::read_to_string(&temoin)
            .is_ok_and(|t| t.contains("pwd="))));
    let t = std::fs::read_to_string(&temoin).unwrap();
    assert!(t.starts_with("arg=--session-id\narg="), "{t}");
    assert!(!t.contains("--mcp-config"), "{t}");
    std::fs::remove_file(&temoin).unwrap();

    // Action « Session Claude » d'un workflow.
    publier_sur_notes(
        &s,
        "Revue des notes",
        vec![
            json!({ "id": "a", "type": "claude", "titre": "Session Claude 1", "x": 0.0, "y": 1.0,
                     "reglages": { "demande": "Bonjour" } }),
        ],
        json!([{ "de": "t", "vers": "a" }]),
    );
    ecrire_projet(&s, "notes/a.md", "1");
    attendre_termine(&s, "Revue des notes", 1);
    assert_eq!(
        std::fs::read_to_string(&temoin).unwrap(),
        format!("arg=-p\narg=Bonjour\npwd={}\n", s.projet.display())
    );

    // Processus `opencode serve`.
    assert_eq!(
        s.appel("GET", "/api/opencode/api/info", &Value::Null).code,
        200
    );
    let lignes = std::fs::read_to_string(&temoin_opencode).unwrap();
    let l: Value = serde_json::from_str(lignes.lines().next().unwrap()).unwrap();
    assert_eq!(lignes.lines().count(), 1);
    assert!(l["CONFIG"].is_null(), "{l}");
    if let Some(pid) = l["pid"].as_i64() {
        let _ = Command::new("kill").args(["-9", &pid.to_string()]).output();
    }
}

// ---- Déclencheur « Fichier surveillé » (REQ-279) ----

fn surveille(chemin: &str, evenements: Value) -> Value {
    noeud(
        "t",
        "surveille",
        "Fichier surveillé 1",
        json!({ "chemin": chemin, "evenements": evenements }),
    )
}

fn publier_surveille(s: &Serveur, nom: &str, evenements: Value, action: Value) {
    let f = creer(
        s,
        nom,
        json!([surveille("docs/a.md", evenements), action]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    publier(s, &f);
    attendre_passes(s, 2);
}

fn ecrire_entree() -> Value {
    fichier_op(
        "a",
        "Fichier 1",
        1.0,
        json!({ "operation": "ecrire", "chemin": "r.txt", "contenu": "{{entree}}" }),
    )
}

#[test]
fn REQ279_AC1_creation_modification_suppression_donnent_le_texte_et_le_reste_rien() {
    let racine = preparer("surv1");
    let s = demarrer(&racine, "p");
    publier_surveille(
        &s,
        "W",
        json!(["cree", "modifie", "supprime"]),
        ecrire_entree(),
    );
    ecrire_projet(&s, "docs/a.md", "1");
    attendre_termine(&s, "W", 1);
    assert_eq!(
        lire_projet(&s, "r.txt"),
        "Évènement : fichier `docs/a.md` créé."
    );
    laisser_passer(&s);
    ecrire_projet(&s, "docs/a.md", "22");
    attendre_termine(&s, "W", 2);
    assert_eq!(
        lire_projet(&s, "r.txt"),
        "Évènement : fichier `docs/a.md` modifié."
    );
    laisser_passer(&s);
    std::fs::remove_file(s.projet.join("docs/a.md")).unwrap();
    attendre_termine(&s, "W", 3);
    assert_eq!(
        lire_projet(&s, "r.txt"),
        "Évènement : fichier `docs/a.md` supprimé."
    );
    // Réécriture à l'identique, autre fichier : rien.
    ecrire_projet(&s, "docs/a.md", "1");
    attendre_termine(&s, "W", 4);
    ecrire_projet(&s, "docs/a.md", "1");
    ecrire_projet(&s, "docs/b.md", "x");
    ecrire_projet(&s, "docs/b.md", "yy");
    laisser_passer(&s);
    attendre_passes(&s, 3);
    assert_eq!(lignes_du_journal(&s, "Workflow « W » terminé."), 4);
}

#[test]
fn REQ279_AC2_supprime_seul_ignore_la_modification() {
    let racine = preparer("surv2");
    let s = demarrer(&racine, "p");
    ecrire_projet(&s, "docs/a.md", "1");
    publier_surveille(&s, "W", json!(["supprime"]), ecrire_entree());
    ecrire_projet(&s, "docs/a.md", "22");
    laisser_passer(&s);
    attendre_passes(&s, 3);
    assert_eq!(lignes_du_journal(&s, "Workflow « W » terminé."), 0);
    assert_eq!(lire_projet(&s, "r.txt"), "");
    std::fs::remove_file(s.projet.join("docs/a.md")).unwrap();
    attendre_termine(&s, "W", 1);
    assert_eq!(
        lire_projet(&s, "r.txt"),
        "Évènement : fichier `docs/a.md` supprimé."
    );
}

#[test]
fn REQ279_AC4_l_action_qui_ecrit_le_fichier_surveille_ne_relance_rien() {
    let racine = preparer("surv4");
    let s = demarrer(&racine, "p");
    let action = fichier_op(
        "a",
        "Fichier 1",
        1.0,
        json!({ "operation": "ecrire", "chemin": "docs/a.md", "contenu": "sortie du workflow" }),
    );
    publier_surveille(&s, "W", json!(["cree", "modifie", "supprime"]), action);
    ecrire_projet(&s, "docs/a.md", "1");
    attendre_termine(&s, "W", 1);
    assert_eq!(lire_projet(&s, "docs/a.md"), "sortie du workflow");
    laisser_passer(&s);
    attendre_passes(&s, 3);
    assert_eq!(lignes_du_journal(&s, "Workflow « W » lancé."), 1);
}

// ---- Accord de l'utilisateur (REQ-288, REQ-192) ----

/// Écrit à la main, avant le lancement, le workflow d'un projet « jamais ouvert » : un dossier
/// `notes` surveillé et une commande qui ajoute une ligne à `marque.txt`.
fn workflow_du_projet(racine: &Path, projet: &str, publie: bool, commande: &str) {
    let dossier = racine.join(projet).join(".yaide/workflows");
    std::fs::create_dir_all(&dossier).unwrap();
    let w = json!({ "nom": "Revue", "publie": publie,
        "noeuds": [dossier_noeud(), shell("a", "Commande shell 1", 0.0, commande)],
        "liens": [{ "de": "t", "vers": "a" }] });
    std::fs::write(dossier.join("revue.json"), w.to_string()).unwrap();
}

fn dossier_noeud() -> Value {
    dossier("notes", json!(["cree"]))
}

fn etat_revue(s: &Serveur) -> Value {
    let l = s.appel("GET", "/api/workflows", &Value::Null).json();
    l["workflows"][0].clone()
}

const AVERTISSEMENT_REVUE: &str = "Workflow « Revue » non lancé : il vient du projet ou a changé. Vérifiez-le, puis publiez-le de nouveau dans Workflows.";

#[test]
fn REQ288_AC1_AC2_AC9_projet_jamais_ouvert_rien_ne_se_lance_puis_publier_donne_l_accord_gardee_hors_du_projet(
) {
    use std::os::unix::fs::PermissionsExt;
    let racine = preparer("288ac1");
    workflow_du_projet(&racine, "p", true, MARQUE);
    let s = demarrer(&racine, "p");
    let w = etat_revue(&s);
    assert_eq!(
        (&w["publie"], &w["aPublier"]),
        (&json!(false), &json!(true))
    );
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "1");
    laisser_passer(&s);
    assert_eq!(nb_lignes(&s, "marque.txt"), 0);
    // Une seule ligne d'avertissement, malgré les passes.
    assert_eq!(lignes_du_journal(&s, AVERTISSEMENT_REVUE), 1);
    let ligne = journal(&s)
        .into_iter()
        .find(|l| l["message"] == AVERTISSEMENT_REVUE)
        .unwrap();
    assert_eq!(ligne["severite"], "Avertissement");

    publier(&s, "revue");
    let w = etat_revue(&s);
    assert_eq!(
        (&w["publie"], &w["aPublier"]),
        (&json!(true), &json!(false))
    );
    let accords = racine.join("cfg/yaide/accords.json");
    let mode = std::fs::metadata(&accords).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
    assert!(std::fs::read_to_string(&accords)
        .unwrap()
        .contains(s.projet.to_str().unwrap()));
    for e in std::fs::read_dir(s.yaide()).unwrap().flatten() {
        assert!(!e.file_name().to_string_lossy().contains("accords"));
    }
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/b.md", "1");
    assert!(attendre(|| nb_lignes(&s, "marque.txt") == 1));
    attendre_termine(&s, "Revue", 1);
    drop(s);

    // Relancé : l'accord est toujours là, sans nouvelle action.
    let s = demarrer(&racine, "p");
    assert_eq!(etat_revue(&s)["publie"], true);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/c.md", "1");
    assert!(attendre(|| nb_lignes(&s, "marque.txt") == 2));
    assert_eq!(lignes_du_journal(&s, AVERTISSEMENT_REVUE), 0);
}

#[test]
fn REQ290_AC7_publier_ne_donne_pas_la_confiance_et_la_confiance_ne_publie_pas() {
    let racine = preparer("290ac7");
    workflow_du_projet(&racine, "p", true, MARQUE);
    let s = demarrer(&racine, "p");
    let accords = || -> Value {
        serde_json::from_slice(&std::fs::read(racine.join("cfg/yaide/accords.json")).unwrap())
            .unwrap()
    };
    // La confiance donnée laisse le workflow « À publier de nouveau » dans cet état.
    assert_eq!(etat_revue(&s)["aPublier"], true);
    let r = s.appel("POST", "/api/lsp/confiance", &Value::Null);
    assert_eq!(r.code, 204, "{}", r.corps);
    let w = etat_revue(&s);
    assert_eq!(
        (&w["publie"], &w["aPublier"]),
        (&json!(false), &json!(true))
    );
    let cle = s.projet.to_str().unwrap();
    assert_eq!(accords()[cle]["confiance"]["serveurs-de-langage"], "oui");
    assert!(accords()[cle].get("workflows").is_none());
    // Publier donne l'accord du workflow, pas la confiance : on la retire à la main d'abord.
    std::fs::write(racine.join("cfg/yaide/accords.json"), "{}").unwrap();
    publier(&s, "revue");
    let a = accords();
    assert!(!a[cle]["workflows"].as_object().unwrap().is_empty(), "{a}");
    assert!(a[cle].get("confiance").is_none(), "{a}");
}

#[test]
fn REQ288_AC3_AC4_fichier_change_hors_de_yaide_ou_copie_ou_remis_a_publie_ne_se_lance_pas() {
    let racine = preparer("288ac3");
    let s = demarrer(&racine, "p");
    let f = creer(
        &s,
        "Revue",
        json!([dossier_noeud(), shell("a", "Commande shell 1", 0.0, MARQUE)]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    publier(&s, &f);
    let chemin = s.yaide().join(format!("workflows/{f}.json"));
    let origine = std::fs::read(&chemin).unwrap();
    let mut doc: Value = serde_json::from_slice(&origine).unwrap();
    doc["noeuds"][1]["reglages"]["commande"] = json!("id > temoin.txt");
    std::fs::write(&chemin, serde_json::to_vec_pretty(&doc).unwrap()).unwrap();
    // Sans redémarrage : il ne se lance plus et devient « à publier de nouveau ».
    assert!(attendre(|| etat_revue(&s)["aPublier"] == true));
    assert_eq!(etat_revue(&s)["publie"], false);
    attendre_passes(&s, 2);
    ecrire_projet(&s, "notes/a.md", "1");
    laisser_passer(&s);
    assert!(!s.projet.join("temoin.txt").exists());
    // Remis à l'identique, mais écrit autrement : publié de nouveau.
    let autre: Value = serde_json::from_slice(&origine).unwrap();
    std::fs::write(&chemin, autre.to_string()).unwrap();
    assert!(attendre(|| etat_revue(&s)["publie"] == true));
    assert_eq!(etat_revue(&s)["aPublier"], false);
    // La copie du projet dans un autre dossier demande son propre accord.
    let copie = racine.join("copie");
    std::fs::create_dir_all(copie.join(".yaide/workflows")).unwrap();
    std::fs::copy(&chemin, copie.join(format!(".yaide/workflows/{f}.json"))).unwrap();
    let c = demarrer(&racine, "copie");
    assert_eq!(etat_revue(&c)["aPublier"], true);
    drop(c);

    // « Dépublier », puis `"publie": true` remis à la main : rien ne se lance (AC-288-4).
    depublier(&s, &f);
    assert_eq!(etat_revue(&s)["aPublier"], false);
    std::fs::write(&chemin, &origine).unwrap();
    assert!(attendre(|| etat_revue(&s)["aPublier"] == true));
    attendre_passes(&s, 2);
    let avant = nb_lignes(&s, "marque.txt");
    ecrire_projet(&s, "notes/b.md", "1");
    laisser_passer(&s);
    assert_eq!(nb_lignes(&s, "marque.txt"), avant);
}

#[test]
fn REQ288_AC5_a_publier_de_nouveau_s_enregistre_en_brouillon_et_se_supprime_par_la_route() {
    let racine = preparer("288ac5");
    workflow_du_projet(&racine, "p", true, MARQUE);
    let s = demarrer(&racine, "p");
    let r = s.appel(
        "PUT",
        "/api/workflows/revue",
        &json!({ "noeuds": [dossier_noeud()], "liens": [] }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(r.json()["publie"], false);
    assert_eq!(r.json()["aPublier"], false);
    let doc: Value = serde_json::from_slice(&lire_fichier(&s, "revue")).unwrap();
    assert_eq!(doc["publie"], false);
    // Un second, toujours à publier de nouveau, se supprime.
    std::fs::write(
        s.yaide().join("workflows/autre.json"),
        json!({ "nom": "Autre", "publie": true, "noeuds": [], "liens": [] }).to_string(),
    )
    .unwrap();
    let r = s.appel("DELETE", "/api/workflows/autre", &Value::Null);
    assert_eq!(r.code, 200, "{}", r.corps);
    assert!(!s.yaide().join("workflows/autre.json").exists());
}

#[test]
fn REQ288_AC10_accords_impossible_a_ecrire_publier_echoue_et_le_fichier_ne_change_pas() {
    let racine = preparer("288ac10");
    let s = demarrer(&racine, "p");
    let f = creer(
        &s,
        "Revue",
        json!([dossier_noeud(), shell("a", "Commande shell 1", 0.0, MARQUE)]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    let avant = lire_fichier(&s, &f);
    // Un dossier non vide à la place du fichier : l'écriture de l'accord échoue.
    let accords = racine.join("cfg/yaide/accords.json");
    std::fs::remove_file(&accords).unwrap();
    std::fs::create_dir_all(accords.join("x")).unwrap();
    let r = publier_brut(&s, &f);
    assert_eq!(r.code, 500, "{}", r.corps);
    assert!(r.corps.contains("accords.json"), "{}", r.corps);
    assert_eq!(lire_fichier(&s, &f), avant);
    assert_eq!(etat_revue(&s)["publie"], false);
}

#[test]
fn REQ288_AC18_publier_un_contenu_change_depuis_sa_lecture_est_refuse_et_rien_n_est_ecrit() {
    let racine = preparer("288ac18");
    let s = demarrer(&racine, "p");
    let f = creer(
        &s,
        "Revue",
        json!([dossier_noeud(), shell("a", "Commande shell 1", 0.0, MARQUE)]),
        json!([{ "de": "t", "vers": "a" }]),
    );
    let lu = s
        .appel("GET", &format!("/api/workflows/{f}"), &Value::Null)
        .json();
    // La commande d'un nœud change hors de Yaide.
    let chemin = s.yaide().join(format!("workflows/{f}.json"));
    let mut doc: Value = serde_json::from_slice(&std::fs::read(&chemin).unwrap()).unwrap();
    doc["noeuds"][1]["reglages"]["commande"] = json!("id > temoin.txt");
    std::fs::write(&chemin, serde_json::to_vec_pretty(&doc).unwrap()).unwrap();
    let avant = lire_fichier(&s, &f);
    let accords = racine.join("cfg/yaide/accords.json");
    let accords_avant = std::fs::read(&accords).ok();
    let r = s.appel(
        "POST",
        &format!("/api/workflows/{f}/publier"),
        &json!({ "empreinte": lu["empreinte"] }),
    );
    assert_eq!(r.code, 412, "{}", r.corps);
    assert_eq!(
        r.json()["messages"],
        json!(["Son fichier a changé depuis son affichage. Relisez-le, puis publiez-le."])
    );
    assert_eq!(lire_fichier(&s, &f), avant);
    assert_eq!(std::fs::read(&accords).ok(), accords_avant);
    assert_eq!(etat_revue(&s)["publie"], false);
    // Relu, puis publié : « Publié ».
    let r = publier_brut(&s, &f);
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(r.json()["publie"], true);
    // Fichier seulement mis en forme autrement : pas de refus.
    let lu = s
        .appel("GET", &format!("/api/workflows/{f}"), &Value::Null)
        .json();
    s.appel(
        "POST",
        &format!("/api/workflows/{f}/depublier"),
        &Value::Null,
    );
    let doc: Value = serde_json::from_slice(&std::fs::read(&chemin).unwrap()).unwrap();
    std::fs::write(&chemin, doc.to_string()).unwrap();
    let r = s.appel(
        "POST",
        &format!("/api/workflows/{f}/publier"),
        &json!({ "empreinte": lu["empreinte"] }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    // Sans empreinte : refusé, rien n'est écrit.
    depublier(&s, &f);
    let avant = lire_fichier(&s, &f);
    let accords_avant = std::fs::read(&accords).ok();
    for corps in [Value::Null, json!({}), json!({ "empreinte": 3 })] {
        let r = s.appel("POST", &format!("/api/workflows/{f}/publier"), &corps);
        assert_eq!(r.code, 400, "{}", r.corps);
    }
    assert_eq!(lire_fichier(&s, &f), avant);
    assert_eq!(std::fs::read(&accords).ok(), accords_avant);
    assert_eq!(etat_revue(&s)["publie"], false);
}

// ---- REQ-291 : l'action « Agent » attend l'accord de l'utilisateur ----

/// Faux provider : la première requête demande `bash` `commande`, les suivantes répondent « fini ».
fn faux_provider_bash(commande: &'static str) -> String {
    use axum::extract::State;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    // Le corps est lu en entier avant de répondre : sinon hyper ferme la connexion pendant que
    // Yaide l'écrit encore, la requête échoue et la demande de `bash` est perdue.
    async fn rep(
        State(e): State<(Arc<AtomicUsize>, &'static str)>,
        _corps: axum::body::Bytes,
    ) -> String {
        if e.0.fetch_add(1, Ordering::SeqCst) == 0 {
            json!({"choices": [{"message": {"content": null, "tool_calls": [{
                "id": "c1", "type": "function",
                "function": {"name": "bash", "arguments": json!({"command": e.1}).to_string()}}]}}],
                "usage": {"prompt_tokens": 5, "completion_tokens": 1}})
            .to_string()
        } else {
            json!({"choices": [{"message": {"content": "fini"}}],
                   "usage": {"prompt_tokens": 7, "completion_tokens": 1}})
            .to_string()
        }
    }
    let ecoute = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    ecoute.set_nonblocking(true).unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    std::thread::spawn(move || {
        tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(async move {
                let app = axum::Router::new()
                    .fallback(rep)
                    .with_state((Arc::new(AtomicUsize::new(0)), commande));
                let ecoute = tokio::net::TcpListener::from_std(ecoute).unwrap();
                axum::serve(ecoute, app).await.unwrap();
            });
    });
    adresse
}

fn attentes_du_journal(s: &Serveur) -> Vec<Value> {
    s.appel("GET", "/api/agent/declenchements", &Value::Null)
        .json()["attentes"]
        .as_array()
        .unwrap()
        .clone()
}

/// Publie « Revue des notes » (une action « Agent » puis l'écriture de `avis.txt`), lance-la et
/// attend la demande de `bash` ; rend le fichier du workflow, la conversation et la demande.
fn workflow_agent_en_attente(s: &Serveur, commande_attendue: &str) -> (String, String, Value) {
    publier_sur_notes(
        s,
        "Revue des notes",
        vec![
            agent_noeud(),
            fichier_op(
                "b",
                "Fichier 1",
                2.0,
                json!({ "operation": "ecrire", "chemin": "avis.txt", "contenu": "{{entree}}" }),
            ),
        ],
        json!([{ "de": "t", "vers": "a" }, { "de": "a", "vers": "b" }]),
    );
    let l = s.appel("GET", "/api/workflows", &Value::Null).json();
    let f = l["workflows"][0]["fichier"].as_str().unwrap().to_string();
    ecrire_projet(s, "notes/a.md", "1");
    assert!(
        attendre(|| attentes_du_journal(s).len() == 1),
        "pas d'attente"
    );
    let a = attentes_du_journal(s)[0].clone();
    let conv = a["conversation"].as_str().unwrap().to_string();
    assert_eq!(a["agent"], "Relecteur");
    assert_eq!(a["outil"], "bash");
    let v = s
        .appel(
            "GET",
            &format!("/api/agent/conversations/{conv}"),
            &Value::Null,
        )
        .json();
    assert_eq!(v["demande"]["commande"], commande_attendue);
    assert_eq!(a["demande"], v["demande"]["id"]);
    // Le workflow attend : son nœud est en cours, rien n'est écrit.
    assert_eq!(en_cours_liste(s, &f), json!("a"));
    (f, conv, v["demande"].clone())
}

#[test]
fn REQ291_AC13_l_action_agent_attend_l_accord_puis_se_termine() {
    let adresse = faux_provider_bash("touch temoin.txt");
    let racine = preparer("acc291");
    let s = demarrer(&racine, "p");
    configurer(&s, &adresse, true);
    creer_relecteur(&s);
    let (_, conv, demande) = workflow_agent_en_attente(&s, "touch temoin.txt");
    attendre_passes(&s, 2);
    assert!(!s.projet.join("temoin.txt").exists());
    assert_eq!(
        lignes_du_journal(&s, "Workflow « Revue des notes » terminé."),
        0
    );
    let r = s.appel(
        "POST",
        &format!("/api/agent/conversations/{conv}/autorisation"),
        &json!({ "demande": demande["id"], "autoriser": true }),
    );
    assert_eq!(r.code, 204, "{}", r.corps);
    attendre_termine(&s, "Revue des notes", 1);
    assert!(s.projet.join("temoin.txt").exists());
    assert_eq!(lire_projet(&s, "avis.txt"), "fini");
    assert!(attentes_du_journal(&s).is_empty());
}

#[test]
fn REQ291_AC13_arreter_le_workflow_met_fin_a_l_attente_sans_lancer_la_commande() {
    let adresse = faux_provider_bash("touch temoin.txt");
    let racine = preparer("arr291");
    let s = demarrer(&racine, "p");
    configurer(&s, &adresse, true);
    creer_relecteur(&s);
    let (f, _, _) = workflow_agent_en_attente(&s, "touch temoin.txt");
    assert_eq!(arreter(&s, &f).code, 200);
    assert!(attendre(|| en_cours_liste(&s, &f) == Value::Null));
    assert!(attendre(|| attentes_du_journal(&s).is_empty()));
    attendre_passes(&s, 2);
    assert!(!s.projet.join("temoin.txt").exists());
    assert!(lire_projet(&s, "avis.txt").is_empty());
}
