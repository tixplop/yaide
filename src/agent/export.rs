//! Outil `markdown_export` (REQ-277, DEC-171) : l'export d'un markdown en PDF ou en HTML est fait par une page de Yaide
//! ouverte dans un navigateur (le rendu n'existe que là). Le serveur refuse les arguments invalides, envoie la demande
//! à la dernière page connectée par le flux `GET /api/exports/flux`, reçoit le fichier par `POST /api/exports/{id}`
//! et l'écrit dans le projet. Messages en anglais, comme les autres outils.

use super::outils::{phrase, requis};
use crate::fichiers;
use axum::response::sse::Event;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::convert::Infallible;
use std::path::Path;
use std::pin::Pin;
use std::sync::{LazyLock, Mutex};
use std::task::{Context, Poll};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

const AUCUNE_PAGE: &str = "No Yaide page is open in a browser: open Yaide, then retry.";
const OPTIONS_PDF: [(&str, &[&str]); 3] = [
    ("page_size", &["a4", "letter"]),
    ("orientation", &["portrait", "landscape"]),
    ("margins", &["narrow", "normal", "wide"]),
];
const OPTIONS_HTML: [(&str, &[&str]); 3] = [
    ("width", &["narrow", "medium", "full"]),
    ("text_size", &["small", "normal", "large"]),
    ("theme", &["light", "dark"]),
];

/// Ce que la page doit exporter, et où le serveur écrit le fichier reçu.
#[derive(Debug, PartialEq)]
pub struct Demande {
    pub path: String,
    pub format: String,
    pub output: String,
    pub options: Map<String, Value>,
}

/// Le fichier reçu de la page, ou l'erreur qu'elle rend.
type Retour = Result<Vec<u8>, String>;

#[derive(Default)]
struct Registre {
    prochain: u64,
    /// Les pages connectées, la dernière en dernier.
    pages: Vec<(u64, mpsc::UnboundedSender<String>)>,
    attentes: HashMap<String, oneshot::Sender<Retour>>,
}

static REGISTRE: LazyLock<Mutex<Registre>> = LazyLock::new(Mutex::default);

fn registre() -> std::sync::MutexGuard<'static, Registre> {
    REGISTRE.lock().unwrap_or_else(|e| e.into_inner())
}

/// Le flux d'une page connectée : un événement `export` par demande ; la page partie, elle quitte le registre.
pub struct Flux {
    id: u64,
    rx: mpsc::UnboundedReceiver<String>,
    ouvert: bool,
}

impl futures_core::Stream for Flux {
    type Item = Result<Event, Infallible>;
    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        if !self.ouvert {
            // Un premier commentaire (ignoré par `EventSource`) fait partir la réponse tout de suite.
            self.ouvert = true;
            return Poll::Ready(Some(Ok(Event::default().comment("ouvert"))));
        }
        self.rx
            .poll_recv(cx)
            .map(|d| d.map(|d| Ok(Event::default().event("export").data(d))))
    }
}

impl Drop for Flux {
    fn drop(&mut self) {
        registre().pages.retain(|(id, _)| *id != self.id);
    }
}

/// Inscrit une page : elle devient la dernière connectée.
pub fn connecter() -> Flux {
    let (tx, rx) = mpsc::unbounded_channel();
    let mut r = registre();
    r.prochain += 1;
    let id = r.prochain;
    r.pages.push((id, tx));
    Flux {
        id,
        rx,
        ouvert: false,
    }
}

/// La réponse d'une page à la demande `id` : faux si personne ne l'attend plus.
pub fn repondre(id: &str, retour: Retour) -> bool {
    let attente = registre().attentes.remove(id);
    attente.is_some_and(|a| a.send(retour).is_ok())
}

/// Le contenu d'un POST de page : `{ "erreur": "…" }` en JSON, sinon le fichier.
pub fn retour_de(type_contenu: &str, corps: &[u8]) -> Retour {
    if type_contenu.starts_with("application/json") {
        let message = serde_json::from_slice::<Value>(corps)
            .ok()
            .and_then(|v| v["erreur"].as_str().map(str::to_string))
            .unwrap_or_else(|| "The Yaide page returned an invalid answer.".into());
        return Err(message);
    }
    Ok(corps.to_vec())
}

