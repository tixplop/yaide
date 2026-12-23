use crate::agent::agents::Agents;
use crate::agent::conversation::{ErreurEnvoi, Gestionnaire};
use crate::agent::export;
use crate::agent::mcp;
use crate::agent::outils::Limites;
use crate::agent::reglages::{Erreur, Reglages};
use crate::decoupage::Decoupage;
use crate::environnements;
use crate::graphique;
use crate::journal::{self, Journal, Severite};
use crate::{
    auth, classeur, commande_mise_a_jour, config, connaissance, depot, fichiers, git, lsp,
    opencode, processus, raccourcis, recherche, shells, version, windows,
};
use axum::body::Bytes;
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::{DefaultBodyLimit, Path as CheminUrl, Query, Request, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::sse::{KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, delete, get, post, put};
use axum::Router;
use std::collections::HashMap;
use std::net::{SocketAddr, TcpListener};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const CSP: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:";

struct Etat {
    config: PathBuf,
    projet: String,
    /// Port d'écoute réel : nomme le cookie de session.
    port: u16,
    /// Port du serveur MCP (REQ-189), absent si aucun port n'est libre.
    mcp: Option<u16>,
    limiteur: tokio::sync::Mutex<auth::Limiteur>,
    projet_dir: PathBuf,
    instance: String,
    shells: Arc<shells::Registre>,
    reglages: Arc<Reglages>,
    agent: Arc<Gestionnaire>,
    agents: Arc<Agents>,
    workflows: crate::workflows::Workflows,
    executions: Arc<std::sync::Mutex<crate::workflows::execution::Etat>>,
    opencode: opencode::Opencode,
    lsp: Arc<crate::lsp::processus::Gestionnaire>,
    client_opencode: reqwest::Client,
    version: version::Version,
    jeton_apercu: String,
    ajouts: Arc<connaissance::Suivi>,
    verrou_base: Arc<tokio::sync::Mutex<()>>,
    echecs_base: Arc<connaissance::Echecs>,
    /// Réveillé par `/api/arret` : déclenche le même arrêt que SIGTERM.
    arret_demande: tokio::sync::Notify,
    journal: Arc<Journal>,
    /// Chemins Windows du dernier « Copier » réussi vers le presse-papiers de Windows (REQ-180, REQ-181).
    liste_windows: std::sync::Mutex<Vec<String>>,
    /// Temps CPU de la lecture précédente des processus (REQ-286).
    mesures_processus: processus::Mesures,
}

type Partage = Arc<Etat>;

fn maintenant() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn cle_session(etat: &Etat) -> Vec<u8> {
    std::fs::read(config::fichier_mot_de_passe(&etat.config)).unwrap_or_default()
}

fn cookie_de(etat: &Etat, entetes: &HeaderMap) -> Option<String> {
    let prefixe = format!("{}=", auth::nom_cookie(etat.port));
    entetes
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|c| c.trim().strip_prefix(&prefixe).map(str::to_string))
}

fn session_ok(etat: &Etat, entetes: &HeaderMap) -> bool {
    let cle = cle_session(etat);
    !cle.is_empty()
        && cookie_de(etat, entetes).is_some_and(|c| auth::session_valide(&cle, &c, maintenant()))
}

/// Écriture ou WebSocket : l'`Origin` doit être l'adresse de l'instance.
fn origine_ok(req: &Request) -> bool {
    let entetes = req.headers();
    // En HTTP/2, l'hôte est dans l'URI (`:authority`) et non dans `Host`.
    let hote = req
        .uri()
        .authority()
        .map(|a| a.as_str())
        .or_else(|| entetes.get(header::HOST).and_then(|v| v.to_str().ok()));
    let origine = entetes.get(header::ORIGIN).and_then(|v| v.to_str().ok());
    matches!((hote, origine), (Some(h), Some(o)) if o == format!("https://{h}"))
}

fn est_publique(m: &Method, chemin: &str) -> bool {
    let fichier_statique = matches!(
        chemin,
        "/" | "/main.js"
            | "/mermaid.js"
            | "/classeur.js"
            | "/classeur.wasm"
            | "/pdf.js"
            | "/guide.js"
            | "/main.css"
            | "/tokens.css"
            | "/composants.css"
            | "/theme.js"
            | "/api/info"
    ) || chemin.starts_with("/polices/");
    (m == Method::GET && (fichier_statique || chemin.starts_with("/apercu/")))
        || (m == Method::POST && chemin == "/api/connexion")
}

async fn garde(State(etat): State<Partage>, req: Request, next: Next) -> Response {
    let publique = est_publique(req.method(), req.uri().path());
    if !publique && !session_ok(&etat, req.headers()) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let lecture = matches!(*req.method(), Method::GET | Method::HEAD);
    let ouverture_ws = req.headers().contains_key(header::UPGRADE);
    if (!lecture || ouverture_ws) && !origine_ok(&req) {
        return StatusCode::FORBIDDEN.into_response();
    }
    // Un GET vers opencode qui vient d'une autre origine est refusé aussi (sans `Origin` : accepté).
    if lecture
        && (req.uri().path().starts_with("/api/opencode")
            || req.uri().path().starts_with("/api/environnements")
            || req.uri().path() == "/api/serveur-mcp")
        && req.headers().contains_key(header::ORIGIN)
        && !origine_ok(&req)
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let apercu = req.uri().path().starts_with("/apercu/");
    let methode = req.method().clone();
    let chemin = req.uri().path().to_string();
    let mut rep = next.run(req).await;
    if rep.status().is_server_error() && chemin.starts_with("/api/") {
        rep = journaliser_5xx(&etat, &methode, &chemin, rep).await;
    }
    let h = rep.headers_mut();
    if apercu {
        // Page d'origine opaque (DEC-069) : ses propres en-têtes, pas la règle de Yaide.
        h.insert(
            header::CONTENT_SECURITY_POLICY,
            "sandbox allow-scripts allow-forms".parse().unwrap(),
        );
        h.insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".parse().unwrap());
    } else {
        h.insert(header::CONTENT_SECURITY_POLICY, CSP.parse().unwrap());
    }
    rep
}

/// Écrit une ligne « Erreur » pour une réponse 5xx d'une route `/api/` (AC-186-5) ; rend la réponse intacte.
async fn journaliser_5xx(etat: &Etat, methode: &Method, chemin: &str, rep: Response) -> Response {
    let (parties, corps) = rep.into_parts();
    let octets = axum::body::to_bytes(corps, 1 << 20)
        .await
        .unwrap_or_default();
    let brut = String::from_utf8_lossy(&octets);
    let message = serde_json::from_str::<serde_json::Value>(&brut)
        .ok()
        .and_then(|v| v["message"].as_str().map(str::to_string))
        .unwrap_or_else(|| brut.to_string());
    let message = message.trim().trim_end_matches('.');
    etat.journal.ecrire(
        Severite::Erreur,
        &format!(
            "{methode} {chemin} a répondu {} : {message}.",
            parties.status.as_u16()
        ),
    );
    Response::from_parts(parties, axum::body::Body::from(octets))
}

async fn journal_lire(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let apres = q.get("apres").and_then(|a| a.parse().ok()).unwrap_or(0);
    let (purge, lignes) = etat.journal.depuis(apres);
    json_rep(
        StatusCode::OK,
        serde_json::json!({ "purge": purge, "lignes": lignes }),
    )
}

/// Lignes de la page (toasts, erreurs JavaScript), avec leur heure d'origine.
async fn journal_ecrire(State(etat): State<Partage>, corps: Bytes) -> Response {
    #[derive(serde::Deserialize)]
    struct Entree {
        heure: Option<u64>,
        severite: Severite,
        message: String,
        detail: Option<String>,
    }
    #[derive(serde::Deserialize)]
    struct Corps {
        lignes: Vec<Entree>,
    }
    let Ok(c) = serde_json::from_slice::<Corps>(&corps) else {
        return corps_invalide();
    };
    for e in c.lignes {
        etat.journal.ecrire_a(
            e.heure.unwrap_or_else(journal::maintenant_ms),
            e.severite,
            &e.message,
            e.detail,
        );
    }
    json_rep(StatusCode::OK, serde_json::json!({}))
}

async fn journal_purger(State(etat): State<Partage>) -> Response {
    etat.journal.purger();
    json_rep(StatusCode::OK, serde_json::json!({}))
}

async fn jeton_apercu(State(etat): State<Partage>) -> Response {
    (
        [(header::CONTENT_TYPE, "application/json")],
        format!("{{\"jeton\":\"{}\"}}", etat.jeton_apercu),
    )
        .into_response()
}

async fn servir_apercu(
    State(etat): State<Partage>,
    CheminUrl(p): CheminUrl<(String, String)>,
) -> Response {
    if !crate::apercu::jeton_ok(&etat.jeton_apercu, &p.0) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let rel = p.1;
    match sur_disque(&etat, move |racine| crate::apercu::charger(racine, &rel)).await {
        Ok((octets, genre)) => ([(header::CONTENT_TYPE, genre)], octets).into_response(),
        // REQ-294 : la page distingue un fichier absent d'un fichier qui ne se lit pas.
        Err(
            fichiers::Erreur::Introuvable
            | fichiers::Erreur::Interdit
            | fichiers::Erreur::TropGros(_),
        ) => StatusCode::NOT_FOUND.into_response(),
        Err(_) => StatusCode::FORBIDDEN.into_response(),
    }
}

async fn servir_apercu_racine(
    State(etat): State<Partage>,
    CheminUrl(jeton): CheminUrl<String>,
) -> Response {
    servir_apercu(State(etat), CheminUrl((jeton, String::new()))).await
}

/// REQ-277 : le flux des demandes d'export envoyées à cette page (DEC-171).
async fn exports_flux() -> impl IntoResponse {
    Sse::new(export::connecter()).keep_alive(KeepAlive::default())
}

/// REQ-277 : la réponse de la page à une demande d'export, le fichier ou `{ "erreur": "…" }` en JSON.
async fn exports_repondre(
    CheminUrl(id): CheminUrl<String>,
    entetes: HeaderMap,
    corps: Bytes,
) -> Response {
    let genre = entetes
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if export::repondre(&id, export::retour_de(genre, &corps)) {
        StatusCode::NO_CONTENT.into_response()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}

fn texte(code: StatusCode, msg: impl Into<String>) -> Response {
    (
        code,
        [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
        msg.into(),
    )
        .into_response()
}

fn json_texte(s: &str) -> String {
    let mut r = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => r.push_str("\\\""),
            '\\' => r.push_str("\\\\"),
            c if (c as u32) < 0x20 => r.push_str(&format!("\\u{:04x}", c as u32)),
            c => r.push(c),
        }
    }
    r.push('"');
    r
}

/// Empreinte de la page servie (REQ-297) : elle change quand un Yaide remplacé sert un autre code
/// ou d'autres styles, et la page ouverte se recharge.
fn empreinte_page() -> &'static str {
    static EMPREINTE: OnceLock<String> = OnceLock::new();
    EMPREINTE.get_or_init(|| {
        let page = [MAIN_JS, MAIN_CSS, TOKENS_CSS, COMPOSANTS_CSS].concat();
        auth::hex(ring::digest::digest(&ring::digest::SHA256, &page).as_ref())
    })
}

async fn info(State(etat): State<Partage>) -> Response {
    let corps = format!(
        "{{\"nom\":\"Yaide\",\"chemin\":{},\"page\":\"{}\"}}",
        json_texte(&etat.projet),
        empreinte_page()
    );
    ([(header::CONTENT_TYPE, "application/json")], corps).into_response()
}

/// Le corps de la requête est le mot de passe, tel quel.
async fn connexion(State(etat): State<Partage>, mot_de_passe: String) -> Response {
    if mot_de_passe.is_empty() {
        return texte(StatusCode::BAD_REQUEST, "Saisissez le mot de passe.");
    }
    // Verrou gardé pendant la vérification : pas d'essais en parallèle.
    let mut limiteur = etat.limiteur.lock().await;
    if limiteur.bloque(maintenant()) {
        return texte(
            StatusCode::TOO_MANY_REQUESTS,
            "Trop d'essais. Attendez une minute.",
        );
    }
    let dossier = etat.config.clone();
    let bon =
        tokio::task::spawn_blocking(move || config::verifier_mot_de_passe(&dossier, &mot_de_passe))
            .await
            .unwrap_or(false);
    if !bon {
        limiteur.echec(maintenant());
        return texte(StatusCode::UNAUTHORIZED, "Mot de passe incorrect.");
    }
    limiteur.reussite();
    let valeur = auth::creer_session(&cle_session(&etat), maintenant());
    (
        StatusCode::NO_CONTENT,
        [(
            header::SET_COOKIE,
            format!(
                "{}={valeur}; Max-Age={}; Path=/; Secure; HttpOnly; SameSite=Strict",
                auth::nom_cookie(etat.port),
                auth::DUREE_SESSION
            ),
        )],
    )
        .into_response()
}

async fn deconnexion(State(etat): State<Partage>) -> Response {
    (
        StatusCode::NO_CONTENT,
        [(
            header::SET_COOKIE,
            format!(
                "{}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Strict",
                auth::nom_cookie(etat.port)
            ),
        )],
    )
        .into_response()
}

/// Ferme la session comme `deconnexion`, répond, puis arrête Yaide comme sur SIGTERM.
async fn arreter_yaide(State(etat): State<Partage>) -> Response {
    // Laisse partir la réponse avant que le serveur ne s'arrête.
    let reponse = deconnexion(State(etat.clone())).await;
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        etat.arret_demande.notify_one();
    });
    reponse
}

/// Sert de sonde : 204 si la session est valide (la garde a déjà répondu 401 sinon).
async fn session() -> impl IntoResponse {
    (StatusCode::NO_CONTENT, [("x-yaide-page", empreinte_page())])
}

/// Identifiant tiré au démarrage : change à chaque lancement de Yaide.
fn identifiant_instance() -> String {
    use ring::rand::SecureRandom;
    let mut o = [0u8; 8];
    ring::rand::SystemRandom::new()
        .fill(&mut o)
        .expect("aléa indisponible");
    o.iter().map(|b| format!("{b:02x}")).collect()
}

async fn liste_shells(State(etat): State<Partage>) -> Response {
    let ids: Vec<String> = etat.shells.ids().iter().map(u32::to_string).collect();
    let corps = format!(
        "{{\"instance\":\"{}\",\"shells\":[{}]}}",
        etat.instance,
        ids.join(",")
    );
    ([(header::CONTENT_TYPE, "application/json")], corps).into_response()
}

/// Les variables de l'environnement demandé par le corps facultatif `{"environnement": nom}` :
/// vide sans corps ; 404 si l'environnement n'est plus dans le fichier.
#[allow(clippy::result_large_err)]
fn variables_demandees(etat: &Etat, corps: &Bytes) -> Result<Vec<(String, String)>, Response> {
    if corps.is_empty() {
        return Ok(Vec::new());
    }
    let Some(v) = corps_json(corps) else {
        return Err(corps_invalide());
    };
    let nom = match &v["environnement"] {
        serde_json::Value::Null => return Ok(Vec::new()),
        serde_json::Value::String(n) => n.clone(),
        _ => return Err(corps_invalide()),
    };
    let fichier = etat.config.join("environnements.json");
    match environnements::lister(&fichier) {
        Ok(l) => match l.into_iter().find(|e| e.nom == nom) {
            Some(e) => Ok(e.variables.0),
            None => Err(texte(
                StatusCode::NOT_FOUND,
                format!("l'environnement {nom} n'existe plus"),
            )),
        },
        Err(environnements::Erreur::Illisible(_)) => Err(texte(
            StatusCode::CONFLICT,
            format!("{} est illisible", fichier.display()),
        )),
        Err(environnements::Erreur::Systeme(m)) => Err(texte(StatusCode::INTERNAL_SERVER_ERROR, m)),
        Err(_) => Err(corps_invalide()),
    }
}

async fn ouvrir_shell(State(etat): State<Partage>, corps: Bytes) -> Response {
    let variables = match variables_demandees(&etat, &corps) {
        Ok(v) => v,
        Err(r) => return r,
    };
    let registre = etat.shells.clone();
    let projet = etat.projet_dir.clone();
    let config = etat.config.clone();
    let journal = etat.journal.clone();
    let r = tokio::task::spawn_blocking(move || {
        registre.ouvrir(&projet, &config, &variables, &journal)
    })
    .await
    .unwrap_or_else(|e| Err(e.to_string()));
    match r {
        Ok(id) => (
            StatusCode::CREATED,
            [(header::CONTENT_TYPE, "application/json")],
            format!("{{\"id\":{id}}}"),
        )
            .into_response(),
        Err(raison) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            raison,
        )
            .into_response(),
    }
}

