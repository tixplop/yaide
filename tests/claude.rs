use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, ClientConnection, DigitallySignedStruct, SignatureScheme, StreamOwned};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tungstenite::client::IntoClientRequest;
use tungstenite::{Message, WebSocket};

const EXE: &str = env!("CARGO_BIN_EXE_yaide");

struct Serveur {
    child: Child,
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

/// Un port libre, jamais rendu deux fois par ce processus : des scénarios en parallèle qui tireraient le même
/// port (rendu au système avant le lancement du serveur) se répondraient l'un à l'autre.
fn port_libre() -> u16 {
    static DONNES: std::sync::Mutex<Vec<u16>> = std::sync::Mutex::new(Vec::new());
    let mut donnes = DONNES.lock().unwrap_or_else(|e| e.into_inner());
    loop {
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        if !donnes.contains(&port) {
            donnes.push(port);
            return port;
        }
    }
}

/// Réponse HTTP : code et corps.
fn http(port: u16, methode: &str, chemin: &str, cookie: &str, corps: &str) -> (u16, String) {
    let mut cmd = Command::new("curl");
    cmd.args(["-sk", "-i", "--max-time", "10", "-X", methode])
        .arg(format!("https://127.0.0.1:{port}{chemin}"))
        .args(["-H", &format!("Origin: https://127.0.0.1:{port}")]);
    if !cookie.is_empty() {
        cmd.args(["-H", &format!("Cookie: {cookie}")]);
    }
    if !corps.is_empty() {
        cmd.args(["--data-binary", corps]);
    }
    let sortie = cmd.output().unwrap();
    let texte = String::from_utf8_lossy(&sortie.stdout).into_owned();
    let code = texte
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse().ok())
        .unwrap_or(0);
    let corps = texte
        .split_once("\r\n\r\n")
        .map_or(String::new(), |(_, c)| c.to_string());
    (code, corps)
}

fn cookie_de(port: u16) -> String {
    let sortie = Command::new("curl")
        .args(["-sk", "-i", "--max-time", "10", "-X", "POST"])
        .arg(format!("https://127.0.0.1:{port}/api/connexion"))
        .args(["-H", &format!("Origin: https://127.0.0.1:{port}")])
        .args(["--data-binary", "mdp"])
        .output()
        .unwrap();
    let texte = String::from_utf8_lossy(&sortie.stdout).into_owned();
    let ligne = texte
        .lines()
        .find(|l| l.to_lowercase().starts_with("set-cookie:"))
        .expect("pas de Set-Cookie");
    ligne[11..].trim().split(';').next().unwrap().to_string()
}

