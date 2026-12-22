#![allow(non_snake_case)]
use serde_json::{json, Value};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

const EXE: &str = env!("CARGO_BIN_EXE_yaide");

struct Serveur {
    child: Child,
    port: u16,
    cookie: String,
    projet: PathBuf,
    racine: PathBuf,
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
    fn reglages(&self) -> Value {
        let r = self.appel("GET", "/api/agent/reglages", &Value::Null);
        assert_eq!(r.code, 200, "{}", r.corps);
        r.json()
    }
    fn yaide(&self) -> PathBuf {
        self.projet.join(".yaide")
    }
    fn cfg(&self) -> PathBuf {
        self.racine.join("cfg").join("yaide")
    }
}

/// Dossier de test avec mot de passe défini ; renvoie la racine.
fn preparer(nom: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("agent-{nom}-{}", std::process::id()));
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
    let projet = racine.join(projet);
    std::fs::create_dir_all(&projet).unwrap();
    let port = port_libre();
    let child = Command::new(EXE)
        .arg(&projet)
        .args(["--port", &port.to_string()])
        .env("XDG_CONFIG_HOME", racine.join("cfg"))
        .env("HOME", racine)
        .env("GIT_CEILING_DIRECTORIES", racine)
        .envs(env.iter().copied())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let mut s = Serveur {
        child,
        port,
        cookie: String::new(),
        projet,
        racine: racine.to_path_buf(),
    };
    let origine = format!("https://127.0.0.1:{port}");
    for _ in 0..1000 {
        if requete(port, "GET", "/api/info", "", &origine, b"").code == 200 {
            let r = requete(port, "POST", "/api/connexion", "", &origine, b"mdp");
            let ligne = r
                .entetes
                .lines()
                .find(|l| l.to_lowercase().starts_with("set-cookie:"))
                .expect("pas de Set-Cookie");
            s.cookie = ligne[11..].trim().split(';').next().unwrap().to_string();
            return s;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("le serveur ne répond pas");
}

fn lancer(nom: &str) -> Serveur {
    demarrer(&preparer(nom), "projet")
}

/// Arrête l'instance et en relance une sur le même projet.
fn redemarrer(s: Serveur) -> Serveur {
    let racine = s.racine.clone();
    let nom = s.projet.file_name().unwrap().to_owned();
    drop(s);
    demarrer(&racine, nom.to_str().unwrap())
}

fn profil(nom: &str) -> Value {
    json!({ "nom": nom, "provider": "openai", "modele": "gpt-x", "sortieMax": 2000,
            "temperature": 0.5, "effort": "moyen" })
}

#[test]
fn req051_ac1_lancer_et_lire_les_reglages_ne_cree_pas_yaide() {
    let s = lancer("ac1");
    let v = s.reglages();
    assert_eq!(v["profils"], json!([]));
    assert!(v["erreur"].is_null());
    assert!(!s.yaide().exists());
    assert!(!s.cfg().join("cle-secrets").exists());
    assert!(!s.cfg().join("config.json").exists());
    assert!(!s.cfg().join("secrets").exists());
}

#[test]
fn REQ081_AC1_AC2_reglages_communs_a_deux_projets() {
    let (adresse, recues) = faux_provider(vec![rep_texte("ok")]);
    let racine = preparer("ac2");
    let a = demarrer(&racine, "a");
    let b = demarrer(&racine, "b");
    let id = configurer(&a, "openai", &adresse);
    let enregistre = std::fs::read_to_string(a.cfg().join("config.json")).unwrap();
    assert!(enregistre.contains("openai"));
    assert!(a.cfg().join("secrets").exists());
    assert_eq!(a.reglages()["profils"][0]["nom"], "openai");
    assert_eq!(b.reglages()["profils"][0]["nom"], "openai");
    assert_eq!(b.reglages()["providers"][0]["cle"], true);
    let conv = message(&b, &id, "salut");
    attendre_fin(&b, &conv);
    assert_eq!(recues.lock().unwrap()[0]["auth"], "Bearer sk-x");
    assert!(!a.yaide().exists());
    assert!(!b.yaide().join("config.json").exists());
    assert!(!b.yaide().join("secrets").exists());
}

#[test]
fn req052_ac1_ac3_six_providers_sans_aucune_cle_dans_les_reponses() {
    let s = lancer("ac13");
    let v = s.reglages();
    let ids: Vec<&str> = v["providers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        ids,
        [
            "openai",
            "anthropic",
            "google",
            "openrouter",
            "litellm",
            "ollama"
        ]
    );
    assert_eq!(v["providers"][0]["nom"], "OpenAI");
    assert_eq!(v["providers"][0]["adresse"], "https://api.openai.com/v1");
    assert_eq!(v["providers"][0]["cleObligatoire"], true);
    assert_eq!(v["providers"][5]["cleObligatoire"], false);
    assert!(v["providers"]
        .as_array()
        .unwrap()
        .iter()
        .all(|p| p["cle"] == false));

    let secrete = "sk-ultra-secrete-123";
    let r = s.appel(
        "PUT",
        "/api/agent/providers/openai",
        &json!({ "adresse": "https://api.openai.com/v1", "cle": secrete }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    assert!(!r.corps.contains(secrete));
    assert_eq!(r.json()["providers"][0]["cle"], true);
    let g = s.appel("GET", "/api/agent/reglages", &Value::Null);
    assert!(!g.corps.contains(secrete));
    assert_eq!(g.json()["providers"][0]["cle"], true);

    let secrets = std::fs::read(s.cfg().join("secrets")).unwrap();
    assert!(!String::from_utf8_lossy(&secrets).contains(secrete));
    let config = std::fs::read_to_string(s.cfg().join("config.json")).unwrap();
    assert!(!config.contains(secrete));
    for f in [
        s.cfg().join("secrets"),
        s.cfg().join("config.json"),
        s.cfg().join("cle-secrets"),
    ] {
        assert_eq!(
            std::fs::metadata(f).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
}

#[test]
fn req052_ac5_adresse_refusee_rien_enregistre() {
    let s = lancer("ac5");
    let r = s.appel(
        "PUT",
        "/api/agent/providers/openai",
        &json!({ "adresse": "localhost:4000", "cle": "sk-x" }),
    );
    assert_eq!(r.code, 400);
    assert_eq!(r.json(), json!({ "champ": "adresse" }));
    assert!(!s.yaide().exists());
    assert!(!s.cfg().join("cle-secrets").exists());
    assert!(!s.cfg().join("config.json").exists());
    assert!(!s.cfg().join("secrets").exists());
    let v = s.reglages();
    assert_eq!(v["providers"][0]["adresse"], "https://api.openai.com/v1");
    assert_eq!(v["providers"][0]["cle"], false);
    let ok = s.appel(
        "PUT",
        "/api/agent/providers/litellm",
        &json!({ "adresse": "http://machine:4000" }),
    );
    assert_eq!(ok.code, 200);
    assert_eq!(
        s.reglages()["providers"][4]["adresse"],
        "http://machine:4000"
    );
}

#[test]
fn req052_ac4_ac6_supprimer_la_cle_et_redemarrer() {
    let s = lancer("ac46");
    s.appel(
        "PUT",
        "/api/agent/providers/anthropic",
        &json!({ "adresse": "http://proxy.test", "cle": "sk-ant-1" }),
    );
    let s = redemarrer(s);
    let v = s.reglages();
    assert_eq!(v["providers"][1]["adresse"], "http://proxy.test");
    assert_eq!(v["providers"][1]["cle"], true);
    let r = s.appel("DELETE", "/api/agent/providers/anthropic/cle", &Value::Null);
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(r.json()["providers"][1]["cle"], false);
    let s = redemarrer(s);
    let v = s.reglages();
    assert_eq!(v["providers"][1]["cle"], false);
    assert_eq!(v["providers"][1]["adresse"], "http://proxy.test");
}

#[test]
fn req053_ac1_profils_survivent_au_redemarrage() {
    let s = lancer("p1");
    assert_eq!(
        s.appel("PUT", "/api/agent/profils", &profil("rapide")).code,
        200
    );
    assert_eq!(
        s.appel("PUT", "/api/agent/profils", &profil("lent")).code,
        200
    );
    let refus = s.appel("PUT", "/api/agent/profils", &profil("RAPIDE"));
    assert_eq!(refus.code, 400);
    assert_eq!(refus.json(), json!({ "erreurs": [{ "champ": "nom" }] }));
    let s = redemarrer(s);
    let v = s.reglages();
    let p = &v["profils"];
    assert_eq!(p.as_array().unwrap().len(), 2);
    assert_eq!(p[0]["nom"], "rapide");
    assert_eq!(p[0]["defaut"], true);
    assert_eq!(p[0]["sortieMax"], 2000);
    assert_eq!(p[1]["defaut"], false);
    let id = p[0]["id"].as_str().unwrap();
    let r = s.appel("DELETE", &format!("/api/agent/profils/{id}"), &Value::Null);
    assert_eq!(r.code, 200);
    assert_eq!(r.json()["profils"][0]["nom"], "lent");
    assert_eq!(r.json()["profils"][0]["defaut"], true);
}

#[test]
fn req029_ac4_reglages_sans_requete_au_faux_provider() {
    let faux = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    faux.set_nonblocking(true).unwrap();
    let adresse = format!("http://{}", faux.local_addr().unwrap());
    let s = lancer("ac29");
    for id in ["openai", "anthropic"] {
        let r = s.appel(
            "PUT",
            &format!("/api/agent/providers/{id}"),
            &json!({ "adresse": adresse, "cle": "sk-x" }),
        );
        assert_eq!(r.code, 200);
    }
    s.appel("PUT", "/api/agent/profils", &profil("rapide"));
    s.reglages();
    s.reglages();
    std::thread::sleep(Duration::from_millis(300));
    assert!(
        faux.accept().is_err(),
        "le serveur a contacté le faux provider"
    );
}

type Recues = std::sync::Arc<std::sync::Mutex<Vec<Value>>>;

/// Faux provider sur un fil à lui : rend les réponses du scénario dans l'ordre,
/// chacune après son délai (ms). Chaque requête reçue est notée `{ chemin, corps }`.
fn faux_provider(scenario: Vec<(u16, Value, u64)>) -> (String, Recues) {
    use axum::body::Bytes;
    use axum::extract::State;
    use axum::http::{HeaderMap, StatusCode, Uri};
    use std::collections::VecDeque;
    use std::sync::{Arc, Mutex};
    #[derive(Clone)]
    struct Etat(Arc<Mutex<VecDeque<(u16, Value, u64)>>>, Recues);
    async fn rep(
        State(e): State<Etat>,
        uri: Uri,
        entetes: HeaderMap,
        corps: Bytes,
    ) -> (StatusCode, String) {
        e.1.lock().unwrap().push(json!({
            "chemin": uri.path(),
            "auth": entetes.get("authorization").and_then(|v| v.to_str().ok()),
            "corps": serde_json::from_slice::<Value>(&corps).unwrap_or(Value::Null),
        }));
        if uri.path().ends_with("/embeddings") {
            return vecteurs_de_test(&corps);
        }
        let suivante = e.0.lock().unwrap().pop_front();
        match suivante {
            Some((code, v, delai)) => {
                tokio::time::sleep(Duration::from_millis(delai)).await;
                (StatusCode::from_u16(code).unwrap(), v.to_string())
            }
            None => (StatusCode::INTERNAL_SERVER_ERROR, "plus de réponse".into()),
        }
    }
    let ecoute = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    ecoute.set_nonblocking(true).unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    let recues: Recues = Default::default();
    let etat = Etat(Arc::new(Mutex::new(scenario.into())), recues.clone());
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

/// Réponse de `/embeddings` : un texte `v<n>…` a le vecteur `[n, 1]`, les autres `[1, 0]` ;
/// un texte qui contient `boom` fait refuser la requête.
fn vecteurs_de_test(corps: &[u8]) -> (axum::http::StatusCode, String) {
    let v: Value = serde_json::from_slice(corps).unwrap_or(Value::Null);
    let textes = v["input"].as_array().cloned().unwrap_or_default();
    if textes
        .iter()
        .any(|t| t.as_str().unwrap_or("").contains("boom"))
    {
        return (
            axum::http::StatusCode::UNAUTHORIZED,
            "{\"error\":\"clé refusée\"}".into(),
        );
    }
    let data: Vec<Value> = textes
        .iter()
        .enumerate()
        .map(|(i, t)| {
            let n: String = t
                .as_str()
                .unwrap_or("")
                .strip_prefix('v')
                .unwrap_or("")
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            let e = match n.parse::<f32>() {
                Ok(n) => vec![n, 1.0],
                Err(_) => vec![1.0, 0.0],
            };
            json!({ "index": i, "embedding": e })
        })
        .collect();
    (
        axum::http::StatusCode::OK,
        json!({ "data": data }).to_string(),
    )
}

fn rep_texte(t: &str) -> (u16, Value, u64) {
    (
        200,
        json!({"choices": [{"message": {"content": t}}],
               "usage": {"prompt_tokens": 7, "completion_tokens": 1}}),
        0,
    )
}

fn rep_lire_openai(delai: u64) -> (u16, Value, u64) {
    (
        200,
        json!({"choices": [{"message": {"content": null, "tool_calls": [{
            "id": "c1", "type": "function",
            "function": {"name": "read", "arguments": "{\"path\":\"README.md\"}"}}]}}],
            "usage": {"prompt_tokens": 5, "completion_tokens": 1}}),
        delai,
    )
}

/// Enregistre le faux provider pour `provider` et un profil ; rend l'id du profil.
fn configurer(s: &Serveur, provider: &str, adresse: &str) -> String {
    let r = s.appel(
        "PUT",
        &format!("/api/agent/providers/{provider}"),
        &json!({ "adresse": adresse, "cle": "sk-x" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let p = json!({ "nom": provider, "provider": provider, "modele": "m" });
    let r = s.appel("PUT", "/api/agent/profils", &p);
    assert_eq!(r.code, 200, "{}", r.corps);
    r.json()["profils"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["provider"] == provider)
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string()
}

/// Règle « Demander avant une commande » par la route de REQ-291.
fn regler_confirmation(s: &Serveur, valeur: &str) {
    let r = s.appel(
        "PUT",
        "/api/agent/confirmation",
        &json!({ "valeur": valeur }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
}

fn message(s: &Serveur, profil: &str, texte: &str) -> String {
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "profil": profil, "texte": texte }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    r.json()["conversation"].as_str().unwrap().to_string()
}

fn attendre_fin(s: &Serveur, id: &str) -> Value {
    for _ in 0..200 {
        let r = s.appel(
            "GET",
            &format!("/api/agent/conversations/{id}"),
            &Value::Null,
        );
        assert_eq!(r.code, 200, "{}", r.corps);
        let v = r.json();
        if v["enCours"] == false {
            return v;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("le tour ne finit pas");
}

#[test]
fn REQ290_AC4_sans_accord_l_outil_lsp_d_un_agent_rend_l_erreur_exacte_au_provider() {
    let erreur = "Language servers are off: the user has not trusted this project in Yaide. Ask the user to open a code file in Yaide, or to reload the page, and to accept.";
    let (adresse, recues) = faux_provider(vec![
        (
            200,
            json!({"choices": [{"message": {"content": null, "tool_calls": [{
                "id": "c1", "type": "function",
                "function": {"name": "lsp_hover",
                    "arguments": "{\"path\":\"src/main.rs\",\"line\":1,\"column\":1}"}}]}}],
                "usage": {"prompt_tokens": 5, "completion_tokens": 1}}),
            0,
        ),
        rep_texte("fini"),
    ]);
    let s = lancer("290");
    std::fs::create_dir_all(s.projet.join("src")).unwrap();
    std::fs::write(s.projet.join("src/main.rs"), "fn main() {}\n").unwrap();
    let profil = configurer(&s, "openai", &adresse);
    let id = message(&s, &profil, "survole main");
    let v = attendre_fin(&s, &id);
    assert_eq!(v["entrees"][2]["resultat"], erreur, "{v}");
    assert_ne!(v["entrees"][2]["etat"], "reussi");
    let envoyees = recues.lock().unwrap();
    assert_eq!(envoyees.len(), 2);
    assert!(envoyees[1]["corps"].to_string().contains(erreur));
}

#[test]
fn REQ055_AC4_REQ051_AC2_un_tour_par_les_routes_avec_relecture_depuis() {
    let (adresse, recues) = faux_provider(vec![
        rep_lire_openai(0),
        rep_texte("fini"),
        (
            200,
            json!({"content": [{"type": "tool_use", "id": "t1", "name": "read",
                                "input": {"path": "README.md"}}],
                   "usage": {"input_tokens": 3, "output_tokens": 1}}),
            0,
        ),
        (
            200,
            json!({"content": [{"type": "text", "text": "fini aussi"}],
                   "usage": {"input_tokens": 4, "output_tokens": 1}}),
            0,
        ),
    ]);
    let s = lancer("tour");
    std::fs::write(s.projet.join("README.md"), "bonjour-readme").unwrap();
    let openai = configurer(&s, "openai", &adresse);
    let anthropic = configurer(&s, "anthropic", &adresse);

    let id = message(&s, &openai, "lis le README\nsuite");
    let v = attendre_fin(&s, &id);
    assert_eq!(v["titre"], "lis le README");
    assert_eq!(v["total"], 4);
    assert_eq!(v["entrees"][2]["etat"], "reussi");
    assert!(v["entrees"][2]["resultat"]
        .as_str()
        .unwrap()
        .contains("bonjour-readme"));
    assert_eq!(v["entrees"][3]["texte"], "fini");
    assert_eq!(v["tokens"], 8);
    // le fichier est dans le projet
    assert!(s
        .yaide()
        .join("conversations")
        .join(format!("{id}.json"))
        .exists());
    // lecture à partir de n
    let r = s.appel(
        "GET",
        &format!("/api/agent/conversations/{id}?depuis=3"),
        &Value::Null,
    );
    let v = r.json();
    assert_eq!(v["total"], 4);
    assert_eq!(v["entrees"].as_array().unwrap().len(), 1);
    assert_eq!(v["entrees"][0]["texte"], "fini");

    // format Anthropic
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "conversation": id, "profil": anthropic, "texte": "lis aussi" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(r.json()["conversation"], id.as_str());
    let v = attendre_fin(&s, &id);
    assert_eq!(v["profil"], anthropic.as_str());
    assert_eq!(v["entrees"][6]["etat"], "reussi");
    assert_eq!(v["entrees"][7]["texte"], "fini aussi");
    let r = recues.lock().unwrap();
    assert_eq!(r.len(), 4);
    assert_eq!(r[0]["chemin"], "/chat/completions");
    assert_eq!(r[2]["chemin"], "/v1/messages");
    assert!(r[3]["corps"].to_string().contains("bonjour-readme"));
    let historique = r[2]["corps"].to_string();
    assert!(historique.contains("lis le README") && historique.contains("fini"));
    assert!(historique.contains("bonjour-readme") && historique.contains("lis aussi"));
    drop(r);

    // conversation inconnue
    let r = s.appel("GET", "/api/agent/conversations/nexiste-pas", &Value::Null);
    assert_eq!(r.code, 404);
    let r = s.appel(
        "POST",
        "/api/agent/conversations/nexiste-pas/arreter",
        &Value::Null,
    );
    assert_eq!(r.code, 404);
}

#[test]
fn REQ055_AC8_le_tour_continue_sans_client() {
    let (adresse, recues) = faux_provider(vec![rep_lire_openai(600), rep_texte("terminé")]);
    let s = lancer("sansclient");
    std::fs::write(s.projet.join("README.md"), "x").unwrap();
    let profil = configurer(&s, "openai", &adresse);
    let id = message(&s, &profil, "go");
    // plus aucune requête du client pendant que le tour avance
    let fichier = s.yaide().join("conversations").join(format!("{id}.json"));
    let mut fini = false;
    for _ in 0..300 {
        if recues.lock().unwrap().len() == 2 {
            let disque: Option<Value> = std::fs::read(&fichier)
                .ok()
                .and_then(|o| serde_json::from_slice(&o).ok());
            if disque.is_some_and(|d| d["enCours"] == false) {
                fini = true;
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(fini, "le tour ne s'est pas terminé sans client");
    let r = s.appel(
        "GET",
        &format!("/api/agent/conversations/{id}"),
        &Value::Null,
    );
    let v = r.json();
    assert_eq!(v["enCours"], false, "{v}");
    assert_eq!(v["total"], 4);
    assert_eq!(v["entrees"][3]["texte"], "terminé");
}

#[test]
fn REQ056_AC6_liste_la_plus_recente_en_premier() {
    let (adresse, _) = faux_provider(vec![rep_texte("a"), rep_texte("b")]);
    let s = lancer("liste");
    let profil = configurer(&s, "openai", &adresse);
    let r = s.appel("GET", "/api/agent/conversations", &Value::Null);
    assert_eq!(r.json(), json!([]));
    let premiere = message(&s, &profil, "première");
    attendre_fin(&s, &premiere);
    std::thread::sleep(Duration::from_millis(20));
    let seconde = message(&s, &profil, "seconde");
    attendre_fin(&s, &seconde);
    let v = s
        .appel("GET", "/api/agent/conversations", &Value::Null)
        .json();
    let l = v.as_array().unwrap();
    assert_eq!(l.len(), 2);
    assert_eq!(l[0]["id"], seconde.as_str());
    assert_eq!(l[0]["titre"], "seconde");
    assert_eq!(l[1]["id"], premiere.as_str());
    assert!(l[0]["maj"].as_u64().unwrap() >= l[1]["maj"].as_u64().unwrap());
}

#[test]
fn REQ029_AC4_aucune_requete_au_faux_provider_avant_un_message() {
    let (adresse, recues) = faux_provider(vec![rep_texte("ok")]);
    let s = lancer("av29");
    let profil = configurer(&s, "openai", &adresse);
    s.reglages();
    s.appel("GET", "/api/agent/conversations", &Value::Null);
    // refus : sans clé, aucune requête non plus
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "profil": "inconnu", "texte": "x" }),
    );
    assert_eq!(r.code, 409);
    assert_eq!(r.json()["refus"], "sans-profil");
    std::thread::sleep(Duration::from_millis(300));
    assert!(recues.lock().unwrap().is_empty());
    assert!(!s.yaide().join("conversations").exists());
    let id = message(&s, &profil, "salut");
    attendre_fin(&s, &id);
    assert_eq!(recues.lock().unwrap().len(), 1);
}

#[test]
fn REQ064_AC8_lister_ne_cree_pas_yaide_et_deux_projets() {
    let racine = preparer("ag8");
    let a = demarrer(&racine, "a");
    let b = demarrer(&racine, "b");
    let r = a.appel("GET", "/api/agent/agents", &Value::Null);
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(r.json(), json!({ "agents": [], "erreurs": [] }));
    assert!(!a.yaide().exists());
    let r = a.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "nom": "Relecteur", "avatar": "", "couleur": "vert" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(r.json()["dossier"], "relecteur");
    let r = a.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "nom": "relecteur", "couleur": "vert" }),
    );
    assert_eq!(r.code, 400);
    assert_eq!(r.json(), json!({ "erreurs": [{ "champ": "nom" }] }));
    let l = a.appel("GET", "/api/agent/agents", &Value::Null).json();
    assert_eq!(l["agents"].as_array().unwrap().len(), 1);
    let l = b.appel("GET", "/api/agent/agents", &Value::Null).json();
    assert_eq!(l["agents"], json!([]));
    assert!(!b.yaide().exists());
}

#[test]
fn REQ065_AC1_agent_survit_au_redemarrage() {
    let s = lancer("ag1");
    let r = s.appel("PUT", "/api/agent/profils", &profil("rapide"));
    assert_eq!(r.code, 200, "{}", r.corps);
    let id = s.reglages()["profils"][0]["id"]
        .as_str()
        .unwrap()
        .to_string();
    s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "nom": "Relecteur", "couleur": "vert" }),
    );
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "dossier": "relecteur", "nom": "Testeur", "avatar": "QA",
                 "couleur": "orange", "profil": id }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let s = redemarrer(s);
    let l = s.appel("GET", "/api/agent/agents", &Value::Null).json();
    assert_eq!(
        l["agents"],
        json!([{ "dossier": "relecteur", "nom": "Testeur", "avatar": "QA",
                 "couleur": "orange", "profil": id }])
    );
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "dossier": "absent", "nom": "X", "couleur": "vert" }),
    );
    assert_eq!(r.code, 404);
}

#[test]
fn REQ067_AC12_AC13_tour_par_les_routes_sans_client_puis_relecture() {
    let (adresse, recues) = faux_provider(vec![
        rep_lire_openai(300),
        rep_texte("revu"),
        rep_texte("testé"),
    ]);
    let s = lancer("multi");
    std::fs::write(s.projet.join("README.md"), "x").unwrap();
    let p1 = configurer(&s, "openai", &adresse);
    for (nom, couleur) in [("Relecteur", "vert"), ("Testeur", "orange")] {
        let r = s.appel(
            "PUT",
            "/api/agent/agents",
            &json!({ "nom": nom, "couleur": couleur, "profil": p1 }),
        );
        assert_eq!(r.code, 200, "{}", r.corps);
    }
    // dossier inconnu : 400, rien d'écrit
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "agents": ["relecteur", "absent"], "texte": "go" }),
    );
    assert_eq!(r.code, 400, "{}", r.corps);
    assert!(!s.yaide().join("conversations").exists());

    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "agents": ["relecteur", "testeur"], "texte": "go" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let id = r.json()["conversation"].as_str().unwrap().to_string();
    let chemin = format!("/api/agent/conversations/{id}");
    let mut actif = Value::Null;
    for _ in 0..40 {
        actif = s.appel("GET", &chemin, &Value::Null).json()["actif"].clone();
        if !actif.is_null() {
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    assert_eq!(actif, "relecteur");
    let v = attendre_fin(&s, &id);
    let noms: Vec<&Value> = v["agents"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| &a["nom"])
        .collect();
    assert_eq!(noms, ["Relecteur", "Testeur"]);
    assert_eq!(v["agents"][0]["couleur"], "vert");
    assert!(v["agents"][0].get("instructions").is_none());
    assert_eq!(v["actif"], Value::Null);
    let e = v["entrees"].as_array().unwrap();
    assert_eq!(e.len(), 5, "{e:?}");
    assert_eq!(e[1]["auteur"], "relecteur");
    assert_eq!(e[2]["auteur"], "relecteur");
    assert_eq!(e[3]["auteur"], "relecteur");
    assert_eq!(e[3]["texte"], "revu");
    assert_eq!(e[4]["auteur"], "testeur");
    assert_eq!(e[4]["texte"], "testé");
    assert_eq!(recues.lock().unwrap().len(), 3);
    // un second message : les agents sont ceux de la conversation
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "conversation": id, "agents": ["testeur"], "texte": "encore" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let r = s.appel("GET", "/api/agent/conversations", &Value::Null);
    assert_eq!(r.json().as_array().unwrap().len(), 1);
}

/// Prépare une racine, puis `.yaide/` du projet `p` avec `config.json` et `secrets`
/// produits par une première instance (la clé de chiffrement reste chez l'utilisateur).
fn projet_avec_anciens_reglages(nom: &str, adresse: &str) -> (PathBuf, String) {
    let racine = preparer(nom);
    let s = demarrer(&racine, "p");
    let r = s.appel("PUT", "/api/agent/profils", &profil("ancien"));
    let id = r.json()["profils"][0]["id"].as_str().unwrap().to_string();
    s.appel(
        "PUT",
        "/api/agent/providers/openai",
        &json!({ "adresse": adresse, "cle": "sk-ancienne" }),
    );
    let cfg = s.cfg();
    drop(s);
    std::fs::create_dir_all(racine.join("p/.yaide")).unwrap();
    for n in ["config.json", "secrets"] {
        std::fs::rename(cfg.join(n), racine.join("p/.yaide").join(n)).unwrap();
    }
    (racine, id)
}

#[test]
fn REQ081_AC3_ne_reprend_pas_les_reglages_du_projet() {
    let (racine, id) = projet_avec_anciens_reglages("ac3", "https://api.openai.com/v1");
    let avant: Vec<Vec<u8>> = ["config.json", "secrets"]
        .iter()
        .map(|n| std::fs::read(racine.join("p/.yaide").join(n)).unwrap())
        .collect();
    let s = demarrer(&racine, "p");
    let v = s.reglages();
    assert_eq!(v["profils"], json!([]), "{id}");
    assert_eq!(v["providers"][0]["cle"], false);
    assert!(v["erreur"].is_null(), "{v}");
    for (n, octets) in ["config.json", "secrets"].iter().zip(&avant) {
        assert!(!s.cfg().join(n).exists(), "{n} copié chez l'utilisateur");
        assert_eq!(
            &std::fs::read(s.yaide().join(n)).unwrap(),
            octets,
            "{n} de l'ancien dossier modifié"
        );
    }
}

#[test]
fn REQ085_AC1_AC4_AC5_raisonnement_dans_le_journal_et_blocs_renvoyes_apres_redemarrage() {
    let pense = json!({"type": "thinking", "thinking": "Je lis README.md.", "signature": "sig-1"});
    let rouge = json!({"type": "redacted_thinking", "data": "xyz"});
    let (adresse, recues) = faux_provider(vec![
        (
            200,
            json!({"content": [pense, rouge,
                {"type": "tool_use", "id": "t1", "name": "read", "input": {"path": "README.md"}}],
                "usage": {"input_tokens": 3, "output_tokens": 1}}),
            0,
        ),
        (
            200,
            json!({"content": [{"type": "text", "text": "fini"}],
                   "usage": {"input_tokens": 4, "output_tokens": 1}}),
            0,
        ),
        (
            200,
            json!({"content": [{"type": "text", "text": "encore"}],
                   "usage": {"input_tokens": 4, "output_tokens": 1}}),
            0,
        ),
    ]);
    let s = lancer("raisonnement");
    std::fs::write(s.projet.join("README.md"), "bonjour").unwrap();
    let profil = configurer(&s, "anthropic", &adresse);
    let id = message(&s, &profil, "lis le README");
    let v = attendre_fin(&s, &id);
    let agent = v["entrees"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["type"] == "agent")
        .unwrap()
        .clone();
    assert_eq!(agent["raisonnement"], "Je lis README.md.");
    // la requête de l'étape suivante renvoie les blocs, avant le tool_use
    let c = recues.lock().unwrap()[1]["corps"]["messages"][1]["content"].clone();
    assert_eq!(c[0], pense);
    assert_eq!(c[1], rouge);
    assert_eq!(c[2]["type"], "tool_use");

    // après redémarrage : le raisonnement est relu, et un second message renvoie les blocs
    let s = redemarrer(s);
    let r = s.appel(
        "GET",
        &format!("/api/agent/conversations/{id}"),
        &Value::Null,
    );
    let relu = r.json()["entrees"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["type"] == "agent")
        .unwrap()["raisonnement"]
        .clone();
    assert_eq!(relu, "Je lis README.md.");
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({"profil": profil, "conversation": id, "texte": "et ensuite ?"}),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    attendre_fin(&s, &id);
    let c = recues.lock().unwrap()[2]["corps"]["messages"][1]["content"].clone();
    assert_eq!(c[0], pense);
    assert_eq!(c[1], rouge);
}

#[test]
fn REQ085_AC6_raisonnement_seul_est_garde_au_journal_sans_message_vide_ensuite() {
    let (adresse, recues) = faux_provider(vec![
        (
            200,
            json!({"choices": [{"message": {"content": "", "reasoning": "Je pense."}}],
                   "usage": {"prompt_tokens": 1, "completion_tokens": 1}}),
            0,
        ),
        rep_texte("suite"),
    ]);
    let s = lancer("raisonnement-seul");
    let profil = configurer(&s, "openai", &adresse);
    let id = message(&s, &profil, "bonjour");
    let v = attendre_fin(&s, &id);
    let entree = v["entrees"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["type"] == "agent")
        .unwrap()
        .clone();
    assert_eq!(entree["raisonnement"], "Je pense.");
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({"profil": profil, "conversation": id, "texte": "et puis ?"}),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    attendre_fin(&s, &id);
    let m = recues.lock().unwrap()[1]["corps"]["messages"].clone();
    assert!(m
        .as_array()
        .unwrap()
        .iter()
        .all(|x| x["role"] != "assistant"));
}

fn processus_vivant(pid: i64) -> bool {
    std::fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|stat| {
        stat.rsplit_once(')')
            .is_some_and(|(_, r)| !r.trim_start().starts_with('Z'))
    })
}