fn delai() -> Duration {
    let secondes = std::env::var("YAIDE_EXPORT_DELAI")
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|s| *s > 0)
        .unwrap_or(120);
    Duration::from_secs(secondes)
}

fn valeurs_permises(table: &[(&str, &[&str])]) -> Vec<String> {
    table.iter().map(|(c, _)| c.to_string()).collect()
}

/// Lit et valide les arguments : rien n'est demandé à une page tant qu'ils ne sont pas tous valides.
pub fn lire_arguments(projet: &Path, a: &Value) -> Result<Demande, String> {
    let path = requis(a, "path")?;
    let bas = path.to_lowercase();
    if !bas.ends_with(".md") && !bas.ends_with(".markdown") {
        return Err("The path must end with .md or .markdown.".into());
    }
    let format = match a["format"].as_str() {
        Some(f @ ("pdf" | "html")) => f,
        Some(_) => return Err("The format must be pdf or html.".into()),
        None => return Err("Missing or invalid argument: format.".into()),
    };
    let (permises, autres) = if format == "pdf" {
        (&OPTIONS_PDF, &OPTIONS_HTML)
    } else {
        (&OPTIONS_HTML, &OPTIONS_PDF)
    };
    let mut options = Map::new();
    for (cle, valeurs) in permises {
        match &a[*cle] {
            Value::Null => {}
            Value::String(v) if valeurs.contains(&v.as_str()) => {
                options.insert(cle.to_string(), json!(v));
            }
            v => {
                let v = v.as_str().map_or_else(|| v.to_string(), str::to_string);
                return Err(format!(
                    "Invalid value for {cle}: {v}. Allowed: {}.",
                    valeurs.join(", ")
                ));
            }
        }
    }
    if let Some((cle, _)) = autres.iter().find(|(c, _)| !a[*c].is_null()) {
        return Err(format!(
            "The option {cle} is not for the {format} format (options of {format}: {}).",
            valeurs_permises(permises).join(", ")
        ));
    }
    let output = match a["output"].as_str() {
        None if a["output"].is_null() => remplacer_extension(path, format),
        Some(o) if o.to_lowercase().ends_with(&format!(".{format}")) => o.to_string(),
        Some(_) => return Err(format!("The output must end with .{format}.")),
        None => return Err("Missing or invalid argument: output.".into()),
    };
    // Mêmes règles de chemin que `read` et `write` ; le markdown doit exister et tenir en 5 Mo.
    fichiers::lire_octets(projet, path).map_err(phrase)?;
    if fichiers::resoudre(projet, &output)
        .map_err(phrase)?
        .is_dir()
    {
        return Err("The output path is a directory.".into());
    }
    Ok(Demande {
        path: path.into(),
        format: format.into(),
        output,
        options,
    })
}

/// `path` dont la dernière extension est remplacée par celle du format.
fn remplacer_extension(path: &str, format: &str) -> String {
    let nom = path.rfind('/').map_or(0, |i| i + 1);
    let fin = path.rfind('.').filter(|i| *i > nom).unwrap_or(path.len());
    format!("{}.{format}", &path[..fin])
}