async fn claude_disponible() -> Response {
    let corps = format!("{{\"disponible\":{}}}", shells::trouver_claude().is_some());
    ([(header::CONTENT_TYPE, "application/json")], corps).into_response()
}

async fn ouvrir_claude(State(etat): State<Partage>, corps: Bytes) -> Response {
    // `reprise` : UUID d'une session à reprendre (REQ-216).
    let reprise = match corps_json(&corps).map(|v| v["reprise"].clone()) {
        None | Some(serde_json::Value::Null) => None,
        Some(serde_json::Value::String(u)) if shells::est_uuid(&u) => Some(u.to_lowercase()),
        Some(_) => return texte(StatusCode::BAD_REQUEST, "identifiant de session invalide"),
    };
    let variables = match variables_demandees(&etat, &corps) {
        Ok(v) => v,
        // Pour une reprise, un environnement disparu est ignoré (AC-216-5).
        Err(r) if reprise.is_some() && r.status() == StatusCode::NOT_FOUND => Vec::new(),
        Err(r) => return r,
    };
    let registre = etat.shells.clone();
    let projet = etat.projet_dir.clone();
    let r = tokio::task::spawn_blocking(move || {
        registre.ouvrir_claude(&projet, &variables, reprise.as_deref())
    })
    .await
    .unwrap_or_else(|e| Err(e.to_string()));
    match r {
        Ok((id, session)) => (
            StatusCode::CREATED,
            [(header::CONTENT_TYPE, "application/json")],
            format!("{{\"id\":{id},\"session\":\"{session}\"}}"),
        )
            .into_response(),
        Err(raison) => (
            StatusCode::SERVICE_UNAVAILABLE,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            raison,
        )
            .into_response(),
    }
}

async fn opencode_disponible() -> Response {
    let corps = format!("{{\"disponible\":{}}}", opencode::disponible().await);
    ([(header::CONTENT_TYPE, "application/json")], corps).into_response()
}

/// Relais vers `/api/<chemin>` du serveur opencode : statut, `content-type` et corps au fil de l'eau.
async fn relais_opencode(State(etat): State<Partage>, req: Request) -> Response {
    let brut = req
        .uri()
        .path()
        .strip_prefix("/api/opencode")
        .unwrap_or("")
        .to_string();
    relayer_opencode(etat, req, None, brut).await
}

/// Même relais vers le serveur de l'environnement `nom` (REQ-184). Créer une session pour un
/// environnement qui n'est plus dans le fichier : 404, rien n'est lancé.
async fn relais_opencode_env(
    State(etat): State<Partage>,
    CheminUrl((nom, _)): CheminUrl<(String, String)>,
    req: Request,
) -> Response {
    // Chemin brut après le nom, encodage intact.
    let brut = req
        .uri()
        .path()
        .strip_prefix("/api/opencode/env/")
        .and_then(|r| r.split_once('/'))
        .map_or(String::new(), |(_, reste)| format!("/{reste}"));
    if req.method() == Method::POST && brut == "/api/session" {
        let fichier = etat.config.join("environnements.json");
        match environnements::lister(&fichier) {
            Ok(l) if l.iter().any(|e| e.nom == nom) => {}
            _ => {
                return texte(
                    StatusCode::NOT_FOUND,
                    format!("l'environnement {nom} n'existe plus"),
                )
            }
        }
    }
    relayer_opencode(etat, req, Some(nom), brut).await
}

async fn relayer_opencode(
    etat: Partage,
    req: Request,
    environnement: Option<String>,
    brut: String,
) -> Response {
    // Chemin brut, encodage intact : ni `.`/`..` (même encodés), ni décodage de `%2F` ou `%3F`.
    if brut.split('/').any(|s| {
        matches!(
            s.to_ascii_lowercase().as_str(),
            "." | ".." | "%2e" | ".%2e" | "%2e." | "%2e%2e"
        )
    }) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let (port, mdp) = match etat
        .opencode
        .assurer(
            &etat.projet_dir,
            &etat.config.join("environnements.json"),
            environnement.as_deref(),
        )
        .await
    {
        Ok(p) => p,
        Err(raison) => {
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
                raison,
            )
                .into_response()
        }
    };
    let (entete, corps) = req.into_parts();
    let Ok(corps) = axum::body::to_bytes(corps, 64 * 1024 * 1024).await else {
        return texte(StatusCode::BAD_REQUEST, "corps illisible");
    };
    let mut url = format!("http://127.0.0.1:{port}{brut}");
    if let Some(q) = entete.uri.query() {
        url.push('?');
        url.push_str(q);
    }
    let mut demande = etat
        .client_opencode
        .request(entete.method, url)
        .basic_auth("opencode", Some(mdp))
        .body(corps);
    if let Some(t) = entete.headers.get(header::CONTENT_TYPE) {
        demande = demande.header(header::CONTENT_TYPE, t);
    }
    let Ok(rep) = demande.send().await else {
        return texte(StatusCode::SERVICE_UNAVAILABLE, opencode::RAISON_PAR_DEFAUT);
    };
    let mut sortie = Response::builder().status(rep.status());
    if let Some(t) = rep.headers().get(header::CONTENT_TYPE) {
        sortie = sortie.header(header::CONTENT_TYPE, t);
    }
    sortie
        .body(axum::body::Body::from_stream(rep.bytes_stream()))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

async fn fermer_shell(State(etat): State<Partage>, CheminUrl(id): CheminUrl<u32>) -> StatusCode {
    if etat.shells.fermer(id) {
        StatusCode::NO_CONTENT
    } else {
        StatusCode::NOT_FOUND
    }
}