fn attendre_jusqu_a(mut condition: impl FnMut() -> bool, secondes: u64) -> bool {
    let fin = std::time::Instant::now() + Duration::from_secs(secondes);
    while std::time::Instant::now() < fin {
        if condition() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    false
}

#[test]
fn REQ095_AC11_les_signaux_arretent_le_serveur_mcp_et_son_enfant() {
    std::thread::scope(|sc| {
        for signal in ["TERM", "INT", "HUP"] {
            sc.spawn(move || signal_arrete_le_serveur_mcp(signal));
        }
    });
}

fn signal_arrete_le_serveur_mcp(signal: &str) {
    {
        let racine = preparer(&format!("mcp-{signal}"));
        let mut s = demarrer_avec_env(&racine, "projet", &[("YAIDE_DELAI_SIGKILL_MS", "300")]);
        let (adresse, _) = faux_provider(vec![rep_texte("ok")]);
        let profil = configurer(&s, "openai", &adresse);
        let faux = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/faux-mcp.mjs");
        let note = racine.join("note.jsonl");
        let enfant = racine.join("enfant.pid");
        let config = json!({"mcpServers": {"echo": {"command": "node", "args": [
            faux, format!("--note={}", note.display()), format!("--enfant={}", enfant.display()),
            "--ignorer-term"]}}});
        std::fs::write(s.cfg().join("mcp.json"), config.to_string()).unwrap();
        let id = message(&s, &profil, "bonjour");
        attendre_fin(&s, &id);
        let pid: i64 = serde_json::from_str::<Value>(
            std::fs::read_to_string(&note)
                .unwrap()
                .lines()
                .next()
                .unwrap(),
        )
        .unwrap()["pid"]
            .as_i64()
            .unwrap();
        assert!(attendre_jusqu_a(|| enfant.exists(), 10), "{signal}");
        let pid_enfant: i64 = attendre_jusqu_a(
            || std::fs::read_to_string(&enfant).is_ok_and(|t| t.trim().parse::<i64>().is_ok()),
            10,
        )
        .then(|| {
            std::fs::read_to_string(&enfant)
                .unwrap()
                .trim()
                .parse()
                .unwrap()
        })
        .unwrap();
        assert!(
            processus_vivant(pid) && processus_vivant(pid_enfant),
            "{signal}"
        );
        let _ = Command::new("kill")
            .args([&format!("-{signal}"), &s.child.id().to_string()])
            .output();
        assert!(
            attendre_jusqu_a(|| s.child.try_wait().unwrap().is_some(), 10),
            "Yaide s'arrête ({signal})"
        );
        assert!(
            attendre_jusqu_a(
                || !processus_vivant(pid) && !processus_vivant(pid_enfant),
                10
            ),
            "le serveur MCP et son enfant s'arrêtent ({signal})"
        );
    }
}

#[test]
fn REQ096_routes_lire_ecrire_refuser_supprimer_et_fichier_illisible() {
    let s = lancer("mcp-routes");
    let fichier = s.cfg().join("mcp.json");
    let chemin = fichier.display().to_string();
    // Absent : liste vide, rien créé, ni le fichier ni `.yaide/`.
    let r = s.appel("GET", "/api/agent/mcp", &Value::Null);
    assert_eq!((r.code, r.json()["serveurs"].clone()), (200, json!([])));
    assert_eq!(r.json()["fichier"], chemin.as_str());
    assert!(!fichier.exists() && !s.yaide().exists());

    // Ajout puis lecture.
    let r = s.appel(
        "PUT",
        "/api/agent/mcp/serveurs",
        &json!({"nom": "docs", "command": "mcp-docs", "args": ["--port", "0"], "env": ["A=1"]}),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(r.json()["fichier"], chemin.as_str());
    assert_eq!(
        std::fs::metadata(&fichier).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert!(!s.yaide().exists());
    let r = s.appel("GET", "/api/agent/mcp", &Value::Null);
    let l = r.json()["serveurs"].clone();
    assert_eq!(l[0]["nom"], "docs");
    assert_eq!(l[0]["command"], "mcp-docs");
    assert_eq!(l[0]["args"], json!(["--port", "0"]));
    assert_eq!(l[0]["env"], json!([["A", "1"]]));
    let v: Value = serde_json::from_str(&std::fs::read_to_string(&fichier).unwrap()).unwrap();
    assert_eq!(v["mcpServers"]["docs"]["env"]["A"], "1");

    // Modification (renommage), refus 422 avec tous les motifs, serveur inconnu.
    let r = s.appel(
        "PUT",
        "/api/agent/mcp/serveurs",
        &json!({"ancien": "docs", "nom": "docs2", "command": "x"}),
    );
    assert_eq!(r.code, 200);
    assert_eq!(r.json()["serveurs"][0]["nom"], "docs2");
    let avant = std::fs::read_to_string(&fichier).unwrap();
    let r = s.appel(
        "PUT",
        "/api/agent/mcp/serveurs",
        &json!({"nom": "", "command": "", "env": ["x"]}),
    );
    assert_eq!(r.code, 422);
    assert_eq!(
        r.json(),
        json!({"fichier": chemin, "erreurs": {
            "nom": "Donnez un nom au serveur.",
            "command": "Donnez la commande qui lance le serveur.",
            "env": "Variables : une par ligne, sous la forme NOM=valeur."
        }})
    );
    let r = s.appel(
        "PUT",
        "/api/agent/mcp/serveurs",
        &json!({"nom": "DOCS2", "command": "x"}),
    );
    assert_eq!(r.code, 422);
    let r = s.appel(
        "PUT",
        "/api/agent/mcp/serveurs",
        &json!({"ancien": "absent", "nom": "n", "command": "x"}),
    );
    assert_eq!((r.code, r.json()["cause"].clone()), (404, json!("inconnu")));
    assert_eq!(
        r.json()["message"],
        format!("Ce serveur n'est plus dans {chemin}.")
    );
    assert_eq!(r.json()["fichier"], chemin.as_str());
    assert_eq!(
        s.appel("PUT", "/api/agent/mcp/serveurs", &json!({"nom": 3}))
            .code,
        400
    );
    assert_eq!(std::fs::read_to_string(&fichier).unwrap(), avant);

    // Suppression.
    assert_eq!(
        s.appel("DELETE", "/api/agent/mcp/serveurs/absent", &Value::Null)
            .code,
        404
    );
    let r = s.appel("DELETE", "/api/agent/mcp/serveurs/docs2", &Value::Null);
    assert_eq!((r.code, r.json()["serveurs"].clone()), (200, json!([])));

    // Illisible : 409 avec le message de l'analyseur, fichier intact.
    std::fs::write(&fichier, "{\"mcpServers\": ").unwrap();
    for (m, c, corps) in [
        ("GET", "/api/agent/mcp", Value::Null),
        (
            "PUT",
            "/api/agent/mcp/serveurs",
            json!({"nom": "a", "command": "b"}),
        ),
        ("DELETE", "/api/agent/mcp/serveurs/a", Value::Null),
    ] {
        let r = s.appel(m, c, &corps);
        assert_eq!(r.code, 409, "{m}");
        assert_eq!(r.json()["cause"], "illisible");
        assert_eq!(
            r.json()["message"],
            format!("{chemin} est illisible. Corrigez-le, puis rouvrez Serveurs MCP.")
        );
        assert_eq!(r.json()["fichier"], chemin.as_str());
        assert!(r.json()["detail"].as_str().unwrap().contains("EOF"));
    }
    assert_eq!(
        std::fs::read_to_string(&fichier).unwrap(),
        "{\"mcpServers\": "
    );
}

fn outils_du_dernier_tour(recues: &Recues) -> Vec<String> {
    let r = recues.lock().unwrap();
    r.last().unwrap()["corps"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["function"]["name"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn REQ095_AC18_REQ096_AC26_deux_instances_partagent_le_mcp_json_de_l_utilisateur() {
    let racine = preparer("mcp-deux");
    let faux = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/faux-mcp.mjs");
    let note = racine.join("note.jsonl");
    let config_a = json!({"mcpServers": {"echo": {"command": "node", "args": [
        &faux, format!("--note={}", note.display())]}}})
    .to_string();
    let config_b =
        json!({"mcpServers": {"autre": {"command": "node", "args": [&faux]}}}).to_string();
    std::fs::create_dir_all(racine.join("cfg/yaide")).unwrap();
    std::fs::write(racine.join("cfg/yaide/mcp.json"), &config_a).unwrap();
    let (adresse, recues) = faux_provider(vec![rep_texte("a"), rep_texte("b"), rep_texte("c")]);

    // Les deux instances partagent le fichier de l'utilisateur ; celui d'un projet est ignoré.
    std::fs::create_dir_all(racine.join("b/.yaide")).unwrap();
    std::fs::write(racine.join("b/.yaide/mcp.json"), &config_b).unwrap();
    let a = demarrer(&racine, "a");
    let fichier = a.cfg().join("mcp.json");
    let b = demarrer(&racine, "b");
    assert_eq!(std::fs::read_to_string(&fichier).unwrap(), config_a);

    // Les deux listent l'outil, chacun avec son processus dans son projet.
    let profil = configurer(&a, "openai", &adresse);
    attendre_fin(&a, &message(&a, &profil, "un"));
    assert!(outils_du_dernier_tour(&recues).contains(&"mcp__echo__dire".to_string()));
    attendre_fin(&b, &message(&b, &profil, "deux"));
    let outils = outils_du_dernier_tour(&recues);
    assert!(outils.contains(&"mcp__echo__dire".to_string()));
    assert!(!outils.iter().any(|o| o.starts_with("mcp__autre")));
    let cwds: Vec<String> = std::fs::read_to_string(&note)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str::<Value>(l).unwrap()["cwd"].to_string())
        .collect();
    assert_eq!(cwds.len(), 2, "{cwds:?}");
    assert!(cwds.contains(&json!(a.projet.display().to_string()).to_string()));
    assert!(cwds.contains(&json!(b.projet.display().to_string()).to_string()));

    // Un enregistrement de A est vu par B, qui rend le chemin complet.
    let r = a.appel(
        "PUT",
        "/api/agent/mcp/serveurs",
        &json!({"nom": "docs", "command": "mcp-docs"}),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let r = b.appel("GET", "/api/agent/mcp", &Value::Null);
    let v = r.json();
    assert_eq!(v["fichier"], fichier.display().to_string());
    let noms: Vec<&str> = v["serveurs"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["nom"].as_str().unwrap())
        .collect();
    assert_eq!(noms, ["echo", "docs"]);

    // `echo` supprimé par A : le tour suivant de B ne l'a plus.
    for nom in ["docs", "echo"] {
        let r = a.appel(
            "DELETE",
            &format!("/api/agent/mcp/serveurs/{nom}"),
            &Value::Null,
        );
        assert_eq!(r.code, 200, "{}", r.corps);
    }
    attendre_fin(&b, &message(&b, &profil, "trois"));
    assert!(!outils_du_dernier_tour(&recues)
        .iter()
        .any(|o| o.starts_with("mcp__")));
}

fn rep_outil(id: &str, nom: &str, arguments: Value) -> (u16, Value, u64) {
    (
        200,
        json!({"choices": [{"message": {"content": null, "tool_calls": [{
            "id": id, "type": "function",
            "function": {"name": nom, "arguments": arguments.to_string()}}]}}],
            "usage": {"prompt_tokens": 5, "completion_tokens": 1}}),
        0,
    )
}

/// Corps des requêtes de conversation reçues (sans celles de `/embeddings`).
fn requetes_de_chat(recues: &Recues) -> Vec<Value> {
    recues
        .lock()
        .unwrap()
        .iter()
        .filter(|r| r["chemin"] != "/embeddings")
        .map(|r| r["corps"].clone())
        .collect()
}

fn outil_de(corps: &Value, nom: &str) -> Option<Value> {
    corps["tools"]
        .as_array()?
        .iter()
        .find(|t| t["function"]["name"] == nom)
        .map(|t| t["function"].clone())
}

/// Base configurée sur le provider `openai` du faux provider, avec la collection `nom`
/// qui contient les fichiers donnés.
fn base_avec(s: &Serveur, nom: &str, fichiers: &[(&str, &str)]) {
    let r = s.appel(
        "PUT",
        "/api/connaissance/config",
        &json!({ "provider": "openai", "modele": "m-embed" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let mut chemins = vec![];
    for (c, t) in fichiers {
        let p = s.projet.join(c);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, t).unwrap();
        chemins.push(*c);
    }
    let r = s.appel(
        "POST",
        "/api/connaissance/ajouts",
        &json!({ "collection": nom, "chemins": chemins }),
    );
    assert_eq!(r.code, 202, "{}", r.corps);
    for _ in 0..300 {
        let a = s.appel("GET", "/api/connaissance", &Value::Null).json()["ajout"].clone();
        if !a.is_null() && a["etat"] != "en_cours" {
            assert_eq!(a["etat"], "fini", "{a}");
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("l'ajout ne finit pas");
}

#[test]
fn REQ107_AC1_AC5_outil_offert_selon_la_base_aux_agents_et_au_sous_agent() {
    let (adresse, recues) = faux_provider(vec![
        rep_texte("a"),
        rep_texte("b"),
        rep_texte("c"),
        rep_texte("d"),
        rep_texte("e"),
        rep_outil("s1", "subagent", json!({"prompt": "cherche"})),
        rep_outil("k1", "knowledge_search", json!({"query": "x"})),
        rep_texte("trouvé"),
        rep_texte("fin"),
    ]);
    let s = lancer("ac107-1");
    let p = configurer(&s, "openai", &adresse);
    let dernier = |recues: &Recues| requetes_de_chat(recues).pop().unwrap();
    // Base non configurée.
    attendre_fin(&s, &message(&s, &p, "un"));
    assert!(outil_de(&dernier(&recues), "knowledge_search").is_none());
    assert!(outil_de(&dernier(&recues), "knowledge_list").is_none());
    // Configurée, sans collection : rien non plus.
    let r = s.appel(
        "PUT",
        "/api/connaissance/config",
        &json!({ "provider": "openai", "modele": "m-embed" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    attendre_fin(&s, &message(&s, &p, "deux"));
    assert!(outil_de(&dernier(&recues), "knowledge_search").is_none());
    // Deux collections : l'outil est offert, sans agent personnalisé.
    base_avec(&s, "notes", &[("docs/a.md", "v1 a\n")]);
    base_avec(&s, "api", &[("docs/b.md", "v2 b\n")]);
    attendre_fin(&s, &message(&s, &p, "trois"));
    let def = outil_de(&dernier(&recues), "knowledge_search").expect("outil offert");
    let description = def["description"].as_str().unwrap();
    assert!(description.contains("api") && description.contains("notes"));
    assert!(!description.contains("up to 10"), "{description}");
    assert_eq!(def["parameters"]["required"], json!(["query"]));
    assert!(def["parameters"]["properties"]["query"].is_object());
    assert_eq!(
        def["parameters"]["properties"]["collections"],
        json!({"type": "array", "items": {"type": "string"}, "description": "Collections to search; omit to search all of them"})
    );
    let liste = outil_de(&dernier(&recues), "knowledge_list").expect("knowledge_list offert");
    assert_eq!(liste["parameters"]["properties"], json!({}));
    // Deux agents personnalisés : chacun le reçoit.
    for (nom, couleur) in [("Relecteur", "vert"), ("Testeur", "orange")] {
        let r = s.appel(
            "PUT",
            "/api/agent/agents",
            &json!({ "nom": nom, "couleur": couleur, "profil": p }),
        );
        assert_eq!(r.code, 200, "{}", r.corps);
    }
    let avant = requetes_de_chat(&recues).len();
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "agents": ["relecteur", "testeur"], "texte": "go" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    attendre_fin(&s, r.json()["conversation"].as_str().unwrap());
    let chats = requetes_de_chat(&recues);
    assert_eq!(chats.len(), avant + 2);
    for c in &chats[avant..] {
        assert!(outil_de(c, "knowledge_search").is_some());
        assert!(outil_de(c, "knowledge_list").is_some());
    }
    // Un sous-agent le reçoit et l'appelle.
    let v = attendre_fin(&s, &message(&s, &p, "sous"));
    let chats = requetes_de_chat(&recues);
    let n = chats.len();
    assert!(outil_de(&chats[n - 4], "subagent").is_some());
    assert!(outil_de(&chats[n - 3], "knowledge_search").is_some());
    assert!(outil_de(&chats[n - 3], "subagent").is_none());
    let sous = &v["entrees"][2];
    assert_eq!(sous["nom"], "subagent", "{:?}", v["entrees"]);
    let etapes = sous["etapes"].as_array().unwrap();
    assert!(
        etapes
            .iter()
            .any(|e| e["nom"] == "knowledge_search" && e["etat"] == "reussi"),
        "{etapes:?}"
    );
}

#[test]
fn REQ214_AC1_outils_kanban_offerts_sans_agent_avec_agents_et_au_sous_agent() {
    let (adresse, recues) = faux_provider(vec![
        rep_texte("a"),
        rep_texte("b"),
        rep_outil("s1", "subagent", json!({"prompt": "cherche"})),
        rep_texte("fait"),
        rep_texte("fin"),
    ]);
    let s = lancer("ac214-1");
    let p = configurer(&s, "openai", &adresse);
    let verifier = |c: &Value| {
        let lecture = outil_de(c, "kanban_read").expect("kanban_read offert");
        assert_eq!(lecture["parameters"]["required"], json!(["path"]));
        assert!(lecture["description"].as_str().unwrap().contains(".jkbn"));
        let ecriture = outil_de(c, "kanban_write").expect("kanban_write offert");
        assert_eq!(
            ecriture["parameters"]["required"],
            json!(["path", "kanban"])
        );
        let k = &ecriture["parameters"]["properties"]["kanban"];
        assert_eq!(k["required"], json!(["version", "columns", "cards"]));
        let carte = &k["properties"]["cards"]["items"]["properties"];
        assert_eq!(
            carte["color"]["enum"],
            json!(["none", "blue", "green", "yellow", "orange", "red", "purple"])
        );
        for cle in ["id", "column", "lane", "name", "description", "due"] {
            assert!(carte[cle].is_object(), "{cle}");
        }
        assert_eq!(
            carte["complexity"]["enum"],
            json!(["XS", "S", "M", "L", "XL", "XXL"])
        );
        assert!(carte["due"]["description"]
            .as_str()
            .unwrap()
            .contains("YYYY-MM-DD"));
        assert!(k["properties"]["lanes"].is_object());
        let d = ecriture["description"].as_str().unwrap();
        assert!(
            d.contains("col<n>") && d.contains("card<n>") && d.contains("order"),
            "{d}"
        );
    };
    // Sans agent personnalisé.
    attendre_fin(&s, &message(&s, &p, "un"));
    verifier(&requetes_de_chat(&recues).pop().unwrap());
    // Avec un agent personnalisé.
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "nom": "Relecteur", "couleur": "vert", "profil": p }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let avant = requetes_de_chat(&recues).len();
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "agents": ["relecteur"], "texte": "go" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    attendre_fin(&s, r.json()["conversation"].as_str().unwrap());
    let chats = requetes_de_chat(&recues);
    assert_eq!(chats.len(), avant + 1);
    verifier(&chats[avant]);
    // Sous-agent : sa première requête (le tour du parent en porte une avant elle).
    attendre_fin(&s, &message(&s, &p, "sous"));
    let chats = requetes_de_chat(&recues);
    let n = chats.len();
    assert!(outil_de(&chats[n - 3], "subagent").is_some());
    assert!(outil_de(&chats[n - 2], "subagent").is_none());
    verifier(&chats[n - 2]);
}

#[test]
fn REQ265_AC1_REQ272_AC1_REQ277_AC1_outils_classeur_et_graphique_offerts_sans_agent_avec_agents_et_au_sous_agent(
) {
    let (adresse, recues) = faux_provider(vec![
        rep_texte("a"),
        rep_texte("b"),
        rep_outil("s1", "subagent", json!({"prompt": "cherche"})),
        rep_texte("fait"),
        rep_texte("fin"),
    ]);
    let s = lancer("ac265-1");
    let p = configurer(&s, "openai", &adresse);
    let verifier = |c: &Value| {
        let lecture = outil_de(c, "spreadsheet_read").expect("spreadsheet_read offert");
        assert_eq!(lecture["parameters"]["required"], json!(["path"]));
        let d = lecture["description"].as_str().unwrap();
        assert!(
            d.contains(".xlsx") && d.contains("input") && d.contains("value"),
            "{d}"
        );
        for cle in ["path", "sheet", "range"] {
            assert!(
                lecture["parameters"]["properties"][cle].is_object(),
                "{cle}"
            );
        }
        let ecriture = outil_de(c, "spreadsheet_write").expect("spreadsheet_write offert");
        assert_eq!(
            ecriture["parameters"]["required"],
            json!(["path", "changes"])
        );
        let champs = &ecriture["parameters"]["properties"]["changes"]["items"]["properties"];
        for cle in ["sheet", "cell", "input", "rename", "delete"] {
            assert!(champs[cle].is_object(), "{cle}");
        }
        let d = ecriture["description"].as_str().unwrap();
        assert!(
            d.contains("=SUM(B2:B3)") && d.contains("Notes!A1") && d.contains("English"),
            "{d}"
        );
        let export = outil_de(c, "markdown_export").expect("markdown_export offert");
        assert_eq!(export["parameters"]["required"], json!(["path", "format"]));
        for cle in [
            "path",
            "format",
            "output",
            "page_size",
            "orientation",
            "margins",
            "width",
            "text_size",
            "theme",
        ] {
            assert!(export["parameters"]["properties"][cle].is_object(), "{cle}");
        }
        for (cle, valeurs) in [
            ("format", json!(["pdf", "html"])),
            ("page_size", json!(["a4", "letter"])),
            ("orientation", json!(["portrait", "landscape"])),
            ("margins", json!(["narrow", "normal", "wide"])),
            ("width", json!(["narrow", "medium", "full"])),
            ("text_size", json!(["small", "normal", "large"])),
            ("theme", json!(["light", "dark"])),
        ] {
            assert_eq!(
                export["parameters"]["properties"][cle]["enum"], valeurs,
                "{cle}"
            );
        }
        assert!(export["description"].as_str().unwrap().contains("PDF"));
        let ecriture = outil_de(c, "chart_write").expect("chart_write offert");
        assert_eq!(
            ecriture["parameters"]["required"],
            json!(["path", "type", "series"])
        );
        for cle in [
            "path",
            "type",
            "title",
            "x_label",
            "y_label",
            "legend",
            "categories",
            "series",
        ] {
            assert!(
                ecriture["parameters"]["properties"][cle].is_object(),
                "{cle}"
            );
        }
        let d = ecriture["description"].as_str().unwrap();
        for mot in [
            "line",
            "scatter",
            "area",
            "bar",
            "barh",
            "stacked_bar",
            "histogram",
            "pie",
            "donut",
            "values",
            "file",
            "function",
            "sin(x)*2",
            "constants pi and e",
            "sqrt",
        ] {
            assert!(d.contains(mot), "{mot} : {d}");
        }
        for nom in ["chart_read", "chart_refresh"] {
            let o = outil_de(c, nom).unwrap_or_else(|| panic!("{nom} offert"));
            assert_eq!(o["parameters"]["required"], json!(["path"]), "{nom}");
            assert!(!o["description"].as_str().unwrap().is_empty());
        }
    };
    // Sans agent personnalisé.
    attendre_fin(&s, &message(&s, &p, "un"));
    verifier(&requetes_de_chat(&recues).pop().unwrap());
    // Avec un agent personnalisé.
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "nom": "Relecteur", "couleur": "vert", "profil": p }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let avant = requetes_de_chat(&recues).len();
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "agents": ["relecteur"], "texte": "go" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    attendre_fin(&s, r.json()["conversation"].as_str().unwrap());
    let chats = requetes_de_chat(&recues);
    assert_eq!(chats.len(), avant + 1);
    verifier(&chats[avant]);
    // Sous-agent : sa première requête (le tour du parent en porte une avant elle).
    attendre_fin(&s, &message(&s, &p, "sous"));
    let chats = requetes_de_chat(&recues);
    let n = chats.len();
    assert!(outil_de(&chats[n - 3], "subagent").is_some());
    assert!(outil_de(&chats[n - 2], "subagent").is_none());
    verifier(&chats[n - 2]);
}

#[test]
fn REQ242_AC7_outil_whiteboard_layout_offert_sans_agent_avec_agents_et_au_sous_agent() {
    let (adresse, recues) = faux_provider(vec![
        rep_texte("a"),
        rep_texte("b"),
        rep_outil("s1", "subagent", json!({"prompt": "cherche"})),
        rep_texte("fait"),
        rep_texte("fin"),
    ]);
    let s = lancer("ac242-7");
    let p = configurer(&s, "openai", &adresse);
    let verifier = |c: &Value| {
        let o = outil_de(c, "whiteboard_layout").expect("whiteboard_layout offert");
        assert_eq!(o["parameters"]["required"], json!(["path", "mode"]));
        assert_eq!(
            o["parameters"]["properties"]["mode"]["enum"],
            json!(["route_links", "arrange_boxes"])
        );
        assert!(o["description"].as_str().unwrap().contains("route_links"));
    };
    attendre_fin(&s, &message(&s, &p, "un"));
    verifier(&requetes_de_chat(&recues).pop().unwrap());
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "nom": "Relecteur", "couleur": "vert", "profil": p }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let avant = requetes_de_chat(&recues).len();
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "agents": ["relecteur"], "texte": "go" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    attendre_fin(&s, r.json()["conversation"].as_str().unwrap());
    verifier(&requetes_de_chat(&recues)[avant]);
    attendre_fin(&s, &message(&s, &p, "sous"));
    let chats = requetes_de_chat(&recues);
    let n = chats.len();
    assert!(outil_de(&chats[n - 2], "subagent").is_none());
    verifier(&chats[n - 2]);
}

#[test]
fn REQ144_AC9_schema_et_description_des_images_recus_par_le_provider() {
    let (adresse, recues) = faux_provider(vec![rep_texte("a")]);
    let s = lancer("ac144-9");
    let p = configurer(&s, "openai", &adresse);
    attendre_fin(&s, &message(&s, &p, "un"));
    let chat = requetes_de_chat(&recues).pop().unwrap();
    for nom in ["whiteboard_read", "whiteboard_write"] {
        let o = outil_de(&chat, nom).unwrap_or_else(|| panic!("{nom} offert"));
        let d = o["description"].as_str().unwrap();
        assert!(d.contains("content is not returned"), "{nom}");
        assert!(d.contains("cannot create one"), "{nom}");
    }
    let ecriture = outil_de(&chat, "whiteboard_write").unwrap();
    let formes = &ecriture["parameters"]["properties"]["whiteboard"]["properties"]["boxes"]
        ["items"]["properties"]["shape"]["enum"];
    assert_eq!(formes.as_array().unwrap().last(), Some(&json!("image")));
}

#[test]
fn REQ259_AC4_descriptions_des_outils_whiteboard_nomment_le_bloc_d_informations() {
    let (adresse, recues) = faux_provider(vec![rep_texte("a")]);
    let s = lancer("ac259-4");
    let p = configurer(&s, "openai", &adresse);
    attendre_fin(&s, &message(&s, &p, "un"));
    let chat = requetes_de_chat(&recues).pop().unwrap();
    for nom in ["whiteboard_write", "whiteboard_layout"] {
        let o = outil_de(&chat, nom).unwrap_or_else(|| panic!("{nom} offert"));
        let d = o["description"].as_str().unwrap();
        assert!(d.contains("Link crossings and overlaps"), "{nom}");
        assert!(
            d.contains("not an error") || d.contains("not errors"),
            "{nom}"
        );
    }
}

#[test]
fn REQ107_AC2_AC3_appel_reussi_puis_trois_echecs_sans_message_ajoute() {
    let (adresse, recues) = faux_provider(vec![
        rep_outil(
            "k1",
            "knowledge_search",
            json!({"query": "x", "collections": ["notes"]}),
        ),
        rep_texte("fini"),
        rep_outil("k2", "knowledge_search", json!({"collections": ["notes"]})),
        rep_outil(
            "k3",
            "knowledge_search",
            json!({"query": "x", "collections": ["zzz"]}),
        ),
        rep_outil(
            "k5",
            "knowledge_search",
            json!({"query": "x", "collections": "notes"}),
        ),
        rep_outil("k4", "knowledge_search", json!({"query": "boom"})),
        rep_texte("fini aussi"),
    ]);
    let s = lancer("ac107-2");
    let p = configurer(&s, "openai", &adresse);
    base_avec(
        &s,
        "notes",
        &[("docs/a.md", "v1 a\n"), ("docs/b.md", "v3 b\n")],
    );
    base_avec(&s, "api", &[("docs/c.md", "v9 c\n")]);
    let v = attendre_fin(&s, &message(&s, &p, "cherche"));
    let e = v["entrees"].as_array().unwrap();
    assert_eq!(e.len(), 4, "{e:?}");
    assert_eq!(e[2]["nom"], "knowledge_search", "{e:?}");
    assert_eq!(e[2]["argument"], "x");
    assert_eq!(e[2]["etat"], "reussi");
    // Les passages de `notes` seulement, le plus proche d'abord ; vecteur de « x » : [1, 0].
    assert_eq!(
        e[2]["resultat"].as_str().unwrap(),
        "docs/b.md:1-1 (notes, score 0.95)\nv3 b\n\ndocs/a.md:1-1 (notes, score 0.71)\nv1 a"
    );
    let envoyes: Vec<Value> = recues
        .lock()
        .unwrap()
        .iter()
        .filter(|r| r["chemin"] == "/embeddings")
        .cloned()
        .collect();
    assert_eq!(envoyes.last().unwrap()["corps"]["input"], json!(["x"]));
    // Le résultat part dans la requête suivante, puis la réponse finale.
    let chats = requetes_de_chat(&recues);
    assert!(chats.last().unwrap()["messages"]
        .to_string()
        .contains("docs/b.md:1-1 (notes, score 0.95)"));
    assert_eq!(e[3]["texte"], "fini");

    let v = attendre_fin(&s, &message(&s, &p, "échecs"));
    let e = v["entrees"].as_array().unwrap();
    // Nouvelle conversation : utilisateur, trois appels en échec, réponse.
    assert_eq!(e.len(), 10, "{e:?}");
    assert!(e.iter().all(|x| x["type"] != "message"), "{e:?}");
    let attendus = [
        "Missing or invalid argument: query.",
        "Unknown collection: zzz. Available: api, notes.",
        "Missing or invalid argument: collections.",
        "refusé",
    ];
    for (i, a) in attendus.iter().enumerate() {
        assert_eq!(e[2 + 2 * i]["etat"], "echec", "{e:?}");
        assert!(
            e[2 + 2 * i]["resultat"].as_str().unwrap().contains(a),
            "{e:?}"
        );
    }
    assert_eq!(e[9]["texte"], "fini aussi");
}

#[test]
fn REQ107_AC6_AC7_liste_et_recherche_sur_plusieurs_collections() {
    let (adresse, recues) = faux_provider(vec![
        rep_outil("l1", "knowledge_list", json!({})),
        rep_outil(
            "k1",
            "knowledge_search",
            json!({"query": "x", "collections": ["notes", "api"]}),
        ),
        rep_outil(
            "k2",
            "knowledge_search",
            json!({"query": "x", "collections": ["Notes"]}),
        ),
        rep_outil(
            "k3",
            "knowledge_search",
            json!({"query": "x", "collections": []}),
        ),
        rep_texte("fin"),
        rep_outil(
            "k4",
            "knowledge_search",
            json!({"query": "x", "collections": ["notes"]}),
        ),
        rep_texte("fin2"),
        rep_outil(
            "k5",
            "knowledge_search",
            json!({"query": "x", "collections": ["notes"]}),
        ),
        rep_texte("fin3"),
    ]);
    let s = lancer("ac107-6");
    let p = configurer(&s, "openai", &adresse);
    base_avec(
        &s,
        "notes",
        &[("docs/a.md", "v1 a\n"), ("docs/b.md", "v3 b\n")],
    );
    base_avec(&s, "api", &[("docs/c.md", "v9 c\n")]);
    let embeddings = |recues: &Recues| {
        recues
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r["chemin"] == "/embeddings")
            .count()
    };
    let avant = embeddings(&recues);
    let v = attendre_fin(&s, &message(&s, &p, "liste"));
    let e = v["entrees"].as_array().unwrap();
    assert_eq!(e[2]["nom"], "knowledge_list", "{e:?}");
    assert_eq!(e[2]["argument"], "");
    assert_eq!(e[2]["etat"], "reussi");
    assert_eq!(
        e[2]["resultat"].as_str().unwrap(),
        "api: 1 file, 1 passage\nnotes: 2 files, 2 passages"
    );
    // `knowledge_list` ne contacte pas le provider de la base ; les trois recherches, oui.
    assert_eq!(embeddings(&recues), avant + 3);
    let r = |i: usize| e[i]["resultat"].as_str().unwrap();
    // Deux collections, classées ensemble.
    assert!(
        r(4).contains("(api, score") && r(4).contains("(notes, score"),
        "{}",
        r(4)
    );
    // « Notes » vaut `notes` ; liste vide : toutes.
    assert!(
        r(6).contains("(notes,") && !r(6).contains("(api,"),
        "{}",
        r(6)
    );
    assert!(
        r(8).contains("(api,") && r(8).contains("(notes,"),
        "{}",
        r(8)
    );
    assert!(e[2..9].iter().all(|x| x["etat"] != "echec"), "{e:?}");
    // REQ-114 (AC-114-3, AC-114-4) : `notes` réglée à 1 passage, puis à un score minimal trop haut.
    let regler = |corps: Value| {
        let r = s.appel(
            "PUT",
            "/api/connaissance/collections/notes/recherche",
            &corps,
        );
        assert_eq!(r.code, 200, "{}", r.corps);
    };
    regler(json!({"passages": 1, "score_minimal": null}));
    let v = attendre_fin(&s, &message(&s, &p, "réglé"));
    let e = v["entrees"].as_array().unwrap();
    let dernier = |e: &Vec<Value>| {
        e.iter()
            .rev()
            .find(|x| x["nom"] == "knowledge_search")
            .unwrap()
            .clone()
    };
    let un = dernier(e)["resultat"].as_str().unwrap().to_string();
    assert_eq!(un.matches("(notes, score").count(), 1, "{un}");
    regler(json!({"passages": 10, "score_minimal": 0.99}));
    let v = attendre_fin(&s, &message(&s, &p, "seuil"));
    let d = dernier(v["entrees"].as_array().unwrap());
    assert_eq!(d["etat"], "reussi");
    assert_eq!(d["resultat"], "No passage found.");
}
/// Texte des instructions et messages d'une requête de conversation.
fn requete_contient(corps: &Value, texte: &str) -> bool {
    corps["messages"].to_string().contains(texte)
}

const NOTE: &str = "The user named these knowledge base collections in this conversation:";

#[test]
fn REQ108_AC6_AC8_message_qui_nomme_une_collection() {
    let (adresse, recues) = faux_provider(vec![
        rep_texte("a"),
        rep_texte("b"),
        rep_texte("c"),
        rep_texte("d"),
        rep_texte("e"),
    ]);
    let s = lancer("ac108-6");
    let p = configurer(&s, "openai", &adresse);
    base_avec(&s, "notes", &[("docs/a.md", "v1 a\n")]);
    base_avec(&s, "api", &[("docs/b.md", "v2 b\n")]);
    let texte = "Que dit #notes sur la connexion ?";
    attendre_fin(&s, &message(&s, &p, texte));
    let c = requetes_de_chat(&recues).pop().unwrap();
    assert!(requete_contient(&c, texte));
    assert!(requete_contient(&c, &format!("{NOTE} notes. Search them with knowledge_search (collections argument) when they may help.")));
    // Inconnue, ou aucun « # » : aucune collection nommée.
    for t in ["voir #inconnue", "rien ici, issue#notes"] {
        attendre_fin(&s, &message(&s, &p, t));
        assert!(
            !requete_contient(&requetes_de_chat(&recues).pop().unwrap(), NOTE),
            "{t}"
        );
    }
    // Deux agents personnalisés : chacun reçoit la ligne.
    for (nom, couleur) in [("Relecteur", "vert"), ("Testeur", "orange")] {
        let r = s.appel(
            "PUT",
            "/api/agent/agents",
            &json!({ "nom": nom, "couleur": couleur, "profil": p }),
        );
        assert_eq!(r.code, 200, "{}", r.corps);
    }
    let avant = requetes_de_chat(&recues).len();
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "agents": ["relecteur", "testeur"], "texte": "go #notes" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    attendre_fin(&s, r.json()["conversation"].as_str().unwrap());
    let chats = requetes_de_chat(&recues);
    assert_eq!(chats.len(), avant + 2);
    for c in &chats[avant..] {
        assert!(requete_contient(c, &format!("{NOTE} notes.")));
    }
}

#[test]
fn REQ108_AC7_collections_de_la_conversation_apres_redemarrage_et_suppression() {
    let (adresse, recues) = faux_provider(vec![
        rep_texte("a"),
        rep_texte("b"),
        rep_texte("c"),
        rep_texte("d"),
    ]);
    let s = lancer("ac108-7");
    let p = configurer(&s, "openai", &adresse);
    base_avec(&s, "notes", &[("docs/a.md", "v1 a\n")]);
    base_avec(&s, "api", &[("docs/b.md", "v2 b\n")]);
    let id = message(&s, &p, "d'abord #notes");
    attendre_fin(&s, &id);
    let suite = |s: &Serveur, texte: &str| {
        let r = s.appel(
            "POST",
            "/api/agent/messages",
            &json!({ "conversation": id, "profil": p, "texte": texte }),
        );
        assert_eq!(r.code, 200, "{}", r.corps);
        attendre_fin(s, &id);
    };
    suite(&s, "puis #Api");
    assert!(requete_contient(
        &requetes_de_chat(&recues).pop().unwrap(),
        &format!("{NOTE} api, notes.")
    ));
    // Après un redémarrage, la conversation relue nomme toujours les deux.
    let s = redemarrer(s);
    suite(&s, "encore");
    assert!(requete_contient(
        &requetes_de_chat(&recues).pop().unwrap(),
        &format!("{NOTE} api, notes.")
    ));
    // `notes` supprimée : seule `api` reste.
    let r = s.appel(
        "DELETE",
        "/api/connaissance/collections/notes",
        &Value::Null,
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    suite(&s, "enfin");
    assert!(requete_contient(
        &requetes_de_chat(&recues).pop().unwrap(),
        &format!("{NOTE} api. ")
    ));
}

// ---- REQ-085 : étape en cours d'une requête en flux (DEC-098) ----

/// Un morceau d'une réponse en flux du faux provider.
enum M {
    /// Une ligne `data:` suivie d'une ligne vide.
    D(Value),
    /// `data: [DONE]`.
    Fin,
    /// Une pause, en millisecondes, avant le morceau suivant.
    Pause(u64),
    /// Retient le morceau suivant jusqu'à ce que le fichier témoin existe : le test le crée
    /// après avoir lu la phase qu'il voulait voir.
    Attendre(std::path::PathBuf),
}

/// Un fichier témoin neuf, propre au test `nom`, pour `M::Attendre`.
fn temoin(nom: &str) -> std::path::PathBuf {
    let p = std::env::temp_dir().join(format!("temoin-{nom}"));
    let _ = std::fs::remove_file(&p);
    p
}

fn lacher(p: &std::path::Path) {
    std::fs::write(p, "").unwrap();
}

/// Faux provider en flux (`text/event-stream`) : chaque requête de conversation reçoit la
/// réponse suivante du scénario, morceau après morceau. La connexion se ferme à la fin
/// de la liste, avec ou sans `Fin`.
fn faux_flux(scenario: Vec<Vec<M>>) -> (String, Recues) {
    use std::collections::VecDeque;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let ecoute = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    ecoute.set_nonblocking(true).unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    let recues: Recues = Default::default();
    let reste = Arc::new(Mutex::new(VecDeque::from(scenario)));
    let notees = recues.clone();
    std::thread::spawn(move || {
        tokio::runtime::Runtime::new().unwrap().block_on(async move {
            let ecoute = tokio::net::TcpListener::from_std(ecoute).unwrap();
            loop {
                let (mut s, _) = ecoute.accept().await.unwrap();
                let (reste, notees) = (reste.clone(), notees.clone());
                tokio::spawn(async move {
                    let mut tampon = Vec::new();
                    let mut buf = [0u8; 4096];
                    let (debut, longueur) = loop {
                        let n = s.read(&mut buf).await.unwrap_or(0);
                        if n == 0 {
                            return;
                        }
                        tampon.extend_from_slice(&buf[..n]);
                        let texte = String::from_utf8_lossy(&tampon).to_lowercase();
                        if let Some(p) = texte.find("\r\n\r\n") {
                            let l = texte
                                .lines()
                                .find_map(|l| l.strip_prefix("content-length: "))
                                .and_then(|l| l.trim().parse::<usize>().ok())
                                .unwrap_or(0);
                            break (p + 4, l);
                        }
                    };
                    while tampon.len() < debut + longueur {
                        let n = s.read(&mut buf).await.unwrap_or(0);
                        if n == 0 {
                            return;
                        }
                        tampon.extend_from_slice(&buf[..n]);
                    }
                    notees.lock().unwrap().push(json!({
                        "corps": serde_json::from_slice::<Value>(&tampon[debut..]).unwrap_or(Value::Null),
                    }));
                    let morceaux = reste.lock().unwrap().pop_front().unwrap_or_default();
                    let tete = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n";
                    if s.write_all(tete.as_bytes()).await.is_err() {
                        return;
                    }
                    for m in morceaux {
                        match m {
                            M::D(v) => {
                                let _ = s.write_all(format!("data: {v}\n\n").as_bytes()).await;
                            }
                            M::Fin => {
                                let _ = s.write_all(b"data: [DONE]\n\n").await;
                            }
                            M::Pause(ms) => tokio::time::sleep(Duration::from_millis(ms)).await,
                            M::Attendre(p) => {
                                while !p.exists() {
                                    tokio::time::sleep(Duration::from_millis(10)).await;
                                }
                            }
                        }
                        let _ = s.flush().await;
                    }
                    let _ = s.shutdown().await;
                });
            }
        });
    });
    (adresse, recues)
}

fn oa_texte(t: &str) -> M {
    M::D(json!({"choices": [{"delta": {"content": t}}]}))
}

fn oa_raison(t: &str) -> M {
    M::D(json!({"choices": [{"delta": {"reasoning_content": t}}]}))
}

/// Un appel d'outil au format OpenAI, dont les arguments arrivent en trois morceaux.
fn oa_appel(id: &str, nom: &str, arguments: &str) -> Vec<M> {
    let (a, reste) = arguments.split_at(arguments.len() / 3);
    let (b, c) = reste.split_at(reste.len() / 2);
    let delta = |f: Value| M::D(json!({"choices": [{"delta": {"tool_calls": [f]}}]}));
    vec![
        delta(json!({"index": 0, "id": id, "type": "function",
                     "function": {"name": nom, "arguments": a}})),
        delta(json!({"index": 0, "function": {"arguments": b}})),
        delta(json!({"index": 0, "function": {"arguments": c}})),
    ]
}

fn oa_usage(entree: u64, sortie: u64) -> M {
    M::D(json!({"choices": [], "usage": {"prompt_tokens": entree, "completion_tokens": sortie}}))
}

fn lire_conv(s: &Serveur, id: &str) -> Value {
    let r = s.appel(
        "GET",
        &format!("/api/agent/conversations/{id}"),
        &Value::Null,
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    r.json()
}

/// Relit la route jusqu'à ce que `ok` accepte la conversation ; rend la dernière lecture.
fn attendre_conv(s: &Serveur, id: &str, ok: impl Fn(&Value) -> bool) -> Value {
    for _ in 0..500 {
        let v = lire_conv(s, id);
        if ok(&v) {
            return v;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    panic!("état attendu jamais vu : {}", lire_conv(s, id));
}

fn phase(v: &Value, p: &str) -> bool {
    v["etape"]["phase"] == p
}

#[test]
fn REQ085_AC10_etape_attend_raisonne_repond_puis_rien() {
    let (t1, t2, t3, t4) = (
        temoin("attend"),
        temoin("raisonne"),
        temoin("repond"),
        temoin("attend2"),
    );
    let (adresse, _) = faux_flux(vec![
        {
            let mut m = vec![
                M::Attendre(t1.clone()),
                oa_raison("Je lis"),
                M::Attendre(t2.clone()),
                oa_raison(" README.md."),
            ];
            m.extend(oa_appel(
                "c1",
                "bash",
                "{\"command\":\"for i in $(seq 600); do [ -e go ] && break; sleep 0.05; done\"}",
            ));
            m.extend([M::Attendre(t3.clone()), oa_usage(5, 1), M::Fin]);
            m
        },
        vec![
            M::Attendre(t4.clone()),
            oa_texte("fini"),
            oa_usage(7, 1),
            M::Fin,
        ],
    ]);
    let s = lancer("etape-flux");
    std::fs::write(s.projet.join("README.md"), "bonjour").unwrap();
    let profil = configurer(&s, "openai", &adresse);
    regler_confirmation(&s, "jamais");
    let id = message(&s, &profil, "lis le README");

    let v = attendre_conv(&s, &id, |v| !v["etape"].is_null());
    assert_eq!(v["etape"]["phase"], "attend");
    assert_eq!(v["etape"]["provider"], "OpenAI");
    assert_eq!(v["etape"]["raisonnement"], "");
    assert_eq!(v["etape"]["rang"], 1);
    assert!(v["etape"].get("sousAgent").is_none());
    lacher(&t1);

    let v = attendre_conv(&s, &id, |v| phase(v, "raisonne"));
    assert_eq!(v["etape"]["raisonnement"], "Je lis");
    assert_eq!(v["etape"]["provider"], "OpenAI");
    // pendant l'arrivée, le journal n'a pas l'entrée de l'étape
    assert_eq!(v["entrees"].as_array().unwrap().len(), 1, "{v}");
    assert!(!v.to_string().contains("README.md.\""));
    lacher(&t2);

    let v = attendre_conv(&s, &id, |v| phase(v, "repond"));
    assert_eq!(v["etape"]["raisonnement"], "Je lis README.md.");
    assert_eq!(v["entrees"].as_array().unwrap().len(), 1, "{v}");
    lacher(&t3);

    // pendant l'outil, aucune étape en cours
    let v = attendre_conv(&s, &id, |v| {
        v["entrees"].as_array().unwrap().len() == 3 && v["entrees"][2]["etat"] == "enCours"
    });
    assert_eq!(v["entrees"][2]["type"], "outil");
    assert!(v.get("etape").is_none(), "{v}");
    std::fs::write(s.projet.join("go"), "").unwrap();

    // après l'outil, la requête suivante repart en « attend », à son rang
    let v = attendre_conv(&s, &id, |v| {
        phase(v, "attend") && v["entrees"].as_array().unwrap().len() == 3
    });
    assert_eq!(v["etape"]["rang"], 3);
    assert_eq!(v["entrees"][1]["raisonnement"], "Je lis README.md.");
    lacher(&t4);

    let v = attendre_fin(&s, &id);
    assert!(v.get("etape").is_none(), "{v}");
    assert_eq!(v["entrees"][3]["texte"], "fini");
    assert!(lire_conv(&s, &id).get("etape").is_none());
}

#[test]
fn REQ085_AC10_sous_agent_et_auteur_marquent_l_etape() {
    let t = temoin("sous-agent");
    let (adresse, _) = faux_flux(vec![
        {
            let mut m = oa_appel("s1", "subagent", "{\"prompt\":\"cherche\"}");
            m.extend([oa_usage(5, 1), M::Fin]);
            m
        },
        vec![
            oa_raison("Sous-pensée"),
            M::Attendre(t.clone()),
            oa_texte("trouvé"),
            M::Fin,
        ],
        vec![oa_texte("revu"), oa_usage(9, 1), M::Fin],
    ]);
    let s = lancer("etape-sous-agent");
    let profil = configurer(&s, "openai", &adresse);
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "nom": "Relecteur", "couleur": "vert", "profil": profil }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "agents": ["relecteur"], "texte": "go" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let id = r.json()["conversation"].as_str().unwrap().to_string();

    let v = attendre_conv(&s, &id, |v| {
        phase(v, "raisonne") && !v["etape"]["sousAgent"].is_null()
    });
    let e = &v["etape"];
    assert_eq!(e["sousAgent"], "s1");
    assert_eq!(e["rangEtape"], 1);
    assert_eq!(
        e["rang"], 2,
        "rang de l'appel subagent dans le journal : {v}"
    );
    assert_eq!(e["auteur"], "relecteur");
    assert_eq!(e["raisonnement"], "Sous-pensée");
    // le journal ne montre que l'appel, et l'étape du sous-agent n'y est pas
    assert!(!v["entrees"].to_string().contains("Sous-pensée"));
    lacher(&t);
    let v = attendre_fin(&s, &id);
    assert!(v.get("etape").is_none(), "{v}");
}

#[test]
fn REQ085_AC11_arreter_pendant_la_pause_efface_l_etape_et_le_message_suivant_marche() {
    let (adresse, _) = faux_flux(vec![
        vec![
            oa_raison("Je lis"),
            M::Pause(4000),
            oa_texte("jamais"),
            M::Fin,
        ],
        vec![oa_texte("repris"), oa_usage(4, 1), M::Fin],
    ]);
    let s = lancer("etape-arret");
    let profil = configurer(&s, "openai", &adresse);
    let id = message(&s, &profil, "un");
    attendre_conv(&s, &id, |v| phase(v, "raisonne"));
    let r = s.appel(
        "POST",
        &format!("/api/agent/conversations/{id}/arreter"),
        &Value::Null,
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let v = lire_conv(&s, &id);
    assert_eq!(v["enCours"], false);
    assert!(v.get("etape").is_none(), "{v}");
    let e = v["entrees"].as_array().unwrap();
    assert_eq!(e.len(), 2, "{e:?}");
    assert_eq!(e[1]["type"], "fin");
    assert_eq!(e[1]["texte"], "Arrêté.");
    assert!(!v.to_string().contains("Je lis"));

    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({"profil": profil, "conversation": id, "texte": "deux"}),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let v = attendre_fin(&s, &id);
    assert_eq!(
        v["entrees"].as_array().unwrap().last().unwrap()["texte"],
        "repris"
    );
}

#[test]
fn REQ085_AC12_erreur_dans_le_flux_et_flux_coupe() {
    let erreur =
        json!({"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}});
    let (adresse, _) = faux_flux(vec![
        vec![
            M::D(json!({"type": "message_start", "message": {"usage": {"input_tokens": 3}}})),
            M::D(json!({"type": "content_block_start", "index": 0,
                        "content_block": {"type": "thinking", "thinking": ""}})),
            M::D(json!({"type": "content_block_delta", "index": 0,
                        "delta": {"type": "thinking_delta", "thinking": "Je lis"}})),
            M::Pause(100),
            M::D(erreur.clone()),
        ],
        // flux coupé avant sa fin
        vec![
            M::D(json!({"type": "message_start", "message": {"usage": {"input_tokens": 3}}})),
            M::D(json!({"type": "content_block_start", "index": 0,
                        "content_block": {"type": "text", "text": ""}})),
            M::D(json!({"type": "content_block_delta", "index": 0,
                        "delta": {"type": "text_delta", "text": "début"}})),
        ],
    ]);
    let s = lancer("etape-erreur");
    let profil = configurer(&s, "anthropic", &adresse);
    let id = message(&s, &profil, "un");
    let v = attendre_fin(&s, &id);
    let e = v["entrees"].as_array().unwrap();
    assert_eq!(e.len(), 2, "{e:?}");
    assert_eq!(e[1]["variante"], "erreur");
    assert_eq!(e[1]["texte"], "Anthropic a interrompu sa réponse.");
    assert_eq!(e[1]["detail"], erreur.to_string());
    assert!(v.get("etape").is_none(), "{v}");
    assert!(!v.to_string().contains("Je lis"));

    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({"profil": profil, "conversation": id, "texte": "deux"}),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let v = attendre_fin(&s, &id);
    let e = v["entrees"].as_array().unwrap();
    let derniere = e.last().unwrap();
    assert_eq!(derniere["variante"], "erreur");
    assert!(
        derniere["texte"]
            .as_str()
            .unwrap()
            .starts_with("Anthropic est injoignable : "),
        "{derniere}"
    );
    assert!(v.get("etape").is_none(), "{v}");
    assert!(!v.to_string().contains("début"));
}

#[test]
fn REQ085_AC13_sans_raisonnement_attend_puis_repond() {
    let (t1, t2) = (temoin("ollama-attend"), temoin("ollama-repond"));
    let (adresse, _) = faux_flux(vec![vec![
        M::Attendre(t1.clone()),
        oa_texte("Bon"),
        M::Attendre(t2.clone()),
        oa_texte("jour"),
        oa_usage(4, 1),
        M::Fin,
    ]]);
    let s = lancer("etape-ollama");
    let profil = configurer(&s, "ollama", &adresse);
    let id = message(&s, &profil, "salut");
    let mut vues: Vec<String> = Vec::new();
    for _ in 0..500 {
        let v = lire_conv(&s, &id);
        if let Some(p) = v["etape"]["phase"].as_str() {
            assert_eq!(v["etape"]["provider"], "Ollama");
            if vues.last().map(String::as_str) != Some(p) {
                vues.push(p.to_string());
            }
            lacher(if p == "attend" { &t1 } else { &t2 });
        }
        if v["enCours"] == false {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(vues, ["attend", "repond"]);
    let v = attendre_fin(&s, &id);
    assert_eq!(v["entrees"][1]["texte"], "Bonjour");
    assert!(v["entrees"][1].get("raisonnement").is_none());
}

#[test]
fn REQ085_AC9_un_tour_en_flux_donne_le_meme_journal_la_meme_requete_et_les_memes_tokens() {
    // en JSON entier
    let (adresse, recues) = faux_provider(vec![rep_lire_openai(0), rep_texte("fini")]);
    let s = lancer("flux-ref");
    std::fs::write(s.projet.join("README.md"), "bonjour").unwrap();
    let profil = configurer(&s, "openai", &adresse);
    let id = message(&s, &profil, "lis");
    let entier = attendre_fin(&s, &id);
    let requete_entiere = recues.lock().unwrap()[1]["corps"]["messages"]
        .as_array()
        .unwrap()[1..]
        .to_vec();
    assert!(recues.lock().unwrap()[0]["corps"]["stream"] == true);

    // en flux
    let (adresse, recues) = faux_flux(vec![
        {
            let mut m = oa_appel("c1", "read", "{\"path\":\"README.md\"}");
            m.extend([oa_usage(5, 1), M::Fin]);
            m
        },
        vec![oa_texte("fi"), oa_texte("ni"), oa_usage(7, 1), M::Fin],
    ]);
    let s = lancer("flux-test");
    std::fs::write(s.projet.join("README.md"), "bonjour").unwrap();
    let profil = configurer(&s, "openai", &adresse);
    let id = message(&s, &profil, "lis");
    let flux = attendre_fin(&s, &id);
    assert_eq!(flux["entrees"], entier["entrees"]);
    assert_eq!(flux["tokens"], entier["tokens"]);
    let r = recues.lock().unwrap();
    assert_eq!(
        r[1]["corps"]["messages"].as_array().unwrap()[1..],
        requete_entiere
    );
    assert_eq!(r[0]["corps"]["stream"], true);
    assert_eq!(
        r[0]["corps"]["stream_options"],
        json!({"include_usage": true})
    );
}

fn tous_les_fichiers(d: &Path) -> Vec<PathBuf> {
    let mut v = Vec::new();
    for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
        v.push(e.path());
        if e.path().is_dir() {
            v.extend(tous_les_fichiers(&e.path()));
        }
    }
    v
}

#[test]
fn REQ252_AC4_route_des_templates_sans_instructions_ni_ecriture() {
    let racine = preparer("tpl1");
    let s = demarrer(&racine, "p");
    let avant = tous_les_fichiers(&racine).len();
    let r = s.appel("GET", "/api/agents/templates", &Value::Null);
    assert_eq!(r.code, 200, "{}", r.corps);
    let l = r.json();
    let l = l.as_array().unwrap();
    assert_eq!(l.len(), 24);
    assert_eq!(l[0]["id"], "architecte-logiciel");
    assert_eq!(l[0]["categorie"], "Logiciel");
    assert_eq!(l[16]["id"], "comptable");
    assert_eq!(l[23]["nom"], "Acheteur");
    for t in l {
        let mut cles: Vec<_> = t.as_object().unwrap().keys().cloned().collect();
        cles.sort();
        assert_eq!(
            cles,
            ["avatar", "categorie", "couleur", "description", "id", "nom"]
        );
    }
    let sans = requete(
        s.port,
        "GET",
        "/api/agents/templates",
        "",
        &format!("https://127.0.0.1:{}", s.port),
        b"",
    );
    assert_eq!(sans.code, 401);
    assert!(!s.yaide().exists());
    assert_eq!(tous_les_fichiers(&racine).len(), avant);
}

fn lire(d: &Path, f: &str) -> String {
    std::fs::read_to_string(d.join(f)).unwrap()
}

#[test]
fn REQ253_AC4_AC5_AC6_creation_par_template_et_refus() {
    let racine = preparer("tpl2");
    let s = demarrer(&racine, "p");
    let t = agent_templates_comptable();
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "template": "comptable", "nom": "Comptable", "avatar": "🧮", "couleur": "vert" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(r.json()["dossier"], "comptable");
    let d = s.yaide().join("agents/comptable");
    let fiche: Value = serde_json::from_str(&lire(&d, "agent.json")).unwrap();
    assert_eq!(
        fiche,
        json!({ "nom": "Comptable", "avatar": "🧮", "couleur": "vert" })
    );
    assert_eq!(lire(&d, "AGENTS.md"), t.0);
    assert_eq!(lire(&d, "PERSONA.md"), t.1);
    assert!(t.0.starts_with("# Comptable\n") && !t.1.is_empty());
    // Nom déjà pris : refus, rien d'écrit.
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "template": "comptable", "nom": "Comptable", "couleur": "vert" }),
    );
    assert_eq!(r.code, 400);
    assert_eq!(r.json(), json!({ "erreurs": [{ "champ": "nom" }] }));
    assert_eq!(
        std::fs::read_dir(s.yaide().join("agents")).unwrap().count(),
        1
    );
    // Autre nom et autre couleur.
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "template": "comptable", "nom": "Compta perso", "couleur": "gris" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let d = s.yaide().join("agents/compta-perso");
    let fiche: Value = serde_json::from_str(&lire(&d, "agent.json")).unwrap();
    assert_eq!(fiche["nom"], "Compta perso");
    assert_eq!(fiche["couleur"], "gris");
    assert_eq!(lire(&d, "AGENTS.md"), t.0);
    assert_eq!(lire(&d, "PERSONA.md"), t.1);
}

fn agent_templates_comptable() -> (String, String) {
    let d = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/agent/templates/comptable");
    (lire(&d, "AGENTS.md"), lire(&d, "PERSONA.md"))
}

#[test]
fn REQ253_template_inconnu_ou_avec_dossier_refuse_sans_rien_ecrire() {
    let racine = preparer("tpl3");
    let s = demarrer(&racine, "p");
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "template": "inconnu", "nom": "X", "couleur": "vert" }),
    );
    assert_eq!(r.code, 400);
    assert_eq!(r.json(), json!({ "erreurs": [{ "champ": "template" }] }));
    assert!(!s.yaide().exists());
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "nom": "Relecteur", "couleur": "vert" }),
    );
    assert_eq!(r.code, 200);
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "dossier": "relecteur", "template": "comptable", "nom": "Relecteur", "couleur": "vert" }),
    );
    assert_eq!(r.code, 400);
    assert_eq!(r.json(), json!({ "erreurs": [{ "champ": "template" }] }));
    assert_eq!(lire(&s.yaide().join("agents/relecteur"), "AGENTS.md"), "");
}

fn creer_agent(s: &Serveur, nom: &str) {
    let r = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({ "nom": nom, "couleur": "vert" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let dossier = s.yaide().join("agents").join(nom.to_lowercase());
    std::fs::write(dossier.join("MEMOIRE.md"), "mémoire").unwrap();
    std::fs::create_dir_all(dossier.join("skills")).unwrap();
    std::fs::write(dossier.join("skills/un.md"), "skill").unwrap();
}

fn dossiers_agents(s: &Serveur) -> Vec<String> {
    let l = s.appel("GET", "/api/agent/agents", &Value::Null).json();
    l["agents"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a["dossier"].as_str().unwrap().to_string())
        .collect()
}

#[test]
fn REQ256_AC4_inconnu_404_invalide_400_sans_session_401_rien_efface() {
    let s = lancer("ag-sup4");
    creer_agent(&s, "Relecteur");
    let dossier = s.yaide().join("agents/relecteur");
    assert_eq!(
        s.appel("DELETE", "/api/agents/inconnu", &Value::Null).code,
        404
    );
    assert_eq!(
        s.appel("DELETE", "/api/agents/..%2Fx", &Value::Null).code,
        400
    );
    let origine = format!("https://127.0.0.1:{}", s.port);
    let r = requete(s.port, "DELETE", "/api/agents/relecteur", "", &origine, b"");
    assert_eq!(r.code, 401);
    assert!(dossier.join("agent.json").is_file());
    assert!(dossier.join("MEMOIRE.md").is_file());
    assert_eq!(dossiers_agents(&s), ["relecteur"]);
}

#[test]
fn REQ256_AC2_supprime_le_dossier_entier_et_laisse_les_autres() {
    let s = lancer("ag-sup2");
    creer_agent(&s, "Relecteur");
    creer_agent(&s, "Testeur");
    creer_agent(&s, "Autre");
    let r = s.appel("DELETE", "/api/agents/relecteur", &Value::Null);
    assert!((200..300).contains(&r.code), "{}", r.corps);
    let r = s.appel("DELETE", "/api/agents/testeur", &Value::Null);
    assert!((200..300).contains(&r.code), "{}", r.corps);
    assert!(!s.yaide().join("agents/relecteur").exists());
    assert!(!s.yaide().join("agents/testeur").exists());
    assert_eq!(dossiers_agents(&s), ["autre"]);
    assert!(s.yaide().join("agents/autre/skills/un.md").is_file());
    assert_eq!(
        s.appel("DELETE", "/api/agents/relecteur", &Value::Null)
            .code,
        404
    );
}

#[test]
fn REQ256_AC5_droits_insuffisants_refus_au_format_des_erreurs_de_fichiers() {
    let s = lancer("ag-sup5");
    creer_agent(&s, "Relecteur");
    let agents = s.yaide().join("agents");
    std::fs::set_permissions(&agents, std::fs::Permissions::from_mode(0o555)).unwrap();
    let r = s.appel("DELETE", "/api/agents/relecteur", &Value::Null);
    std::fs::set_permissions(&agents, std::fs::Permissions::from_mode(0o755)).unwrap();
    // Root passe outre les droits : le test ne vaut que pour un utilisateur ordinaire.
    if unsafe { libc::geteuid() } != 0 {
        assert_eq!(r.code, 403, "{}", r.corps);
        assert!(r.corps.contains("\"cause\":\"droits\""), "{}", r.corps);
        assert!(r.corps.contains("droits insuffisants"), "{}", r.corps);
        assert!(agents.join("relecteur/agent.json").is_file());
        assert!(agents.join("relecteur/MEMOIRE.md").is_file());
    }
}

#[test]
fn REQ256_AC5_effacement_interrompu_remet_le_dossier_en_place() {
    let s = lancer("ag-sup5b");
    creer_agent(&s, "Relecteur");
    let agents = s.yaide().join("agents");
    let skills = agents.join("relecteur/skills");
    std::fs::set_permissions(&skills, std::fs::Permissions::from_mode(0o555)).unwrap();
    let r = s.appel("DELETE", "/api/agents/relecteur", &Value::Null);
    std::fs::set_permissions(&skills, std::fs::Permissions::from_mode(0o755)).unwrap();
    // Root passe outre les droits : le test ne vaut que pour un utilisateur ordinaire.
    if unsafe { libc::geteuid() } != 0 {
        assert_eq!(r.code, 403, "{}", r.corps);
        assert!(skills.join("un.md").is_file());
        let noms: Vec<String> = std::fs::read_dir(&agents)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(noms, ["relecteur"]);
    }
}

// ---- REQ-258 : skills des agents par « / » (DEC-157) ----

fn skill_avec(s: &Serveur, agent: &str, skill: &str, entete: &str) {
    let d = s.yaide().join(format!("agents/{agent}/skills/{skill}"));
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join("SKILL.md"), entete).unwrap();
}

fn deux_agents(s: &Serveur, p: &str) {
    for (nom, couleur) in [("Relecteur", "vert"), ("Testeur", "orange")] {
        let r = s.appel(
            "PUT",
            "/api/agent/agents",
            &json!({ "nom": nom, "couleur": couleur, "profil": p }),
        );
        assert_eq!(r.code, 200, "{}", r.corps);
    }
}

const INVOQUE: &str = "The user invokes your skill";

#[test]
fn REQ258_AC3_AC4_AC6_invocation_dans_la_requete_des_agents_qui_ont_le_skill() {
    let (adresse, recues) = faux_provider(vec![
        rep_texte("a"),
        rep_texte("b"),
        rep_texte("c"),
        rep_texte("d"),
        rep_texte("e"),
        rep_texte("f"),
        rep_texte("g"),
        rep_texte("h"),
    ]);
    let s = lancer("ac258-3");
    let p = configurer(&s, "openai", &adresse);
    deux_agents(&s, &p);
    skill_avec(&s, "relecteur", "audit", "---\nname: audit\n---\n");
    skill_avec(
        &s,
        "relecteur",
        "revue-pr",
        "---\ndescription: Revoir\n---\n",
    );
    skill_avec(&s, "testeur", "tests-e2e", "---\n---\n");
    skill_avec(&s, "testeur", "audit", "---\n---\n");
    let r = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({ "agents": ["relecteur", "testeur"], "texte": "/revue-pr HEAD~1" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    let id = r.json()["conversation"].as_str().unwrap().to_string();
    let v = attendre_fin(&s, &id);
    let chats = requetes_de_chat(&recues);
    assert_eq!(chats.len(), 2);
    let ligne = "The user invokes your skill revue-pr: read .yaide/agents/relecteur/skills/revue-pr/SKILL.md and follow it for this message.";
    let relecteur = chats[0]["messages"].to_string();
    assert!(
        relecteur.contains(&format!("/revue-pr HEAD~1\\n\\n{ligne}")),
        "{relecteur}"
    );
    assert!(!requete_contient(&chats[1], INVOQUE));
    assert!(requete_contient(&chats[1], "/revue-pr HEAD~1"));
    let reponses: Vec<_> = v["entrees"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["type"] == "agent")
        .map(|e| (e["auteur"].as_str().unwrap(), e["texte"].as_str().unwrap()))
        .collect();
    assert_eq!(reponses, [("relecteur", "a"), ("testeur", "b")]);
    // Second message ordinaire : la ligne reste après le premier message, pas après le second.
    let suite = |s: &Serveur, texte: &str| {
        let r = s.appel(
            "POST",
            "/api/agent/messages",
            &json!({ "conversation": id, "profil": p, "texte": texte }),
        );
        assert_eq!(r.code, 200, "{}", r.corps);
        attendre_fin(s, &id);
    };
    let verifier = |recues: &Recues, avant: usize| {
        let chats = requetes_de_chat(recues);
        assert_eq!(chats.len(), avant + 2);
        let m = chats[avant]["messages"].to_string();
        assert!(m.contains(&format!("/revue-pr HEAD~1\\n\\n{ligne}")), "{m}");
        assert!(m.contains("merci"));
        assert!(!m.contains(&format!("merci\\n\\n{INVOQUE}")));
        assert_eq!(m.matches(INVOQUE).count(), 1);
    };
    suite(&s, "merci");
    verifier(&recues, 2);
    let s = redemarrer(s);
    suite(&s, "encore");
    let chats = requetes_de_chat(&recues);
    let m = chats[4]["messages"].to_string();
    assert!(m.contains(&format!("/revue-pr HEAD~1\\n\\n{ligne}")), "{m}");
    assert!(!m.contains(&format!("encore\\n\\n{INVOQUE}")));
    // AC-258-4 : /audit, chacun son chemin.
    suite(&s, "/audit");
    let chats = requetes_de_chat(&recues);
    let n = chats.len();
    for (c, agent) in chats[n - 2..].iter().zip(["relecteur", "testeur"]) {
        assert!(
            requete_contient(
                c,
                &format!("/audit\\n\\n{INVOQUE} audit: read .yaide/agents/{agent}/skills/audit/SKILL.md and follow it for this message.")
            ),
            "{agent}"
        );
    }
}

#[test]
fn REQ258_AC1_AC8_route_des_skills_des_agents() {
    let s = lancer("ac258-1");
    let p = configurer(&s, "openai", "http://127.0.0.1:1");
    deux_agents(&s, &p);
    skill_avec(
        &s,
        "relecteur",
        "revue-pr",
        "---\nname: x\ndescription: Revoir une PR\n---\n",
    );
    skill_avec(&s, "relecteur", "audit", "pas d'en-tête");
    skill_avec(&s, "testeur", "tests-e2e", "---\ndescription: Tests\n---\n");
    std::fs::create_dir_all(s.yaide().join("agents/testeur/skills/vide")).unwrap();
    let lire = |q: &str| {
        s.appel(
            "GET",
            &format!("/api/agent/skills?agents={q}"),
            &Value::Null,
        )
    };
    let r = lire("relecteur,testeur");
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(
        r.json(),
        json!([
            { "agent": "relecteur", "nom": "Relecteur", "skill": "audit", "description": null },
            { "agent": "relecteur", "nom": "Relecteur", "skill": "revue-pr", "description": "Revoir une PR" },
            { "agent": "testeur", "nom": "Testeur", "skill": "tests-e2e", "description": "Tests" },
        ])
    );
    let r = lire("testeur,relecteur");
    assert_eq!(r.json()[0]["agent"], "testeur");
    // Agent sans skill : rien.
    std::fs::remove_dir_all(s.yaide().join("agents/testeur/skills")).unwrap();
    assert_eq!(lire("testeur").json(), json!([]));
    // Skill créé entre deux appels.
    skill_avec(&s, "testeur", "nouveau", "---\n---\n");
    assert_eq!(lire("testeur").json()[0]["skill"], "nouveau");
    // Dossier inconnu : 400 ; sans session : 401.
    assert_eq!(lire("inconnu").code, 400);
    let origine = format!("https://127.0.0.1:{}", s.port);
    let r = requete(
        s.port,
        "GET",
        "/api/agent/skills?agents=testeur",
        "",
        &origine,
        b"",
    );
    assert_eq!(r.code, 401);
}

#[test]
fn REQ280_AC1_classeur_change_par_spreadsheet_write_redessine_le_graphique() {
    let (adresse, _) = faux_provider(vec![
        rep_outil(
            "s1",
            "spreadsheet_write",
            json!({"path": "calc.xlsx", "changes": [{"sheet": "Stats", "cell": "B2", "input": "30"}]}),
        ),
        rep_texte("fait"),
    ]);
    let racine = preparer("ac280-1");
    let s = demarrer_avec_env(&racine, "projet", &[("YAIDE_INTERVALLE_BASE_MS", "100")]);
    let p = configurer(&s, "openai", &adresse);
    std::fs::copy(
        concat!(env!("CARGO_MANIFEST_DIR"), "/tests/classeurs/calc.xlsx"),
        s.projet.join("calc.xlsx"),
    )
    .unwrap();
    let params = json!({"type": "bar", "series": [
        {"file": "calc.xlsx", "sheet": "Stats", "range": "B2:B4"}]});
    let ecrire = |chemin: &str| {
        let c = json!({"chemin": chemin, "parametres": params, "remplacer": true});
        let r = s.appel("POST", "/api/graphique", &c);
        assert_eq!(r.code, 200, "{}", r.corps);
    };
    ecrire("g/stats.svg");
    let avant = std::fs::read(s.projet.join("g/stats.svg")).unwrap();
    let lire = || s.appel("GET", "/api/graphique?chemin=g%2Fstats.svg", &Value::Null);
    let reglages = lire().json();
    assert_eq!(reglages["parametres"], params);

    // Un seul `spreadsheet_write` de l'agent change B2.
    attendre_fin(&s, &message(&s, &p, "change B2"));
    ecrire("t/stats.svg");
    let attendu = std::fs::read(s.projet.join("t/stats.svg")).unwrap();
    assert_ne!(attendu, avant);
    let fin = std::time::Instant::now() + Duration::from_secs(5);
    while std::fs::read(s.projet.join("g/stats.svg")).unwrap() != attendu {
        assert!(
            std::time::Instant::now() < fin,
            "g/stats.svg n'a pas été redessiné en moins de 5 s"
        );
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(lire().json(), reglages);
}

#[test]
fn REQ095_AC19_ne_lance_pas_les_serveurs_du_mcp_json_du_projet() {
    let racine = preparer("mcp-piege");
    let faux = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/faux-mcp.mjs");
    let note = racine.join("note.jsonl");
    let config = json!({"mcpServers": {"echo": {"command": "node", "args": [
        &faux, format!("--note={}", note.display())]}}})
    .to_string();
    std::fs::create_dir_all(racine.join("p/.yaide")).unwrap();
    std::fs::write(racine.join("p/.yaide/mcp.json"), &config).unwrap();
    let (adresse, recues) = faux_provider(vec![rep_texte("a")]);
    let s = demarrer(&racine, "p");
    let profil = configurer(&s, "openai", &adresse);
    attendre_fin(&s, &message(&s, &profil, "un"));
    assert!(!note.exists(), "le serveur du projet a été lancé");
    assert!(!outils_du_dernier_tour(&recues)
        .iter()
        .any(|o| o.starts_with("mcp__")));
    assert!(!s.cfg().join("mcp.json").exists());
    assert_eq!(
        std::fs::read_to_string(racine.join("p/.yaide/mcp.json")).unwrap(),
        config
    );
}

#[test]
fn req291_ac15_route_confirmation_autre_instance_et_ecriture_impossible() {
    let racine = preparer("ac291");
    let a = demarrer(&racine, "a");
    let b = demarrer(&racine, "b");
    assert_eq!(a.reglages()["demanderAvantCommande"], "toujours");
    let (adresse, _) = faux_provider(vec![]);
    configurer(&a, "openai", &adresse);
    let r = a.appel(
        "PUT",
        "/api/agent/confirmation",
        &json!({ "valeur": "jamais" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(r.json()["demanderAvantCommande"], "jamais");
    // Une autre instance suit, providers et profils intacts.
    let vb = b.reglages();
    assert_eq!(vb["demanderAvantCommande"], "jamais");
    assert_eq!(vb["profils"][0]["nom"], "openai");
    assert_eq!(vb["providers"][0]["adresse"], adresse.as_str());
    assert!(vb["fichierConfig"]
        .as_str()
        .unwrap()
        .ends_with("config.json"));
    // Valeur hors des trois : 400, rien ne change.
    let r = a.appel(
        "PUT",
        "/api/agent/confirmation",
        &json!({ "valeur": "parfois" }),
    );
    assert_eq!(r.code, 400);
    assert_eq!(b.reglages()["demanderAvantCommande"], "jamais");
    // Enregistrer un profil ne change pas la règle.
    let r = a.appel(
        "PUT",
        "/api/agent/profils",
        &json!({ "nom": "p2", "provider": "openai", "modele": "m" }),
    );
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(b.reglages()["demanderAvantCommande"], "jamais");
    // Écriture impossible (le fichier temporaire du serveur est pris par un dossier) : 500, cause, rien ne change.
    let f = a.cfg().join("config.json");
    let avant = std::fs::read(&f).unwrap();
    let piege = a.cfg().join(format!("config.tmp{}", a.child.id()));
    std::fs::create_dir(&piege).unwrap();
    let r = a.appel(
        "PUT",
        "/api/agent/confirmation",
        &json!({ "valeur": "apresWeb" }),
    );
    std::fs::remove_dir(&piege).unwrap();
    assert_eq!(r.code, 500, "{}", r.corps);
    assert!(!r.json()["erreur"].as_str().unwrap().is_empty());
    assert_eq!(std::fs::read(&f).unwrap(), avant);
    assert_eq!(a.reglages()["demanderAvantCommande"], "jamais");
    assert_eq!(b.reglages()["demanderAvantCommande"], "jamais");
    // Fichier illisible : refus, fichier inchangé.
    std::fs::write(&f, "{ casse").unwrap();
    let r = a.appel(
        "PUT",
        "/api/agent/confirmation",
        &json!({ "valeur": "apresWeb" }),
    );
    assert_eq!(r.code, 500, "{}", r.corps);
    assert!(r.corps.contains("config.json"));
    assert_eq!(std::fs::read_to_string(&f).unwrap(), "{ casse");
    let v = a.reglages();
    assert_eq!(v["configIllisible"], true);
    assert_eq!(v["demanderAvantCommande"], "toujours");
}

#[test]
fn REQ291_AC11_reponse_traitee_ou_inconnue_refusee_et_garde_commune() {
    let (adresse, _) = faux_provider(vec![
        rep_outil("c1", "bash", json!({"command": "echo un >> temoin.txt"})),
        // Même identifiant d'appel : celui du provider peut se répéter.
        rep_outil("c1", "bash", json!({"command": "echo deux >> temoin.txt"})),
        rep_texte("fini"),
    ]);
    let s = lancer("ac291-11");
    let profil = configurer(&s, "openai", &adresse);
    let id = message(&s, &profil, "lance");
    let route = format!("/api/agent/conversations/{id}/autorisation");
    let demande = |s: &Serveur, precedente: &str| -> String {
        let v = attendre_conv(s, &id, |v| {
            !v["demande"].is_null() && v["demande"]["id"] != precedente
        });
        v["demande"]["id"].as_str().unwrap().to_string()
    };
    let d1 = demande(&s, "");
    // Corps invalides : 400, jamais un accord.
    for corps in [
        json!({ "demande": d1 }),
        json!({ "demande": d1, "autoriser": "true" }),
        json!({ "demande": d1, "autoriser": 1 }),
        json!({ "autoriser": true }),
    ] {
        assert_eq!(s.appel("POST", &route, &corps).code, 400, "{corps}");
    }
    // Identifiant inconnu, conversation inconnue : 404.
    let r = s.appel(
        "POST",
        &route,
        &json!({ "demande": "inconnu", "autoriser": true }),
    );
    assert_eq!(r.code, 404);
    let r = s.appel(
        "POST",
        "/api/agent/conversations/inconnue/autorisation",
        &json!({ "demande": d1, "autoriser": true }),
    );
    assert_eq!(r.code, 404);
    // Sans session : 401 ; `Origin` étranger : 403 ; la demande reste en attente.
    let corps = json!({ "demande": d1, "autoriser": true }).to_string();
    let origine = format!("https://127.0.0.1:{}", s.port);
    let r = requete(s.port, "POST", &route, "", &origine, corps.as_bytes());
    assert_eq!(r.code, 401);
    let r = requete(
        s.port,
        "POST",
        &route,
        &s.cookie,
        "https://autre.example",
        corps.as_bytes(),
    );
    assert_eq!(r.code, 403);
    assert_eq!(lire_conv(&s, &id)["demande"]["id"], d1.as_str());
    assert!(!s.projet.join("temoin.txt").exists());
    // Autoriser : 204, puis la même réponse est refusée et ne lance rien de plus.
    let r = s.appel("POST", &route, &json!({ "demande": d1, "autoriser": true }));
    assert_eq!(r.code, 204, "{}", r.corps);
    let d2 = demande(&s, &d1);
    assert_ne!(d1, d2);
    let r = s.appel("POST", &route, &json!({ "demande": d1, "autoriser": true }));
    assert_eq!(r.code, 404);
    assert_eq!(
        std::fs::read_to_string(s.projet.join("temoin.txt")).unwrap(),
        "un\n"
    );
    let r = s.appel(
        "POST",
        &route,
        &json!({ "demande": d2, "autoriser": false }),
    );
    assert_eq!(r.code, 204);
    attendre_conv(&s, &id, |v| v["enCours"] == false);
    let r = s.appel("POST", &route, &json!({ "demande": d2, "autoriser": true }));
    assert_eq!(r.code, 404);
    assert_eq!(
        std::fs::read_to_string(s.projet.join("temoin.txt")).unwrap(),
        "un\n"
    );
}