/// `markdown_export` : demande le fichier à la dernière page connectée, puis l'écrit.
pub async fn exporter(projet: &Path, a: &Value) -> Result<String, String> {
    let d = lire_arguments(projet, a)?;
    let id = {
        let mut r = registre();
        r.prochain += 1;
        format!("{}-{}", std::process::id(), r.prochain)
    };
    let (tx, rx) = oneshot::channel();
    let demande =
        json!({"id": id, "path": d.path, "format": d.format, "options": d.options}).to_string();
    {
        let mut r = registre();
        // Une page dont le flux est fermé est écartée ; la dernière qui accepte reçoit la demande.
        while let Some((_, page)) = r.pages.last() {
            if page.send(demande.clone()).is_ok() {
                break;
            }
            r.pages.pop();
        }
        if r.pages.is_empty() {
            return Err(AUCUNE_PAGE.into());
        }
        r.attentes.insert(id.clone(), tx);
    }
    let reponse = tokio::time::timeout(delai(), rx).await;
    registre().attentes.remove(&id);
    let octets = match reponse {
        Ok(Ok(retour)) => retour?,
        Ok(Err(_)) => return Err("The Yaide page did not send the file.".into()),
        Err(_) => return Err("The Yaide page did not answer within 120 s.".into()),
    };
    fichiers::ecrire(projet, &d.output, None, &octets).map_err(phrase)?;
    Ok(format!("Exported {} to {}.", d.path, d.output))
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;
    use std::fs;

    fn projet(nom: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("export-{nom}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("docs")).unwrap();
        fs::write(d.join("docs/notes.md"), "# Titre").unwrap();
        fs::write(d.join("NOTES.MD"), "# Titre").unwrap();
        fs::write(d.join("main.rs"), "fn main() {}").unwrap();
        fs::write(d.join("gros.md"), vec![b'a'; 5 * 1024 * 1024 + 1]).unwrap();
        d.canonicalize().unwrap()
    }

    #[test]
    fn REQ277_AC5_refus_des_arguments_invalides() {
        let p = projet("refus");
        let refus = |a: Value, attendu: &str| {
            assert_eq!(lire_arguments(&p, &a).unwrap_err(), attendu, "{a}");
        };
        refus(
            json!({"path": "absent.md", "format": "pdf"}),
            "File not found.",
        );
        refus(
            json!({"path": "../x.md", "format": "pdf"}),
            "The path is outside the project.",
        );
        refus(
            json!({"path": "main.rs", "format": "pdf"}),
            "The path must end with .md or .markdown.",
        );
        refus(
            json!({"format": "pdf"}),
            "Missing or invalid argument: path.",
        );
        refus(
            json!({"path": "gros.md", "format": "pdf"}),
            "The file is larger than 5 MB.",
        );
        refus(
            json!({"path": "docs/notes.md", "format": "docx"}),
            "The format must be pdf or html.",
        );
        refus(
            json!({"path": "docs/notes.md"}),
            "Missing or invalid argument: format.",
        );
        refus(
            json!({"path": "docs/notes.md", "format": "pdf", "output": "n.txt"}),
            "The output must end with .pdf.",
        );
        refus(
            json!({"path": "docs/notes.md", "format": "pdf", "output": "../n.pdf"}),
            "The path is outside the project.",
        );
        refus(
            json!({"path": "docs/notes.md", "format": "pdf", "theme": "dark"}),
            "The option theme is not for the pdf format (options of pdf: page_size, orientation, margins).",
        );
        refus(
            json!({"path": "docs/notes.md", "format": "html", "margins": "wide"}),
            "The option margins is not for the html format (options of html: width, text_size, theme).",
        );
        refus(
            json!({"path": "docs/notes.md", "format": "pdf", "margins": "huge"}),
            "Invalid value for margins: huge. Allowed: narrow, normal, wide.",
        );
    }

    #[test]
    fn REQ277_AC5_arguments_valides_et_sortie_par_defaut() {
        let p = projet("valides");
        let d = lire_arguments(
            &p,
            &json!({"path": "NOTES.MD", "format": "html", "theme": "dark"}),
        )
        .unwrap();
        assert_eq!(d.output, "NOTES.html");
        assert_eq!(d.options.get("theme"), Some(&json!("dark")));
        let d = lire_arguments(&p, &json!({"path": "docs/notes.md", "format": "pdf", "output": "sortie/n.pdf", "orientation": "landscape"}))
            .unwrap();
        assert_eq!(d.output, "sortie/n.pdf");
        assert_eq!(d.options.len(), 1);
        assert_eq!(
            lire_arguments(&p, &json!({"path": "docs/notes.md", "format": "pdf"}))
                .unwrap()
                .output,
            "docs/notes.pdf"
        );
        assert_eq!(
            remplacer_extension("a.b/notes.tar.md", "pdf"),
            "a.b/notes.tar.pdf"
        );
    }

    #[test]
    fn REQ277_AC6_sans_page_l_appel_echoue_et_rien_n_est_ecrit() {
        let p = projet("sans-page");
        let r = tokio::runtime::Runtime::new().unwrap().block_on(exporter(
            &p,
            &json!({"path": "docs/notes.md", "format": "pdf"}),
        ));
        assert_eq!(r.unwrap_err(), AUCUNE_PAGE);
        assert!(!p.join("docs/notes.pdf").exists());
    }
}