async fn ws_shell(
    State(etat): State<Partage>,
    CheminUrl(id): CheminUrl<u32>,
    ws: WebSocketUpgrade,
) -> Response {
    match etat.shells.obtenir(id) {
        Some(s) => {
            let garde = etat.shells.client();
            ws.on_upgrade(move |socket| async move {
                client_shell(socket, s).await;
                drop(garde);
            })
        }
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Relais d'un serveur de langage (REQ-223) : la racine vient du chemin du fichier, comme pour
/// les fichiers ; hors du projet et de ses worktrees, 403 ; sans serveur pour ce fichier, 404.
async fn ws_lsp(State(etat): State<Partage>, Query(q): Requete, ws: WebSocketUpgrade) -> Response {
    let rel = param(&q, "chemin").to_string();
    let projet = etat.projet_dir.clone();
    let rel_racine = rel.clone();
    let racine =
        tokio::task::spawn_blocking(move || lsp::client::racine_du_fichier(&projet, &rel_racine))
            .await
            .unwrap_or_else(|e| Err(fichiers::Erreur::Autre(e.to_string())));
    let racine = match racine {
        Ok((r, _)) => r,
        Err(e) => return erreur_fichier(e),
    };
    let Some(serveur) = lsp::processus::serveur_pour(&rel) else {
        return texte(StatusCode::NOT_FOUND, "aucun serveur");
    };
    // Sans accord de confiance (REQ-290), rien n'est lancé : la page lit le refus, pas un code HTTP.
    if !crate::accords::confiance(&etat.config, &etat.projet_dir) {
        return ws.on_upgrade(|mut socket| async move {
            let refus = serde_json::json!({ "yaide": "confiance" });
            let _ = socket.send(Message::Text(refus.to_string().into())).await;
            let _ = socket.send(Message::Close(None)).await;
        });
    }
    let nom = param(&q, "environnement");
    let environnement = (!nom.is_empty())
        .then(|| opencode::variables_de(&etat.config.join("environnements.json"), nom))
        .flatten()
        .map(|v| (nom.to_string(), v));
    ws.on_upgrade(move |socket| client_lsp(socket, etat, racine, serveur, environnement))
}

/// Donne l'accord de confiance du projet aux serveurs de langage (REQ-290).
async fn lsp_confiance(State(etat): State<Partage>) -> Response {
    let (config, projet) = (etat.config.clone(), etat.projet_dir.clone());
    let r = tokio::task::spawn_blocking(move || crate::accords::faire_confiance(&config, &projet))
        .await
        .unwrap_or_else(|e| Err(e.to_string()));
    match r {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(m) => refus_base(StatusCode::INTERNAL_SERVER_ERROR, "ecriture", m),
    }
}

async fn client_lsp(
    mut socket: WebSocket,
    etat: Partage,
    racine: PathBuf,
    serveur: &'static lsp::processus::Serveur,
    environnement: Option<lsp::processus::Environnement>,
) {
    let (suivi, mut progres) = tokio::sync::mpsc::unbounded_channel();
    let connexion = etat.lsp.connecter(&racine, serveur, environnement, &suivi);
    tokio::pin!(connexion);
    let resultat = loop {
        tokio::select! {
            r = &mut connexion => break r,
            Some(m) = progres.recv() => {
                if socket.send(Message::Text(m.to_string().into())).await.is_err() {
                    return;
                }
            }
        }
    };
    // Messages envoyés juste avant la fin de la connexion.
    while let Ok(m) = progres.try_recv() {
        if socket
            .send(Message::Text(m.to_string().into()))
            .await
            .is_err()
        {
            return;
        }
    }
    let mut connexion = match resultat {
        Ok(c) => c,
        Err(e) => {
            let mut msg = serde_json::json!({ "yaide": "echec", "raison": e.raison });
            if let Some(p) = e.programme {
                msg["programme"] = p.into();
            }
            let _ = socket.send(Message::Text(msg.to_string().into())).await;
            return;
        }
    };
    let uri = url::Url::from_file_path(&racine).map_or_else(|_| String::new(), String::from);
    let pret = serde_json::json!({ "yaide": "pret", "racine": uri, "serveur": serveur.nom });
    if socket
        .send(Message::Text(pret.to_string().into()))
        .await
        .is_err()
    {
        return;
    }
    loop {
        tokio::select! {
            msg = connexion.recu.recv() => match msg {
                Some(m) => {
                    if socket.send(Message::Text(m.to_string().into())).await.is_err() {
                        return;
                    }
                }
                None => {
                    let _ = socket.send(Message::Close(None)).await;
                    return;
                }
            },
            msg = socket.recv() => match msg {
                Some(Ok(Message::Text(t))) => {
                    if let Ok(v) = serde_json::from_str(t.as_str()) {
                        connexion.envoyer(v);
                    }
                }
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return,
                Some(Ok(_)) => {}
            },
        }
    }
}

fn taille_demandee(texte: &str) -> Option<(u16, u16)> {
    let mut m = texte.split(' ');
    if m.next()? != "taille" {
        return None;
    }
    let c: u16 = m.next()?.parse().ok()?;
    let l: u16 = m.next()?.parse().ok()?;
    (m.next().is_none() && c > 0 && l > 0).then_some((c, l))
}

/// Un client lent ne gêne que lui : s'il ne suit pas, on le déconnecte et il
/// reviendra chercher l'affichage récent.
async fn client_shell(mut socket: WebSocket, shell: Arc<shells::Shell>) {
    use std::time::Duration;
    let (recent, mut direct) = shell.abonner();
    let delai = Duration::from_secs(30);
    let deja_fini = shell.est_fini();
    // Premier message de chaque connexion, même vide : le terminal sait que l'affichage récent
    // est passé (REQ-246).
    if !matches!(
        tokio::time::timeout(delai, socket.send(Message::Binary(recent.into()))).await,
        Ok(Ok(()))
    ) {
        return;
    }
    if !deja_fini {
        loop {
            tokio::select! {
                ev = direct.recv() => match ev {
                    Ok(shells::Evenement::Sortie(o)) => {
                        let envoi = socket.send(Message::Binary(o.as_ref().clone().into()));
                        if !matches!(tokio::time::timeout(delai, envoi).await, Ok(Ok(()))) {
                            return;
                        }
                    }
                    Ok(shells::Evenement::Fin) => break,
                    // En retard : coupure sans Close, le client reprend avec l'affichage récent.
                    Err(_) => return,
                },
                msg = socket.recv() => match msg {
                    Some(Ok(Message::Binary(o))) => shell.ecrire(o.to_vec()),
                    Some(Ok(Message::Text(t))) => {
                        if let Some((c, l)) = taille_demandee(t.as_str()) {
                            shell.redimensionner(c, l);
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return,
                    Some(Ok(_)) => {}
                },
            }
        }
    }
    let arret = shell.serveur_arrete();
    let mut raison = String::new();
    if shell.est_claude() && !arret {
        // Le code de l'enfant peut arriver un instant après la fin de l'affichage.
        for _ in 0..100 {
            if let Some(c) = shell.code_sortie() {
                raison = format!("code={c}");
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
    let close = Message::Close(Some(CloseFrame {
        code: if arret { 1001 } else { 1000 },
        reason: raison.into(),
    }));
    let _ = tokio::time::timeout(delai, socket.send(close)).await;
}

type Requete = Query<HashMap<String, String>>;

fn param<'a>(q: &'a HashMap<String, String>, nom: &str) -> &'a str {
    q.get(nom).map_or("", String::as_str)
}

fn erreur_fichier(e: fichiers::Erreur) -> Response {
    use fichiers::Erreur::*;
    let (code, cause, message, version) = match e {
        Interdit => (
            StatusCode::FORBIDDEN,
            "interdit",
            "Ce chemin sort du projet.".to_string(),
            None,
        ),
        Introuvable => (
            StatusCode::NOT_FOUND,
            "introuvable",
            "Fichier introuvable.".to_string(),
            None,
        ),
        Existe => (
            StatusCode::CONFLICT,
            "existe",
            "Ce nom est déjà pris. Choisissez-en un autre.".to_string(),
            None,
        ),
        Binaire => (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "binaire",
            "C'est un fichier binaire.".to_string(),
            None,
        ),
        NonUtf8 => (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "non-utf8",
            "Le texte n'est pas en UTF-8.".to_string(),
            None,
        ),
        TropGros(max) => (
            StatusCode::PAYLOAD_TOO_LARGE,
            "trop-gros",
            format!("Le fichier dépasse {} Mo.", max / (1024 * 1024)),
            None,
        ),
        Conflit(v) => (
            StatusCode::PRECONDITION_FAILED,
            "conflit",
            "Le fichier a changé sur le disque.".to_string(),
            Some(v),
        ),
        Droits => (
            StatusCode::FORBIDDEN,
            "droits",
            "droits insuffisants".to_string(),
            None,
        ),
        Invalide(m) => (StatusCode::BAD_REQUEST, "invalide", m.to_string(), None),
        Autre(m) => (StatusCode::INTERNAL_SERVER_ERROR, "erreur", m, None),
    };
    let version = version.map_or(String::new(), |v| {
        format!(",\"version\":{}", json_texte(&v))
    });
    (
        code,
        [(header::CONTENT_TYPE, "application/json")],
        format!(
            "{{\"cause\":\"{cause}\",\"message\":{}{version}}}",
            json_texte(&message)
        ),
    )
        .into_response()
}

/// Exécute une opération sur le disque hors du fil asynchrone.
async fn sur_disque<T: Send + 'static>(
    etat: &Etat,
    f: impl FnOnce(&Path) -> Result<T, fichiers::Erreur> + Send + 'static,
) -> Result<T, fichiers::Erreur> {
    let projet = etat.projet_dir.clone();
    tokio::task::spawn_blocking(move || f(&projet))
        .await
        .unwrap_or_else(|e| Err(fichiers::Erreur::Autre(e.to_string())))
}

async fn liste_fichiers(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let rel = param(&q, "chemin").to_string();
    match sur_disque(&etat, move |p| fichiers::lister(p, &rel)).await {
        Ok(entrees) => {
            let l: Vec<String> = entrees
                .iter()
                .map(|e| {
                    format!(
                        "{{\"nom\":{},\"dossier\":{},\"ignore\":{}}}",
                        json_texte(&e.nom),
                        e.dossier,
                        e.ignore
                    )
                })
                .collect();
            (
                [(header::CONTENT_TYPE, "application/json")],
                format!("{{\"entrees\":[{}]}}", l.join(",")),
            )
                .into_response()
        }
        Err(e) => erreur_fichier(e),
    }
}

async fn lire_fichier(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let rel = param(&q, "chemin").to_string();
    match sur_disque(&etat, move |p| {
        if fichiers::est_whiteboard(&rel) {
            fichiers::lire_whiteboard(p, &rel)
        } else {
            fichiers::lire(p, &rel)
        }
    })
    .await
    {
        Ok((contenu, version)) => (
            [
                (
                    header::CONTENT_TYPE,
                    "text/plain; charset=utf-8".to_string(),
                ),
                (header::HeaderName::from_static("x-version"), version),
            ],
            contenu,
        )
            .into_response(),
        Err(e) => erreur_fichier(e),
    }
}

async fn ecrire_fichier(State(etat): State<Partage>, Query(q): Requete, corps: Bytes) -> Response {
    let rel = param(&q, "chemin").to_string();
    let base = q.get("version").cloned();
    match sur_disque(&etat, move |p| {
        fichiers::ecrire(p, &rel, base.as_deref(), &corps)
    })
    .await
    {
        Ok(version) => (
            [
                (header::CONTENT_TYPE, "application/json".to_string()),
                (
                    header::HeaderName::from_static("x-version"),
                    version.clone(),
                ),
            ],
            format!("{{\"version\":{}}}", json_texte(&version)),
        )
            .into_response(),
        Err(e) => erreur_fichier(e),
    }
}

/// Réponse d'une erreur de classeur (REQ-262) ; la taille suit les erreurs des fichiers.
fn erreur_classeur(e: classeur::Erreur) -> Response {
    let (code, cause, message) = match e {
        classeur::Erreur::TropGros => {
            return erreur_fichier(fichiers::Erreur::TropGros(fichiers::TAILLE_MAX))
        }
        classeur::Erreur::Illisible => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "illisible",
            "Ce n'est pas un classeur lisible.",
        ),
        classeur::Erreur::NonPris => (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "non-pris-en-charge",
            "Ce format de classeur n'est pas pris en charge.",
        ),
    };
    json_rep(
        code,
        serde_json::json!({ "cause": cause, "message": message }),
    )
}

async fn lire_classeur(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let rel = param(&q, "chemin").to_string();
    let lu = sur_disque(&etat, move |p| {
        let (octets, version) = fichiers::lire_octets(p, &rel)?;
        Ok((classeur::lire(&rel, &octets), version))
    })
    .await;
    match lu {
        Ok((Ok(lu), version)) => (
            [
                (
                    header::CONTENT_TYPE,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet".to_string(),
                ),
                (header::HeaderName::from_static("x-version"), version),
                (
                    header::HeaderName::from_static("x-elements"),
                    u8::from(lu.elements).to_string(),
                ),
            ],
            lu.octets,
        )
            .into_response(),
        Ok((Err(e), _)) => erreur_classeur(e),
        Err(e) => erreur_fichier(e),
    }
}

async fn ecrire_classeur(State(etat): State<Partage>, Query(q): Requete, corps: Bytes) -> Response {
    let rel = param(&q, "chemin").to_string();
    let base = q.get("version").cloned();
    let ecrit = sur_disque(&etat, move |p| {
        let existant = if rel.to_lowercase().ends_with(".ods") {
            fichiers::lire_octets(p, &rel).ok().map(|(o, _)| o)
        } else {
            None
        };
        match classeur::ecrire(&rel, &corps, existant.as_deref()) {
            Ok(octets) => fichiers::ecrire(p, &rel, base.as_deref(), &octets).map(Ok),
            Err(e) => Ok(Err(e)),
        }
    })
    .await;
    match ecrit {
        Ok(Ok(version)) => (
            [
                (header::CONTENT_TYPE, "application/json".to_string()),
                (
                    header::HeaderName::from_static("x-version"),
                    version.clone(),
                ),
            ],
            format!("{{\"version\":{}}}", json_texte(&version)),
        )
            .into_response(),
        Ok(Err(e)) => erreur_classeur(e),
        Err(e) => erreur_fichier(e),
    }
}

/// Échec d'une route de graphique (REQ-273, REQ-274) : refus 400 avec sa partie, nom pris 409.
fn erreur_graphique(e: graphique::Echec) -> Response {
    use graphique::Echec::*;
    match e {
        Fichier(e) => erreur_fichier(e),
        Refus(e) => json_rep(
            StatusCode::BAD_REQUEST,
            serde_json::json!({"cause": "refus", "message": e.fr(), "partie": e.partie.nom()}),
        ),
        autre => {
            let (code, cause) = match autre {
                Existe => (StatusCode::CONFLICT, "existe"),
                _ => (StatusCode::UNPROCESSABLE_ENTITY, "non-graphique"),
            };
            json_rep(
                code,
                serde_json::json!({"cause": cause, "message": autre.fr()}),
            )
        }
    }
}

/// Réglages gardés dans l'image : `{ parametres }`, `{ aucun: true }` sans réglages,
/// `{ simple: true, message }` si les sources ont disparu et que les réglages viennent d'être retirés.
fn reponse_graphique(lu: Result<graphique::Parametres, graphique::Echec>) -> Response {
    match lu {
        Ok(p) => json_rep(StatusCode::OK, serde_json::json!({ "parametres": p })),
        Err(graphique::Echec::SourcesPerdues(nom)) => json_rep(
            StatusCode::OK,
            serde_json::json!({"simple": true, "message": graphique::Echec::SourcesPerdues(nom).fr()}),
        ),
        Err(graphique::Echec::NonGraphique) => {
            json_rep(StatusCode::OK, serde_json::json!({"aucun": true}))
        }
        Err(e) => erreur_graphique(e),
    }
}

async fn graphique_lire(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let rel = param(&q, "chemin").to_string();
    reponse_graphique(
        sur_disque(&etat, move |p| Ok(graphique::lire(p, &rel)))
            .await
            .map_err(graphique::Echec::Fichier)
            .and_then(|r| r),
    )
}

async fn graphique_rafraichir(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let rel = param(&q, "chemin").to_string();
    match sur_disque(&etat, move |p| Ok(graphique::rafraichir(p, &rel)))
        .await
        .map_err(graphique::Echec::Fichier)
        .and_then(|r| r)
    {
        Err(graphique::Echec::NonGraphique) => erreur_graphique(graphique::Echec::NonGraphique),
        lu => reponse_graphique(lu),
    }
}

#[derive(serde::Deserialize)]
struct CorpsGraphique {
    chemin: String,
    parametres: graphique::Parametres,
    #[serde(default)]
    remplacer: bool,
}

async fn graphique_ecrire(State(etat): State<Partage>, corps: Bytes) -> Response {
    let Ok(c) = serde_json::from_slice::<CorpsGraphique>(&corps) else {
        return json_rep(
            StatusCode::BAD_REQUEST,
            serde_json::json!({
                "cause": "refus",
                "message": "Les réglages du graphique sont illisibles.",
                "partie": "series",
            }),
        );
    };
    match sur_disque(&etat, move |p| {
        Ok(graphique::ecrire(p, &c.chemin, &c.parametres, c.remplacer))
    })
    .await
    .map_err(graphique::Echec::Fichier)
    .and_then(|r| r)
    {
        Ok(chemin) => json_rep(StatusCode::OK, serde_json::json!({ "chemin": chemin })),
        Err(e) => erreur_graphique(e),
    }
}

async fn creer_fichier(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let rel = param(&q, "chemin").to_string();
    let (dossier, contenu) = match param(&q, "type") {
        "dossier" => (true, None),
        "fichier" => (false, None),
        "classeur" => match classeur::ods_vide() {
            Ok(octets) => (false, Some(octets)),
            Err(e) => return erreur_classeur(e),
        },
        _ => {
            return erreur_fichier(fichiers::Erreur::Invalide(
                "Le type doit être « fichier », « dossier » ou « classeur ».",
            ))
        }
    };
    match sur_disque(&etat, move |p| {
        fichiers::creer(p, &rel, dossier, contenu.as_deref())
    })
    .await
    {
        Ok(()) => StatusCode::CREATED.into_response(),
        Err(e) => erreur_fichier(e),
    }
}

async fn renommer_fichier(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let (de, vers) = (param(&q, "de").to_string(), param(&q, "vers").to_string());
    match sur_disque(&etat, move |p| fichiers::renommer(p, &de, &vers)).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => erreur_fichier(e),
    }
}

async fn copier_fichier(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let (de, dans) = (param(&q, "de").to_string(), param(&q, "dans").to_string());
    match sur_disque(&etat, move |p| fichiers::copier(p, &de, &dans)).await {
        Ok(chemin) => (
            [(header::CONTENT_TYPE, "application/json")],
            format!("{{\"chemin\":{}}}", json_texte(&chemin)),
        )
            .into_response(),
        Err(e) => erreur_fichier(e),
    }
}

/// Lecteur des morceaux du corps envoyés par `importer_fichier` : une liste vide marque la fin ;
/// un canal fermé sans cette marque (requête abandonnée) est une erreur, jamais une fin.
struct CorpsRecu {
    morceaux: tokio::sync::mpsc::Receiver<std::io::Result<axum::body::Bytes>>,
    courant: axum::body::Bytes,
    fini: bool,
}

impl std::io::Read for CorpsRecu {
    fn read(&mut self, tampon: &mut [u8]) -> std::io::Result<usize> {
        while self.courant.is_empty() && !self.fini {
            match self.morceaux.blocking_recv() {
                Some(Ok(m)) if m.is_empty() => self.fini = true,
                Some(Ok(m)) => self.courant = m,
                Some(Err(e)) => return Err(e),
                None => return Err(std::io::ErrorKind::BrokenPipe.into()),
            }
        }
        let n = tampon.len().min(self.courant.len());
        tampon[..n].copy_from_slice(&self.courant.split_to(n));
        Ok(n)
    }
}

async fn importer_fichier(
    State(etat): State<Partage>,
    Query(q): Requete,
    corps: axum::body::Body,
) -> Response {
    let (dans, nom) = (param(&q, "dans").to_string(), param(&q, "nom").to_string());
    let dossier = match param(&q, "type") {
        "dossier" => true,
        "fichier" => false,
        _ => return erreur_fichier(fichiers::Erreur::Invalide("Type invalide.")),
    };
    let (envoi, morceaux) = tokio::sync::mpsc::channel(4);
    let lecteur: Box<dyn std::io::Read + Send> = if dossier {
        Box::new(std::io::empty())
    } else {
        Box::new(CorpsRecu {
            morceaux,
            courant: axum::body::Bytes::new(),
            fini: false,
        })
    };
    let ecriture = sur_disque(&etat, move |p| {
        fichiers::importer(p, &dans, &nom, dossier, lecteur)
    });
    // Les morceaux passent au fil de leur arrivée ; un dossier ignore le corps.
    let arrivee = async move {
        if dossier {
            return;
        }
        let mut corps = std::pin::pin!(corps);
        loop {
            let suite =
                std::future::poll_fn(|cx| axum::body::HttpBody::poll_frame(corps.as_mut(), cx))
                    .await;
            let morceau = match suite {
                None => Ok(axum::body::Bytes::new()),
                Some(Ok(trame)) => match trame.into_data() {
                    Ok(m) if !m.is_empty() => Ok(m),
                    _ => continue,
                },
                Some(Err(e)) => Err(std::io::Error::other(e)),
            };
            let fin = morceau.as_ref().map_or(true, |m| m.is_empty());
            if envoi.send(morceau).await.is_err() || fin {
                return;
            }
        }
    };
    let (resultat, ()) = tokio::join!(ecriture, arrivee);
    match resultat {
        Ok(chemin) => (
            StatusCode::CREATED,
            [(header::CONTENT_TYPE, "application/json")],
            format!("{{\"chemin\":{}}}", json_texte(&chemin)),
        )
            .into_response(),
        Err(e) => erreur_fichier(e),
    }
}

async fn presse_papiers_windows(State(etat): State<Partage>, corps: axum::body::Bytes) -> Response {
    // un « Copier » qui échoue ne laisse pas la liste d'avant : Windows n'a plus ce que Yaide croit
    etat.liste_windows.lock().unwrap().clear();
    let chemins: Vec<String> = match corps_json(&corps)
        .and_then(|v| serde_json::from_value::<Vec<String>>(v.get("chemins")?.clone()).ok())
        .filter(|c| !c.is_empty())
    {
        Some(c) => c,
        None => return erreur_fichier(fichiers::Erreur::Invalide("Liste de chemins invalide.")),
    };
    let resolus = sur_disque(&etat, move |p| {
        let mut cache = None;
        chemins
            .iter()
            .map(|c| {
                let (racine, rel) = fichiers::aiguiller(p, c, &mut cache)?;
                fichiers::resoudre(&racine, &rel)
            })
            .collect::<Result<Vec<_>, _>>()
    })
    .await;
    let resolus = match resolus {
        Ok(r) => r,
        Err(e) => return erreur_fichier(e),
    };
    if !windows::disponible() {
        return json_rep(StatusCode::OK, serde_json::json!({ "wsl": false }));
    }
    let res = tokio::task::spawn_blocking(move || {
        windows::copier(&resolus, std::time::Duration::from_secs(10))
    })
    .await;
    match res {
        Ok(Ok(liste)) => {
            *etat.liste_windows.lock().unwrap() = liste;
            json_rep(StatusCode::OK, serde_json::json!({ "wsl": true }))
        }
        Ok(Err(e)) => json_rep(
            StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({
                "cause": "windows",
                "message": e.raison,
                "raison": e.raison,
                "detail": e.detail,
            }),
        ),
        Err(e) => erreur_fichier(fichiers::Erreur::Autre(e.to_string())),
    }
}

/// Le presse-papiers de Windows contient-il encore exactement le dernier « Copier » de Yaide ? (REQ-180, DEC-170)
async fn presse_papiers_windows_lire(State(etat): State<Partage>) -> Response {
    let liste = etat.liste_windows.lock().unwrap().clone();
    let yaide = tokio::task::spawn_blocking(move || {
        windows::contient_encore(&liste, std::time::Duration::from_secs(2))
    })
    .await
    .unwrap_or(false);
    json_rep(StatusCode::OK, serde_json::json!({ "yaide": yaide }))
}

async fn supprimer_fichier(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let rel = param(&q, "chemin").to_string();
    match sur_disque(&etat, move |p| fichiers::supprimer(p, &rel)).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => erreur_fichier(e),
    }
}

/// Corps : un chemin par ligne.
async fn versions_fichiers(State(etat): State<Partage>, corps: String) -> Response {
    let r = sur_disque(&etat, move |p| {
        fichiers::versions(p, &lignes_de_chemins(&corps))
    })
    .await;
    reponse_versions(r)
}

/// Empreinte du contenu de chaque chemin, relue seulement si date ou taille ont changé (REQ-281).
async fn empreintes_fichiers(State(etat): State<Partage>, corps: String) -> Response {
    let r = sur_disque(&etat, move |p| {
        fichiers::empreintes(p, &lignes_de_chemins(&corps))
    })
    .await;
    reponse_versions(r)
}

fn lignes_de_chemins(corps: &str) -> Vec<&str> {
    corps.lines().filter(|l| !l.is_empty()).collect()
}

fn reponse_versions(r: Result<Vec<(String, Option<String>)>, fichiers::Erreur>) -> Response {
    match r {
        Ok(l) => {
            let l: Vec<String> = l
                .iter()
                .map(|(c, v)| {
                    format!(
                        "{}:{}",
                        json_texte(c),
                        v.as_deref().map_or("null".to_string(), json_texte)
                    )
                })
                .collect();
            (
                [(header::CONTENT_TYPE, "application/json")],
                format!("{{{}}}", l.join(",")),
            )
                .into_response()
        }
        Err(e) => erreur_fichier(e),
    }
}

fn json(code: StatusCode, corps: String) -> Response {
    (code, [(header::CONTENT_TYPE, "application/json")], corps).into_response()
}

fn erreur_git(e: git::Erreur) -> Response {
    let (code, corps) = erreur_git_corps(e);
    json(code, corps)
}

fn erreur_git_corps(e: git::Erreur) -> (StatusCode, String) {
    use git::Erreur::*;
    let (code, cause, message) = match e {
        PasDepot => (
            StatusCode::CONFLICT,
            "pas-depot",
            "Ce dossier n'est pas un dépôt git.".to_string(),
        ),
        AucunIndexe => (
            StatusCode::CONFLICT,
            "aucun-indexe",
            "Aucun fichier indexé. Indexez au moins un fichier.".to_string(),
        ),
        MessageVide => (
            StatusCode::BAD_REQUEST,
            "message-vide",
            "Écrivez un message de commit.".to_string(),
        ),
        Invalide(m) => (StatusCode::BAD_REQUEST, "invalide", m),
        Git(m) => (StatusCode::CONFLICT, "git", m),
    };
    (
        code,
        format!(
            "{{\"cause\":\"{cause}\",\"message\":{}}}",
            json_texte(&message)
        ),
    )
}

/// Exécute une opération git hors du fil asynchrone.
async fn avec_git<T: Send + 'static>(
    dossier: PathBuf,
    f: impl FnOnce(&Path) -> Result<T, git::Erreur> + Send + 'static,
) -> Result<T, git::Erreur> {
    tokio::task::spawn_blocking(move || f(&dossier))
        .await
        .unwrap_or_else(|e| Err(git::Erreur::Git(e.to_string())))
}

