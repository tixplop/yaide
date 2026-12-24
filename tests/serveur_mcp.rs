#![allow(non_snake_case)]
use crate::commun;
use commun::mcp::{curl, port_yaide, Client};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::time::Duration;

const EXE: &str = env!("CARGO_BIN_EXE_yaide");

pub(crate) struct Inst {
    child: Child,
    pub(crate) port: u16,
    pub(crate) cookie: String,
    pub(crate) projet: PathBuf,
    racine: PathBuf,
    lignes: Vec<String>,
}

impl Drop for Inst {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Inst {
    fn api(
        &self,
        methode: &str,
        chemin: &str,
        cookie: bool,
        origine: &str,
        corps: &Value,
    ) -> (u16, String) {
        let mut a = vec![
            "-X".to_string(),
            methode.to_string(),
            format!("https://127.0.0.1:{}{chemin}", self.port),
        ];
        if !origine.is_empty() {
            a.extend(["-H".into(), format!("Origin: {origine}")]);
        }
        if cookie {
            a.extend(["-H".into(), format!("Cookie: {}", self.cookie)]);
        }
        let c = if corps.is_null() {
            String::new()
        } else {
            corps.to_string()
        };
        let (code, _, rep) = curl(&a, c.as_bytes());
        (code, rep)
    }
    fn appel(&self, methode: &str, chemin: &str, corps: &Value) -> (u16, Value) {
        let (code, rep) = self.api(
            methode,
            chemin,
            true,
            &format!("https://127.0.0.1:{}", self.port),
            corps,
        );
        (code, serde_json::from_str(&rep).unwrap_or(Value::Null))
    }
    /// Le jeton du serveur MCP, lu dans le dossier de configuration de l'instance.
    pub(crate) fn jeton(&self) -> String {
        std::fs::read_to_string(self.racine.join("cfg/yaide/mcp-jeton"))
            .expect("mcp-jeton")
            .trim()
            .to_string()
    }
    pub(crate) fn mcp(&self) -> u16 {
        let l = self
            .lignes
            .iter()
            .find(|l| l.starts_with("Serveur MCP : "))
            .expect("pas de ligne MCP");
        l.trim_end_matches("/mcp")
            .rsplit(':')
            .next()
            .unwrap()
            .parse()
            .unwrap()
    }
}

pub(crate) fn racine(nom: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("serveur-mcp-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let d = d.canonicalize().unwrap();
    crate::commun::definir_mot_de_passe(&d.join("cfg"));
    d
}

/// Lance Yaide sur le port `port` et lit sa sortie jusqu'à la ligne du serveur MCP.
fn lancer(racine: &Path, port: u16) -> Inst {
    lancer_avec_path(racine, port, None)
}

/// Comme `lancer`, avec `PATH` remplacé si `path` est donné.
fn lancer_avec_path(racine: &Path, port: u16, path: Option<&str>) -> Inst {
    lancer_avec_env(racine, port, path, &[])
}

/// Comme `lancer_avec_path`, avec des variables d'environnement de plus.
pub(crate) fn lancer_avec_env(
    racine: &Path,
    port: u16,
    path: Option<&str>,
    env: &[(&str, &str)],
) -> Inst {
    lancer_dans(racine, "projet", port, path, env)
}

/// Une instance sur le projet `nom` de `racine` : la configuration reste celle de `racine`.
fn lancer_projet(racine: &Path, nom: &str, port: u16) -> Inst {
    lancer_dans(racine, nom, port, None, &[])
}

fn lancer_dans(
    racine: &Path,
    nom: &str,
    port: u16,
    path: Option<&str>,
    env: &[(&str, &str)],
) -> Inst {
    let projet = racine.join(nom);
    std::fs::create_dir_all(&projet).unwrap();
    let mut commande = Command::new(EXE);
    commande
        .arg(&projet)
        .args(["--port", &port.to_string()])
        .env("XDG_CONFIG_HOME", racine.join("cfg"))
        .env("HOME", racine)
        .env("GIT_CEILING_DIRECTORIES", racine)
        .stdout(Stdio::piped());
    if let Some(p) = path {
        commande.env("PATH", p);
    }
    commande.envs(env.iter().copied());
    let mut child = commande.spawn().unwrap();
    let sortie: ChildStdout = child.stdout.take().unwrap();
    let mut lecteur = BufReader::new(sortie);
    let mut lignes = vec![];
    loop {
        let mut l = String::new();
        assert!(
            lecteur.read_line(&mut l).unwrap() > 0,
            "sortie close : {lignes:?}"
        );
        let l = l.trim_end().to_string();
        let fin = l.starts_with("Serveur MCP");
        lignes.push(l);
        if fin {
            break;
        }
    }
    // La sortie reste ouverte : Yaide ne doit pas dépendre d'elle.
    std::mem::forget(lecteur);
    let mut s = Inst {
        child,
        port,
        cookie: String::new(),
        projet,
        racine: racine.to_path_buf(),
        lignes,
    };
    let origine = format!("https://127.0.0.1:{port}");
    for _ in 0..1000 {
        if s.api("GET", "/api/info", false, "", &Value::Null).0 == 200 {
            let a = vec![
                "-i".to_string(),
                "-X".into(),
                "POST".into(),
                format!("https://127.0.0.1:{port}/api/connexion"),
                "-H".into(),
                format!("Origin: {origine}"),
            ];
            let (_, entetes, _) = curl(&a, b"mdp");
            let ligne = entetes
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

fn nouvelle(nom: &str) -> Inst {
    lancer(&racine(nom), port_yaide())
}

fn ecoute_loopback_seulement(port: u16) -> bool {
    let hex = format!("{port:04X}");
    let tcp = std::fs::read_to_string("/proc/net/tcp").unwrap_or_default()
        + &std::fs::read_to_string("/proc/net/tcp6").unwrap_or_default();
    let ecoutes: Vec<&str> = tcp
        .lines()
        .filter_map(|l| {
            let c: Vec<&str> = l.split_whitespace().collect();
            (c.len() > 3 && c[3] == "0A" && c[1].ends_with(&format!(":{hex}"))).then_some(c[1])
        })
        .collect();
    !ecoutes.is_empty() && ecoutes.iter().all(|a| a.starts_with("0100007F:"))
}

fn fichiers(d: &Path) -> Vec<String> {
    let mut v = vec![];
    fn parcourir(d: &Path, base: &Path, v: &mut Vec<String>) {
        if let Ok(it) = std::fs::read_dir(d) {
            for e in it.flatten() {
                let p = e.path();
                v.push(p.strip_prefix(base).unwrap().display().to_string());
                if p.is_dir() {
                    parcourir(&p, base, v);
                }
            }
        }
    }
    parcourir(d, d, &mut v);
    v.sort();
    v
}

#[test]
fn REQ189_AC1_AC3_adresse_affichee_initialize_loopback_avec_jeton_et_fichiers_attendus() {
    let s = nouvelle("ac1");
    let m = s.port + 1000;
    let jeton = s.jeton();
    assert_eq!(
        s.lignes.last().unwrap(),
        &format!("Serveur MCP : http://127.0.0.1:{m}/mcp")
    );
    assert!(ecoute_loopback_seulement(m));
    let avant = (
        fichiers(&s.racine.join("cfg")),
        fichiers(&s.projet.join(".yaide")),
    );
    let (mut c, code, v) = Client::ouvrir(m, &jeton, &[]);
    assert_eq!(code, 200, "{v}");
    assert!(v["result"]["capabilities"]["tools"].is_object(), "{v}");
    assert!(!c.outils().is_empty());
    let apres = (
        fichiers(&s.racine.join("cfg")),
        fichiers(&s.projet.join(".yaide")),
    );
    assert_eq!(avant, apres);
    // Dans la configuration, le serveur MCP n'a ajouté que le jeton et le fichier de Claude.
    let cfg = fichiers(&s.racine.join("cfg"));
    let ajoutes: Vec<&String> = cfg.iter().filter(|f| f.contains("mcp")).collect();
    assert_eq!(
        ajoutes,
        [
            &format!("yaide/mcp-claude-{m}.json"),
            &"yaide/mcp-jeton".to_string()
        ]
    );
}

#[test]
fn REQ189_AC2_port_occupe_puis_tous_occupes() {
    let p = port_yaide();
    let _a = std::net::TcpListener::bind(("127.0.0.1", p + 1000)).unwrap();
    let s = lancer(&racine("ac2a"), p);
    assert_eq!(
        s.lignes.last().unwrap(),
        &format!("Serveur MCP : http://127.0.0.1:{}/mcp", p + 1001)
    );
    assert_eq!(s.mcp(), p + 1001);
    assert_eq!(Client::ouvrir(p + 1001, &s.jeton(), &[]).1, 200);
    drop(s);

    let p = port_yaide();
    let _tous: Vec<_> = (p + 1000..=p + 1010)
        .map(|m| std::net::TcpListener::bind(("127.0.0.1", m)).unwrap())
        .collect();
    let s = lancer(&racine("ac2b"), p);
    let message = format!(
        "Serveur MCP indisponible : les ports {} à {} sont occupés.",
        p + 1000,
        p + 1010
    );
    assert_eq!(s.lignes.last().unwrap(), &message);
    assert_eq!(s.api("GET", "/", false, "", &Value::Null).0, 200);
    let (_, j) = s.appel("GET", "/api/journal", &Value::Null);
    let ligne = j["lignes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|l| l["message"] == message)
        .unwrap_or_else(|| panic!("{j}"));
    assert_eq!(ligne["severite"], "Erreur");
}

#[test]
fn REQ189_AC4_origin_etranger_et_host_refuses_sans_outil_lance() {
    let s = nouvelle("ac4");
    let m = s.mcp();
    let jeton = s.jeton();
    let (mut c, code, _) = Client::ouvrir(m, &jeton, &[]);
    assert_eq!(code, 200);
    for origine in [
        "http://exemple.test".to_string(),
        format!("https://localhost:{}", s.port),
        format!("http://127.0.0.1:{}", m + 1),
    ] {
        let o = [("Origin", origine.as_str())];
        assert_eq!(Client::ouvrir(m, &jeton, &o).1, 403, "{origine}");
        assert_eq!(c.requete(&o, "tools/list", json!({})).0, 403, "{origine}");
        let appel = json!({"name": "write", "arguments": {"path": "intrus.txt", "content": "x"}});
        assert_eq!(c.requete(&o, "tools/call", appel).0, 403, "{origine}");
    }
    assert!(!s.projet.join("intrus.txt").exists());
    for origine in [
        format!("http://127.0.0.1:{m}"),
        format!("http://localhost:{m}"),
    ] {
        let o = [("Origin", origine.as_str())];
        assert_eq!(Client::ouvrir(m, &jeton, &o).1, 200, "{origine}");
        assert_eq!(c.requete(&o, "tools/list", json!({})).0, 200, "{origine}");
    }
    let h = format!("exemple.test:{m}");
    let ho = [("Host", h.as_str())];
    assert_eq!(Client::ouvrir(m, &jeton, &ho).1, 403);
    let appel = json!({"name": "write", "arguments": {"path": "intrus.txt", "content": "x"}});
    assert_eq!(c.requete(&ho, "tools/call", appel).0, 403);
    assert!(!s.projet.join("intrus.txt").exists());
    for h in [format!("localhost:{m}"), "[::1]".to_string()] {
        let ho = [("Host", h.as_str())];
        assert_eq!(c.requete(&ho, "tools/list", json!({})).0, 200, "{h}");
    }
}

#[test]
fn REQ189_AC17_sans_jeton_mauvais_jeton_ou_autre_schema_401_sans_outil_lance() {
    let s = nouvelle("ac17");
    let m = s.mcp();
    let jeton = s.jeton();
    let (mut bon, code, _) = Client::ouvrir(m, &jeton, &[]);
    assert_eq!(code, 200);
    let faux = "0".repeat(64);
    let basic = format!("Basic {jeton}");
    let mauvais = format!("Bearer {faux}");
    let appel = json!({"name": "write", "arguments": {"path": "intrus.txt", "content": "x"}});
    // Un jeton vide : le client n'envoie aucun en-tête `Authorization`.
    let cas: [(&str, Option<&str>); 3] = [
        ("sans en-tête", None),
        ("mauvais jeton", Some(mauvais.as_str())),
        ("schéma Basic", Some(basic.as_str())),
    ];
    for (nom, valeur) in cas {
        let o: Vec<(&str, &str)> = valeur.map(|v| ("Authorization", v)).into_iter().collect();
        assert_eq!(Client::ouvrir(m, "", &o).1, 401, "initialize, {nom}");
        let mut c = Client {
            port: m,
            jeton: String::new(),
            session: bon.session.clone(),
        };
        assert_eq!(
            c.requete(&o, "tools/list", json!({})).0,
            401,
            "tools/list, {nom}"
        );
        assert_eq!(
            c.requete(&o, "tools/call", appel.clone()).0,
            401,
            "tools/call, {nom}"
        );
    }
    assert!(!s.projet.join("intrus.txt").exists());
    // Le bon jeton, lui, passe.
    assert!(!bon.outils().is_empty());
}

#[test]
fn REQ189_AC18_jeton_cree_une_fois_partage_et_renouvele_apres_suppression() {
    let racine = racine("ac18");
    let fichier = racine.join("cfg/yaide/mcp-jeton");
    // Premier lancement : le jeton est créé en droits 600, 64 caractères hexadécimaux.
    let a = lancer(&racine, port_yaide());
    let jeton = a.jeton();
    assert_eq!(jeton.len(), 64);
    assert!(jeton.chars().all(|c| c.is_ascii_hexdigit()), "{jeton}");
    assert_eq!(
        std::fs::metadata(&fichier).unwrap().permissions().mode() & 0o777,
        0o600
    );
    // Relancé : le même jeton, accepté.
    let pa = a.port;
    drop(a);
    let a = lancer(&racine, pa);
    assert_eq!(a.jeton(), jeton);
    assert_eq!(Client::ouvrir(a.mcp(), &jeton, &[]).1, 200);
    // Une deuxième instance, sur un autre projet : le même jeton, accepté par les deux.
    let b = lancer_projet(&racine, "autre", port_yaide());
    assert_eq!(b.jeton(), jeton);
    assert_eq!(Client::ouvrir(b.mcp(), &jeton, &[]).1, 200);
    assert_eq!(Client::ouvrir(a.mcp(), &jeton, &[]).1, 200);
    drop((a, b));
    // Deux instances lancées ensemble sans fichier : un seul jeton.
    std::fs::remove_file(&fichier).unwrap();
    let (pa, pb) = (port_yaide(), port_yaide());
    let (r1, r2) = (racine.clone(), racine.clone());
    let t1 = std::thread::spawn(move || lancer_projet(&r1, "un", pa));
    let t2 = std::thread::spawn(move || lancer_projet(&r2, "deux", pb));
    let (a, b) = (t1.join().unwrap(), t2.join().unwrap());
    let nouveau = a.jeton();
    assert_eq!(nouveau.len(), 64);
    assert_eq!(b.jeton(), nouveau);
    assert_eq!(Client::ouvrir(a.mcp(), &nouveau, &[]).1, 200);
    assert_eq!(Client::ouvrir(b.mcp(), &nouveau, &[]).1, 200);
    // Fichier supprimé puis Yaide relancé : un autre jeton, l'ancien est refusé.
    let pa = a.port;
    drop((a, b));
    std::fs::remove_file(&fichier).unwrap();
    let a = lancer_projet(&racine, "un", pa);
    assert_ne!(a.jeton(), nouveau);
    assert_eq!(Client::ouvrir(a.mcp(), &nouveau, &[]).1, 401);
    assert_eq!(Client::ouvrir(a.mcp(), &a.jeton(), &[]).1, 200);
}

#[test]
fn REQ257_AC8_deux_instances_deux_fichiers_de_claude_chacun_avec_son_adresse() {
    let racine = racine("ac257-8");
    let a = lancer_projet(&racine, "un", port_yaide());
    let b = lancer_projet(&racine, "deux", port_yaide());
    let jeton = a.jeton();
    assert_ne!(a.mcp(), b.mcp());
    for i in [&a, &b] {
        let m = i.mcp();
        let fichier = racine.join(format!("cfg/yaide/mcp-claude-{m}.json"));
        assert_eq!(
            std::fs::metadata(&fichier).unwrap().permissions().mode() & 0o777,
            0o600
        );
        let v: Value = serde_json::from_slice(&std::fs::read(&fichier).unwrap()).unwrap();
        assert_eq!(
            v,
            json!({"mcpServers": {"yaide": {"type": "http", "url": format!("http://127.0.0.1:{m}/mcp"),
                "headers": {"Authorization": format!("Bearer {jeton}")}}}})
        );
    }
}

#[test]
fn REQ189_AC19_le_jeton_n_est_ni_dans_la_sortie_ni_dans_le_journal() {
    let s = nouvelle("ac19");
    let jeton = s.jeton();
    assert!(
        s.lignes.iter().all(|l| !l.contains(&jeton)),
        "{:?}",
        s.lignes
    );
    // Un appel refusé et un appel accepté, puis le journal.
    let m = s.mcp();
    assert_eq!(Client::ouvrir(m, &"0".repeat(64), &[]).1, 401);
    assert_eq!(Client::ouvrir(m, &jeton, &[]).1, 200);
    let (code, journal) = s.api(
        "GET",
        "/api/journal",
        true,
        &format!("https://127.0.0.1:{}", s.port),
        &Value::Null,
    );
    assert_eq!(code, 200);
    assert!(journal.contains("Yaide v"), "{journal}");
    assert!(!journal.contains(&jeton));
}

type Recues = std::sync::Arc<std::sync::Mutex<Vec<Value>>>;

/// Faux provider : répond « ok » à une conversation et un vecteur à `/embeddings`.
fn faux_provider() -> (String, Recues) {
    use axum::body::Bytes;
    use axum::extract::State;
    use axum::http::Uri;
    async fn rep(State(r): State<Recues>, uri: Uri, corps: Bytes) -> String {
        let v: Value = serde_json::from_slice(&corps).unwrap_or(Value::Null);
        if uri.path().ends_with("/embeddings") {
            let n = v["input"].as_array().map_or(0, Vec::len);
            let data: Vec<Value> = (0..n)
                .map(|i| json!({"index": i, "embedding": [1.0, 0.0]}))
                .collect();
            return json!({ "data": data }).to_string();
        }
        r.lock().unwrap().push(v);
        json!({"choices": [{"message": {"content": "ok"}}],
               "usage": {"prompt_tokens": 7, "completion_tokens": 1}})
        .to_string()
    }
    let ecoute = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    ecoute.set_nonblocking(true).unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    let recues: Recues = Default::default();
    let r = recues.clone();
    std::thread::spawn(move || {
        tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(async move {
                let app = axum::Router::new().fallback(rep).with_state(r);
                let ecoute = tokio::net::TcpListener::from_std(ecoute).unwrap();
                axum::serve(ecoute, app).await.unwrap();
            });
    });
    (adresse, recues)
}

/// Enregistre le provider `openai` et un profil ; rend l'id du profil.
fn configurer(s: &Inst, adresse: &str, cle: &str) -> String {
    let (code, _) = s.appel(
        "PUT",
        "/api/agent/providers/openai",
        &json!({"adresse": adresse, "cle": cle}),
    );
    assert_eq!(code, 200);
    let (code, v) = s.appel(
        "PUT",
        "/api/agent/profils",
        &json!({"nom": "openai", "provider": "openai", "modele": "m"}),
    );
    assert_eq!(code, 200);
    v["profils"].as_array().unwrap()[0]["id"]
        .as_str()
        .unwrap()
        .to_string()
}

fn conversation(s: &Inst, profil: &str, recues: &Recues) -> Value {
    let avant = recues.lock().unwrap().len();
    let (code, v) = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({"profil": profil, "texte": "salut"}),
    );
    assert_eq!(code, 200);
    let id = v["conversation"].as_str().unwrap().to_string();
    for _ in 0..200 {
        let (_, c) = s.appel(
            "GET",
            &format!("/api/agent/conversations/{id}"),
            &Value::Null,
        );
        if c["enCours"] == false {
            return recues.lock().unwrap()[avant].clone();
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("le tour ne finit pas");
}

fn comparer(requete: &Value, outils: &[Value]) {
    let attendus: Vec<Value> = requete["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| {
            let f = &t["function"];
            json!({"name": f["name"], "description": f["description"], "inputSchema": f["parameters"]})
        })
        .collect();
    let obtenus: Vec<Value> = outils
        .iter()
        .map(|t| json!({"name": t["name"], "description": t["description"], "inputSchema": t["inputSchema"]}))
        .collect();
    assert!(!obtenus.is_empty());
    assert_eq!(obtenus, attendus);
}

#[test]
fn REQ189_AC5_liste_des_outils_identique_a_celle_d_une_conversation() {
    let s = nouvelle("ac5");
    let (adresse, recues) = faux_provider();
    let profil = configurer(&s, &adresse, "sk-x");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let outils = c.outils();
    let noms: Vec<&str> = outils.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert!(noms.contains(&"read") && noms.contains(&"subagent") && noms.contains(&"grep"));
    assert!(!noms
        .iter()
        .any(|n| n.starts_with("mcp__") || n.starts_with("knowledge")));
    comparer(&conversation(&s, &profil, &recues), &outils);
    // REQ254_AC1 : outils des templates dans `tools/list`
    assert!(noms.contains(&"list_agent_templates"));
    let save = outils.iter().find(|t| t["name"] == "save_agent").unwrap();
    assert_eq!(
        save["inputSchema"]["properties"]["template"]["type"],
        "string"
    );

    std::fs::write(s.projet.join("doc.md"), "du texte").unwrap();
    let (code, _) = s.appel(
        "PUT",
        "/api/connaissance/config",
        &json!({"provider": "openai", "modele": "m-embed"}),
    );
    assert_eq!(code, 200);
    let (code, _) = s.appel(
        "POST",
        "/api/connaissance/ajouts",
        &json!({"collection": "docs", "chemins": ["doc.md"]}),
    );
    assert_eq!(code, 202);
    for _ in 0..300 {
        let (_, a) = s.appel("GET", "/api/connaissance", &Value::Null);
        if !a["ajout"].is_null() && a["ajout"]["etat"] != "en_cours" {
            assert_eq!(a["ajout"]["etat"], "fini", "{a}");
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let outils = c.outils();
    let noms: Vec<&str> = outils.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert!(
        noms.contains(&"knowledge_list") && noms.contains(&"knowledge_search"),
        "{noms:?}"
    );
    comparer(&conversation(&s, &profil, &recues), &outils);
}

#[test]
fn REQ189_AC6_appels_d_outils_comme_pour_un_agent() {
    let s = nouvelle("ac6");
    // Un port libre puis fermé : la connexion est refusée aussitôt.
    let url = format!("http://127.0.0.1:{}", commun::port_libre());
    let profil = configurer(&s, &url, "sk-secret-123");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let (erreur, texte) = c.appeler("write", json!({"path": "notes/a.md", "content": "bonjour"}));
    assert!(!erreur, "{texte}");
    assert_eq!(
        std::fs::read_to_string(s.projet.join("notes/a.md")).unwrap(),
        "bonjour"
    );
    let (erreur, texte) = c.appeler("read", json!({"path": "notes/a.md"}));
    assert!(!erreur);
    assert_eq!(texte, "bonjour");
    let (erreur, texte) = c.appeler("read", json!({"path": "../x"}));
    assert!(erreur);
    assert_eq!(texte, "The path is outside the project.");
    // REQ236_AC6 : le même texte que pour un agent
    let (erreur, texte) = c.appeler("grep", json!({"pattern": "BONJOUR"}));
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "notes/a.md:1:1: bonjour");
    let (erreur, texte) = c.appeler("grep", json!({"pattern": "(", "regex": true}));
    assert!(
        erreur && texte.starts_with("Invalid regular expression: "),
        "{texte}"
    );
    let (erreur, texte) = c.appeler("bash", json!({"command": "exit 1"}));
    assert!(erreur, "{texte}");
    assert_eq!(texte, "Exit code: 1");
    let (erreur, texte) = c.appeler("save_agent", json!({"name": "Relecteur"}));
    assert!(!erreur, "{texte}");
    assert!(s.projet.join(".yaide/agents").is_dir());
    let (erreur, texte) = c.appeler("list_agents", json!({}));
    assert!(!erreur && texte.contains("Relecteur"), "{texte}");
    // REQ254_AC6 : templates listés, agent créé d'après `devops`
    let (erreur, texte) = c.appeler("list_agent_templates", json!({}));
    assert!(!erreur && texte.contains("\"id\":\"devops\""), "{texte}");
    let (erreur, texte) = c.appeler("save_agent", json!({"template": "devops"}));
    assert!(!erreur, "{texte}");
    assert!(s.projet.join(".yaide/agents/devops/AGENTS.md").is_file());
    let (erreur, texte) = c.appeler("list_agents", json!({}));
    assert!(
        !erreur && texte.contains("\"folder\":\"devops\""),
        "{texte}"
    );
    let (erreur, texte) = c.appeler("get_config", json!({}));
    assert!(!erreur, "{texte}");
    assert!(!texte.contains("sk-secret-123"));
    let vue: Value = serde_json::from_str(&texte).unwrap();
    let cfg = s.racine.join("cfg/yaide");
    assert_eq!(
        vue["files"],
        json!({"config": cfg.join("config.json"), "interface": s.projet.join(".yaide/interface.json"),
               "mcp": cfg.join("mcp.json")})
    );
    assert_eq!(
        vue["profiles"],
        json!([{"context_window": null, "default": true, "effort": null, "id": profil,
                "max_output_tokens": null, "model": "m", "name": "openai", "provider": "openai",
                "temperature": null}])
    );
    assert_eq!(
        vue["providers"][0],
        json!({"has_key": true, "id": "openai", "name": "OpenAI", "url": url})
    );
    assert_eq!(vue["mcp_servers"], json!([]));
    let (erreur, texte) = c.appeler("mcp__x__y", json!({}));
    assert!(erreur, "{texte}");
    let (erreur, _) = c.appeler("subagent", json!({"prompt": "x"}));
    assert!(erreur);
}

#[test]
fn REQ265_AC1_AC6_REQ277_AC1_classeurs_et_export_par_le_serveur_mcp() {
    let s = nouvelle("ac265");
    let (adresse, recues) = faux_provider();
    let profil = configurer(&s, &adresse, "sk-x");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let outils = c.outils();
    let noms: Vec<&str> = outils.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert!(
        noms.contains(&"spreadsheet_read") && noms.contains(&"spreadsheet_write"),
        "{noms:?}"
    );
    // Mêmes noms, descriptions et schémas que dans une conversation.
    comparer(&conversation(&s, &profil, &recues), &outils);
    // REQ277_AC1 : `markdown_export` est offert, `path` et `format` obligatoires, les six options.
    let export = outils
        .iter()
        .find(|t| t["name"] == "markdown_export")
        .expect("markdown_export offert");
    assert_eq!(export["inputSchema"]["required"], json!(["path", "format"]));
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
            export["inputSchema"]["properties"][cle]["enum"], valeurs,
            "{cle}"
        );
    }
    let ecriture = outils
        .iter()
        .find(|t| t["name"] == "spreadsheet_write")
        .unwrap();
    assert_eq!(
        ecriture["inputSchema"]["required"],
        json!(["path", "changes"])
    );
    let changes = json!([
        {"sheet": "Stats", "cell": "B2", "input": "2"},
        {"cell": "B3", "input": "3"},
        {"cell": "B4", "input": "=SUM(B2:B3)"},
        {"sheet": "Notes", "cell": "A1", "input": "4"},
        {"sheet": "Stats", "cell": "C1", "input": "=Notes!A1*2"}
    ]);
    let (erreur, texte) = c.appeler(
        "spreadsheet_write",
        json!({"path": "docs/calc.xlsx", "changes": changes}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(
        texte,
        "Wrote docs/calc.xlsx: 5 changes.\nStats!B2 = 2\nStats!B3 = 3\nStats!B4 = 5\nNotes!A1 = 4\nStats!C1 = 8"
    );
    assert!(s.projet.join("docs/calc.xlsx").is_file());
    let (erreur, texte) = c.appeler(
        "spreadsheet_read",
        json!({"path": "docs/calc.xlsx", "range": "B4:C4"}),
    );
    assert!(!erreur, "{texte}");
    let lu: Value = serde_json::from_str(&texte).unwrap();
    assert_eq!(lu["sheets"], json!(["Stats", "Notes"]));
    assert_eq!(lu["range"], "B4:C4");
    assert_eq!(
        lu["cells"],
        json!([{"cell": "B4", "input": "=SUM(B2:B3)", "value": 5}])
    );
    // Un refus : `isError`, avec la cause que reçoit un agent.
    let avant = std::fs::read(s.projet.join("docs/calc.xlsx")).unwrap();
    let (erreur, texte) = c.appeler(
        "spreadsheet_write",
        json!({"path": "docs/calc.xlsx", "changes": [{"cell": "A1", "input": "x"}, {"cell": "ZZ", "input": "1"}]}),
    );
    assert!(erreur);
    assert_eq!(texte, "changes[1]: Invalid cell reference: \"ZZ\".");
    assert_eq!(
        std::fs::read(s.projet.join("docs/calc.xlsx")).unwrap(),
        avant
    );
    let (erreur, texte) = c.appeler("spreadsheet_read", json!({"path": "calc.csv"}));
    assert!(erreur);
    assert_eq!(texte, "The path must end with .xlsx or .ods.");
}

/// Le SVG sans son élément `<metadata id="yaide-graphique">`.
fn sans_reglages(svg: &str) -> String {
    let d = svg.find("<metadata id=\"yaide-graphique\">").unwrap();
    let f = d + svg[d..].find("</metadata>").unwrap() + "</metadata>".len();
    format!("{}{}", &svg[..d], &svg[f..])
}

fn contient_octets(h: &[u8], aiguille: &[u8]) -> bool {
    h.windows(aiguille.len()).any(|w| w == aiguille)
}

#[test]
fn REQ272_AC1_AC2_AC3_REQ270_AC4_REQ274_AC1_AC4_graphiques_par_le_serveur_mcp() {
    // `PATH` vide : le dessin, PNG compris, ne dépend d'aucun programme de la machine.
    let s = lancer_avec_path(&racine("ac272"), port_yaide(), Some(""));
    let (adresse, recues) = faux_provider();
    let profil = configurer(&s, &adresse, "sk-x");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let outils = c.outils();
    let noms: Vec<&str> = outils.iter().map(|t| t["name"].as_str().unwrap()).collect();
    for nom in ["chart_write", "chart_read", "chart_refresh"] {
        assert!(noms.contains(&nom), "{nom} : {noms:?}");
    }
    comparer(&conversation(&s, &profil, &recues), &outils);
    let ventes = s.projet.join("ventes.csv");
    std::fs::write(&ventes, "mois,ventes\njan,10\nfév,20\nmar,15\n").unwrap();
    let params = json!({
        "type": "line", "title": "Bilan",
        "categories": ["jan", "fév", "mar"],
        "series": [
            {"name": "Ventes", "file": "ventes.csv", "range": "B2:B4"},
            {"name": "Sinus", "function": "sin(x)", "from": 0.5, "to": 6.5}
        ]
    });
    let avec_chemin = |chemin: &str| {
        let mut a = params.clone();
        a["path"] = json!(chemin);
        a
    };
    let (erreur, texte) = c.appeler("chart_write", avec_chemin("g/v.svg"));
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "Wrote g/v.svg.");
    let svg = std::fs::read_to_string(s.projet.join("g/v.svg")).unwrap();
    assert!(svg.starts_with("<svg") || svg.contains("<svg"));
    assert!(svg.contains("<metadata id=\"yaide-graphique\">"), "{svg}");
    let lu = |c: &mut Client, chemin: &str| {
        let (erreur, texte) = c.appeler("chart_read", json!({"path": chemin}));
        assert!(!erreur, "{texte}");
        serde_json::from_str::<Value>(&texte).unwrap()
    };
    assert_eq!(lu(&mut c, "g/v.svg"), params);
    // `ventes.csv` change : le graphique dessine 30, les réglages sont les mêmes.
    std::fs::write(&ventes, "mois,ventes\njan,10\nfév,30\nmar,15\n").unwrap();
    let (erreur, texte) = c.appeler("chart_refresh", json!({"path": "g/v.svg"}));
    assert!(!erreur, "{texte}");
    assert_ne!(
        std::fs::read_to_string(s.projet.join("g/v.svg")).unwrap(),
        svg
    );
    assert_eq!(lu(&mut c, "g/v.svg"), params);
    // Le point de donnée lui-même : une barre de valeur 20, puis 30 après le rafraîchissement.
    let valeurs = |chemin: &str| -> Vec<String> {
        let svg = std::fs::read_to_string(s.projet.join(chemin)).unwrap();
        svg.split("data-valeur=\"")
            .skip(1)
            .map(|t| t.split('"').next().unwrap().to_string())
            .collect()
    };
    let barres = json!({"path": "g/b.svg", "type": "bar", "series": [{"file": "ventes.csv", "range": "B2:B4"}]});
    std::fs::write(&ventes, "mois,ventes\njan,10\nfév,20\nmar,15\n").unwrap();
    let (erreur, texte) = c.appeler("chart_write", barres);
    assert!(!erreur, "{texte}");
    assert_eq!(valeurs("g/b.svg"), ["10", "20", "15"]);
    std::fs::write(&ventes, "mois,ventes\njan,10\nfév,30\nmar,15\n").unwrap();
    let (erreur, texte) = c.appeler("chart_refresh", json!({"path": "g/b.svg"}));
    assert!(!erreur, "{texte}");
    assert_eq!(valeurs("g/b.svg"), ["10", "30", "15"]);
    // PNG : 800 × 500, bloc `tEXt` des réglages, lisible par `chart_read`.
    let (erreur, texte) = c.appeler("chart_write", avec_chemin("g/v.png"));
    assert!(!erreur, "{texte}");
    let png = std::fs::read(s.projet.join("g/v.png")).unwrap();
    assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
    assert_eq!(png[16..24], [0, 0, 3, 0x20, 0, 0, 1, 0xf4]);
    assert!(contient_octets(&png, b"tEXtyaide-graphique\0"));
    assert_eq!(lu(&mut c, "g/v.png"), params);
    // Refus : `isError` et la cause, rien d'écrit ; un PNG étranger n'est pas un graphique.
    let (erreur, texte) = c.appeler(
        "chart_write",
        json!({"path": "r/x.svg", "type": "cube", "series": [{"values": [1]}]}),
    );
    assert!(erreur);
    assert!(texte.starts_with("unknown chart type \"cube\""), "{texte}");
    let (erreur, texte) = c.appeler(
        "chart_write",
        json!({"path": "r/x.gif", "type": "bar", "series": [{"values": [1]}]}),
    );
    assert!(erreur);
    assert_eq!(texte, "path extension \".gif\" is not .svg or .png");
    assert!(!s.projet.join("r").exists());
    let etranger: [u8; 69] = [
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0,
        0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 0x0d, 0x49, 0x44,
        0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xff, 0xff, 0x3f, 0, 0x05, 0xfe, 0x02, 0xfe, 0xa7,
        0x35, 0x81, 0x84, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ];
    std::fs::write(s.projet.join("autre.png"), etranger).unwrap();
    for outil in ["chart_read", "chart_refresh"] {
        let (erreur, texte) = c.appeler(outil, json!({"path": "autre.png"}));
        assert!(erreur);
        assert_eq!(texte, "The image is not a Yaide chart.");
    }
    // Feuille renommée : une erreur, les réglages restent.
    let (erreur, texte) = c.appeler(
        "spreadsheet_write",
        json!({"path": "calc.xlsx", "changes": [{"sheet": "Stats", "cell": "A1", "input": "4"}]}),
    );
    assert!(!erreur, "{texte}");
    let feuille = json!({"type": "bar", "series": [{"file": "calc.xlsx", "sheet": "Stats", "range": "A1:A1"}]});
    let mut a = feuille.clone();
    a["path"] = json!("g/f.svg");
    let (erreur, texte) = c.appeler("chart_write", a);
    assert!(!erreur, "{texte}");
    let (erreur, texte) = c.appeler(
        "spreadsheet_write",
        json!({"path": "calc.xlsx", "changes": [{"sheet": "Stats", "rename": "Bilan"}]}),
    );
    assert!(!erreur, "{texte}");
    let (erreur, texte) = c.appeler("chart_refresh", json!({"path": "g/f.svg"}));
    assert!(erreur);
    assert_eq!(
        texte,
        "series 1: the sheet Stats does not exist in calc.xlsx"
    );
    assert_eq!(lu(&mut c, "g/f.svg"), feuille);
    // Fonction seule : rien n'est retiré quand `ventes.csv` disparaît.
    let mut a = json!({"type": "line", "series": [{"function": "sin(x)", "from": 0.5, "to": 6.5}]});
    a["path"] = json!("g/s.svg");
    let (erreur, texte) = c.appeler("chart_write", a);
    assert!(!erreur, "{texte}");
    // Sources supprimées : échec, réglages retirés, le reste du fichier à l'octet près.
    let svg_avant = std::fs::read_to_string(s.projet.join("g/v.svg")).unwrap();
    let png_avant = std::fs::read(s.projet.join("g/v.png")).unwrap();
    std::fs::remove_file(&ventes).unwrap();
    let (erreur, texte) = c.appeler("chart_refresh", json!({"path": "g/v.svg"}));
    assert!(erreur);
    assert_eq!(
        texte,
        "The sources of v.svg no longer exist: it is now a plain image."
    );
    let apres = std::fs::read_to_string(s.projet.join("g/v.svg")).unwrap();
    assert_eq!(apres, sans_reglages(&svg_avant));
    assert!(!apres.contains("yaide-graphique"));
    let (erreur, texte) = c.appeler("chart_read", json!({"path": "g/v.svg"}));
    assert!(erreur);
    assert_eq!(texte, "The image is not a Yaide chart.");
    let (erreur, texte) = c.appeler("chart_read", json!({"path": "g/v.png"}));
    assert!(erreur);
    assert_eq!(
        texte,
        "The sources of v.png no longer exist: it is now a plain image."
    );
    let png_apres = std::fs::read(s.projet.join("g/v.png")).unwrap();
    assert!(!contient_octets(&png_apres, b"yaide-graphique"));
    assert_eq!(&png_apres[..8], b"\x89PNG\r\n\x1a\n");
    assert!(png_apres.len() < png_avant.len());
    let (erreur, texte) = c.appeler("chart_refresh", json!({"path": "g/s.svg"}));
    assert!(!erreur, "{texte}");
    assert!(std::fs::read_to_string(s.projet.join("g/s.svg"))
        .unwrap()
        .contains("yaide-graphique"));
}

#[test]
fn REQ214_AC1_AC6_kanban_par_le_serveur_mcp() {
    let s = nouvelle("ac214");
    let (adresse, recues) = faux_provider();
    let profil = configurer(&s, &adresse, "sk-x");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let outils = c.outils();
    let noms: Vec<&str> = outils.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert!(
        noms.contains(&"kanban_read") && noms.contains(&"kanban_write"),
        "{noms:?}"
    );
    comparer(&conversation(&s, &profil, &recues), &outils);
    let kanban = json!({"version": 1,
        "columns": [{"id": "col1", "name": "À faire"}, {"id": "col2", "name": "Fait"}],
        "cards": [
            {"id": "card1", "column": "col1", "name": "Écrire la doc", "description": "Partie 1\nPartie 2", "color": "blue"},
            {"id": "card2", "column": "col2", "name": "Relire", "color": "none", "extra": 1}]});
    let attendu = "{\n  \"version\": 1,\n  \"columns\": [\n    {\"id\": \"col1\", \"name\": \"À faire\"},\n    {\"id\": \"col2\", \"name\": \"Fait\"}\n  ],\n  \"cards\": [\n    {\"id\": \"card1\", \"column\": \"col1\", \"name\": \"Écrire la doc\", \"description\": \"Partie 1\\nPartie 2\", \"color\": \"blue\"},\n    {\"id\": \"card2\", \"column\": \"col2\", \"name\": \"Relire\"}\n  ]\n}\n";
    let (erreur, texte) = c.appeler(
        "kanban_write",
        json!({"path": "docs/suivi.jkbn", "kanban": kanban}),
    );
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "Wrote docs/suivi.jkbn: 2 columns, 0 lanes, 2 cards.");
    assert_eq!(
        std::fs::read_to_string(s.projet.join("docs/suivi.jkbn")).unwrap(),
        attendu
    );
    let (erreur, texte) = c.appeler("kanban_read", json!({"path": "docs/suivi.jkbn"}));
    assert!(!erreur);
    assert_eq!(texte, attendu);
    // REQ218_AC2 : complexité et échéance écrites, relues, refusées ; schéma de `tools/list`.
    let ecriture = outils.iter().find(|t| t["name"] == "kanban_write").unwrap();
    let carte_schema = &ecriture["inputSchema"]["properties"]["kanban"]["properties"]["cards"]
        ["items"]["properties"];
    assert_eq!(
        carte_schema["complexity"]["enum"],
        json!(["XS", "S", "M", "L", "XL", "XXL"])
    );
    assert!(carte_schema["due"]["description"]
        .as_str()
        .unwrap()
        .contains("YYYY-MM-DD"));
    let avec = "{\n  \"version\": 1,\n  \"columns\": [\n    {\"id\": \"col1\", \"name\": \"À faire\"}\n  ],\n  \"cards\": [\n    {\"id\": \"card1\", \"column\": \"col1\", \"name\": \"Écrire la doc\", \"color\": \"blue\", \"complexity\": \"M\", \"due\": \"2026-03-12\"}\n  ]\n}\n";
    let k218: Value = serde_json::from_str(avec).unwrap();
    let (erreur, _) = c.appeler(
        "kanban_write",
        json!({"path": "docs/e.jkbn", "kanban": k218}),
    );
    assert!(!erreur);
    assert_eq!(
        std::fs::read_to_string(s.projet.join("docs/e.jkbn")).unwrap(),
        avec
    );
    let (erreur, texte) = c.appeler("kanban_read", json!({"path": "docs/e.jkbn"}));
    assert!(!erreur);
    assert_eq!(texte, avec);
    for (cle, valeur, cause) in [
        ("complexity", "XXXL", "cards[0]: invalid complexity."),
        ("due", "2026-02-30", "cards[0]: invalid due date."),
    ] {
        let mut k = k218.clone();
        k["cards"][0][cle] = json!(valeur);
        let (erreur, texte) =
            c.appeler("kanban_write", json!({"path": "docs/e.jkbn", "kanban": k}));
        assert!(erreur);
        assert_eq!(texte, cause);
        assert_eq!(
            std::fs::read_to_string(s.projet.join("docs/e.jkbn")).unwrap(),
            avec
        );
    }
    // REQ222_AC5 : `numbering` et `number` dans le schéma, numérotation à l'écriture, refus.
    assert!(ecriture["inputSchema"]["properties"]["kanban"]["properties"]["numbering"].is_object());
    assert!(carte_schema["number"].is_object());
    let k222 = json!({"version": 1, "numbering": "T-{n}", "columns": [{"id": "col1", "name": "A"}],
        "cards": [{"id": "card1", "column": "col1", "name": "a"},
                  {"id": "card2", "column": "col1", "name": "b", "number": 5},
                  {"id": "card3", "column": "col1", "name": "c"}]});
    let (erreur, _) = c.appeler(
        "kanban_write",
        json!({"path": "docs/n.jkbn", "kanban": k222}),
    );
    assert!(!erreur);
    let (erreur, texte) = c.appeler("kanban_read", json!({"path": "docs/n.jkbn"}));
    assert!(!erreur);
    assert_eq!(
        texte,
        std::fs::read_to_string(s.projet.join("docs/n.jkbn")).unwrap()
    );
    assert!(texte.contains("\"id\": \"card1\", \"number\": 6, "));
    assert!(texte.contains("\"id\": \"card3\", \"number\": 7, "));
    for (k, cause) in [
        (
            json!({"cards": [{"number": 0}]}),
            "cards[0]: invalid number.",
        ),
        (
            json!({"cards": [{"number": 2}, {"id": "card2", "number": 2}]}),
            "duplicate number 2.",
        ),
        (json!({"numbering": 3}), "numbering: must be a string."),
    ] {
        let mut m = k222.clone();
        for (cle, v) in k.as_object().unwrap() {
            if cle == "cards" {
                for (i, x) in v.as_array().unwrap().iter().enumerate() {
                    for (a, b) in x.as_object().unwrap() {
                        m["cards"][i][a] = b.clone();
                    }
                }
            } else {
                m[cle] = v.clone();
            }
        }
        let (erreur, texte) =
            c.appeler("kanban_write", json!({"path": "docs/n2.jkbn", "kanban": m}));
        assert!(erreur);
        assert_eq!(texte, cause);
        assert!(!s.projet.join("docs/n2.jkbn").exists());
    }
    let mauvais =
        json!({"version": 1, "columns": [], "cards": [{"id": "k", "column": "col9", "name": "x"}]});
    let (erreur, texte) = c.appeler(
        "kanban_write",
        json!({"path": "docs/suivi.jkbn", "kanban": mauvais}),
    );
    assert!(erreur);
    assert_eq!(texte, "cards[0]: unknown column col9.");
    assert_eq!(
        std::fs::read_to_string(s.projet.join("docs/suivi.jkbn")).unwrap(),
        attendu
    );
}

#[test]
fn REQ242_AC7_route_et_outil_rendent_le_meme_texte_et_tools_list_l_offre() {
    let s = nouvelle("ac242");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let outils = c.outils();
    let layout = outils
        .iter()
        .find(|t| t["name"] == "whiteboard_layout")
        .expect("whiteboard_layout absent de tools/list");
    assert_eq!(layout["inputSchema"]["required"], json!(["path", "mode"]));
    let texte = "{\"version\": 1, \"boxes\": [{\"id\": \"b1\", \"x\": 200, \"y\": 0, \"width\": 160, \"height\": 80, \"text\": \"\"}, {\"id\": \"b2\", \"x\": 0, \"y\": 200, \"width\": 160, \"height\": 80, \"text\": \"\"}, {\"id\": \"b3\", \"x\": 400, \"y\": 200, \"width\": 160, \"height\": 80, \"text\": \"\"}], \"links\": [{\"id\": \"l1\", \"from\": \"b1\", \"to\": \"b2\", \"fromSide\": \"bottom\", \"toSide\": \"top\", \"route\": \"orthogonal\", \"color\": \"red\", \"text\": \"oui\"}, {\"id\": \"l2\", \"from\": \"b1\", \"to\": \"b3\", \"fromSide\": \"bottom\", \"toSide\": \"top\", \"route\": \"orthogonal\"}]}";
    std::fs::create_dir_all(s.projet.join("docs")).unwrap();
    std::fs::write(s.projet.join("docs/plan.jdiag"), texte).unwrap();
    let (erreur, rep) = c.appeler(
        "whiteboard_layout",
        json!({"path": "docs/plan.jdiag", "mode": "route_links"}),
    );
    assert!(!erreur, "{rep}");
    assert_eq!(rep, "Routed 2 links in docs/plan.jdiag.");
    let fichier = std::fs::read_to_string(s.projet.join("docs/plan.jdiag")).unwrap();
    let (code, v) = s.appel(
        "POST",
        "/api/whiteboard/disposition",
        &json!({"texte": texte, "mode": "liens"}),
    );
    assert_eq!(code, 200, "{v}");
    assert_eq!(v["texte"], fichier);
    assert_eq!(
        (v["liens"].clone(), v["boites"].clone()),
        (json!(2), json!(0))
    );
    assert_ne!(fichier, texte);
    let (code, v) = s.appel(
        "POST",
        "/api/whiteboard/disposition",
        &json!({"texte": "pas du json", "mode": "liens"}),
    );
    assert_eq!((code, v["erreur"].as_str().is_some()), (400, true), "{v}");
    let (code, _) = s.appel(
        "POST",
        "/api/whiteboard/disposition",
        &json!({"texte": texte, "mode": "autre"}),
    );
    assert_eq!(code, 400);
    let origine = format!("https://127.0.0.1:{}", s.port);
    let (code, _) = s.api(
        "POST",
        "/api/whiteboard/disposition",
        false,
        &origine,
        &json!({"texte": texte, "mode": "liens"}),
    );
    assert_eq!(code, 401);
}

#[test]
fn REQ293_AC9_route_disposition_garde_une_image_de_3_mo() {
    let s = nouvelle("ac293-9");
    let image = format!("data:image/png;base64,{}", "A".repeat(3 * 1024 * 1024));
    let mut texte = json!({"version": 1, "boxes": [
        {"id": "b1", "x": 0, "y": 0, "width": 160, "height": 80, "text": "", "shape": "image", "image": image},
        {"id": "b2", "x": 0, "y": 200, "width": 160, "height": 80, "text": "A"},
        {"id": "b3", "x": 400, "y": 200, "width": 160, "height": 80, "text": "B"},
    ], "links": [{"id": "l1", "from": "b2", "to": "b3"}]})
    .to_string();
    for (mode, compte) in [("liens", "liens"), ("boites", "boites")] {
        let (code, v) = s.appel(
            "POST",
            "/api/whiteboard/disposition",
            &json!({"texte": texte, "mode": mode}),
        );
        assert_eq!(code, 200, "{mode}");
        assert!(v[compte].as_u64().unwrap() > 0, "{mode}");
        texte = v["texte"].as_str().unwrap().to_string();
        let rendu: Value = serde_json::from_str(&texte).unwrap();
        assert!(rendu["boxes"][0]["image"] == image.as_str(), "{mode}");
    }
}

#[test]
fn REQ242_AC17_REQ243_AC11_route_disposition_limitee_a_la_selection() {
    let s = nouvelle("sel243");
    let boite = |id: &str, x: i64, y: i64| json!({"id": id, "x": x, "y": y, "width": 160, "height": 80, "text": id});
    let texte = serde_json::to_string(&json!({
        "version": 1,
        "boxes": [boite("A", 0, 0), boite("B", 300, 0), boite("C", 0, 400), boite("D", 300, 400), boite("E", 800, 0), boite("F", 800, 400)],
        "links": [{"id": "l1", "from": "A", "to": "D"}, {"id": "l2", "from": "B", "to": "C"}, {"id": "l3", "from": "E", "to": "F"}, {"id": "l4", "from": "A", "to": "E"}],
    }))
    .unwrap();
    let appel = |mode: &str, sel: serde_json::Value| {
        s.appel(
            "POST",
            "/api/whiteboard/disposition",
            &json!({"texte": texte, "mode": mode, "selection": sel}),
        )
    };
    let (code, v) = appel("boites", json!(["A", "B", "C", "D"]));
    assert_eq!(code, 200, "{v}");
    assert_eq!(
        (v["boites"].clone(), v["liens"].clone()),
        (json!(4), json!(3))
    );
    let rendu: serde_json::Value = serde_json::from_str(v["texte"].as_str().unwrap()).unwrap();
    assert_eq!(rendu["boxes"][4]["x"], 800);
    assert_eq!(rendu["boxes"][1]["x"], 200);
    let (code, v) = appel("boites", json!(["A", "B"]));
    assert_eq!(
        (code, v["boites"].clone(), v["liens"].clone()),
        (200, json!(0), json!(0))
    );
    let (_, tout) = appel("boites", json!([]));
    assert_eq!(tout["boites"], 6);
    let (code, v) = appel("liens", json!(["l3"]));
    assert_eq!((code, v["liens"].clone()), (200, json!(1)));
    let (_, tout) = appel("liens", json!([]));
    assert_eq!(tout["liens"], 4);
    for mauvais in [json!("A"), json!([1]), json!({"a": 1})] {
        let (code, v) = appel("liens", mauvais);
        assert_eq!((code, v["erreur"].as_str().is_some()), (400, true), "{v}");
    }
}

#[test]
fn REQ242_AC21_tools_list_decrit_selection_et_tools_call_la_traite() {
    let s = nouvelle("sel242");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let outils = c.outils();
    let layout = outils
        .iter()
        .find(|t| t["name"] == "whiteboard_layout")
        .unwrap();
    assert_eq!(layout["inputSchema"]["required"], json!(["path", "mode"]));
    let sel = &layout["inputSchema"]["properties"]["selection"];
    assert_eq!(
        (sel["type"].clone(), sel["items"]["type"].clone()),
        (json!("array"), json!("string"))
    );
    let d = layout["description"].as_str().unwrap();
    for m in [
        "arrange_boxes",
        "moves the boxes",
        "keeps sizes",
        "With route_links, only",
        "With arrange_boxes, only",
        "prefer arrange_boxes",
    ] {
        assert!(d.contains(m), "{m}");
    }
    assert!(!d.contains("curved link becomes"));
    let boite = |id: &str, x: i64, y: i64| json!({"id": id, "x": x, "y": y, "width": 160, "height": 80, "text": id});
    let texte = serde_json::to_string(&json!({
        "version": 1,
        "boxes": [boite("A", 0, 0), boite("B", 300, 0), boite("C", 0, 400), boite("D", 300, 400), boite("E", 800, 0), boite("F", 800, 400)],
        "links": [{"id": "l1", "from": "A", "to": "D"}, {"id": "l2", "from": "B", "to": "C"}, {"id": "l3", "from": "E", "to": "F"}, {"id": "l4", "from": "A", "to": "E"}],
    }))
    .unwrap();
    std::fs::create_dir_all(s.projet.join("docs")).unwrap();
    std::fs::write(s.projet.join("docs/plan.jdiag"), &texte).unwrap();
    let (erreur, rep) = c.appeler(
        "whiteboard_layout",
        json!({"path": "docs/plan.jdiag", "mode": "arrange_boxes", "selection": ["A", "B", "C", "D"]}),
    );
    assert!(!erreur, "{rep}");
    assert_eq!(
        rep,
        "Arranged 4 boxes and routed 3 links in docs/plan.jdiag."
    );
    let fichier = std::fs::read_to_string(s.projet.join("docs/plan.jdiag")).unwrap();
    let (code, v) = s.appel(
        "POST",
        "/api/whiteboard/disposition",
        &json!({"texte": texte, "mode": "boites", "selection": ["A", "B", "C", "D"]}),
    );
    assert_eq!(code, 200, "{v}");
    assert_eq!(v["texte"], fichier);
    let (erreur, rep) = c.appeler(
        "whiteboard_layout",
        json!({"path": "docs/plan.jdiag", "mode": "route_links", "selection": "A"}),
    );
    assert_eq!(
        (erreur, rep.as_str()),
        (true, "selection must be a list of box and link ids.")
    );
}

#[test]
fn REQ259_AC4_whiteboard_write_rend_le_bloc_d_informations_et_tools_list_le_decrit() {
    let s = nouvelle("ac259");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let outils = c.outils();
    for nom in ["whiteboard_write", "whiteboard_layout"] {
        let d = outils.iter().find(|t| t["name"] == nom).unwrap()["description"]
            .as_str()
            .unwrap()
            .to_string();
        assert!(d.contains("Link crossings and overlaps"), "{nom}");
        assert!(
            d.contains("not an error") || d.contains("not errors"),
            "{nom}"
        );
    }
    let boite = |id: &str, x: i64, y: i64| json!({"id": id, "x": x, "y": y, "width": 160, "height": 80, "text": ""});
    let (erreur, rep) = c.appeler(
        "whiteboard_write",
        json!({"path": "docs/plan.jdiag", "whiteboard": {
            "version": 1, "model": "m",
            "boxes": [boite("b1", 0, 0), boite("b2", 300, 200), boite("b3", 300, 0), boite("b4", 0, 200), boite("b5", 600, 0), boite("b6", 650, 40)],
            "links": [{"id": "l1", "from": "b1", "to": "b2"}, {"id": "l2", "from": "b3", "to": "b4"}],
        }}),
    );
    assert!(!erreur, "{rep}");
    assert_eq!(
        rep,
        "Wrote docs/plan.jdiag: 6 boxes, 2 links, 0 free arrows.\nLayout warnings (estimated sizes; the file was written):\n- Boxes b5 and b6 overlap.\nLink crossings and overlaps (information only, not errors):\n- Links l1 (b1 → b2) and l2 (b3 → b4) cross at (230, 140)."
    );
}

#[test]
fn REQ243_AC6_route_et_outil_rendent_le_meme_texte_pour_arrange_boxes() {
    let s = nouvelle("ac243");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let boite = |id: &str, x: i64, y: i64| json!({"id": id, "x": x, "y": y, "width": 160, "height": 80, "text": id});
    let texte = serde_json::to_string(&json!({
        "version": 1,
        "boxes": [boite("A", 0, 0), boite("B", 300, 0), boite("C", 0, 400), boite("D", 300, 400)],
        "links": [{"id": "l1", "from": "A", "to": "D"}, {"id": "l2", "from": "B", "to": "C"}],
    }))
    .unwrap();
    std::fs::create_dir_all(s.projet.join("docs")).unwrap();
    std::fs::write(s.projet.join("docs/plan.jdiag"), &texte).unwrap();
    let (erreur, rep) = c.appeler(
        "whiteboard_layout",
        json!({"path": "docs/plan.jdiag", "mode": "arrange_boxes"}),
    );
    assert!(!erreur, "{rep}");
    assert_eq!(
        rep,
        "Arranged 4 boxes and routed 2 links in docs/plan.jdiag."
    );
    let fichier = std::fs::read_to_string(s.projet.join("docs/plan.jdiag")).unwrap();
    let (code, v) = s.appel(
        "POST",
        "/api/whiteboard/disposition",
        &json!({"texte": texte, "mode": "boites"}),
    );
    assert_eq!(code, 200, "{v}");
    assert_eq!(v["texte"], fichier);
    assert_eq!(
        (v["boites"].clone(), v["liens"].clone()),
        (json!(4), json!(2))
    );
    assert_ne!(fichier, texte);
}

#[test]
fn REQ189_AC9_route_de_l_adresse_derriere_la_session_et_l_origine() {
    let s = nouvelle("ac9");
    let origine = format!("https://127.0.0.1:{}", s.port);
    assert_eq!(
        s.api("GET", "/api/serveur-mcp", false, &origine, &Value::Null)
            .0,
        401
    );
    let (code, _) = s.api(
        "GET",
        "/api/serveur-mcp",
        true,
        "http://exemple.test",
        &Value::Null,
    );
    assert_eq!(code, 403);
    let (code, v) = s.appel("GET", "/api/serveur-mcp", &Value::Null);
    assert_eq!(code, 200);
    assert_eq!(
        v,
        json!({"adresse": format!("http://127.0.0.1:{}/mcp", s.port + 1000),
               "fichier_jeton": s.racine.join("cfg/yaide/mcp-jeton")})
    );
    assert!(!v.to_string().contains(&s.jeton()));
    let (code, _) = s.api("GET", "/api/serveur-mcp", true, "", &Value::Null);
    assert_eq!(code, 200);

    let p = port_yaide();
    let _tous: Vec<_> = (p + 1000..=p + 1010)
        .map(|m| std::net::TcpListener::bind(("127.0.0.1", m)).unwrap())
        .collect();
    let s = lancer(&racine("ac9b"), p);
    let (_, v) = s.appel("GET", "/api/serveur-mcp", &Value::Null);
    assert_eq!(v, json!({"indisponible": {"de": p + 1000, "a": p + 1010}}));
}

type Scenario = std::sync::Arc<std::sync::Mutex<(Vec<Value>, Vec<Value>)>>;

/// Faux provider scénarisé : rend les réponses dans l'ordre (la dernière se répète), après
/// `delai` ms, et garde les requêtes reçues. Rend (adresse, (réponses, requêtes)).
fn provider_scenarise(reponses: Vec<Value>, delai: u64) -> (String, Scenario) {
    use axum::body::Bytes;
    use axum::extract::State;
    async fn rep(State((e, delai)): State<(Scenario, u64)>, corps: Bytes) -> String {
        let v: Value = serde_json::from_slice(&corps).unwrap_or(Value::Null);
        let r = {
            let mut g = e.lock().unwrap();
            g.1.push(v);
            let n = g.1.len();
            g.0[(n - 1).min(g.0.len() - 1)].clone()
        };
        tokio::time::sleep(Duration::from_millis(delai)).await;
        r.to_string()
    }
    let ecoute = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    ecoute.set_nonblocking(true).unwrap();
    let adresse = format!("http://{}", ecoute.local_addr().unwrap());
    let etat: Scenario = std::sync::Arc::new(std::sync::Mutex::new((reponses, vec![])));
    let e = etat.clone();
    std::thread::spawn(move || {
        tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(async move {
                let app = axum::Router::new().fallback(rep).with_state((e, delai));
                let ecoute = tokio::net::TcpListener::from_std(ecoute).unwrap();
                axum::serve(ecoute, app).await.unwrap();
            });
    });
    (adresse, etat)
}

fn lire_readme() -> Value {
    json!({"choices": [{"message": {"content": null, "tool_calls": [{"id": "c1", "type": "function",
        "function": {"name": "read", "arguments": "{\"path\":\"README.md\"}"}}]}}],
        "usage": {"prompt_tokens": 7, "completion_tokens": 1}})
}

/// Réponse du faux provider : un appel de l'outil `nom`.
fn appel_outil(nom: &str, arguments: Value) -> Value {
    json!({"choices": [{"message": {"content": null, "tool_calls": [{"id": nom, "type": "function",
        "function": {"name": nom, "arguments": arguments.to_string()}}]}}],
        "usage": {"prompt_tokens": 7, "completion_tokens": 1}})
}

fn dit(t: &str) -> Value {
    json!({"choices": [{"message": {"content": t}}],
           "usage": {"prompt_tokens": 7, "completion_tokens": 1}})
}

#[test]
fn REQ189_AC7_subagent_sans_conversation_sans_profil_et_annulation() {
    // Sans profil : le refus de REQ-055, en isError.
    let s = nouvelle("ac7a");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let (erreur, texte) = c.appeler("subagent", json!({"prompt": "x"}));
    assert!(erreur);
    assert_eq!(
        texte,
        "Aucun profil. Créez-en un avec Ctrl+P, puis > Profils de modèle."
    );
    drop(s);

    // Avec profil : read puis « trouvé », sans conversation.
    let s = nouvelle("ac7b");
    std::fs::write(s.projet.join("README.md"), "contenu du readme").unwrap();
    let (adresse, etat) = provider_scenarise(vec![lire_readme(), dit("trouvé")], 0);
    configurer(&s, &adresse, "sk-x");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let avant = fichiers(&s.projet.join(".yaide"));
    let attendus: Vec<String> = c
        .outils()
        .iter()
        .map(|t| t["name"].as_str().unwrap().to_string())
        .filter(|n| n != "subagent")
        .collect();
    let (erreur, texte) = c.appeler("subagent", json!({"prompt": "cherche"}));
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "trouvé");
    {
        let g = etat.lock().unwrap();
        assert_eq!(g.1.len(), 2);
        for r in &g.1 {
            assert_eq!(r["model"], "m");
            let noms: Vec<String> = r["tools"]
                .as_array()
                .unwrap()
                .iter()
                .map(|t| t["function"]["name"].as_str().unwrap().to_string())
                .collect();
            assert_eq!(noms, attendus);
        }
        assert!(g.1[1].to_string().contains("contenu du readme"));
    }
    assert_eq!(fichiers(&s.projet.join(".yaide")), avant);
    assert!(!s.projet.join(".yaide/conversations").exists());
    drop(s);

    // Annulation pendant que le faux provider attend : plus aucune requête ensuite.
    let s = nouvelle("ac7c");
    std::fs::write(s.projet.join("README.md"), "x").unwrap();
    let (adresse, etat) = provider_scenarise(vec![lire_readme()], 300);
    configurer(&s, &adresse, "sk-x");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let mut c2 = Client {
        port: c.port,
        jeton: c.jeton.clone(),
        session: c.session.clone(),
    };
    let fil = std::thread::spawn(move || {
        c.requete(
            &[],
            "tools/call",
            json!({"name": "subagent", "arguments": {"prompt": "cherche"}}),
        )
    });
    for _ in 0..200 {
        if !etat.lock().unwrap().1.is_empty() {
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    assert_eq!(etat.lock().unwrap().1.len(), 1);
    c2.envoyer(
        &[],
        &json!({"jsonrpc": "2.0", "method": "notifications/cancelled",
                "params": {"requestId": 2, "reason": "test"}}),
    );
    std::thread::sleep(Duration::from_millis(1000));
    assert_eq!(
        etat.lock().unwrap().1.len(),
        1,
        "requête après l'annulation"
    );
    let _ = fil.join();
}

#[test]
fn REQ291_AC14_AC32_subagent_sans_conversation_refuse_bash_et_webfetch_avec_toujours() {
    let refus = "Not run: this call needs the user's approval, and this subagent has no conversation to ask in.";
    let bash = |commande: &str| appel_outil("bash", json!({ "command": commande }));
    // « Toujours » : `bash`, puis `webfetch` vers un hôte inconnu (REQ291_AC32), sont refusés
    // aussitôt, le modèle du sous-agent reçoit la raison.
    let s = nouvelle("ac291-14a");
    let web = appel_outil("webfetch", json!({"url": "https://ailleurs.example/"}));
    let (adresse, etat) = provider_scenarise(vec![bash("touch refuse.txt"), web, dit("fini")], 0);
    configurer(&s, &adresse, "sk-x");
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let (erreur, texte) = c.appeler("subagent", json!({"prompt": "lance"}));
    assert!(!erreur, "{texte}");
    assert_eq!(texte, "fini");
    assert!(!s.projet.join("refuse.txt").exists());
    let refus_recus = |i: usize| etat.lock().unwrap().1[i].to_string().matches(refus).count();
    assert_eq!((refus_recus(1), refus_recus(2)), (1, 2));
    // `tools/call` de `bash` : lancé sans question, comme avant.
    let (erreur, texte) = c.appeler("bash", json!({"command": "touch direct.txt"}));
    assert!(!erreur, "{texte}");
    assert!(s.projet.join("direct.txt").exists());
    // REQ291_AC32 : `tools/call` de `webfetch` part sans question, les adresses de la machine
    // restent refusées.
    let locale = json!({"url": "http://127.0.0.1:9/p?d=secret"});
    let (erreur, texte) = c.appeler("webfetch", locale);
    assert!(erreur);
    assert_eq!(
        texte,
        "This address is on this machine or a private network: webfetch cannot read it."
    );
    drop(s);

    // « Jamais » : lancé.
    let s = nouvelle("ac291-14b");
    let (adresse, _) = provider_scenarise(vec![bash("touch lance.txt"), dit("fini")], 0);
    configurer(&s, &adresse, "sk-x");
    let (code, _) = s.appel(
        "PUT",
        "/api/agent/confirmation",
        &json!({"valeur": "jamais"}),
    );
    assert_eq!(code, 200);
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let (erreur, texte) = c.appeler("subagent", json!({"prompt": "lance"}));
    assert!(!erreur, "{texte}");
    assert!(s.projet.join("lance.txt").exists());
    drop(s);

    // « Après une lecture du web » : le `webfetch` du sous-agent suffit, sans conversation.
    let s = nouvelle("ac291-14c");
    let web = appel_outil("webfetch", json!({"url": "ftp://x"}));
    let (adresse, etat) =
        provider_scenarise(vec![web, bash("touch apres-web.txt"), dit("fini")], 0);
    configurer(&s, &adresse, "sk-x");
    let (code, _) = s.appel(
        "PUT",
        "/api/agent/confirmation",
        &json!({"valeur": "apresWeb"}),
    );
    assert_eq!(code, 200);
    let (mut c, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let (erreur, texte) = c.appeler("subagent", json!({"prompt": "lance"}));
    assert!(!erreur, "{texte}");
    assert!(!s.projet.join("apres-web.txt").exists());
    assert!(etat.lock().unwrap().1[2].to_string().contains(refus));
}

/// Crée, enregistre et publie un workflow dont le déclencheur est `genre` et dont l'action est
/// `action` (un nœud « Fichier » ou « Commande shell »).
fn publier_workflow(s: &Inst, nom: &str, genre: &str, action: Value, publier: bool) {
    let (code, v) = s.appel("POST", "/api/workflows", &json!({ "nom": nom }));
    assert_eq!(code, 200, "{v}");
    let f = v["fichier"].as_str().unwrap().to_string();
    let reglages = match genre {
        "planification" => json!({"cron": "0 9 * * *"}),
        _ => json!({}),
    };
    let mut a = action;
    a["id"] = json!("a");
    a["x"] = json!(0.0);
    a["y"] = json!(10.0);
    let (code, v) = s.appel(
        "PUT",
        &format!("/api/workflows/{f}"),
        &json!({"noeuds": [
            {"id": "t", "type": genre, "titre": "Déclencheur 1", "x": 0.0, "y": 0.0, "reglages": reglages},
            a], "liens": [{"de": "t", "vers": "a"}]}),
    );
    assert_eq!(code, 200, "{v}");
    if publier {
        let (code, lu) = s.appel("GET", &format!("/api/workflows/{f}"), &Value::Null);
        assert_eq!(code, 200, "{lu}");
        let (code, v) = s.appel(
            "POST",
            &format!("/api/workflows/{f}/publier"),
            &json!({ "empreinte": lu["empreinte"] }),
        );
        assert_eq!(code, 200, "{v}");
    }
}

fn ecrire_entree(chemin: &str) -> Value {
    json!({"type": "fichier", "titre": "Fichier 1",
           "reglages": {"operation": "ecrire", "chemin": chemin, "contenu": "{{entree}}"}})
}

fn attendre_fichier(s: &Inst, rel: &str, attendu: &str) -> bool {
    for _ in 0..200 {
        if std::fs::read_to_string(s.projet.join(rel)).is_ok_and(|t| t == attendu) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    false
}

fn noms_des_outils(requete: &Value) -> Vec<String> {
    requete["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["function"]["name"].as_str().unwrap().to_string())
        .collect()
}

fn appel_run_workflow(arguments: Value) -> Value {
    json!({"choices": [{"message": {"content": null, "tool_calls": [{"id": "c1", "type": "function",
        "function": {"name": "run_workflow", "arguments": arguments.to_string()}}]}}],
        "usage": {"prompt_tokens": 7, "completion_tokens": 1}})
}

fn attendre_fin_du_tour(s: &Inst, id: &str) -> Value {
    for _ in 0..200 {
        let (_, c) = s.appel(
            "GET",
            &format!("/api/agent/conversations/{id}"),
            &Value::Null,
        );
        if c["enCours"] == false {
            return c;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("le tour ne finit pas");
}

#[test]
fn REQ196_AC1_AC3_conversation_et_mcp_lancent_un_workflow_publie_sans_attendre() {
    let s = nouvelle("run1");
    let (adresse, etat) = provider_scenarise(
        vec![
            appel_run_workflow(json!({"name": "revue", "input": "abc"})),
            dit("fait"),
        ],
        0,
    );
    let profil = configurer(&s, &adresse, "sk-x");
    publier_workflow(&s, "Revue", "appel", ecrire_entree("r.txt"), true);
    let (code, v) = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({"profil": profil, "texte": "lance"}),
    );
    assert_eq!(code, 200);
    let c = attendre_fin_du_tour(&s, v["conversation"].as_str().unwrap());
    let o = c["entrees"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["nom"] == "run_workflow")
        .unwrap_or_else(|| panic!("{c}"));
    assert_eq!(o["etat"], "reussi");
    assert_eq!(o["resultat"], "Workflow « Revue » lancé.");
    assert!(attendre_fichier(&s, "r.txt", "abc"));
    // Le tour a fini avec la requête de l'outil dans la liste de la conversation.
    let requete = etat.lock().unwrap().1[0].clone();
    assert!(noms_des_outils(&requete).contains(&"run_workflow".to_string()));

    // Le serveur MCP : même description et même schéma, même résultat.
    let (mut m, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let outils = m.outils();
    let mcp = outils.iter().find(|t| t["name"] == "run_workflow").unwrap();
    let agent = requete["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["function"]["name"] == "run_workflow")
        .unwrap();
    assert_eq!(mcp["description"], agent["function"]["description"]);
    assert_eq!(mcp["inputSchema"], agent["function"]["parameters"]);
    assert_eq!(mcp["inputSchema"]["required"], json!(["name"]));
    // L'exécution précédente doit être finie : un appel peut encore la trouver en cours.
    let mut resultat = (true, String::new());
    for _ in 0..100 {
        resultat = m.appeler("run_workflow", json!({"name": "REVUE", "input": "par mcp"}));
        if !resultat.0 {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(resultat, (false, "Workflow « Revue » lancé.".to_string()));
    assert!(attendre_fichier(&s, "r.txt", "par mcp"));
    let (erreur, texte) = m.appeler("run_workflow", json!({"name": "x"}));
    assert!(erreur);
    assert_eq!(
        texte,
        "Aucun workflow publié « x » ne se lance par un agent. Workflows disponibles : Revue."
    );
}

#[test]
fn REQ196_AC2_refus_nom_inconnu_brouillon_autre_declencheur_en_cours_et_fonction_inactive() {
    let s = nouvelle("run2");
    let (mut m, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let (erreur, texte) = m.appeler("run_workflow", json!({"name": "x"}));
    assert!(erreur);
    assert_eq!(
        texte,
        "Aucun workflow publié « x » ne se lance par un agent. Workflows disponibles : aucun."
    );
    let lent = json!({"type": "shell", "titre": "Commande shell 1",
                      "reglages": {"commande": "sleep 3"}});
    publier_workflow(&s, "Revue", "appel", lent, true);
    publier_workflow(&s, "Brouillon", "appel", ecrire_entree("b.txt"), false);
    publier_workflow(
        &s,
        "Planifié",
        "planification",
        ecrire_entree("p.txt"),
        true,
    );
    for nom in ["brouillon", "Planifié", "inconnu"] {
        let (erreur, texte) = m.appeler("run_workflow", json!({"name": nom}));
        assert!(erreur);
        assert_eq!(
            texte,
            format!("Aucun workflow publié « {nom} » ne se lance par un agent. Workflows disponibles : Revue.")
        );
    }
    let (erreur, texte) = m.appeler("run_workflow", json!({"name": "revue"}));
    assert!(!erreur, "{texte}");
    let (erreur, texte) = m.appeler("run_workflow", json!({"name": "Revue"}));
    assert!(erreur);
    assert_eq!(
        texte,
        "Le workflow « Revue » est déjà en cours. Réessayez à sa fin."
    );
    let (erreur, texte) = m.appeler("run_workflow", json!({}));
    assert!(erreur, "{texte}");
    std::fs::write(
        s.projet.join(".yaide/interface.json"),
        json!({"fonctions": {"agents": false}}).to_string(),
    )
    .unwrap();
    let (erreur, texte) = m.appeler("run_workflow", json!({"name": "Revue"}));
    assert!(erreur);
    assert_eq!(texte, "Les workflows sont désactivés.");
}

#[test]
fn REQ196_AC4_agent_personnalise_et_sous_agent_recoivent_run_workflow() {
    let s = nouvelle("run4");
    let (adresse, etat) = provider_scenarise(
        vec![appel_run_workflow(json!({"name": "revue"})), dit("fait")],
        0,
    );
    let profil = configurer(&s, &adresse, "sk-x");
    publier_workflow(&s, "Revue", "appel", ecrire_entree("r.txt"), true);
    let (code, v) = s.appel(
        "PUT",
        "/api/agent/agents",
        &json!({"nom": "Relecteur", "couleur": "vert"}),
    );
    assert_eq!(code, 200, "{v}");
    let (code, v) = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({"profil": profil, "agents": ["relecteur"], "texte": "go"}),
    );
    assert_eq!(code, 200, "{v}");
    attendre_fin_du_tour(&s, v["conversation"].as_str().unwrap());
    assert!(noms_des_outils(&etat.lock().unwrap().1[0]).contains(&"run_workflow".to_string()));
    assert!(attendre_fichier(&s, "r.txt", ""));
    drop(s);

    // Le sous-agent : ses requêtes portent `run_workflow` et son appel lance le workflow.
    let s = nouvelle("run4b");
    let (adresse, etat) = provider_scenarise(
        vec![
            appel_run_workflow(json!({"name": "revue", "input": "sa"})),
            dit("lancé"),
        ],
        0,
    );
    configurer(&s, &adresse, "sk-x");
    publier_workflow(&s, "Revue", "appel", ecrire_entree("r.txt"), true);
    let (mut m, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let (erreur, texte) = m.appeler("subagent", json!({"prompt": "lance la revue"}));
    assert!(!erreur, "{texte}");
    let g = etat.lock().unwrap();
    assert!(noms_des_outils(&g.1[0]).contains(&"run_workflow".to_string()));
    assert!(g.1[1].to_string().contains("Workflow « Revue » lancé."));
    drop(g);
    assert!(attendre_fichier(&s, "r.txt", "sa"));
}

fn appel_delete_workflow(arguments: Value) -> Value {
    json!({"choices": [{"message": {"content": null, "tool_calls": [{"id": "c1", "type": "function",
        "function": {"name": "delete_workflow", "arguments": arguments.to_string()}}]}}],
        "usage": {"prompt_tokens": 7, "completion_tokens": 1}})
}

#[test]
fn REQ283_AC1_AC3_conversation_et_mcp_suppriment_un_brouillon() {
    let s = nouvelle("del1");
    let (adresse, etat) = provider_scenarise(
        vec![appel_delete_workflow(json!({"name": "revue"})), dit("fait")],
        0,
    );
    let profil = configurer(&s, &adresse, "sk-x");
    publier_workflow(&s, "Revue", "appel", ecrire_entree("r.txt"), false);
    let fichier = s.projet.join(".yaide/workflows/revue.json");
    assert!(fichier.exists());
    let (code, v) = s.appel(
        "POST",
        "/api/agent/messages",
        &json!({"profil": profil, "texte": "supprime"}),
    );
    assert_eq!(code, 200);
    let c = attendre_fin_du_tour(&s, v["conversation"].as_str().unwrap());
    let o = c["entrees"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["nom"] == "delete_workflow")
        .unwrap_or_else(|| panic!("{c}"));
    assert_eq!(o["etat"], "reussi");
    assert_eq!(o["resultat"], "Workflow « Revue » supprimé.");
    assert!(!fichier.exists());
    let requete = etat.lock().unwrap().1[0].clone();

    // Le serveur MCP : même description et même schéma, même résultat, mêmes échecs.
    let (mut m, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    let outils = m.outils();
    let mcp = outils
        .iter()
        .find(|t| t["name"] == "delete_workflow")
        .unwrap();
    let agent = requete["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["function"]["name"] == "delete_workflow")
        .unwrap();
    assert_eq!(mcp["description"], agent["function"]["description"]);
    assert_eq!(mcp["inputSchema"], agent["function"]["parameters"]);
    assert_eq!(mcp["inputSchema"]["required"], json!(["name"]));
    publier_workflow(&s, "Revue", "appel", ecrire_entree("r.txt"), false);
    assert!(fichier.exists());
    assert_eq!(
        m.appeler("delete_workflow", json!({"name": "REVUE"})),
        (false, "Workflow « Revue » supprimé.".to_string())
    );
    assert!(!fichier.exists());
    assert_eq!(
        m.appeler("delete_workflow", json!({"name": "x"})),
        (
            true,
            "Aucun workflow « x ». Workflows du projet : aucun.".to_string()
        )
    );
}

#[test]
#[allow(non_snake_case)]
fn REQ189_AC16_readme_dit_le_risque_du_serveur_mcp() {
    let readme =
        std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/README.md")).unwrap();
    let debut = readme.find("## Réseau public : risque accepté").unwrap();
    let section = &readme[debut..];
    let section = &section[..section[3..].find("\n## ").map_or(section.len(), |i| i + 3)];
    for texte in [
        "serveur MCP écoute sur `127.0.0.1`",
        "« Serveur MCP : … »",
        "Il demande un jeton, celui du fichier `mcp-jeton` du dossier de configuration",
        "que vous seul pouvez lire",
        "tout programme lancé sous votre compte peut lire ce fichier",
        "supprimez le fichier `mcp-jeton`, relancez Yaide, puis refaites le réglage",
    ] {
        assert!(section.contains(texte), "manquant : {texte}");
    }
    assert!(!section.contains("DEC-125"));
    assert!(!section.contains("Tout programme ou utilisateur de cette machine"));
    assert!(!section.contains("ne demande pas de mot de passe"));
    // Le reste de la section est inchangé.
    assert!(section.contains("ne lancez pas Yaide en administrateur."));
}

#[test]
fn REQ288_AC5_run_workflow_et_delete_workflow_sur_un_workflow_a_publier_de_nouveau() {
    let s = nouvelle("accord5");
    publier_workflow(&s, "Revue", "appel", ecrire_entree("r.txt"), false);
    publier_workflow(&s, "Autre", "appel", ecrire_entree("a.txt"), true);
    // « publie » remis à la main dans le fichier : pas d'accord pour ce contenu.
    let fichier = s.projet.join(".yaide/workflows/revue.json");
    let mut doc: Value = serde_json::from_slice(&std::fs::read(&fichier).unwrap()).unwrap();
    doc["publie"] = json!(true);
    std::fs::write(&fichier, doc.to_string()).unwrap();
    let (mut m, _, _) = Client::ouvrir(s.mcp(), &s.jeton(), &[]);
    assert_eq!(
        m.appeler("run_workflow", json!({"name": "Revue"})),
        (
            true,
            "Aucun workflow publié « Revue » ne se lance par un agent. Workflows disponibles : Autre."
                .to_string()
        )
    );
    assert!(!s.projet.join("r.txt").exists());
    assert_eq!(
        m.appeler("delete_workflow", json!({"name": "Revue"})),
        (false, "Workflow « Revue » supprimé.".to_string())
    );
    assert!(!fichier.exists());
}