fn dossier(nom: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("claude-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}

/// Lance Yaide dans un dossier neuf avec le `PATH` donné.
fn lancer(nom: &str, path: &str) -> Serveur {
    lancer_avec_env(nom, path, &[])
}

/// Comme `lancer`, avec des variables d'environnement en plus pour Yaide.
fn lancer_avec_env(nom: &str, path: &str, env: &[(&str, &str)]) -> Serveur {
    let d = dossier(nom);
    let cfg = d.join("cfg");
    let mut c = Command::new(EXE)
        .arg("passwd")
        .env("XDG_CONFIG_HOME", &cfg)
        .env("HOME", &d)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut c.stdin.take().unwrap(), b"mdp\n").unwrap();
    assert!(c.wait().unwrap().success());
    let projet = d.join("projet");
    std::fs::create_dir_all(&projet).unwrap();
    let port = port_libre();
    let mut cmd = Command::new(EXE);
    cmd.arg(&projet)
        .args(["--port", &port.to_string()])
        .env("XDG_CONFIG_HOME", &cfg)
        .env("HOME", &d)
        .stdout(Stdio::null());
    cmd.env("SHELL", "/bin/sh").env("PATH", path);
    cmd.env_remove("CLAUDE_CONFIG_DIR");
    cmd.envs(env.iter().copied());
    let child = cmd.spawn().unwrap();
    let mut s = Serveur {
        child,
        port,
        cookie: String::new(),
        projet,
    };
    for _ in 0..1000 {
        if http(port, "GET", "/api/info", "", "").0 == 200 {
            s.cookie = cookie_de(port);
            return s;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("le serveur ne répond pas");
}

fn ouvrir(s: &Serveur) -> u32 {
    let (code, corps) = http(s.port, "POST", "/api/claude", &s.cookie, "");
    assert_eq!(code, 201, "{corps}");
    id_de(&corps)
}

fn id_de(corps: &str) -> u32 {
    let v: serde_json::Value = serde_json::from_str(corps).unwrap();
    v["id"].as_u64().unwrap() as u32
}

fn liste(s: &Serveur) -> String {
    let (code, corps) = http(s.port, "GET", "/api/shells", &s.cookie, "");
    assert_eq!(code, 200);
    corps
}

#[derive(Debug)]
struct Tout;

impl ServerCertVerifier for Tout {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }
    fn verify_tls13_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        Ok(HandshakeSignatureValid::assertion())
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

type Ws = WebSocket<StreamOwned<ClientConnection, TcpStream>>;

/// Ouvre la WebSocket d'un shell ; `Err(code)` si le serveur refuse.
fn essayer_ws(port: u16, cookie: &str, origine: &str, id: u32) -> Result<Ws, u16> {
    let config =
        ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions()
            .unwrap()
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(Tout))
            .with_no_client_auth();
    let tcp = TcpStream::connect(("127.0.0.1", port)).unwrap();
    let tls = ClientConnection::new(Arc::new(config), ServerName::try_from("127.0.0.1").unwrap())
        .unwrap();
    let flux = StreamOwned::new(tls, tcp);
    let mut req = format!("wss://127.0.0.1:{port}/api/shells/{id}/ws")
        .into_client_request()
        .unwrap();
    if !cookie.is_empty() {
        req.headers_mut().insert("Cookie", cookie.parse().unwrap());
    }
    req.headers_mut().insert("Origin", origine.parse().unwrap());
    match tungstenite::client(req, flux) {
        Ok((ws, _)) => {
            ws.get_ref()
                .sock
                .set_read_timeout(Some(Duration::from_millis(100)))
                .unwrap();
            Ok(ws)
        }
        Err(tungstenite::HandshakeError::Failure(tungstenite::Error::Http(r))) => {
            Err(r.status().as_u16())
        }
        Err(e) => panic!("poignée de main : {e}"),
    }
}

fn ws(s: &Serveur, id: u32) -> Ws {
    essayer_ws(
        s.port,
        &s.cookie,
        &format!("https://127.0.0.1:{}", s.port),
        id,
    )
    .unwrap()
}

fn taper(ws: &mut Ws, texte: &str) {
    ws.send(Message::Binary(texte.as_bytes().to_vec().into()))
        .unwrap();
}

/// Un message reçu : `Some(Some(octets))`, `Some(None)` si la connexion est close, `None` si rien.
fn recevoir(ws: &mut Ws) -> Option<Option<Vec<u8>>> {
    match ws.read() {
        Ok(Message::Binary(b)) => Some(Some(b.to_vec())),
        Ok(Message::Close(_)) => Some(None),
        Ok(_) => None,
        Err(tungstenite::Error::Io(e))
            if matches!(
                e.kind(),
                std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
            ) =>
        {
            None
        }
        Err(_) => Some(None),
    }
}

/// Lit la sortie jusqu'à voir `motif`, et renvoie tout ce qui a été reçu.
fn lire_jusque(ws: &mut Ws, motif: &str, secondes: u64) -> String {
    let fin = Instant::now() + Duration::from_secs(secondes);
    let mut tout = Vec::new();
    while Instant::now() < fin {
        match recevoir(ws) {
            Some(Some(b)) => tout.extend(b),
            Some(None) => break,
            None => {}
        }
        if String::from_utf8_lossy(&tout).contains(motif) {
            return String::from_utf8_lossy(&tout).into_owned();
        }
    }
    let t = String::from_utf8_lossy(&tout).into_owned();
    panic!(
        "« {motif} » absent ; reçu (fin) : {}",
        &t[t.len().saturating_sub(300)..]
    );
}

fn attendre(secondes: u64, mut condition: impl FnMut() -> bool) -> bool {
    let fin = Instant::now() + Duration::from_secs(secondes);
    while Instant::now() < fin {
        if condition() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

fn vivant(pid: u32) -> bool {
    match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
        Ok(s) => !s.rsplit(") ").next().unwrap_or("").starts_with('Z'),
        Err(_) => false,
    }
}

/// Code de la trame de fermeture reçue avant `secondes` : code et raison.
fn fermeture(ws: &mut Ws, secondes: u64) -> Option<(u16, String)> {
    let fin = Instant::now() + Duration::from_secs(secondes);
    while Instant::now() < fin {
        match ws.read() {
            Ok(Message::Close(Some(c))) => return Some((u16::from(c.code), c.reason.to_string())),
            Ok(Message::Close(None)) | Err(tungstenite::Error::ConnectionClosed) => return None,
            Err(tungstenite::Error::Io(e))
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(_) => return None,
            _ => {}
        }
    }
    None
}

/// Dossier de `PATH` avec un faux `claude` ; renvoie le `PATH` et le fichier témoin.
/// Le faux écrit son pid, ses arguments et `pwd` dans le témoin, puis `exec /bin/sh`.
fn faux_claude(nom: &str) -> (String, PathBuf) {
    use std::os::unix::fs::PermissionsExt;
    let bin = dossier(&format!("bin-{nom}"));
    let temoin = bin.join("temoin");
    let script = format!(
        "#!/bin/sh\nif [ -n \"$CLAUDECODE\" ] || [ -n \"$CLAUDE_CODE_ENTRYPOINT\" ]; then\n  echo 'Error: Claude Code cannot be launched inside another Claude Code session.'\n  exit 1\nfi\n{{ echo \"pid=$$\"; echo \"args=$*\"; env; echo \"pwd=$(pwd)\"; }} > '{}'\nexec /bin/sh\n",
        temoin.display()
    );
    let f = bin.join("claude");
    std::fs::write(&f, script).unwrap();
    std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
    (format!("{}:/usr/bin:/bin", bin.display()), temoin)
}

fn lire_temoin(t: &PathBuf) -> String {
    assert!(attendre(10, || t.exists()
        && std::fs::read_to_string(t).unwrap().contains("pwd=")));
    std::fs::read_to_string(t).unwrap()
}

#[test]
fn req068_ac1_detection_selon_le_path() {
    let (path, _) = faux_claude("detection");
    let avec = lancer("det-avec", &path);
    let (code, corps) = http(avec.port, "GET", "/api/claude", &avec.cookie, "");
    assert_eq!((code, corps.as_str()), (200, "{\"disponible\":true}"));
    let sans = lancer("det-sans", "/usr/bin:/bin");
    let (code, corps) = http(sans.port, "GET", "/api/claude", &sans.cookie, "");
    assert_eq!((code, corps.as_str()), (200, "{\"disponible\":false}"));
}

#[test]
fn req284_ac4_claude_hors_du_path_dans_home_local_bin_ou_claude_local() {
    for sous in [".local/bin", ".claude/local"] {
        let nom = format!("sec{}", sous.len());
        let (bin, temoin) = faux_claude(&nom);
        let s = lancer(&nom, "/usr/bin:/bin");
        let (code, corps) = http(s.port, "GET", "/api/claude", &s.cookie, "");
        assert_eq!(
            (code, corps.as_str()),
            (200, "{\"disponible\":false}"),
            "{sous}"
        );
        let cible = s.projet.parent().unwrap().join(sous);
        std::fs::create_dir_all(&cible).unwrap();
        std::fs::rename(
            PathBuf::from(bin.split(':').next().unwrap()).join("claude"),
            cible.join("claude"),
        )
        .unwrap();
        let (code, corps) = http(s.port, "GET", "/api/claude", &s.cookie, "");
        assert_eq!(
            (code, corps.as_str()),
            (200, "{\"disponible\":true}"),
            "{sous}"
        );
        let _id = ouvrir(&s);
        let t = lire_temoin(&temoin);
        assert!(est_uuid_v4(&uuid_de(&t)), "{sous} {t}");
        assert!(t.contains(&format!("pwd={}\n", s.projet.display())), "{t}");
    }
}

#[test]
fn req068_ac3_commande_arguments_et_dossier_du_projet() {
    let (path, temoin) = faux_claude("args");
    let s = lancer("args", &path);
    let _id = ouvrir(&s);
    let t = lire_temoin(&temoin);
    let uuid = uuid_de(&t);
    assert!(est_uuid_v4(&uuid), "{uuid}");
    assert!(t.contains(&format!("pwd={}\n", s.projet.display())), "{t}");
}

#[test]
fn req102_ac12_claude_sans_ecran_alterne() {
    let (path, temoin) = faux_claude("sans-alterne");
    let s = lancer("sans-alterne", &path);
    let _id = ouvrir(&s);
    let t = lire_temoin(&temoin);
    assert!(
        t.lines()
            .any(|l| l == "CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1"),
        "{t}"
    );
}

#[test]
fn req246_ac5_variables_du_terminal_parent_retirees() {
    let (path, temoin) = faux_claude("parent-vte");
    let s = lancer_avec_env(
        "parent-vte",
        &path,
        &[
            ("VTE_VERSION", "7600"),
            ("STY", "1.ecran"),
            ("YA_RESTE", "la"),
        ],
    );
    let _id = ouvrir(&s);
    let t = lire_temoin(&temoin);
    for v in ["VTE_VERSION", "STY"] {
        assert!(
            !t.lines().any(|l| l.starts_with(&format!("{v}="))),
            "{v} : {t}"
        );
    }
    assert!(t.contains("\nYA_RESTE=la\n"), "{t}");
    let (code, corps) = http(s.port, "POST", "/api/shells", &s.cookie, "");
    assert_eq!(code, 201, "{corps}");
    let id: u32 = corps
        .trim_start_matches("{\"id\":")
        .trim_end_matches('}')
        .parse()
        .unwrap();
    let mut sh = ws(&s, id);
    taper(&mut sh, "echo V${VTE_VERSION}W${STY}X${YA_RESTE}Y\n");
    lire_jusque(&mut sh, "VWXlaY\r\n", 10);
}

#[test]
fn req068_ac20_session_lancee_depuis_claude_code() {
    let (path, temoin) = faux_claude("imbrique");
    let s = lancer_avec_env(
        "imbrique",
        &path,
        &[
            ("CLAUDECODE", "1"),
            ("CLAUDE_CODE_ENTRYPOINT", "cli"),
            ("CLAUDE_CODE_SESSION_ID", "x"),
            ("CLAUDE_CODE_USE_BEDROCK", "1"),
        ],
    );
    let mut w = ws(&s, ouvrir(&s));
    taper(&mut w, "echo A$((20+22))B\n");
    let sortie = lire_jusque(&mut w, "A42B\r\n", 10);
    assert!(!sortie.contains("cannot be launched"), "{sortie}");
    let t = lire_temoin(&temoin);
    for v in [
        "CLAUDECODE",
        "CLAUDE_CODE_ENTRYPOINT",
        "CLAUDE_CODE_SESSION_ID",
        "CLAUDE_CODE_CHILD_SESSION",
        "CLAUDE_CODE_SESSION_ATTENDED",
        "CLAUDE_CODE_MESSAGING_SOCKET",
        "CLAUDE_CODE_MESSAGING_TOKEN",
        "CLAUDE_CODE_EXECPATH",
        "CLAUDE_PID",
        "AI_AGENT",
    ] {
        assert!(
            !t.lines().any(|l| l.starts_with(&format!("{v}="))),
            "{v} : {t}"
        );
    }
    assert!(t.contains("\nCLAUDE_CODE_USE_BEDROCK=1\n"), "{t}");
    // Un shell du même Yaide garde les variables.
    let (code, corps) = http(s.port, "POST", "/api/shells", &s.cookie, "");
    assert_eq!(code, 201, "{corps}");
    let id: u32 = corps
        .trim_start_matches("{\"id\":")
        .trim_end_matches('}')
        .parse()
        .unwrap();
    let mut sh = ws(&s, id);
    taper(&mut sh, "echo V${CLAUDECODE}W\n");
    lire_jusque(&mut sh, "V1W\r\n", 10);
}

#[test]
fn req068_ac3_ce_qu_on_tape_arrive_et_la_sortie_revient() {
    let (path, _) = faux_claude("es");
    let s = lancer("es", &path);
    let mut w = ws(&s, ouvrir(&s));
    taper(&mut w, "echo A$((20+22))B\n");
    lire_jusque(&mut w, "A42B\r\n", 10);
}

#[test]
fn req068_ac4_hors_de_la_liste_des_shells() {
    let (path, _) = faux_claude("liste");
    let s = lancer("liste", &path);
    let id = ouvrir(&s);
    let l = liste(&s);
    assert!(l.contains("\"shells\":[]"), "{l}");
    let (code, _) = http(s.port, "POST", "/api/shells", &s.cookie, "");
    assert_eq!(code, 201);
    let l = liste(&s);
    assert!(l.contains(&format!("\"shells\":[{}]", id + 1)), "{l}");
}

#[test]
fn req068_ac7_continue_sans_client_et_affichage_rejoue() {
    let (path, _) = faux_claude("rejeu");
    let s = lancer("rejeu", &path);
    let id = ouvrir(&s);
    let mut w = ws(&s, id);
    taper(&mut w, "echo X$((1+1))Y\n");
    lire_jusque(&mut w, "X2Y\r\n", 10);
    drop(w);
    let mut w2 = ws(&s, id);
    lire_jusque(&mut w2, "X2Y\r\n", 10);
    taper(&mut w2, "echo Z$((2+2))Z\n");
    lire_jusque(&mut w2, "Z4Z\r\n", 10);
}

#[test]
fn req068_ac8_delete_arrete_le_processus() {
    let (path, temoin) = faux_claude("delete");
    let s = lancer("delete", &path);
    let id = ouvrir(&s);
    let mut w = ws(&s, id);
    let pid: u32 = lire_temoin(&temoin)
        .lines()
        .find_map(|l| l.strip_prefix("pid="))
        .unwrap()
        .parse()
        .unwrap();
    assert!(vivant(pid));
    let (code, _) = http(
        s.port,
        "DELETE",
        &format!("/api/shells/{id}"),
        &s.cookie,
        "",
    );
    assert_eq!(code, 204);
    assert_eq!(fermeture(&mut w, 10).map(|c| c.0), Some(1000));
    assert!(attendre(10, || !vivant(pid)), "claude tourne encore");
}

#[test]
fn req068_ac9_sigterm_arrete_claude() {
    let (path, temoin) = faux_claude("sigterm");
    let mut s = lancer("sigterm", &path);
    let mut w = ws(&s, ouvrir(&s));
    let pid: u32 = lire_temoin(&temoin)
        .lines()
        .find_map(|l| l.strip_prefix("pid="))
        .unwrap()
        .parse()
        .unwrap();
    let tue = Command::new("kill")
        .args(["-TERM", &s.child.id().to_string()])
        .status()
        .unwrap();
    assert!(tue.success());
    assert_eq!(fermeture(&mut w, 15).map(|c| c.0), Some(1001));
    assert!(attendre(15, || s.child.try_wait().unwrap().is_some()));
    assert!(attendre(5, || !vivant(pid)), "claude tourne encore");
}

#[test]
fn req068_ac10_ac15_code_de_sortie_dans_la_fermeture() {
    let (path, _) = faux_claude("code");
    let s = lancer("code", &path);
    let mut w = ws(&s, ouvrir(&s));
    taper(&mut w, "exit 1\n");
    assert_eq!(fermeture(&mut w, 10), Some((1000, "code=1".to_string())));
    let mut w = ws(&s, ouvrir(&s));
    taper(&mut w, "exit 0\n");
    assert_eq!(fermeture(&mut w, 10), Some((1000, "code=0".to_string())));
}

#[test]
fn req068_ac18_lancement_impossible_503_sans_session() {
    let s = lancer("impossible", "/usr/bin:/bin");
    let (code, corps) = http(s.port, "POST", "/api/claude", &s.cookie, "");
    assert_eq!(code, 503);
    assert!(!corps.is_empty());
    // Un faux `claude` sans droit d'exécution n'est pas une commande disponible.
    let bin = dossier("bin-nonexec");
    std::fs::write(bin.join("claude"), "#!/bin/sh\n").unwrap();
    let s = lancer("impossible2", &format!("{}:/usr/bin:/bin", bin.display()));
    let (code, _) = http(s.port, "POST", "/api/claude", &s.cookie, "");
    assert_eq!(code, 503);
    assert_eq!(
        essayer_ws(
            s.port,
            &s.cookie,
            &format!("https://127.0.0.1:{}", s.port),
            1
        )
        .err(),
        Some(404)
    );
}

#[test]
fn req068_ac11_refus_401_403_404() {
    let (path, _) = faux_claude("refus");
    let s = lancer("refus", &path);
    let id = ouvrir(&s);
    let bonne = format!("https://127.0.0.1:{}", s.port);
    assert_eq!(essayer_ws(s.port, "", &bonne, id).err(), Some(401));
    assert_eq!(
        essayer_ws(s.port, &s.cookie, "https://autre.example", id).err(),
        Some(403)
    );
    assert_eq!(
        essayer_ws(s.port, &s.cookie, &bonne, id + 50).err(),
        Some(404)
    );
    assert_eq!(http(s.port, "GET", "/api/claude", "", "").0, 401);
    assert_eq!(http(s.port, "POST", "/api/claude", "", "").0, 401);
    assert_eq!(
        http(s.port, "DELETE", &format!("/api/shells/{id}"), "", "").0,
        401
    );
    assert_eq!(
        http(
            s.port,
            "DELETE",
            &format!("/api/shells/{}", id + 50),
            &s.cookie,
            ""
        )
        .0,
        404
    );
    let sortie = Command::new("curl")
        .args(["-sk", "-o", "/dev/null", "-w", "%{http_code}", "-X", "POST"])
        .arg(format!("https://127.0.0.1:{}/api/claude", s.port))
        .args(["-H", "Origin: https://autre.example"])
        .args(["-H", &format!("Cookie: {}", s.cookie)])
        .output()
        .unwrap();
    assert_eq!(String::from_utf8_lossy(&sortie.stdout), "403");
}

#[test]
fn req068_ac10_erreur_immediate_lisible() {
    use std::os::unix::fs::PermissionsExt;
    let bin = dossier("bin-erreur");
    let f = bin.join("claude");
    std::fs::write(&f, "#!/bin/sh\necho \"erreur: cle absente\"\nexit 1\n").unwrap();
    std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
    let s = lancer("erreur", &format!("{}:/usr/bin:/bin", bin.display()));
    let id = ouvrir(&s);
    std::thread::sleep(Duration::from_millis(800));
    let mut w = ws(&s, id);
    lire_jusque(&mut w, "erreur: cle absente", 10);
    assert_eq!(fermeture(&mut w, 10), Some((1000, "code=1".to_string())));
    let chemin = format!("/api/shells/{id}");
    assert_eq!(http(s.port, "DELETE", &chemin, &s.cookie, "").0, 204);
    let bonne = format!("https://127.0.0.1:{}", s.port);
    assert_eq!(essayer_ws(s.port, &s.cookie, &bonne, id).err(), Some(404));
}

/// Faux `claude` qui ignore HUP et TERM, lance un `sh` dans sa propre session (même idée que
/// les commandes de Claude Code) qui les ignore aussi, et note son pid et celui du détaché.
fn faux_claude_sourd(nom: &str) -> (String, PathBuf, PathBuf) {
    use std::os::unix::fs::PermissionsExt;
    let bin = dossier(&format!("bin-{nom}"));
    let temoin = bin.join("temoin");
    let detache = bin.join("detache");
    let script = format!(
        "#!/bin/sh\ntrap '' HUP TERM\nsetsid sh -c \"trap '' HUP TERM; echo \\$\\$ > '{d}'; while :; do sleep 1; done\" &\necho \"pid=$$\" > '{t}'\nwhile :; do sleep 1; done\n",
        d = detache.display(),
        t = temoin.display()
    );
    let f = bin.join("claude");
    std::fs::write(&f, script).unwrap();
    std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
    (format!("{}:/usr/bin:/bin", bin.display()), temoin, detache)
}

fn pid_du_fichier(f: &PathBuf, prefixe: &str) -> u32 {
    assert!(
        attendre(10, || std::fs::read_to_string(f).is_ok_and(|t| t
            .trim_start_matches(prefixe)
            .trim()
            .parse::<u32>()
            .is_ok())),
        "pas de pid dans {} : {:?}",
        f.display(),
        std::fs::read_to_string(f)
    );
    std::fs::read_to_string(f)
        .unwrap()
        .trim_start_matches(prefixe)
        .trim()
        .parse()
        .unwrap()
}

/// Tue les PID connus à la fin du test, même si une assertion échoue avant.
struct TueursDePid(Vec<u32>);

impl Drop for TueursDePid {
    fn drop(&mut self) {
        for p in &self.0 {
            let _ = Command::new("kill").args(["-9", &p.to_string()]).status();
        }
    }
}

/// Signal à Yaide ; renvoie le pid de claude et celui du processus détaché, une fois Yaide parti.
fn arret_claude_sourd(
    nom: &str,
    signal: &str,
    (path, temoin, detache): (String, PathBuf, PathBuf),
) -> (u32, u32) {
    let mut s = lancer_avec_env(nom, &path, &[("YAIDE_DELAI_SIGKILL_MS", "300")]);
    let _w = ws(&s, ouvrir(&s));
    let claude = pid_du_fichier(&temoin, "pid=");
    let det = pid_du_fichier(&detache, "");
    let _tueurs = TueursDePid(vec![claude, det]);
    assert!(vivant(claude) && vivant(det));
    let r = Command::new("kill")
        .args([&format!("-{signal}"), &s.child.id().to_string()])
        .status()
        .unwrap();
    assert!(r.success());
    assert!(
        attendre(15, || s.child.try_wait().unwrap().is_some()),
        "Yaide ne quitte pas"
    );
    let (c, d) = (
        attendre(5, || !vivant(claude)),
        attendre(5, || !vivant(det)),
    );
    assert!(c, "claude tourne encore");
    assert!(d, "le processus détaché tourne encore");
    (claude, det)
}

#[test]
fn req073_ac1_ac3_claude_et_processus_detache_arretes_par_term_int_hup() {
    // Les faux `claude` sont tous écrits avant le premier lancement : un fork d'un autre
    // scénario pourrait sinon garder le fichier ouvert en écriture et faire échouer l'exec
    // (« Text file busy »).
    let scenarios: Vec<_> = [("det-term", "TERM"), ("det-int", "INT"), ("det-hup", "HUP")]
        .into_iter()
        .map(|(nom, signal)| (nom, signal, faux_claude_sourd(nom)))
        .collect();
    std::thread::scope(|sc| {
        let fils: Vec<_> = scenarios
            .into_iter()
            .map(|(nom, signal, faux)| {
                std::thread::Builder::new()
                    .name(signal.to_string())
                    .spawn_scoped(sc, move || {
                        arret_claude_sourd(nom, signal, faux);
                    })
                    .unwrap()
            })
            .collect();
        for f in fils {
            let nom = f.thread().name().unwrap().to_string();
            if f.join().is_err() {
                panic!("scénario {nom} en échec");
            }
        }
    });
}

/// UUID de la ligne `args=--session-id <uuid>` du témoin.
fn uuid_de(t: &str) -> String {
    let l = t.lines().find(|l| l.starts_with("args=")).unwrap();
    l.strip_prefix("args=--session-id ")
        .unwrap_or_else(|| panic!("{t}"))
        .split(' ')
        .next()
        .unwrap()
        .to_string()
}

fn est_uuid_v4(u: &str) -> bool {
    let p: Vec<&str> = u.split('-').collect();
    p.len() == 5
        && [8, 4, 4, 4, 12].iter().zip(&p).all(|(n, x)| x.len() == *n)
        && u.chars()
            .all(|c| c == '-' || c.is_ascii_digit() || ('a'..='f').contains(&c))
        && p[2].starts_with('4')
        && "89ab".contains(&p[3][..1])
}

const UUID: &str = "0b9f3c1e-5d2a-4f6b-8a7c-123456789abc";

fn reprise(s: &Serveur, corps: &str) -> (u16, String) {
    http(s.port, "POST", "/api/claude", &s.cookie, corps)
}

/// Pose `<dossier>/projects/p/<UUID>.jsonl`.
fn garder_conversation(dossier: &std::path::Path) {
    let d = dossier.join("projects/p");
    std::fs::create_dir_all(&d).unwrap();
    std::fs::write(d.join(format!("{UUID}.jsonl")), "{}\n").unwrap();
}

#[test]
fn req216_ac1_chaque_session_a_son_uuid_donne_a_claude() {
    let (path, temoin) = faux_claude("uuid");
    let s = lancer("uuid", &path);
    let (code, corps) = reprise(&s, "");
    assert_eq!(code, 201, "{corps}");
    let v: serde_json::Value = serde_json::from_str(&corps).unwrap();
    let t = lire_temoin(&temoin);
    let premier = uuid_de(&t);
    assert!(est_uuid_v4(&premier), "{premier}");
    assert_eq!(v["session"], premier);
    std::fs::remove_file(&temoin).unwrap();
    let (code, corps) = reprise(&s, "");
    assert_eq!(code, 201, "{corps}");
    let t = lire_temoin(&temoin);
    assert_ne!(uuid_de(&t), premier);
}

#[test]
fn req216_ac2_reprise_avec_resume_si_la_conversation_est_gardee() {
    let (path, temoin) = faux_claude("reprise");
    let d = dossier("reprise-cfg");
    garder_conversation(&d);
    let s = lancer_avec_env(
        "reprise",
        &path,
        &[("CLAUDE_CONFIG_DIR", d.to_str().unwrap())],
    );
    ecrire_interface(&s, MCP_ACTIF);
    let (code, corps) = reprise(&s, &format!("{{\"reprise\":\"{UUID}\"}}"));
    assert_eq!(code, 201, "{corps}");
    let v: serde_json::Value = serde_json::from_str(&corps).unwrap();
    assert_eq!(v["session"], UUID);
    let t = lire_temoin(&temoin);
    assert!(
        t.contains(&format!("args=--resume {UUID} --mcp-config ")),
        "{t}"
    );
    assert!(t.contains(&format!("pwd={}\n", s.projet.display())), "{t}");
    let mut w = ws(&s, id_de(&corps));
    taper(&mut w, "echo A$((20+22))B\n");
    lire_jusque(&mut w, "A42B\r\n", 10);
}

#[test]
fn req216_ac2_sans_config_dir_le_dossier_est_home_claude() {
    let (path, temoin) = faux_claude("reprise-home");
    // `lancer` donne le dossier du test pour `HOME`.
    let s = lancer("reprise-home", &path);
    ecrire_interface(&s, MCP_ACTIF);
    garder_conversation(&s.projet.parent().unwrap().join(".claude"));
    let (code, corps) = reprise(&s, &format!("{{\"reprise\":\"{UUID}\"}}"));
    assert_eq!(code, 201, "{corps}");
    let t = lire_temoin(&temoin);
    assert!(
        t.contains(&format!("args=--resume {UUID} --mcp-config ")),
        "{t}"
    );
}

#[test]
fn req216_ac3_sans_conversation_gardee_session_id_et_meme_uuid() {
    let (path, temoin) = faux_claude("reprise-vide");
    let d = dossier("reprise-vide-cfg");
    // Un fichier d'un autre UUID, et le bon nom trop profond : ne comptent pas.
    std::fs::create_dir_all(d.join("projects/p/q")).unwrap();
    std::fs::write(d.join("projects/p/autre.jsonl"), "{}").unwrap();
    std::fs::write(d.join(format!("projects/p/q/{UUID}.jsonl")), "{}").unwrap();
    let s = lancer_avec_env(
        "reprise-vide",
        &path,
        &[("CLAUDE_CONFIG_DIR", d.to_str().unwrap())],
    );
    ecrire_interface(&s, MCP_ACTIF);
    let (code, corps) = reprise(&s, &format!("{{\"reprise\":\"{}\"}}", UUID.to_uppercase()));
    assert_eq!(code, 201, "{corps}");
    let t = lire_temoin(&temoin);
    assert!(
        t.contains(&format!("args=--session-id {UUID} --mcp-config ")),
        "{t}"
    );
}

#[test]
fn req216_ac5_environnement_relu_a_la_reprise_ou_ignore_s_il_n_existe_plus() {
    let (path, temoin) = faux_claude("reprise-env");
    let s = lancer("reprise-env", &path);
    let def = |v: &str| {
        let c = format!("{{\"nom\":\"prod\",\"variables\":{{\"YA_ENV\":\"{v}\"}}}}");
        assert_eq!(
            http(s.port, "PUT", "/api/environnements", &s.cookie, &c).0,
            200
        );
    };
    def("prod2");
    let corps = format!("{{\"reprise\":\"{UUID}\",\"environnement\":\"prod\"}}");
    let (code, rep) = reprise(&s, &corps);
    assert_eq!(code, 201, "{rep}");
    let t = lire_temoin(&temoin);
    assert!(t.lines().any(|l| l == "YA_ENV=prod2"), "{t}");
    // Supprimé : la reprise se fait sans environnement. Un autre UUID, la première session vit.
    let (c, _) = http(s.port, "DELETE", "/api/environnements/prod", &s.cookie, "");
    assert!(c == 200 || c == 204, "{c}");
    std::fs::remove_file(&temoin).unwrap();
    let autre = "1b9f3c1e-5d2a-4f6b-8a7c-123456789abc";
    let corps = format!("{{\"reprise\":\"{autre}\",\"environnement\":\"prod\"}}");
    let (code, rep) = reprise(&s, &corps);
    assert_eq!(code, 201, "{rep}");
    let t = lire_temoin(&temoin);
    assert!(!t.contains("YA_ENV="), "{t}");
    // Un nouveau lancement avec un environnement absent reste refusé (AC-183-5).
    let (code, _) = reprise(&s, "{\"environnement\":\"prod\"}");
    assert_eq!(code, 404);
}

#[test]
fn req216_ac6_deux_reprises_du_meme_uuid_ne_lancent_qu_un_claude() {
    let (path, _) = faux_claude("reprise-double");
    let s = lancer("reprise-double", &path);
    let corps = format!("{{\"reprise\":\"{UUID}\"}}");
    let reponses: Vec<(u16, String)> = std::thread::scope(|sc| {
        let h: Vec<_> = (0..2).map(|_| sc.spawn(|| reprise(&s, &corps))).collect();
        h.into_iter().map(|h| h.join().unwrap()).collect()
    });
    for (c, r) in &reponses {
        assert_eq!(*c, 201, "{r}");
    }
    assert_eq!(reponses[0].1, reponses[1].1);
    // Un seul terminal : la session suivante reçoit l'id suivant.
    let id = id_de(&reponses[0].1);
    assert_eq!(ouvrir(&s), id + 1);
}

#[test]
fn req216_ac7_identifiant_invalide_400_sans_rien_lancer_et_acces_refuses() {
    let (path, temoin) = faux_claude("reprise-refus");
    let s = lancer("reprise-refus", &path);
    for mauvais in [
        "\"abc\"",
        "42",
        "\"../../etc/passwd\"",
        "\"0b9f3c1e-5d2a-4f6b-8a7c-123456789abg\"",
        "\"\"",
    ] {
        let (code, corps) = reprise(&s, &format!("{{\"reprise\":{mauvais}}}"));
        assert_eq!(
            (code, corps.as_str()),
            (400, "identifiant de session invalide"),
            "{mauvais}"
        );
    }
    let corps = format!("{{\"reprise\":\"{UUID}\"}}");
    assert_eq!(http(s.port, "POST", "/api/claude", "", &corps).0, 401);
    let sortie = Command::new("curl")
        .args(["-sk", "-o", "/dev/null", "-w", "%{http_code}", "-X", "POST"])
        .arg(format!("https://127.0.0.1:{}/api/claude", s.port))
        .args(["-H", "Origin: https://autre.example"])
        .args(["-H", &format!("Cookie: {}", s.cookie)])
        .args(["--data-binary", &corps])
        .output()
        .unwrap();
    assert_eq!(String::from_utf8_lossy(&sortie.stdout), "403");
    assert!(!temoin.exists(), "claude a été lancé");
    let bonne = format!("https://127.0.0.1:{}", s.port);
    assert_eq!(essayer_ws(s.port, &s.cookie, &bonne, 1).err(), Some(404));
    assert!(liste(&s).contains("\"shells\":[]"));
}

const MCP_ACTIF: &str = "{ \"mcpYaide\": true }";

/// Écrit `.yaide/interface.json` du projet (REQ-257).
fn ecrire_interface(s: &Serveur, texte: &str) {
    std::fs::create_dir_all(s.projet.join(".yaide")).unwrap();
    std::fs::write(s.projet.join(".yaide/interface.json"), texte).unwrap();
}

/// Adresse du serveur MCP, telle que la route du panneau la donne (celle de la ligne « Serveur MCP : … »).
fn adresse_mcp(s: &Serveur) -> String {
    let (code, corps) = http(s.port, "GET", "/api/serveur-mcp", &s.cookie, "");
    assert_eq!(code, 200, "{corps}");
    let v: serde_json::Value = serde_json::from_str(&corps).unwrap();
    v["adresse"].as_str().unwrap().to_string()
}

/// Arguments de `claude` après `args=` dans le témoin, séparés par une espace (le JSON n'en a pas).
fn mcp_du_temoin(t: &str) -> (Vec<String>, serde_json::Value) {
    let ligne = t.lines().find_map(|l| l.strip_prefix("args=")).unwrap();
    let args: Vec<String> = ligne.split(' ').map(str::to_string).collect();
    let i = args.iter().position(|a| a == "--mcp-config").unwrap();
    let json = serde_json::from_str(&args[i + 1]).unwrap();
    (args, json)
}

#[test]
fn req257_ac1_session_claude_nouvelle_puis_reprise_recoit_mcp_config() {
    let (path, temoin) = faux_claude("mcp");
    let d = dossier("mcp-cfg");
    garder_conversation(&d);
    let s = lancer_avec_env("mcp", &path, &[("CLAUDE_CONFIG_DIR", d.to_str().unwrap())]);
    ecrire_interface(&s, MCP_ACTIF);
    let attendu = serde_json::json!({
        "mcpServers": { "yaide": { "type": "http", "url": adresse_mcp(&s) } }
    });
    let (code, corps) = reprise(&s, "");
    assert_eq!(code, 201, "{corps}");
    let uuid = uuid_de(&lire_temoin(&temoin));
    let t = lire_temoin(&temoin);
    let (args, json) = mcp_du_temoin(&t);
    assert_eq!(args[..2], ["--session-id".to_string(), uuid]);
    assert_eq!(json, attendu);
    assert!(!t.contains("--strict-mcp-config"), "{t}");
    std::fs::remove_file(&temoin).unwrap();
    let (code, corps) = reprise(&s, &format!("{{\"reprise\":\"{UUID}\"}}"));
    assert_eq!(code, 201, "{corps}");
    let t = lire_temoin(&temoin);
    let (args, json) = mcp_du_temoin(&t);
    assert_eq!(args[..2], ["--resume".to_string(), UUID.to_string()]);
    assert_eq!(json, attendu);
    assert!(!t.contains("--strict-mcp-config"), "{t}");
}

#[test]
fn req257_ac6_sans_fichier_false_ou_fichier_illisible_aucun_mcp_config() {
    let (path, temoin) = faux_claude("mcp-off");
    let d = dossier("mcp-off-cfg");
    let s = lancer_avec_env(
        "mcp-off",
        &path,
        &[("CLAUDE_CONFIG_DIR", d.to_str().unwrap())],
    );
    // Le serveur MCP est disponible.
    assert!(!adresse_mcp(&s).is_empty());
    let cas = [None, Some("{ \"mcpYaide\": false }"), Some("{ pas du json")];
    for (i, interface) in cas.into_iter().enumerate() {
        // Un UUID par tour : une session vivante de même UUID ne serait pas relancée.
        let uuid = format!("0b9f3c1e-5d2a-4f6b-8a7c-12345678900{i}");
        let g = d.join("projects/p");
        std::fs::create_dir_all(&g).unwrap();
        std::fs::write(g.join(format!("{uuid}.jsonl")), "{}\n").unwrap();
        if let Some(i) = interface {
            ecrire_interface(&s, i);
        }
        let _ = std::fs::remove_file(&temoin);
        let (code, corps) = reprise(&s, "");
        assert_eq!(code, 201, "{corps}");
        let t = lire_temoin(&temoin);
        assert!(t.contains("args=--session-id "), "{interface:?} {t}");
        assert!(!t.contains("--mcp-config"), "{interface:?} {t}");
        std::fs::remove_file(&temoin).unwrap();
        let (code, corps) = reprise(&s, &format!("{{\"reprise\":\"{uuid}\"}}"));
        assert_eq!(code, 201, "{corps}");
        let t = lire_temoin(&temoin);
        assert!(
            t.contains(&format!("args=--resume {uuid}")),
            "{interface:?} {t}"
        );
        assert!(!t.contains("--mcp-config"), "{interface:?} {t}");
    }
}

#[test]
fn req257_ac7_la_cle_est_relue_a_chaque_session_sans_relancer_yaide() {
    let (path, temoin) = faux_claude("mcp-relu");
    let s = lancer("mcp-relu", &path);
    let (code, corps) = reprise(&s, "");
    assert_eq!(code, 201, "{corps}");
    assert!(!lire_temoin(&temoin).contains("--mcp-config"));
    std::fs::remove_file(&temoin).unwrap();
    ecrire_interface(&s, MCP_ACTIF);
    let (code, corps) = reprise(&s, "");
    assert_eq!(code, 201, "{corps}");
    let t = lire_temoin(&temoin);
    let (_, json) = mcp_du_temoin(&t);
    assert_eq!(json["mcpServers"]["yaide"]["url"], adresse_mcp(&s));
    std::fs::remove_file(&temoin).unwrap();
    ecrire_interface(&s, "{}");
    let (code, corps) = reprise(&s, "");
    assert_eq!(code, 201, "{corps}");
    assert!(!lire_temoin(&temoin).contains("--mcp-config"));
}