/// Worktree demandé par `worktree=` : son dossier et son chemin depuis le projet
/// (`""` pour le projet). Inconnu : 400, rien n'est lancé.
async fn cible_git(etat: &Etat, q: &HashMap<String, String>) -> Option<(PathBuf, String)> {
    let demande = param(q, "worktree").to_string();
    if demande.is_empty() {
        return Some((etat.projet_dir.clone(), String::new()));
    }
    let projet = etat.projet_dir.clone();
    let liste = tokio::task::spawn_blocking(move || depot::worktrees(&projet))
        .await
        .unwrap_or_default();
    liste
        .into_iter()
        .find(|w| w.chemin == demande)
        .map(|w| (w.dossier, w.chemin))
}

fn worktree_inconnu() -> Response {
    json(
        StatusCode::BAD_REQUEST,
        "{\"cause\":\"worktree\",\"message\":\"Ce worktree n'existe plus.\"}".to_string(),
    )
}

/// Chemin donné par la page (`<chemin>/x`) vers chemin du dossier du worktree (`x`).
fn sans_prefixe(chemin: &str, rel: String) -> Result<String, git::Erreur> {
    if chemin.is_empty() {
        return Ok(rel);
    }
    rel.strip_prefix(&format!("{chemin}/"))
        .map(str::to_string)
        .ok_or_else(|| git::Erreur::Invalide("Ce chemin n'est pas valide.".into()))
}

async fn git_etat(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let Some((dossier, chemin)) = cible_git(&etat, &q).await else {
        return worktree_inconnu();
    };
    let projet = etat.projet_dir.clone();
    let liste = tokio::task::spawn_blocking(move || depot::worktrees(&projet))
        .await
        .unwrap_or_default();
    match avec_git(dossier, git::etat).await {
        Ok(e) => {
            let worktrees: Vec<String> = liste
                .iter()
                .map(|w| {
                    format!(
                        "{{\"chemin\":{},\"nom\":{},\"branche\":{},\"detachee\":{},\"racine\":{}}}",
                        json_texte(&w.chemin),
                        json_texte(&w.nom),
                        json_texte(&w.branche),
                        w.detachee,
                        json_texte(&w.racine_rel)
                    )
                })
                .collect();
            let prefixe = if chemin.is_empty() {
                String::new()
            } else {
                format!("{chemin}/")
            };
            let branches: Vec<String> = e.branches.iter().map(|b| json_texte(b)).collect();
            let changements: Vec<String> = e
                .changements
                .iter()
                .map(|c| {
                    format!(
                        "{{\"chemin\":{},\"statut\":{},\"indexe\":{},\"lettre\":{}}}",
                        json_texte(&format!("{prefixe}{}", c.chemin)),
                        json_texte(c.statut),
                        c.indexe,
                        json_texte(c.lettre)
                    )
                })
                .collect();
            json(
                StatusCode::OK,
                format!(
                    "{{\"branche\":{},\"detachee\":{},\"branches\":[{}],\"changements\":[{}],\"worktrees\":[{}]}}",
                    json_texte(&e.branche),
                    e.detachee,
                    branches.join(","),
                    changements.join(","),
                    worktrees.join(",")
                ),
            )
        }
        // Hors dépôt ou refusé par git : un état, pas une erreur de requête (REQ-045).
        Err(e @ (git::Erreur::PasDepot | git::Erreur::Git(_))) => {
            let (_, corps) = erreur_git_corps(e);
            json(StatusCode::OK, corps)
        }
        Err(e) => erreur_git(e),
    }
}

async fn git_diff(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let Some((dossier, chemin)) = cible_git(&etat, &q).await else {
        return worktree_inconnu();
    };
    let rel = match sans_prefixe(&chemin, param(&q, "chemin").to_string()) {
        Ok(r) => r,
        Err(e) => return erreur_git(e),
    };
    match avec_git(dossier, move |p| git::diff(p, &rel)).await {
        Ok(d) => json(
            StatusCode::OK,
            format!(
                "{{\"binaire\":{},\"trop_gros\":{},\"diff\":{}}}",
                d.binaire,
                d.trop_gros,
                json_texte(&d.texte)
            ),
        ),
        Err(e) => erreur_git(e),
    }
}

async fn git_historique(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let Some((dossier, _)) = cible_git(&etat, &q).await else {
        return worktree_inconnu();
    };
    match avec_git(dossier, git::historique).await {
        Ok(h) => {
            let commits: Vec<serde_json::Value> = h
                .commits
                .iter()
                .map(|c| {
                    serde_json::json!({
                        "hash": c.hash,
                        "hashCourt": c.hash.chars().take(7).collect::<String>(),
                        "parents": c.parents,
                        "branches": c.branches,
                        "tags": c.tags,
                        "auteur": c.auteur,
                        "date": c.date,
                        "message": c.message,
                    })
                })
                .collect();
            json(
                StatusCode::OK,
                serde_json::json!({ "commits": commits, "head": h.head, "limite": h.limite })
                    .to_string(),
            )
        }
        Err(e) => erreur_git(e),
    }
}

async fn git_comparaison(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let Some((dossier, chemin)) = cible_git(&etat, &q).await else {
        return worktree_inconnu();
    };
    let commit = param(&q, "commit").to_string();
    match avec_git(dossier, move |p| git::fichiers_differents(p, &commit)).await {
        Ok(f) => {
            let prefixe = if chemin.is_empty() {
                String::new()
            } else {
                format!("{chemin}/")
            };
            let fichiers: Vec<serde_json::Value> = f
                .iter()
                .map(|(c, l)| serde_json::json!({ "chemin": format!("{prefixe}{c}"), "lettre": l }))
                .collect();
            json(
                StatusCode::OK,
                serde_json::json!({ "fichiers": fichiers }).to_string(),
            )
        }
        Err(e) => erreur_git(e),
    }
}

async fn git_comparaison_fichier(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let Some((dossier, chemin)) = cible_git(&etat, &q).await else {
        return worktree_inconnu();
    };
    let rel = match sans_prefixe(&chemin, param(&q, "chemin").to_string()) {
        Ok(r) => r,
        Err(e) => return erreur_git(e),
    };
    let commit = param(&q, "commit").to_string();
    match avec_git(dossier, move |p| git::contenu_commit(p, &commit, &rel)).await {
        Ok(c) => json(
            StatusCode::OK,
            serde_json::json!({
                "disque": c.disque,
                "commit": c.commit,
                "binaire": c.binaire,
                "trop_gros": c.trop_gros,
            })
            .to_string(),
        ),
        Err(e) => erreur_git(e),
    }
}

fn fait(r: Result<(), git::Erreur>) -> Response {
    match r {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => erreur_git(e),
    }
}

async fn git_indexer(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let Some((dossier, chemin)) = cible_git(&etat, &q).await else {
        return worktree_inconnu();
    };
    let rel = match sans_prefixe(&chemin, param(&q, "chemin").to_string()) {
        Ok(r) => r,
        Err(e) => return erreur_git(e),
    };
    fait(avec_git(dossier, move |p| git::indexer(p, &rel)).await)
}

/// Corps : le message de commit, tel quel.
async fn git_commit(State(etat): State<Partage>, Query(q): Requete, message: String) -> Response {
    let Some((dossier, _)) = cible_git(&etat, &q).await else {
        return worktree_inconnu();
    };
    fait(avec_git(dossier, move |p| git::commit(p, &message)).await)
}

async fn git_branche(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let Some((dossier, _)) = cible_git(&etat, &q).await else {
        return worktree_inconnu();
    };
    let nom = param(&q, "nom").to_string();
    fait(avec_git(dossier, move |p| git::changer_branche(p, &nom)).await)
}

async fn git_branche_supprimer(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let Some((dossier, _)) = cible_git(&etat, &q).await else {
        return worktree_inconnu();
    };
    let nom = param(&q, "nom").to_string();
    fait(avec_git(dossier, move |p| git::supprimer_branche(p, &nom)).await)
}

async fn git_worktree_supprimer(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let demande = param(&q, "worktree").to_string();
    if demande.is_empty() {
        return erreur_git(git::Erreur::Invalide(
            "Yaide ne supprime pas le worktree du projet.".into(),
        ));
    }
    let projet = etat.projet_dir.clone();
    let p = projet.clone();
    let liste = tokio::task::spawn_blocking(move || depot::worktrees(&p))
        .await
        .unwrap_or_default();
    let Some(w) = liste.into_iter().find(|w| w.chemin == demande) else {
        return worktree_inconnu();
    };
    fait(avec_git(projet, move |p| git::supprimer_worktree(p, &w.racine)).await)
}

async fn git_pull(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let Some((dossier, _)) = cible_git(&etat, &q).await else {
        return worktree_inconnu();
    };
    fait(avec_git(dossier, |p| git::synchroniser(p, "pull").map(|_| ())).await)
}

async fn git_push(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let Some((dossier, _)) = cible_git(&etat, &q).await else {
        return worktree_inconnu();
    };
    fait(avec_git(dossier, |p| git::synchroniser(p, "push").map(|_| ())).await)
}

async fn version_etat(State(etat): State<Partage>) -> Response {
    let (maj, installee) = match etat.version.etat_maj() {
        version::Maj::EnCours => ("encours", None),
        version::Maj::Installee(v) => ("installee", Some(v)),
        _ => ("aucune", None),
    };
    json_rep(
        StatusCode::OK,
        serde_json::json!({
            "version": version::version(),
            "derniere": etat.version.derniere(),
            "maj": maj,
            "installee": installee,
        }),
    )
}

/// Lance `install.sh` comme `yaide update`, une seule fois à la fois ; un second appel attend la même issue.
async fn version_maj(State(etat): State<Partage>) -> Response {
    let issue = if etat.version.demarrer_maj() {
        let sortie = tokio::task::spawn_blocking(|| {
            commande_mise_a_jour()?
                .output()
                .map_err(|e| format!("lancement de sh impossible : {e}"))
        })
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);
        let issue = match sortie {
            Ok(o) if o.status.success() => {
                let v = version::version_installee()
                    .or_else(|| etat.version.derniere())
                    .unwrap_or_default();
                version::Maj::Installee(v)
            }
            Ok(o) => version::Maj::Echec(version::raison(&String::from_utf8_lossy(&o.stderr))),
            Err(e) => version::Maj::Echec(e),
        };
        etat.version.finir_maj(issue.clone());
        issue
    } else {
        etat.version.attendre_maj().await
    };
    match issue {
        version::Maj::Echec(raison) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
            raison,
        )
            .into_response(),
        _ => json_rep(StatusCode::OK, serde_json::json!({})),
    }
}

const INDEX: &[u8] = include_bytes!("../web/dist/index.html");
const MAIN_JS: &[u8] = include_bytes!("../web/dist/main.js");
const MERMAID_JS: &[u8] = include_bytes!("../web/dist/mermaid.js");
const CLASSEUR_JS: &[u8] = include_bytes!("../web/dist/classeur.js");
const CLASSEUR_WASM: &[u8] = include_bytes!("../web/dist/classeur.wasm");
const PDF_JS: &[u8] = include_bytes!("../web/dist/pdf.js");
const GUIDE_JS: &[u8] = include_bytes!("../web/dist/guide.js");

async fn chercher(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let requete = param(&q, "q").to_string();
    if requete.is_empty() {
        return json(
            StatusCode::BAD_REQUEST,
            "{\"cause\":\"invalide\",\"message\":\"Saisissez un texte à chercher.\"}".into(),
        );
    }
    let projet = etat.projet_dir.clone();
    let Ok(rep) = tokio::task::spawn_blocking(move || recherche::chercher(&projet, &requete)).await
    else {
        return json(
            StatusCode::INTERNAL_SERVER_ERROR,
            "{\"cause\":\"erreur\",\"message\":\"la recherche s'est interrompue\"}".into(),
        );
    };
    let l: Vec<String> = rep
        .resultats
        .iter()
        .map(|r| {
            format!(
                "{{\"chemin\":{},\"ligne\":{},\"texte\":{},\"debut\":{},\"fin\":{}}}",
                json_texte(&r.chemin),
                r.ligne,
                json_texte(&r.texte),
                r.debut,
                r.fin
            )
        })
        .collect();
    json(
        StatusCode::OK,
        format!(
            "{{\"resultats\":[{}],\"limite\":{}}}",
            l.join(","),
            rep.limite
        ),
    )
}

async fn chemins(State(etat): State<Partage>) -> Response {
    let projet = etat.projet_dir.clone();
    let Ok(liste) = tokio::task::spawn_blocking(move || recherche::lister(&projet)).await else {
        return json(
            StatusCode::INTERNAL_SERVER_ERROR,
            "{\"cause\":\"erreur\",\"message\":\"la lecture s'est interrompue\"}".into(),
        );
    };
    let l: Vec<String> = liste.iter().map(|c| json_texte(c)).collect();
    json(StatusCode::OK, format!("{{\"chemins\":[{}]}}", l.join(",")))
}

async fn index() -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], INDEX)
}

async fn main_js() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
        MAIN_JS,
    )
}

async fn mermaid_js() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
        MERMAID_JS,
    )
}

async fn classeur_js() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
        CLASSEUR_JS,
    )
}

async fn classeur_wasm() -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "application/wasm")], CLASSEUR_WASM)
}

async fn pdf_js() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
        PDF_JS,
    )
}

async fn guide_js() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
        GUIDE_JS,
    )
}

const MAIN_CSS: &[u8] = include_bytes!("../web/dist/main.css");
const TOKENS_CSS: &[u8] = include_bytes!("../web/dist/tokens.css");
const COMPOSANTS_CSS: &[u8] = include_bytes!("../web/dist/composants.css");

const THEME_JS: &[u8] = include_bytes!("../web/dist/theme.js");

/// Polices et licence embarquées : nom, type MIME, contenu.
const POLICES: [(&str, &str, &[u8]); 7] = [
    (
        "JetBrainsMono-Regular.woff2",
        "font/woff2",
        include_bytes!("../web/dist/polices/JetBrainsMono-Regular.woff2"),
    ),
    (
        "JetBrainsMono-Italic.woff2",
        "font/woff2",
        include_bytes!("../web/dist/polices/JetBrainsMono-Italic.woff2"),
    ),
    (
        "JetBrainsMono-SemiBold.woff2",
        "font/woff2",
        include_bytes!("../web/dist/polices/JetBrainsMono-SemiBold.woff2"),
    ),
    (
        "OFL.txt",
        "text/plain; charset=utf-8",
        include_bytes!("../web/dist/polices/OFL.txt"),
    ),
    (
        "JetBrainsMono-Regular.ttf",
        "font/ttf",
        crate::graphique::png::JETBRAINS_MONO,
    ),
    (
        "NotoSansSC-Regular.ttf",
        "font/ttf",
        crate::graphique::png::NOTO_SANS_SC,
    ),
    (
        "OFL-NotoSansCJK.txt",
        "text/plain; charset=utf-8",
        include_bytes!("../web/dist/polices/OFL-NotoSansCJK.txt"),
    ),
];

