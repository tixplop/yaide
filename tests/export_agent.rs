//! Outil `markdown_export` (REQ-277) par le serveur MCP de Yaide, avec une fausse page : un `curl` qui lit
//! le flux `GET /api/exports/flux` et répond par `POST /api/exports/{id}`.
#![allow(non_snake_case)]
use crate::commun::mcp::{curl, port_yaide, Client};
use crate::serveur_mcp::{lancer_avec_env, racine, Inst};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::time::Duration;

/// Ce que la fausse page répond à une demande : type de contenu et octets ; `None` : pas de réponse.
type Reponse = Option<(&'static str, Vec<u8>)>;

struct Page {
    flux: Child,
    demandes: Receiver<Value>,
}

impl Drop for Page {
    fn drop(&mut self) {
        let _ = self.flux.kill();
        let _ = self.flux.wait();
    }
}

fn adresse(s: &Inst, chemin: &str) -> String {
    format!("https://127.0.0.1:{}{chemin}", s.port)
}

/// Ouvre le flux comme une page de Yaide ; rend la main une fois la page connectée.
fn page(s: &Inst, reponse: impl Fn(&Value) -> Reponse + Send + 'static) -> Page {
    let mut flux = Command::new("curl")
        .args([
            "-sNki",
            "--max-time",
            "60",
            &adresse(s, "/api/exports/flux"),
        ])
        .args(["-H", &format!("Cookie: {}", s.cookie)])
        .args(["-H", &format!("Origin: https://127.0.0.1:{}", s.port)])
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut lecteur = BufReader::new(flux.stdout.take().unwrap());
    let mut ligne = String::new();
    lecteur.read_line(&mut ligne).unwrap();
    assert!(ligne.contains(" 200"), "{ligne}");
    let (tx, demandes) = channel();
    let (url, cookie, origine) = (
        adresse(s, "/api/exports/"),
        format!("Cookie: {}", s.cookie),
        format!("Origin: https://127.0.0.1:{}", s.port),
    );
    std::thread::spawn(move || {
        let mut l = String::new();
        while lecteur.read_line(&mut l).unwrap_or(0) > 0 {
            if let Some(d) = l.strip_prefix("data: ") {
                let v: Value = serde_json::from_str(d.trim()).unwrap();
                tx.send(v.clone()).ok();
                if let Some((genre, octets)) = reponse(&v) {
                    let a = vec![
                        "-X".to_string(),
                        "POST".into(),
                        format!("{url}{}", v["id"].as_str().unwrap()),
                        "-H".into(),
                        cookie.clone(),
                        "-H".into(),
                        origine.clone(),
                        "-H".into(),
                        format!("Content-Type: {genre}"),
                    ];
                    assert_eq!(curl(&a, &octets).0, 204);
                }
            }
            l.clear();
        }
    });
    Page { flux, demandes }
}

fn lancer_export(nom: &str, delai: &str) -> Inst {
    let r = racine(nom);
    let s = lancer_avec_env(&r, port_yaide(), None, &[("YAIDE_EXPORT_DELAI", delai)]);
    std::fs::create_dir_all(s.projet.join("docs")).unwrap();
    std::fs::write(s.projet.join("docs/notes.md"), "# Titre\n").unwrap();
    s
}

const PDF: &[u8] = b"%PDF-1.4 octets fixes \x00\xff";

#[test]
fn REQ277_AC7_export_et_refus_par_le_serveur_mcp() {
    let s = lancer_export("ac7", "20");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    // Deux pages : la dernière connectée reçoit la demande.
    let ancienne = page(&s, |_| Some(("application/pdf", b"ancienne".to_vec())));
    let ouverte = page(&s, |d| {
        let (genre, octets) = if d["format"] == "html" {
            ("text/html", b"<h1>Titre</h1>".to_vec())
        } else if d["path"] == "docs/echec.md" {
            return Some((
                "application/json",
                br#"{"erreur":"Rendering failed."}"#.to_vec(),
            ));
        } else {
            ("application/pdf", PDF.to_vec())
        };
        Some((genre, octets))
    });
    let (erreur, texte) = c.appeler(
        "markdown_export",
        json!({"path": "docs/notes.md", "format": "pdf"}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "Exported docs/notes.md to docs/notes.pdf.");
    assert_eq!(std::fs::read(s.projet.join("docs/notes.pdf")).unwrap(), PDF);
    let d = ouverte
        .demandes
        .recv_timeout(Duration::from_secs(5))
        .unwrap();
    assert_eq!(
        (d["path"].clone(), d["format"].clone(), d["options"].clone()),
        (json!("docs/notes.md"), json!("pdf"), json!({}))
    );
    assert!(ancienne.demandes.try_recv().is_err());
    // Sortie et options : dossiers créés, options aux valeurs du schéma.
    let (erreur, texte) = c.appeler(
        "markdown_export",
        json!({"path": "docs/notes.md", "format": "html", "output": "sortie/n.html", "width": "full", "theme": "dark"}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "Exported docs/notes.md to sortie/n.html.");
    assert_eq!(
        std::fs::read(s.projet.join("sortie/n.html")).unwrap(),
        b"<h1>Titre</h1>"
    );
    let d = ouverte
        .demandes
        .recv_timeout(Duration::from_secs(5))
        .unwrap();
    assert_eq!(d["options"], json!({"width": "full", "theme": "dark"}));
    // Une erreur de la page part telle quelle, rien n'est écrit.
    std::fs::write(s.projet.join("docs/echec.md"), "x").unwrap();
    let (erreur, texte) = c.appeler(
        "markdown_export",
        json!({"path": "docs/echec.md", "format": "pdf"}),
    );
    assert!(erreur);
    assert_eq!(texte, "Rendering failed.");
    assert!(!s.projet.join("docs/echec.pdf").exists());
    // Un refus : `isError`, la cause d'un agent, et la page n'a rien reçu.
    let _ = ouverte
        .demandes
        .recv_timeout(Duration::from_secs(5))
        .unwrap();
    for (a, cause) in [
        (
            json!({"path": "docs/notes.md", "format": "pdf", "margins": "huge"}),
            "Invalid value for margins: huge. Allowed: narrow, normal, wide.",
        ),
        (
            json!({"path": "../x.md", "format": "pdf"}),
            "The path is outside the project.",
        ),
        (
            json!({"path": "docs/notes.md", "format": "docx"}),
            "The format must be pdf or html.",
        ),
    ] {
        let (erreur, texte) = c.appeler("markdown_export", a);
        assert!(erreur);
        assert_eq!(texte, cause);
    }
    assert!(ouverte
        .demandes
        .recv_timeout(Duration::from_millis(300))
        .is_err());
}

#[test]
fn REQ277_AC6_sans_page_ou_sans_reponse_l_appel_echoue_et_rien_n_est_ecrit() {
    let s = lancer_export("ac6", "1");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let appel = json!({"path": "docs/notes.md", "format": "pdf"});
    let (erreur, texte) = c.appeler("markdown_export", appel.clone());
    assert!(erreur);
    assert_eq!(
        texte,
        "No Yaide page is open in a browser: open Yaide, then retry."
    );
    // Une page qui ne répond pas : délai réduit à 1 s.
    let muette = page(&s, |_| None);
    let (erreur, texte) = c.appeler("markdown_export", appel.clone());
    assert!(erreur);
    assert_eq!(texte, "The Yaide page did not answer within 120 s.");
    assert!(muette.demandes.recv_timeout(Duration::from_secs(5)).is_ok());
    // La page partie quitte le registre.
    drop(muette);
    let mut texte = String::new();
    for _ in 0..50 {
        texte = c.appeler("markdown_export", appel.clone()).1;
        if texte.starts_with("No Yaide page") {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    assert!(texte.starts_with("No Yaide page"), "{texte}");
    assert!(!s.projet.join("docs/notes.pdf").exists());
}