async fn police(CheminUrl(nom): CheminUrl<String>) -> Response {
    match POLICES.iter().find(|(n, _, _)| *n == nom) {
        Some((_, mime, corps)) => ([(header::CONTENT_TYPE, *mime)], *corps).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

fn css(corps: &'static [u8]) -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "text/css; charset=utf-8")], corps)
}

/// Réserve le port sur toutes les adresses de la machine ; s'il est occupé, essaie les 10 suivants.
pub fn ecouter(port: u16) -> Result<TcpListener, String> {
    let dernier = if port == 0 {
        0
    } else {
        port.saturating_add(10)
    };
    for p in port..=dernier {
        match TcpListener::bind(SocketAddr::from(([0, 0, 0, 0], p))) {
            Ok(l) => {
                l.set_nonblocking(true).map_err(|e| e.to_string())?;
                return Ok(l);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => {}
            Err(e) => {
                return Err(format!(
                    "le port {p} n'est pas disponible ({e}) ; choisissez-en un autre avec --port"
                ))
            }
        }
    }
    Err(format!(
        "les ports {port} à {dernier} sont occupés ; choisissez-en un autre avec --port"
    ))
}

/// Les ports du serveur MCP de Yaide : de `port + 1000` aux 10 suivants (REQ-189).
pub fn ports_mcp(port: u16) -> (u16, u16) {
    (port.saturating_add(1000), port.saturating_add(1010))
}

/// Le texte donné quand aucun port du serveur MCP n'est libre.
pub fn mcp_indisponible(port: u16) -> String {
    let (de, a) = ports_mcp(port);
    format!("Serveur MCP indisponible : les ports {de} à {a} sont occupés.")
}

/// Réserve le premier port libre du serveur MCP, sur `127.0.0.1` seulement.
pub fn ecouter_mcp(port: u16) -> Option<TcpListener> {
    let (de, a) = ports_mcp(port);
    (de..=a).find_map(|p| {
        let l = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], p))).ok()?;
        l.set_nonblocking(true).ok()?;
        Some(l)
    })
}

/// Route de l'aide cron (REQ-204) : les trois prochaines minutes de l'expression, à l'heure de la
/// machine, au format `AAAA-MM-JJTHH:MM` ; `{"illisible":true}` ou `{"aucune":true}` sinon.
async fn cron_prochaines(Query(q): Requete) -> Response {
    let expression = q.get("expression").map_or("", String::as_str);
    let maintenant = chrono::Local::now().naive_local();
    let corps = match crate::agent::declencheurs::prochaines_fois(expression, maintenant, 3) {
        None => serde_json::json!({ "illisible": true }),
        Some(d) if d.is_empty() => serde_json::json!({ "aucune": true }),
        Some(d) => serde_json::json!({
            "dates": d.iter().map(|t| t.format("%Y-%m-%dT%H:%M").to_string()).collect::<Vec<_>>()
        }),
    };
    json_rep(StatusCode::OK, corps)
}

/// Route du panneau : l'adresse du serveur MCP, ou les ports qui manquent.
async fn serveur_mcp_adresse(State(etat): State<Partage>) -> Response {
    match etat.mcp {
        Some(m) => json_rep(
            StatusCode::OK,
            serde_json::json!({
                "adresse": crate::agent::serveur_mcp::adresse(m),
                "fichier_jeton": std::path::absolute(crate::config::fichier_jeton_mcp(&etat.config))
                    .unwrap_or_else(|_| crate::config::fichier_jeton_mcp(&etat.config)),
            }),
        ),
        None => {
            let (de, a) = ports_mcp(etat.port);
            json_rep(
                StatusCode::OK,
                serde_json::json!({ "indisponible": { "de": de, "a": a } }),
            )
        }
    }
}

fn json_rep(code: StatusCode, v: serde_json::Value) -> Response {
    (
        code,
        [(header::CONTENT_TYPE, "application/json")],
        v.to_string(),
    )
        .into_response()
}

/// Réponse d'une écriture de réglages : les réglages à jour, ou le refus.
fn reponse_reglages(etat: &Etat, res: Result<(), Erreur>) -> Response {
    match res {
        Ok(()) => json_rep(StatusCode::OK, etat.reglages.vue()),
        Err(Erreur::Inconnu | Erreur::Declencheurs(..)) => StatusCode::NOT_FOUND.into_response(),
        Err(Erreur::Droits) => erreur_fichier(fichiers::Erreur::Droits),
        Err(Erreur::Champs(c)) if c == ["adresse"] => json_rep(
            StatusCode::BAD_REQUEST,
            serde_json::json!({ "champ": "adresse" }),
        ),
        Err(Erreur::Champs(c)) => {
            let erreurs: Vec<_> = c
                .iter()
                .map(|c| serde_json::json!({ "champ": c }))
                .collect();
            json_rep(
                StatusCode::BAD_REQUEST,
                serde_json::json!({ "erreurs": erreurs }),
            )
        }
        Err(Erreur::Systeme(m)) => json_rep(
            StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({ "erreur": m }),
        ),
    }
}

fn corps_json(corps: &Bytes) -> Option<serde_json::Value> {
    serde_json::from_slice(corps).ok()
}

fn corps_invalide() -> Response {
    texte(StatusCode::BAD_REQUEST, "Corps JSON invalide.")
}

/// Ne contacte aucun provider (AC-029-4).
async fn agent_reglages(State(etat): State<Partage>) -> Response {
    json_rep(StatusCode::OK, etat.reglages.vue())
}

/// REQ-291 : règle « Demander avant une commande », `{ "valeur": "toujours" | "apresWeb" | "jamais" }`.
async fn agent_confirmation(State(etat): State<Partage>, corps: Bytes) -> Response {
    let valeur = corps_json(&corps).and_then(|v| v["valeur"].as_str().map(str::to_string));
    match valeur {
        Some(v) => reponse_reglages(&etat, etat.reglages.enregistrer_regle(&v)),
        None => corps_invalide(),
    }
}

async fn agent_provider(
    State(etat): State<Partage>,
    CheminUrl(id): CheminUrl<String>,
    corps: Bytes,
) -> Response {
    match corps_json(&corps) {
        Some(v) => reponse_reglages(&etat, etat.reglages.enregistrer_provider(&id, &v)),
        None => corps_invalide(),
    }
}

async fn agent_supprimer_cle(
    State(etat): State<Partage>,
    CheminUrl(id): CheminUrl<String>,
) -> Response {
    reponse_reglages(&etat, etat.reglages.supprimer_cle(&id))
}

async fn agent_profil(State(etat): State<Partage>, corps: Bytes) -> Response {
    match corps_json(&corps) {
        Some(v) => reponse_reglages(&etat, etat.reglages.enregistrer_profil(&v).map(|_| ())),
        None => corps_invalide(),
    }
}

async fn agent_supprimer_profil(
    State(etat): State<Partage>,
    CheminUrl(id): CheminUrl<String>,
) -> Response {
    reponse_reglages(&etat, etat.reglages.supprimer_profil(&id))
}

fn reponse_mcp(fichier: &Path, r: Result<Vec<mcp::Serveur>, mcp::ErreurMcp>) -> Response {
    use mcp::ErreurMcp;
    let fichier = fichier.display().to_string();
    match r {
        Ok(l) => json_rep(
            StatusCode::OK,
            serde_json::json!({ "fichier": fichier, "serveurs": l.iter().map(mcp::Serveur::json).collect::<Vec<_>>() }),
        ),
        Err(ErreurMcp::Refus(r)) => {
            let erreurs: serde_json::Map<String, serde_json::Value> = r
                .iter()
                .map(|r| (r.champ.to_string(), r.message.into()))
                .collect();
            json_rep(
                StatusCode::UNPROCESSABLE_ENTITY,
                serde_json::json!({ "fichier": fichier, "erreurs": erreurs }),
            )
        }
        Err(ErreurMcp::Illisible(p)) => json_rep(
            StatusCode::CONFLICT,
            serde_json::json!({ "fichier": fichier, "cause": "illisible", "message": p.message, "detail": p.detail }),
        ),
        Err(ErreurMcp::Inconnu) => json_rep(
            StatusCode::NOT_FOUND,
            serde_json::json!({ "fichier": fichier, "cause": "inconnu", "message": format!("Ce serveur n'est plus dans {fichier}.") }),
        ),
        Err(ErreurMcp::Systeme(m)) => json_rep(
            StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({ "fichier": fichier, "cause": "ecriture", "message": m }),
        ),
    }
}

/// Les descendants de Yaide : PID, commande, mémoire, CPU (REQ-286).
async fn processus_lister(State(etat): State<Partage>) -> Response {
    let lecture = tokio::task::spawn_blocking(move || {
        (
            processus::lister(&etat.mesures_processus),
            processus::consommation(&etat.mesures_processus),
        )
    });
    match lecture.await {
        Ok((liste, yaide)) => json_rep(
            StatusCode::OK,
            serde_json::json!({ "processus": liste, "yaide": yaide }),
        ),
        Err(e) => erreur_tache(e),
    }
}

fn erreur_tache(e: tokio::task::JoinError) -> Response {
    json_rep(
        StatusCode::INTERNAL_SERVER_ERROR,
        serde_json::json!({ "erreur": format!("Lecture des processus impossible : {e}") }),
    )
}

/// SIGTERM à un descendant de Yaide : 404 si le PID n'existe pas, 403 s'il n'en descend pas.
async fn processus_arreter(axum::extract::Path(pid): axum::extract::Path<u32>) -> Response {
    use processus::ErreurArret::*;
    let resultat = match tokio::task::spawn_blocking(move || processus::arreter(pid)).await {
        Ok(r) => r,
        Err(e) => return erreur_tache(e),
    };
    match resultat {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(Absent) => json_rep(
            StatusCode::NOT_FOUND,
            serde_json::json!({ "erreur": "Ce processus n'existe plus." }),
        ),
        Err(Interdit) => json_rep(
            StatusCode::FORBIDDEN,
            serde_json::json!({ "erreur": "Ce processus n'a pas été lancé par Yaide." }),
        ),
        Err(Systeme(e)) => json_rep(
            StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({ "erreur": e }),
        ),
    }
}

/// `raccourcis.json` de l'utilisateur, relu à chaque demande (REQ-235).
async fn raccourcis_lire(State(etat): State<Partage>) -> Response {
    let objet = raccourcis::lire(&etat.config, &etat.journal);
    json_rep(StatusCode::OK, serde_json::Value::Object(objet))
}

/// Remplace `raccourcis.json` par l'objet reçu (commande → raccourci ou `null`).
async fn raccourcis_ecrire(State(etat): State<Partage>, corps: Bytes) -> Response {
    let Some(objet) = corps_json(&corps).map(raccourcis::valider) else {
        return corps_invalide();
    };
    let objet = match objet {
        Ok(o) => o,
        Err(m) => return texte(StatusCode::BAD_REQUEST, m),
    };
    let dossier = etat.config.clone();
    let r =
        tokio::task::spawn_blocking(move || raccourcis::ecrire(&dossier, &objet).map(|()| objet))
            .await
            .unwrap_or_else(|e| Err(e.to_string()));
    match r {
        Ok(o) => json_rep(StatusCode::OK, serde_json::Value::Object(o)),
        Err(m) => texte(StatusCode::INTERNAL_SERVER_ERROR, m),
    }
}

/// Relit le `mcp.json` de l'utilisateur ; ne crée rien.
async fn mcp_liste(State(etat): State<Partage>) -> Response {
    let fichier = etat.config.join("mcp.json");
    reponse_mcp(
        &fichier,
        mcp::lister_serveurs(&fichier).map_err(mcp::ErreurMcp::Illisible),
    )
}

/// `{ ancien?, nom, command, args: [ligne], env: [ligne NOM=valeur] }`.
async fn mcp_enregistrer(State(etat): State<Partage>, corps: Bytes) -> Response {
    let Some(v) = corps_json(&corps) else {
        return corps_invalide();
    };
    let lignes = |k: &str| -> Option<Vec<String>> {
        match &v[k] {
            serde_json::Value::Null => Some(Vec::new()),
            serde_json::Value::Array(a) => {
                a.iter().map(|x| x.as_str().map(str::to_string)).collect()
            }
            _ => None,
        }
    };
    let (Some(nom), Some(command), Some(args), Some(env)) = (
        v["nom"].as_str(),
        v["command"].as_str(),
        lignes("args"),
        lignes("env"),
    ) else {
        return corps_invalide();
    };
    let saisie = mcp::Saisie {
        nom: nom.to_string(),
        command: command.to_string(),
        args,
        env,
    };
    let fichier = etat.config.join("mcp.json");
    let f = fichier.clone();
    let ancien = v["ancien"].as_str().map(str::to_string);
    let r = tokio::task::spawn_blocking(move || {
        mcp::enregistrer_serveur(&f, ancien.as_deref(), &saisie)
    })
    .await
    .unwrap_or_else(|e| Err(mcp::ErreurMcp::Systeme(e.to_string())));
    reponse_mcp(&fichier, r)
}

async fn mcp_supprimer(State(etat): State<Partage>, CheminUrl(nom): CheminUrl<String>) -> Response {
    let fichier = etat.config.join("mcp.json");
    let f = fichier.clone();
    let r = tokio::task::spawn_blocking(move || mcp::supprimer_serveur(&f, &nom))
        .await
        .unwrap_or_else(|e| Err(mcp::ErreurMcp::Systeme(e.to_string())));
    reponse_mcp(&fichier, r)
}

fn reponse_environnements(
    fichier: &Path,
    r: Result<Vec<environnements::Environnement>, environnements::Erreur>,
) -> Response {
    use environnements::Erreur as E;
    let fichier = fichier.display().to_string();
    match r {
        Ok(l) => {
            #[derive(serde::Serialize)]
            struct Liste<'a> {
                fichier: &'a str,
                environnements: &'a [environnements::Environnement],
            }
            let corps = serde_json::to_string(&Liste {
                fichier: &fichier,
                environnements: &l,
            })
            .unwrap_or_default();
            (
                StatusCode::OK,
                [(header::CONTENT_TYPE, "application/json")],
                corps,
            )
                .into_response()
        }
        Err(E::Refus(champ, message)) => json_rep(
            StatusCode::BAD_REQUEST,
            serde_json::json!({ "fichier": fichier, "champ": champ, "message": message }),
        ),
        Err(E::Illisible(detail)) => json_rep(
            StatusCode::CONFLICT,
            serde_json::json!({
                "fichier": fichier,
                "cause": "illisible",
                "message": format!("{fichier} est illisible. Corrigez-le, puis rouvrez Environnements."),
                "detail": detail,
            }),
        ),
        Err(E::Inconnu) => json_rep(
            StatusCode::NOT_FOUND,
            serde_json::json!({ "fichier": fichier, "cause": "inconnu", "message": format!("Cet environnement n'est plus dans {fichier}.") }),
        ),
        Err(E::Systeme(m)) => json_rep(
            StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({ "fichier": fichier, "cause": "ecriture", "message": m }),
        ),
    }
}

async fn environnements_liste(State(etat): State<Partage>) -> Response {
    let fichier = etat.config.join("environnements.json");
    reponse_environnements(&fichier, environnements::lister(&fichier))
}

/// `{ ancien?, nom, variables: { NOM: valeur } }`.
async fn environnements_enregistrer(State(etat): State<Partage>, corps: Bytes) -> Response {
    #[derive(serde::Deserialize)]
    struct Corps {
        ancien: Option<String>,
        #[serde(flatten)]
        env: environnements::Environnement,
    }
    let Ok(c) = serde_json::from_slice::<Corps>(&corps) else {
        return corps_invalide();
    };
    let fichier = etat.config.join("environnements.json");
    let f = fichier.clone();
    let r = tokio::task::spawn_blocking(move || {
        environnements::enregistrer(&f, c.ancien.as_deref(), c.env)
    })
    .await
    .unwrap_or_else(|e| Err(environnements::Erreur::Systeme(e.to_string())));
    reponse_environnements(&fichier, r)
}

async fn environnements_supprimer(
    State(etat): State<Partage>,
    CheminUrl(nom): CheminUrl<String>,
) -> Response {
    let fichier = etat.config.join("environnements.json");
    let f = fichier.clone();
    let r = tokio::task::spawn_blocking(move || environnements::supprimer(&f, &nom))
        .await
        .unwrap_or_else(|e| Err(environnements::Erreur::Systeme(e.to_string())));
    reponse_environnements(&fichier, r)
}

/// `{ defaut: true|false }`.
async fn environnements_defaut(
    State(etat): State<Partage>,
    CheminUrl(nom): CheminUrl<String>,
    corps: Bytes,
) -> Response {
    #[derive(serde::Deserialize)]
    struct Corps {
        defaut: bool,
    }
    let Ok(c) = serde_json::from_slice::<Corps>(&corps) else {
        return corps_invalide();
    };
    let fichier = etat.config.join("environnements.json");
    let f = fichier.clone();
    let r = tokio::task::spawn_blocking(move || environnements::marquer_defaut(&f, &nom, c.defaut))
        .await
        .unwrap_or_else(|e| Err(environnements::Erreur::Systeme(e.to_string())));
    reponse_environnements(&fichier, r)
}

fn refus_base(code: StatusCode, cause: &str, message: impl Into<String>) -> Response {
    json_rep(
        code,
        serde_json::json!({ "cause": cause, "message": message.into() }),
    )
}

type AccesBrut = (
    connaissance::Config,
    crate::agent::provider::Provider,
    String,
    Option<String>,
);

/// Configuration de la base et ce qu'il faut pour joindre son provider, ou le refus
/// (code, cause, message).
fn acces_base_brut(etat: &Etat) -> Result<AccesBrut, (StatusCode, &'static str, String)> {
    let config = connaissance::Base::new(&etat.projet_dir)
        .lire_config()
        .map_err(|m| (StatusCode::CONFLICT, "illisible", m))?
        .ok_or_else(|| {
            (
                StatusCode::CONFLICT,
                "non_configuree",
                "La base de connaissance n'est pas configurée.".to_string(),
            )
        })?;
    let provider = crate::agent::reglages::provider(&config.provider).ok_or_else(|| {
        (
            StatusCode::CONFLICT,
            "illisible",
            "Le provider de la base est inconnu.".to_string(),
        )
    })?;
    let cle = etat.reglages.cle(&config.provider);
    connaissance::verifier_cle(provider, cle.as_deref())
        .map_err(|m| (StatusCode::CONFLICT, "cle", m))?;
    let adresse = etat
        .reglages
        .adresse(&config.provider)
        .unwrap_or_else(|| provider.adresse_par_defaut().to_string());
    Ok((config, provider, adresse, cle))
}

#[allow(clippy::result_large_err)]
fn acces_base(etat: &Etat) -> Result<AccesBrut, Response> {
    acces_base_brut(etat).map_err(|(code, cause, m)| refus_base(code, cause, m))
}

/// Configuration, collections (avec l'avancement d'un ajout en cours) et dernier ajout.
/// Ne contacte aucun provider (AC-029-4).
fn vue_connaissance(etat: &Etat) -> Response {
    let base = connaissance::Base::new(&etat.projet_dir);
    let mut erreur: Option<String> = None;
    let config = match base.lire_config() {
        Ok(c) => c,
        Err(m) => {
            erreur = Some(m);
            None
        }
    };
    let liste = base.liste().unwrap_or_else(|m| {
        erreur.get_or_insert(m);
        Vec::new()
    });
    let ajout = etat.ajouts.lire();
    let en_cours = ajout
        .as_ref()
        .filter(|a| a.etat == connaissance::EtatAjout::EnCours)
        .filter(|a| a.genre == connaissance::Genre::Ajout);
    let mut collections: Vec<serde_json::Value> = liste
        .iter()
        .map(|c| {
            let mut v = serde_json::to_value(c).unwrap_or_default();
            if let Some(a) = en_cours.filter(|a| a.collection.eq_ignore_ascii_case(&c.nom)) {
                v["ajout"] = serde_json::json!({ "faits": a.faits, "total": a.total });
            }
            v
        })
        .collect();
    if let Some(a) = en_cours.filter(|a| {
        !liste
            .iter()
            .any(|c| c.nom.eq_ignore_ascii_case(&a.collection))
    }) {
        collections.push(serde_json::json!({
            "nom": a.collection, "fichiers": 0, "passages": 0,
            "ajout": { "faits": a.faits, "total": a.total },
        }));
        collections.sort_by_key(|c| c["nom"].as_str().unwrap_or("").to_lowercase());
    }
    let fichiers: serde_json::Map<String, serde_json::Value> = base
        .collections_par_fichier()
        .into_iter()
        .filter(|_| erreur.is_none())
        .map(|(chemin, noms)| {
            let echec = etat.echecs_base.cause(&chemin);
            (
                chemin,
                serde_json::json!({ "collections": noms, "echec": echec }),
            )
        })
        .collect();
    json_rep(
        StatusCode::OK,
        serde_json::json!({
            "config": config, "erreur": erreur, "collections": collections, "ajout": ajout,
            "fichiers": fichiers,
        }),
    )
}

async fn connaissance_etat(State(etat): State<Partage>) -> Response {
    vue_connaissance(&etat)
}

/// `{ provider, modele }` ; n'écrit que le fichier de configuration, sans contacter le provider.
async fn connaissance_config(State(etat): State<Partage>, corps: Bytes) -> Response {
    let Some(v) = corps_json(&corps) else {
        return corps_invalide();
    };
    let (Some(provider), Some(modele)) = (v["provider"].as_str(), v["modele"].as_str()) else {
        return corps_invalide();
    };
    if !connaissance::fournit_des_vecteurs(provider) {
        return json_rep(
            StatusCode::BAD_REQUEST,
            serde_json::json!({ "champ": "provider", "message": "Ce provider ne fournit pas de vecteurs." }),
        );
    }
    if modele.trim().is_empty() {
        return json_rep(
            StatusCode::BAD_REQUEST,
            serde_json::json!({ "champ": "modele", "message": "Donnez le nom du modèle." }),
        );
    }
    let base = connaissance::Base::new(&etat.projet_dir);
    if let Err(m) = base.lire_config() {
        return refus_base(StatusCode::CONFLICT, "illisible", m);
    }
    match base.ecrire_config(provider, modele) {
        Ok(_) => vue_connaissance(&etat),
        Err(m) if base.a_des_collections().unwrap_or(false) => {
            refus_base(StatusCode::CONFLICT, "collections", m)
        }
        Err(m) => refus_base(StatusCode::INTERNAL_SERVER_ERROR, "ecriture", m),
    }
}

/// `{ texte, mode, selection? }` (`"liens"` ou `"boites"` ; `selection` : liste d'`id`, absente ou vide = tout) → `{ texte, liens, boites }` : le whiteboard routé (REQ-242), ou
/// ses boîtes réorganisées puis ses liens routés (REQ-243), écrit comme Yaide l'écrit.
async fn whiteboard_disposition(corps: Bytes) -> Response {
    let Some(v) = corps_json(&corps) else {
        return corps_invalide();
    };
    let (Some(texte), Some(mode @ ("liens" | "boites"))) =
        (v["texte"].as_str(), v["mode"].as_str())
    else {
        return json_rep(
            StatusCode::BAD_REQUEST,
            serde_json::json!({ "erreur": "Donnez le texte du whiteboard et le mode « liens » ou « boites »." }),
        );
    };
    let selection: Option<std::collections::HashSet<String>> = match &v["selection"] {
        serde_json::Value::Null => None,
        serde_json::Value::Array(l) => l
            .iter()
            .map(|e| e.as_str().map(str::to_string))
            .collect::<Option<_>>(),
        _ => None,
    };
    if !v["selection"].is_null() && selection.is_none() {
        return json_rep(
            StatusCode::BAD_REQUEST,
            serde_json::json!({ "erreur": "La sélection doit être une liste de chaînes." }),
        );
    }
    let texte = texte.to_string();
    let boites = mode == "boites";
    let r = tokio::task::spawn_blocking(move || {
        let sel = selection.as_ref();
        if boites {
            crate::agent::jdiag_couches::reorganiser_texte_selection(&texte, sel)
        } else {
            crate::agent::jdiag_routage::router_texte_selection(&texte, sel).map(|(t, l)| (t, 0, l))
        }
    })
    .await
    .unwrap_or_else(|e| Err(e.to_string()));
    match r {
        Ok((texte, boites, liens)) => json_rep(
            StatusCode::OK,
            serde_json::json!({ "texte": texte, "liens": liens, "boites": boites }),
        ),
        Err(erreur) => json_rep(
            StatusCode::BAD_REQUEST,
            serde_json::json!({ "erreur": erreur }),
        ),
    }
}

/// Nom exact d'une collection, ou la réponse 400 ou 404 à rendre.
#[allow(clippy::result_large_err)]
fn collection_existante(base: &connaissance::Base, nom: &str) -> Result<String, Response> {
    connaissance::valider_nom(nom).map_err(|m| refus_base(StatusCode::BAD_REQUEST, "nom", m))?;
    base.trouver(nom)
        .map_err(|m| refus_base(StatusCode::INTERNAL_SERVER_ERROR, "lecture", m))?
        .ok_or_else(|| {
            refus_base(
                StatusCode::NOT_FOUND,
                "inconnue",
                "Cette collection n'existe pas.",
            )
        })
}

async fn connaissance_fichiers(
    State(etat): State<Partage>,
    CheminUrl(nom): CheminUrl<String>,
) -> Response {
    let base = connaissance::Base::new(&etat.projet_dir);
    let exact = match collection_existante(&base, &nom) {
        Ok(n) => n,
        Err(r) => return r,
    };
    match base.fichiers_et_decoupage(&exact) {
        Ok((f, decoupage)) => json_rep(
            StatusCode::OK,
            serde_json::json!({ "nom": exact, "fichiers": f, "decoupage": decoupage, "recherche": base.lire_recherche(&exact) }),
        ),
        Err(m) => refus_base(StatusCode::INTERNAL_SERVER_ERROR, "lecture", m),
    }
}

/// `{ passages, score_minimal }` ; n'écrit que `recherche.json`, sans verrou : marche pendant un ajout.
async fn connaissance_recherche(
    State(etat): State<Partage>,
    CheminUrl(nom): CheminUrl<String>,
    corps: Bytes,
) -> Response {
    let base = connaissance::Base::new(&etat.projet_dir);
    let exact = match collection_existante(&base, &nom) {
        Ok(n) => n,
        Err(r) => return r,
    };
    let refus = |champ: &str, message: &str| refus_base(StatusCode::BAD_REQUEST, champ, message);
    const MSG_PASSAGES: &str = "Entre 1 et 50 passages.";
    const MSG_SCORE: &str = "Un nombre de 0 à 1, deux décimales au plus, ou vide.";
    let Some(v) = corps_json(&corps).filter(|v| v.is_object()) else {
        return refus("passages", MSG_PASSAGES);
    };
    let Some(passages) = v["passages"].as_u64().and_then(|n| u32::try_from(n).ok()) else {
        return refus("passages", MSG_PASSAGES);
    };
    let score_minimal = match &v["score_minimal"] {
        serde_json::Value::Null => None,
        x => match x.as_f64() {
            Some(f) => Some(f),
            None => return refus("score_minimal", MSG_SCORE),
        },
    };
    let r = connaissance::Recherche {
        passages,
        score_minimal,
    };
    if let Err((champ, message)) = r.valider() {
        return refus(champ, message);
    }
    match base.ecrire_recherche(&exact, &r) {
        Ok(()) => json_rep(StatusCode::OK, serde_json::json!({ "recherche": r })),
        Err(m) => refus_base(StatusCode::INTERNAL_SERVER_ERROR, "ecriture", m),
    }
}

async fn connaissance_supprimer(
    State(etat): State<Partage>,
    CheminUrl(nom): CheminUrl<String>,
) -> Response {
    let base = connaissance::Base::new(&etat.projet_dir);
    if let Err(m) = connaissance::valider_nom(&nom) {
        return refus_base(StatusCode::BAD_REQUEST, "nom", m);
    }
    // Avant de chercher la collection : un premier ajout ne l'a peut-être pas encore écrite.
    if etat.ajouts.en_cours_pour(&nom) {
        return refus_base(
            StatusCode::CONFLICT,
            "encours",
            format!("L'ajout à {nom} est en cours. Attendez sa fin pour supprimer la collection."),
        );
    }
    let exact = match collection_existante(&base, &nom) {
        Ok(n) => n,
        Err(r) => return r,
    };
    match base.supprimer(&exact) {
        Ok(()) => vue_connaissance(&etat),
        Err(m) => refus_base(StatusCode::INTERNAL_SERVER_ERROR, "ecriture", m),
    }
}

/// Le découpage du corps (absent : le défaut), validé ; sinon (champ, message) du refus.
fn lire_decoupage(v: &serde_json::Value) -> Result<Decoupage, (&'static str, &'static str)> {
    let mut d = Decoupage::default();
    if v.is_null() {
        return Ok(d);
    }
    let Some(o) = v.as_object() else {
        return Err(("strategie", "Découpage illisible."));
    };
    if let Some(s) = o.get("strategie") {
        d.strategie =
            serde_json::from_value(s.clone()).map_err(|_| ("strategie", "Découpage illisible."))?;
    }
    for (cle, champ) in [("taille", 0), ("recouvrement", 1)] {
        let Some(x) = o.get(cle) else { continue };
        let n = x.as_u64().and_then(|n| usize::try_from(n).ok());
        // Un entier illisible vaut une valeur hors bornes, avec le message de `valider`.
        let n = n.unwrap_or(usize::MAX);
        if champ == 0 {
            d.taille = n;
        } else {
            d.recouvrement = n;
        }
    }
    d.valider().map_err(|r| (r.champ, r.message))?;
    Ok(d)
}

/// `{ collection, chemins }` ; répond 202 et ajoute en tâche de fond, sans lien avec la requête.
async fn connaissance_ajouter(State(etat): State<Partage>, corps: Bytes) -> Response {
    let Some(v) = corps_json(&corps) else {
        return corps_invalide();
    };
    let chemins: Option<Vec<String>> = v["chemins"]
        .as_array()
        .and_then(|a| a.iter().map(|c| c.as_str().map(str::to_string)).collect())
        .filter(|c: &Vec<String>| !c.is_empty());
    let (Some(nom), Some(chemins)) = (v["collection"].as_str(), chemins) else {
        return corps_invalide();
    };
    if let Err(m) = connaissance::valider_nom(nom) {
        return refus_base(StatusCode::BAD_REQUEST, "nom", m);
    }
    let (config, provider, adresse, cle) = match acces_base(&etat) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let base = connaissance::Base::new(&etat.projet_dir);
    let existante = match base.trouver(nom) {
        Ok(c) => c,
        Err(m) => return refus_base(StatusCode::INTERNAL_SERVER_ERROR, "lecture", m),
    };
    // Le découpage ne sert qu'à créer la collection ; pour une existante, il est ignoré.
    let decoupage = if existante.is_some() {
        Decoupage::default()
    } else {
        match lire_decoupage(&v["decoupage"]) {
            Ok(d) => d,
            Err((champ, message)) => return refus_base(StatusCode::BAD_REQUEST, champ, message),
        }
    };
    let collection = existante.unwrap_or_else(|| nom.to_string());
    let projet = etat.projet_dir.clone();
    let cibles =
        match tokio::task::spawn_blocking(move || connaissance::parcourir(&projet, &chemins)).await
        {
            Ok(Ok(c)) => c,
            Ok(Err(e)) => return erreur_fichier(e),
            Err(e) => {
                return refus_base(StatusCode::INTERNAL_SERVER_ERROR, "erreur", e.to_string())
            }
        };
    let total = connaissance::total(&cibles);
    let Some(numero) = etat
        .ajouts
        .demarrer(connaissance::Genre::Ajout, &collection, total)
    else {
        return refus_base(
            StatusCode::CONFLICT,
            "encours",
            "Un ajout est déjà en cours. Attendez sa fin, puis réessayez.",
        );
    };
    let demande = connaissance::Demande {
        projet: etat.projet_dir.clone(),
        collection: collection.clone(),
        cibles,
        provider,
        adresse,
        cle,
        modele: config.modele,
        decoupage,
    };
    let suivi = etat.ajouts.clone();
    let verrou = etat.verrou_base.clone();
    tokio::spawn(async move {
        let travail = {
            let suivi = suivi.clone();
            let verrou = verrou.clone();
            tokio::spawn(
                async move { connaissance::executer(&suivi, &verrou, numero, demande).await },
            )
        };
        if travail.await.is_err() {
            suivi.interrompre(numero);
        }
    });
    json_rep(
        StatusCode::ACCEPTED,
        serde_json::json!({ "numero": numero, "collection": collection, "total": total }),
    )
}

/// `{ chemins }` ; répond 202 et remet à jour en tâche de fond les fichiers de la base visés.
async fn connaissance_mises_a_jour(State(etat): State<Partage>, corps: Bytes) -> Response {
    let Some(v) = corps_json(&corps) else {
        return corps_invalide();
    };
    let chemins: Option<Vec<String>> = v["chemins"]
        .as_array()
        .and_then(|a| a.iter().map(|c| c.as_str().map(str::to_string)).collect())
        .filter(|c: &Vec<String>| !c.is_empty());
    let Some(chemins) = chemins else {
        return corps_invalide();
    };
    let (config, provider, adresse, cle) = match acces_base(&etat) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let base = connaissance::Base::new(&etat.projet_dir);
    let visees = {
        let base = base.clone();
        tokio::task::spawn_blocking(move || base.visees(&chemins)).await
    };
    let visees = match visees {
        Ok(Ok(v)) => v,
        Ok(Err(m)) => return refus_base(StatusCode::CONFLICT, "illisible", m),
        Err(e) => return refus_base(StatusCode::INTERNAL_SERVER_ERROR, "erreur", e.to_string()),
    };
    if visees.is_empty() {
        return refus_base(
            StatusCode::BAD_REQUEST,
            "aucun_fichier",
            "Aucun fichier de la base dans ces chemins.",
        );
    }
    let total = visees.len();
    let Some(numero) = etat
        .ajouts
        .demarrer(connaissance::Genre::MiseAJour, "", total)
    else {
        return refus_base(
            StatusCode::CONFLICT,
            "encours",
            "Un ajout est déjà en cours. Attendez sa fin, puis réessayez.",
        );
    };
    let acces: connaissance::AccesBase = Ok((provider, adresse, cle, config.modele));
    let (suivi, verrou, echecs) = (
        etat.ajouts.clone(),
        etat.verrou_base.clone(),
        etat.echecs_base.clone(),
    );
    tokio::spawn(async move {
        let travail = {
            let (suivi, verrou, echecs) = (suivi.clone(), verrou.clone(), echecs.clone());
            tokio::spawn(async move {
                connaissance::executer_mise_a_jour(
                    &suivi, &verrou, &echecs, numero, &base, &acces, &visees,
                )
                .await
            })
        };
        if travail.await.is_err() {
            suivi.interrompre(numero);
        }
    });
    json_rep(
        StatusCode::ACCEPTED,
        serde_json::json!({ "numero": numero, "total": total }),
    )
}

/// `{ question, collection? }`.
async fn connaissance_chercher(State(etat): State<Partage>, corps: Bytes) -> Response {
    let Some(v) = corps_json(&corps) else {
        return corps_invalide();
    };
    let Some(question) = v["question"].as_str().filter(|q| !q.trim().is_empty()) else {
        return corps_invalide();
    };
    let (config, provider, adresse, cle) = match acces_base(&etat) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let base = connaissance::Base::new(&etat.projet_dir);
    let collection = match v["collection"].as_str() {
        Some(n) => match collection_existante(&base, n) {
            Ok(n) => vec![n],
            Err(r) => return r,
        },
        None => Vec::new(),
    };
    let client = crate::agent::provider::client();
    let acces = connaissance::Acces {
        client: &client,
        provider,
        adresse: &adresse,
        cle: cle.as_deref(),
        modele: &config.modele,
    };
    match base.chercher(&acces, question, &collection).await {
        Ok(passages) => json_rep(StatusCode::OK, serde_json::json!({ "passages": passages })),
        Err(e) => json_rep(
            StatusCode::BAD_GATEWAY,
            serde_json::json!({ "cause": "provider", "message": e.cause, "detail": e.detail }),
        ),
    }
}

/// Réponse d'une opération sur un workflow.
fn workflow_rep(r: Result<serde_json::Value, crate::workflows::Erreur>) -> Response {
    use crate::workflows::Erreur;
    match r {
        Ok(v) => json_rep(StatusCode::OK, v),
        Err(Erreur::Inconnu) => StatusCode::NOT_FOUND.into_response(),
        Err(Erreur::Publie) => texte(
            StatusCode::CONFLICT,
            "Ce workflow est publié. Dépubliez-le, puis réessayez.",
        ),
        Err(Erreur::Refus(m)) => {
            json_rep(StatusCode::BAD_REQUEST, serde_json::json!({ "message": m }))
        }
        Err(Erreur::Messages(m)) => json_rep(
            StatusCode::UNPROCESSABLE_ENTITY,
            serde_json::json!({ "messages": m }),
        ),
        Err(Erreur::Systeme(m)) => json_rep(
            StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({ "erreur": m }),
        ),
        Err(Erreur::Droits) => erreur_fichier(fichiers::Erreur::Droits),
        Err(Erreur::Change) => json_rep(
            StatusCode::PRECONDITION_FAILED,
            serde_json::json!({ "messages": [
                "Son fichier a changé depuis son affichage. Relisez-le, puis publiez-le."
            ] }),
        ),
    }
}

async fn workflows_liste(State(etat): State<Partage>) -> Response {
    let mut v = etat.workflows.lister();
    {
        let e = etat.executions.lock().unwrap_or_else(|e| e.into_inner());
        for w in v["workflows"].as_array_mut().into_iter().flatten() {
            let noeud = w["fichier"].as_str().and_then(|f| e.noeud_en_cours(f));
            w["enCours"] = serde_json::json!(noeud);
        }
    }
    json_rep(StatusCode::OK, v)
}

/// Le workflow publié ou non, et le nœud qui tourne (REQ-197).
async fn workflows_execution(
    State(etat): State<Partage>,
    axum::extract::Path(fichier): axum::extract::Path<String>,
) -> Response {
    let r = etat.workflows.lire(&fichier).map(|w| {
        let noeud = etat
            .executions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .noeud_en_cours(&fichier);
        serde_json::json!({ "publie": w["publie"], "aPublier": w["aPublier"], "enCours": noeud })
    });
    workflow_rep(r)
}

/// Arrête l'exécution en cours du workflow (REQ-198).
async fn workflows_arreter(
    State(etat): State<Partage>,
    axum::extract::Path(fichier): axum::extract::Path<String>,
) -> Response {
    let w = match etat.workflows.lire(&fichier) {
        Ok(w) => w,
        Err(e) => return workflow_rep(Err(e)),
    };
    let arrete = etat
        .executions
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .arreter(&fichier);
    if arrete {
        json_rep(StatusCode::OK, serde_json::json!({}))
    } else {
        texte(
            StatusCode::CONFLICT,
            format!(
                "{} n'a pas d'exécution en cours.",
                w["nom"].as_str().unwrap_or("")
            ),
        )
    }
}

async fn workflows_lire(
    State(etat): State<Partage>,
    axum::extract::Path(fichier): axum::extract::Path<String>,
) -> Response {
    workflow_rep(etat.workflows.lire(&fichier))
}

async fn workflows_creer(State(etat): State<Partage>, corps: Bytes) -> Response {
    let Some(v) = corps_json(&corps) else {
        return corps_invalide();
    };
    workflow_rep(etat.workflows.creer(v["nom"].as_str().unwrap_or("")))
}

async fn workflows_enregistrer(
    State(etat): State<Partage>,
    axum::extract::Path(fichier): axum::extract::Path<String>,
    corps: Bytes,
) -> Response {
    let Some(v) = corps_json(&corps) else {
        return corps_invalide();
    };
    workflow_rep(etat.workflows.enregistrer(&fichier, &v))
}

async fn workflows_publier(
    State(etat): State<Partage>,
    axum::extract::Path(fichier): axum::extract::Path<String>,
    corps: Bytes,
) -> Response {
    let v = corps_json(&corps).unwrap_or_default();
    workflow_rep(etat.workflows.publier(&fichier, v["empreinte"].as_str()))
}

async fn workflows_supprimer(
    State(etat): State<Partage>,
    axum::extract::Path(fichier): axum::extract::Path<String>,
) -> Response {
    workflow_rep(etat.workflows.supprimer(&fichier))
}

async fn workflows_depublier(
    State(etat): State<Partage>,
    axum::extract::Path(fichier): axum::extract::Path<String>,
) -> Response {
    workflow_rep(etat.workflows.depublier(&fichier))
}

async fn agents_liste(State(etat): State<Partage>) -> Response {
    let lue = etat.agents.lister();
    let mut liste = serde_json::to_value(&lue).unwrap_or_default();
    // `attente` : déclencheurs sans accord valable (REQ-288) ; ni `agent.json` ni `list_agents`.
    for (v, a) in liste["agents"]
        .as_array_mut()
        .into_iter()
        .flatten()
        .zip(&lue.agents)
    {
        if etat.agents.en_attente(a) {
            v["attente"] = serde_json::json!(true);
        }
    }
    json_rep(StatusCode::OK, liste)
}

/// Skills des agents demandés (`?agents=a,b`), dans l'ordre demandé (REQ-258).
async fn agents_skills(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let mut liste = Vec::new();
    for d in q.get("agents").map_or("", String::as_str).split(',') {
        if d.is_empty() {
            continue;
        }
        let Some(a) = etat.agents.lire(d) else {
            return texte(StatusCode::BAD_REQUEST, "Agent inconnu.");
        };
        for (skill, _, description) in etat.agent.skills_de(&a.dossier) {
            liste.push(serde_json::json!({
                "agent": a.dossier, "nom": a.nom, "skill": skill, "description": description
            }));
        }
    }
    json_rep(StatusCode::OK, serde_json::Value::Array(liste))
}

async fn agents_supprimer(
    State(etat): State<Partage>,
    axum::extract::Path(dossier): axum::extract::Path<String>,
) -> Response {
    let agents = etat.agents.clone();
    let r = tokio::task::spawn_blocking(move || agents.supprimer(&dossier))
        .await
        .unwrap_or_else(|e| Err(fichiers::Erreur::Autre(e.to_string())));
    match r {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => erreur_fichier(e),
    }
}

async fn agents_templates() -> Response {
    let liste: Vec<_> = crate::agent::templates::TEMPLATES
        .iter()
        .map(|t| {
            serde_json::json!({
                "id": t.id, "nom": t.nom, "categorie": t.categorie,
                "description": t.description, "avatar": t.avatar, "couleur": t.couleur,
            })
        })
        .collect();
    json_rep(StatusCode::OK, serde_json::Value::Array(liste))
}

async fn agents_enregistrer(State(etat): State<Partage>, corps: Bytes) -> Response {
    let Some(v) = corps_json(&corps) else {
        return corps_invalide();
    };
    match etat.agents.enregistrer(&v, true) {
        Ok(a) => json_rep(StatusCode::OK, serde_json::to_value(a).unwrap_or_default()),
        Err(Erreur::Inconnu) => StatusCode::NOT_FOUND.into_response(),
        Err(Erreur::Champs(c)) => {
            let erreurs: Vec<_> = c
                .iter()
                .map(|c| serde_json::json!({ "champ": c }))
                .collect();
            json_rep(
                StatusCode::BAD_REQUEST,
                serde_json::json!({ "erreurs": erreurs }),
            )
        }
        Err(Erreur::Declencheurs(champs, rangs)) => {
            let mut erreurs: Vec<_> = champs
                .iter()
                .map(|c| serde_json::json!({ "champ": c }))
                .collect();
            erreurs.extend(
                rangs.iter().map(
                    |(rang, champ)| serde_json::json!({ "champ": champ, "declencheur": rang }),
                ),
            );
            json_rep(
                StatusCode::BAD_REQUEST,
                serde_json::json!({ "erreurs": erreurs }),
            )
        }
        Err(Erreur::Systeme(m)) => json_rep(
            StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({ "erreur": m }),
        ),
        Err(Erreur::Droits) => erreur_fichier(fichiers::Erreur::Droits),
    }
}

/// `{ conversation?, profil?, agents?, texte }` : lance un tour, ou refuse (409) sans rien écrire.
/// `agents` (dossiers) ne compte qu'à la création d'une conversation ; un dossier inconnu : 400.
async fn agent_message(State(etat): State<Partage>, corps: Bytes) -> Response {
    let Some(v) = corps_json(&corps) else {
        return corps_invalide();
    };
    let Some(message) = v["texte"].as_str() else {
        return corps_invalide();
    };
    let profil = v["profil"].as_str().unwrap_or("");
    if message.trim().is_empty() {
        return texte(StatusCode::BAD_REQUEST, "Message vide.");
    }
    let conversation = v["conversation"].as_str();
    let mut agents = Vec::new();
    if conversation.is_none() {
        for d in v["agents"].as_array().into_iter().flatten() {
            match d.as_str().and_then(|d| etat.agents.lire(d)) {
                Some(a) => agents.push(a),
                None => return texte(StatusCode::BAD_REQUEST, "Agent inconnu."),
            }
        }
    }
    match etat
        .agent
        .envoyer_avec(conversation, profil, &agents, message)
    {
        Ok(id) => json_rep(StatusCode::OK, serde_json::json!({ "conversation": id })),
        Err(ErreurEnvoi::Refus(r)) => json_rep(
            StatusCode::CONFLICT,
            serde_json::json!({ "refus": r.motif, "provider": r.provider }),
        ),
        Err(ErreurEnvoi::Inconnue) => StatusCode::NOT_FOUND.into_response(),
        Err(ErreurEnvoi::Systeme(m)) => json_rep(
            StatusCode::INTERNAL_SERVER_ERROR,
            serde_json::json!({ "erreur": m }),
        ),
    }
}

async fn agent_conversations(State(etat): State<Partage>) -> Response {
    json_rep(StatusCode::OK, etat.agent.liste())
}

async fn agent_conversation(
    State(etat): State<Partage>,
    CheminUrl(id): CheminUrl<String>,
    Query(q): Requete,
) -> Response {
    let depuis = param(&q, "depuis").parse().unwrap_or(0);
    match etat.agent.lire(&id, depuis) {
        Some(v) => json_rep(StatusCode::OK, v),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn agent_declenchements(State(etat): State<Partage>, Query(q): Requete) -> Response {
    let depuis = q.get("depuis").and_then(|d| d.parse().ok());
    json_rep(StatusCode::OK, etat.agent.lire_journal(depuis))
}

async fn agent_arreter(State(etat): State<Partage>, CheminUrl(id): CheminUrl<String>) -> Response {
    if etat.agent.arreter(&id) {
        json_rep(StatusCode::OK, serde_json::json!({}))
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}

/// REQ-291 : réponse à une demande d'autorisation, `{ "demande": …, "autoriser": true | false }`.
async fn agent_autorisation(
    State(etat): State<Partage>,
    CheminUrl(id): CheminUrl<String>,
    corps: Bytes,
) -> Response {
    let Some(v) = corps_json(&corps) else {
        return corps_invalide();
    };
    let (Some(demande), Some(autoriser)) = (v["demande"].as_str(), v["autoriser"].as_bool()) else {
        return corps_invalide();
    };
    if etat.agent.repondre_autorisation(&id, demande, autoriser) {
        StatusCode::NO_CONTENT.into_response()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}

pub async fn servir(
    listener: TcpListener,
    mcp: Option<TcpListener>,
    jeton_mcp: &str,
    cert: &Path,
    cle: &Path,
    config: &Path,
    projet: &Path,
) -> Result<(), String> {
    rustls::crypto::ring::default_provider()
        .install_default()
        .map_err(|_| "fournisseur TLS déjà installé".to_string())?;
    let tls = axum_server::tls_rustls::RustlsConfig::from_pem_file(cert, cle)
        .await
        .map_err(|e| format!("certificat illisible : {e}"))?;
    let journal: Arc<Journal> = Arc::default();
    let reglages = Arc::new(Reglages::new(config.to_path_buf(), config.to_path_buf()));
    let agents = Arc::new(Agents::new(projet.join(".yaide"), reglages.clone()));
    let lsp = Arc::new(crate::lsp::processus::Gestionnaire::new(
        journal.clone(),
        config.to_path_buf(),
    ));
    let agent = Arc::new(
        Gestionnaire::new(
            projet.to_path_buf(),
            reglages.clone(),
            agents.clone(),
            Limites::default(),
        )
        .avec_journal(journal.clone())
        .avec_lsp(lsp.clone()),
    );
    let agent_arret = agent.clone();
    let port = listener
        .local_addr()
        .map_err(|e| format!("port d'écoute illisible : {e}"))?
        .port();
    let port_mcp = mcp
        .as_ref()
        .and_then(|l| l.local_addr().ok())
        .map(|a| a.port());
    let adresse_mcp = port_mcp.map(crate::agent::serveur_mcp::adresse);
    // Claude lit son branchement dans un fichier (droits 600), écrit une fois ici ; opencode
    // reçoit le sien en variable d'environnement. Chemins absolus : `claude` se lance dans le projet.
    let fichier_claude = match (&adresse_mcp, port_mcp) {
        (Some(adresse), Some(m)) => {
            let chemin = std::path::absolute(config.join(format!("mcp-claude-{m}.json")))
                .map_err(|e| format!("chemin du fichier de Claude illisible : {e}"))?;
            crate::config::ecrire_atomique(
                &chemin,
                crate::agent::serveur_mcp::configuration_claude(adresse, jeton_mcp).as_bytes(),
            )?;
            Some(chemin.display().to_string())
        }
        _ => None,
    };
    let config_opencode = adresse_mcp
        .as_deref()
        .map(|a| crate::agent::serveur_mcp::configuration_opencode(a, jeton_mcp));
    let etat: Partage = Arc::new(Etat {
        config: config.to_path_buf(),
        projet: projet.display().to_string(),
        port,
        limiteur: Default::default(),
        projet_dir: projet.to_path_buf(),
        instance: identifiant_instance(),
        shells: Arc::new(shells::Registre::avec_mcp(fichier_claude.clone())),
        agents,
        workflows: crate::workflows::Workflows::new(projet.join(".yaide"), config.to_path_buf()),
        executions: Arc::new(std::sync::Mutex::new(
            crate::workflows::execution::Etat::avec_mcp(fichier_claude),
        )),
        opencode: opencode::Opencode::new(journal.clone()).avec_mcp(config_opencode),
        lsp,
        client_opencode: reqwest::Client::builder()
            .no_proxy()
            .connect_timeout(std::time::Duration::from_secs(5))
            .build()
            .map_err(|e| e.to_string())?,
        reglages,
        agent,
        mcp: mcp
            .as_ref()
            .and_then(|l| l.local_addr().ok())
            .map(|a| a.port()),
        version: version::Version::new(),
        jeton_apercu: crate::apercu::nouveau_jeton(),
        ajouts: Default::default(),
        verrou_base: Default::default(),
        echecs_base: Default::default(),
        arret_demande: Default::default(),
        journal,
        liste_windows: Default::default(),
        mesures_processus: Default::default(),
    });
    etat.agent.brancher_workflows(etat.executions.clone());
    etat.journal.ecrire(
        Severite::Information,
        &format!(
            "Yaide v{} démarré sur https://localhost:{port}.",
            version::version()
        ),
    );
    let serveur_mcp = match mcp {
        Some(l) => {
            let routeur = crate::agent::serveur_mcp::routeur(
                etat.agent.clone(),
                etat.mcp.unwrap_or_default(),
                jeton_mcp,
            );
            let l = tokio::net::TcpListener::from_std(l)
                .map_err(|e| format!("serveur MCP illisible : {e}"))?;
            Some(tokio::spawn(async move {
                let _ = axum::serve(l, routeur).await;
            }))
        }
        None => {
            etat.journal
                .ecrire(Severite::Erreur, &mcp_indisponible(port));
            None
        }
    };
    let verification = etat.clone();
    let verification = tokio::spawn(async move {
        let client = crate::agent::provider::client();
        let base = connaissance::Base::new(&verification.projet_dir);
        loop {
            let acces = acces_base_brut(&verification)
                .map(|(c, p, a, k)| (p, a, k, c.modele))
                .map_err(|m| connaissance::Erreur::from(m.2));
            base.verifier(
                &verification.ajouts,
                &verification.verrou_base,
                &verification.echecs_base,
                &client,
                &acces,
                &verification.journal,
            )
            .await;
            tokio::time::sleep(intervalle_verification()).await;
        }
    });
    let surveillance = etat.clone();
    let surveillance = tokio::spawn(async move {
        let mut graphiques = graphique::suivi::Suivi::default();
        loop {
            crate::agent::declencheurs::passer(
                &surveillance.projet_dir,
                &surveillance.agents,
                &surveillance.agent,
                &surveillance.shells,
            );
            graphiques.passer(&surveillance.projet_dir);
            crate::workflows::execution::passer(
                &surveillance.executions,
                &surveillance.projet_dir,
                surveillance.workflows.publies(),
                surveillance.workflows.sans_accord(),
                &surveillance.journal,
                &surveillance.agents,
                &surveillance.agent,
            );
            if trace_passes_depuis(std::env::var("YAIDE_TRACE_PASSES").ok().as_deref()) {
                println!("Passe de surveillance finie");
            }
            tokio::time::sleep(intervalle_verification()).await;
        }
    });
    let suivi = etat.clone();
    let veille = tokio::spawn(async move {
        let Ok(client) = version::client() else {
            return;
        };
        let url = version::url_releases();
        version::repeter(version::PERIODE, || async {
            if let Some(v) = version::lire_derniere(&client, &url).await {
                suivi.version.garder(v);
            }
        })
        .await;
    });
    let registre = etat.shells.clone();
    let etat_arret = etat.clone();
    let app = Router::new()
        .route("/", get(index))
        .route("/main.js", get(main_js))
        .route("/mermaid.js", get(mermaid_js))
        .route("/classeur.js", get(classeur_js))
        .route("/classeur.wasm", get(classeur_wasm))
        .route("/pdf.js", get(pdf_js))
        .route("/guide.js", get(guide_js))
        .route("/main.css", get(|| async { css(MAIN_CSS) }))
        .route("/tokens.css", get(|| async { css(TOKENS_CSS) }))
        .route("/composants.css", get(|| async { css(COMPOSANTS_CSS) }))
        .route(
            "/theme.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
                    THEME_JS,
                )
            }),
        )
        .route("/polices/{nom}", get(police))
        .route("/api/info", get(info))
        .route("/api/apercu", get(jeton_apercu))
        .route("/apercu/{jeton}/", get(servir_apercu_racine))
        .route("/apercu/{jeton}/{*chemin}", get(servir_apercu))
        .route("/api/version", get(version_etat))
        .route("/api/version/maj", post(version_maj))
        .route("/api/connexion", post(connexion))
        .route("/api/deconnexion", post(deconnexion))
        .route("/api/arret", post(arreter_yaide))
        .route("/api/session", get(session))
        .route("/api/shells", get(liste_shells).post(ouvrir_shell))
        .route("/api/claude", get(claude_disponible).post(ouvrir_claude))
        .route(
            "/api/environnements",
            get(environnements_liste).put(environnements_enregistrer),
        )
        .route(
            "/api/environnements/{nom}",
            delete(environnements_supprimer),
        )
        .route(
            "/api/environnements/{nom}/defaut",
            put(environnements_defaut),
        )
        .route(
            "/api/journal",
            get(journal_lire)
                .post(journal_ecrire)
                .delete(journal_purger),
        )
        .route(
            "/api/raccourcis",
            get(raccourcis_lire).put(raccourcis_ecrire),
        )
        .route("/api/processus", get(processus_lister))
        .route("/api/processus/{pid}/arreter", post(processus_arreter))
        .route("/api/serveur-mcp", get(serveur_mcp_adresse))
        .route("/api/exports/flux", get(exports_flux))
        .route(
            "/api/exports/{id}",
            post(exports_repondre).layer(DefaultBodyLimit::disable()),
        )
        .route("/api/cron", get(cron_prochaines))
        .route("/api/opencode", get(opencode_disponible))
        .route("/api/opencode/api/{*chemin}", any(relais_opencode))
        .route(
            "/api/opencode/env/{nom}/api/{*chemin}",
            any(relais_opencode_env),
        )
        .route("/api/shells/{id}", delete(fermer_shell))
        .route("/api/shells/{id}/ws", get(ws_shell))
        .route("/api/lsp/ws", get(ws_lsp))
        .route("/api/lsp/confiance", post(lsp_confiance))
        .route("/api/fichiers", get(liste_fichiers))
        .route(
            "/api/fichier",
            get(lire_fichier)
                .put(ecrire_fichier)
                .delete(supprimer_fichier)
                .layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/api/classeur",
            get(lire_classeur)
                .put(ecrire_classeur)
                .layer(DefaultBodyLimit::disable()),
        )
        .route("/api/graphique", get(graphique_lire).post(graphique_ecrire))
        .route("/api/graphique/rafraichir", post(graphique_rafraichir))
        .route("/api/fichiers/creer", post(creer_fichier))
        .route("/api/fichiers/renommer", post(renommer_fichier))
        .route("/api/fichiers/copier", post(copier_fichier))
        .route(
            "/api/fichiers/importer",
            post(importer_fichier).layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/api/fichiers/presse-papiers-windows",
            post(presse_papiers_windows).get(presse_papiers_windows_lire),
        )
        .route("/api/fichiers/versions", post(versions_fichiers))
        .route("/api/fichiers/empreintes", post(empreintes_fichiers))
        .route("/api/recherche", get(chercher))
        .route("/api/chemins", get(chemins))
        .route("/api/agent/reglages", get(agent_reglages))
        .route("/api/agent/confirmation", put(agent_confirmation))
        .route("/api/agent/providers/{id}", put(agent_provider))
        .route("/api/agent/providers/{id}/cle", delete(agent_supprimer_cle))
        .route("/api/agent/profils", put(agent_profil))
        .route("/api/agent/profils/{id}", delete(agent_supprimer_profil))
        .route(
            "/api/agent/agents",
            get(agents_liste).put(agents_enregistrer),
        )
        .route("/api/agent/skills", get(agents_skills))
        .route("/api/agents/templates", get(agents_templates))
        .route("/api/agents/{dossier}", delete(agents_supprimer))
        .route("/api/workflows", get(workflows_liste).post(workflows_creer))
        .route(
            "/api/workflows/{fichier}",
            get(workflows_lire)
                .put(workflows_enregistrer)
                .delete(workflows_supprimer),
        )
        .route(
            "/api/workflows/{fichier}/execution",
            get(workflows_execution),
        )
        .route("/api/workflows/{fichier}/arreter", post(workflows_arreter))
        .route("/api/workflows/{fichier}/publier", post(workflows_publier))
        .route(
            "/api/workflows/{fichier}/depublier",
            post(workflows_depublier),
        )
        .route("/api/agent/mcp", get(mcp_liste))
        .route("/api/agent/mcp/serveurs", put(mcp_enregistrer))
        .route("/api/agent/mcp/serveurs/{nom}", delete(mcp_supprimer))
        .route("/api/connaissance", get(connaissance_etat))
        .route(
            "/api/whiteboard/disposition",
            // Le texte d'un whiteboard à images dépasse la limite par défaut de 2 Mo (REQ-293).
            post(whiteboard_disposition).layer(DefaultBodyLimit::disable()),
        )
        .route("/api/connaissance/config", put(connaissance_config))
        .route(
            "/api/connaissance/collections/{nom}",
            get(connaissance_fichiers).delete(connaissance_supprimer),
        )
        .route(
            "/api/connaissance/collections/{nom}/recherche",
            put(connaissance_recherche),
        )
        .route("/api/connaissance/ajouts", post(connaissance_ajouter))
        .route(
            "/api/connaissance/mises-a-jour",
            post(connaissance_mises_a_jour),
        )
        .route("/api/connaissance/recherche", post(connaissance_chercher))
        .route("/api/agent/messages", post(agent_message))
        .route("/api/agent/conversations", get(agent_conversations))
        .route("/api/agent/declenchements", get(agent_declenchements))
        .route("/api/agent/conversations/{id}", get(agent_conversation))
        .route("/api/agent/conversations/{id}/arreter", post(agent_arreter))
        .route(
            "/api/agent/conversations/{id}/autorisation",
            post(agent_autorisation),
        )
        .route("/api/git/etat", get(git_etat))
        .route("/api/git/diff", get(git_diff))
        .route("/api/git/historique", get(git_historique))
        .route("/api/git/comparaison", get(git_comparaison))
        .route("/api/git/comparaison/fichier", get(git_comparaison_fichier))
        .route("/api/git/indexer", post(git_indexer))
        .route("/api/git/commit", post(git_commit))
        .route("/api/git/branche", post(git_branche))
        .route("/api/git/branche/supprimer", post(git_branche_supprimer))
        .route("/api/git/worktree/supprimer", post(git_worktree_supprimer))
        .route("/api/git/pull", post(git_pull))
        .route("/api/git/push", post(git_push))
        .layer(middleware::from_fn_with_state(etat.clone(), garde))
        .with_state(etat);
    let serveur = axum_server::from_tcp(listener)
        .acceptor(
            axum_server::tls_rustls::RustlsAcceptor::new(tls)
                .acceptor(axum_server::accept::NoDelayAcceptor::new()),
        )
        .serve(app.into_make_service());
    tokio::select! {
        r = serveur => r.map_err(|e| format!("le serveur s'est arrêté : {e}")),
        _ = async { tokio::select! { _ = arret() => {}, _ = etat_arret.arret_demande.notified() => {} } } => {
            veille.abort();
            if let Some(m) = serveur_mcp {
                m.abort();
            }
            verification.abort();
            surveillance.abort();
            etat_arret.opencode.arreter().await;
            etat_arret.lsp.arreter().await;
            agent_arret.arreter_mcp().await;
            registre.arreter().await;
            Ok(())
        }
    }
}

/// Vrai si SIGHUP est ignoré dès le lancement (`nohup yaide`).
fn sighup_ignore() -> bool {
    // SAFETY : sigaction ne fait ici que lire la disposition courante (nouvelle action nulle).
    unsafe {
        let mut ancien: libc::sigaction = std::mem::zeroed();
        libc::sigaction(libc::SIGHUP, std::ptr::null(), &mut ancien) == 0
            && ancien.sa_sigaction == libc::SIG_IGN
    }
}

/// Attend SIGTERM, SIGINT ou SIGHUP (sauf si SIGHUP est ignoré au lancement : il n'arrête alors rien).
async fn arret() {
    use tokio::signal::unix::{signal, SignalKind};
    // À lire avant d'enregistrer le signal : tokio remplacerait l'ignorance.
    let hup_ignore = sighup_ignore();
    let (Ok(mut term), Ok(mut int)) = (
        signal(SignalKind::terminate()),
        signal(SignalKind::interrupt()),
    ) else {
        return std::future::pending().await;
    };
    let hup = if hup_ignore {
        None
    } else {
        signal(SignalKind::hangup()).ok()
    };
    let hup = async {
        match hup {
            Some(mut h) => h.recv().await,
            None => std::future::pending().await,
        }
    };
    tokio::select! { _ = term.recv() => {}, _ = int.recv() => {}, _ = hup => {} }
}

/// Intervalle entre deux passes de vérification de la base : 3 s, sauf si
/// `YAIDE_INTERVALLE_BASE_MS` (variable de test) donne un nombre de millisecondes.
fn intervalle_verification() -> std::time::Duration {
    intervalle_depuis(std::env::var("YAIDE_INTERVALLE_BASE_MS").ok().as_deref())
}

fn intervalle_depuis(valeur: Option<&str>) -> std::time::Duration {
    match valeur.and_then(|v| v.trim().parse::<u64>().ok()) {
        Some(ms) if ms > 0 => std::time::Duration::from_millis(ms),
        _ => std::time::Duration::from_secs(3),
    }
}

/// `YAIDE_TRACE_PASSES=1` (variable de test) : la surveillance écrit une ligne à la fin de chaque passe.
fn trace_passes_depuis(valeur: Option<&str>) -> bool {
    valeur == Some("1")
}

#[cfg(test)]
mod tests_intervalle {
    use super::{intervalle_depuis, trace_passes_depuis};
    use std::time::Duration;

    #[test]
    fn intervalle_verification_3_s_par_defaut_ou_si_illisible_sinon_la_valeur() {
        assert_eq!(intervalle_depuis(None), Duration::from_secs(3));
        assert_eq!(intervalle_depuis(Some("abc")), Duration::from_secs(3));
        assert_eq!(intervalle_depuis(Some("")), Duration::from_secs(3));
        assert_eq!(intervalle_depuis(Some("200")), Duration::from_millis(200));
    }

    #[test]
    fn trace_des_passes_seulement_si_la_variable_vaut_1() {
        assert!(trace_passes_depuis(Some("1")));
        assert!(!trace_passes_depuis(None));
        assert!(!trace_passes_depuis(Some("")));
        assert!(!trace_passes_depuis(Some("oui")));
    }
}
