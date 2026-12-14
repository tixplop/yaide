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

pub(crate) struct Serveur {
    pub(crate) child: Child,
    pub(crate) port: u16,
    pub(crate) cookie: String,
    projet: PathBuf,
}

impl Drop for Serveur {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn port_libre() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

/// Réponse HTTP : code et corps.
pub(crate) fn http(
    port: u16,
    methode: &str,
    chemin: &str,
    cookie: &str,
    corps: &str,
) -> (u16, String) {
    http_origine(
        port,
        methode,
        chemin,
        cookie,
        &format!("https://127.0.0.1:{port}"),
        corps,
    )
}

/// Comme `http`, avec l'en-tête `Origin` donné.
pub(crate) fn http_origine(
    port: u16,
    methode: &str,
    chemin: &str,
    cookie: &str,
    origine: &str,
    corps: &str,
) -> (u16, String) {
    let mut cmd = Command::new("curl");
    cmd.args(["-sk", "-i", "--max-time", "10", "-X", methode])
        .arg(format!("https://127.0.0.1:{port}{chemin}"))
        .args(["-H", &format!("Origin: {origine}")]);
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
    let d = std::env::temp_dir().join(format!("shells-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d.canonicalize().unwrap()
}

/// Lance Yaide dans un dossier neuf. `shell` : valeur de `SHELL` (`None` : variable absente).
pub(crate) fn lancer(nom: &str, shell: Option<&str>) -> Serveur {
    lancer_avec_env(nom, shell, &[])
}

/// Comme `lancer`, avec des variables d'environnement en plus pour Yaide.
fn lancer_avec_env(nom: &str, shell: Option<&str>, env: &[(&str, &str)]) -> Serveur {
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
        .envs(env.iter().copied())
        .stdout(Stdio::null());
    match shell {
        Some(s) => cmd.env("SHELL", s),
        None => cmd.env_remove("SHELL"),
    };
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

pub(crate) fn ouvrir(s: &Serveur) -> u32 {
    let (code, corps) = http(s.port, "POST", "/api/shells", &s.cookie, "");
    assert_eq!(code, 201, "{corps}");
    corps
        .trim_start_matches("{\"id\":")
        .trim_end_matches('}')
        .parse()
        .unwrap()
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

pub(crate) type Ws = WebSocket<StreamOwned<ClientConnection, TcpStream>>;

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

pub(crate) fn ws(s: &Serveur, id: u32) -> Ws {
    essayer_ws(
        s.port,
        &s.cookie,
        &format!("https://127.0.0.1:{}", s.port),
        id,
    )
    .unwrap()
}

pub(crate) fn taper(ws: &mut Ws, texte: &str) {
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
pub(crate) fn lire_jusque(ws: &mut Ws, motif: &str, secondes: u64) -> String {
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

/// Vrai si le serveur ferme la connexion avant `secondes`.
fn fermee_avant(ws: &mut Ws, secondes: u64) -> bool {
    let fin = Instant::now() + Duration::from_secs(secondes);
    while Instant::now() < fin {
        if let Some(None) = recevoir(ws) {
            return true;
        }
    }
    false
}

fn temoin(nom: &str) -> String {
    let n = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir()
        .join(format!("temoin-{nom}-{}-{n}", std::process::id()))
        .to_string_lossy()
        .into_owned()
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

pub(crate) fn vivant(pid: u32) -> bool {
    match std::fs::read_to_string(format!("/proc/{pid}/stat")) {
        Ok(s) => !s.rsplit(") ").next().unwrap_or("").starts_with('Z'),
        Err(_) => false,
    }
}

#[test]
fn req246_ac4_premier_message_binaire_meme_vide() {
    // Un shell qui n'écrit rien : l'affichage récent est vide, mais il est quand même envoyé en premier.
    let s = lancer("a246", Some("/bin/cat"));
    let id = ouvrir(&s);
    let mut w = ws(&s, id);
    let fin = Instant::now() + Duration::from_secs(10);
    while Instant::now() < fin {
        if let Some(m) = recevoir(&mut w) {
            assert_eq!(m, Some(Vec::new()), "premier message : binaire vide");
            return;
        }
    }
    panic!("aucun message reçu");
}

#[test]
fn req019_ac1_chaque_shell_a_sa_session() {
    let s = lancer("a1", Some("/bin/sh"));
    let (a, b) = (ouvrir(&s), ouvrir(&s));
    assert_ne!(a, b);
    let l = liste(&s);
    assert!(l.contains(&format!("[{a},{b}]")), "{l}");
    let mut wa = ws(&s, a);
    let mut wb = ws(&s, b);
    taper(&mut wa, "V=un; echo val_$V\n");
    lire_jusque(&mut wa, "val_un\r\n", 10);
    taper(&mut wb, "echo val_$V.\n");
    let sortie = lire_jusque(&mut wb, "val_.\r\n", 10);
    assert!(!sortie.contains("val_un"), "{sortie}");
}

#[test]
fn req019_ac1_shell_par_defaut_et_environnement() {
    let s = lancer("a1b", None);
    let mut w = ws(&s, ouvrir(&s));
    taper(&mut w, "echo t=$TERM s=$0\n");
    lire_jusque(&mut w, "t=xterm-256color s=/bin/sh\r\n", 10);
}

#[test]
fn req019_ac1_le_programme_est_shell() {
    let s = lancer("a1c", Some("/bin/bash"));
    let mut w = ws(&s, ouvrir(&s));
    taper(&mut w, "echo b=${BASH_VERSION:+oui}$((1+1))\n");
    lire_jusque(&mut w, "b=oui2\r\n", 10);
}

#[test]
fn req019_ac1_shell_impossible_a_lancer() {
    let s = lancer("a1d", Some("/introuvable/shell"));
    let (code, corps) = http(s.port, "POST", "/api/shells", &s.cookie, "");
    assert_eq!(code, 500);
    assert!(!corps.is_empty());
    assert_eq!(liste(&s).split("\"shells\":").nth(1).unwrap(), "[]}");
}

#[test]
fn req019_ac2_demarre_dans_le_projet_et_suit_la_taille() {
    let s = lancer("a2", Some("/bin/sh"));
    let mut w = ws(&s, ouvrir(&s));
    taper(&mut w, "pwd\n");
    lire_jusque(&mut w, &format!("{}\r\n", s.projet.display()), 10);
    taper(&mut w, "stty size\n");
    lire_jusque(&mut w, "24 80\r\n", 10);
    w.send(Message::Text("taille 100 30".into())).unwrap();
    taper(&mut w, "stty size\n");
    lire_jusque(&mut w, "30 100\r\n", 10);
    // Tailles invalides : ignorées, le shell continue.
    for t in ["taille 0 0", "taille x y", "taille 10", "bonjour"] {
        w.send(Message::Text(t.into())).unwrap();
    }
    taper(&mut w, "stty size; echo o$((1+1))k\n");
    let t = lire_jusque(&mut w, "o2k\r\n", 10);
    assert!(t.contains("30 100"), "{t}");
}

#[test]
fn req019_ac3_exit_retire_le_shell_et_ferme_la_connexion() {
    let s = lancer("a3", Some("/bin/sh"));
    let id = ouvrir(&s);
    let mut w = ws(&s, id);
    taper(&mut w, "exit\n");
    assert!(fermee_avant(&mut w, 10));
    assert!(attendre(5, || !liste(&s).contains(&format!("[{id}"))));
    let bonne = format!("https://127.0.0.1:{}", s.port);
    assert_eq!(essayer_ws(s.port, &s.cookie, &bonne, id).err(), Some(404));
}

#[test]
fn req020_ac1_ac2_le_shell_survit_a_la_deconnexion() {
    let s = lancer("v1", Some("/bin/sh"));
    let id = ouvrir(&s);
    let mut w = ws(&s, id);
    let (a, b) = (temoin("a"), temoin("b"));
    taper(
        &mut w,
        &format!("while [ ! -e {a} ]; do sleep 0.05; done; echo fini_$((20+1)); touch {b}\n"),
    );
    drop(w);
    std::fs::write(&a, "").unwrap();
    assert!(attendre(10, || std::path::Path::new(&b).exists()));
    assert!(liste(&s).contains(&format!("[{id}]")));
    let mut w = ws(&s, id);
    // L'affichage récent revient à la connexion, avec ce qui a été produit pendant l'absence.
    lire_jusque(&mut w, "fini_21\r\n", 10);
    taper(&mut w, "echo encore_$((1+1))\n");
    lire_jusque(&mut w, "encore_2\r\n", 10);
}

#[test]
fn req020_ac3_tampon_limite_a_1_mo_et_le_shell_continue() {
    let s = lancer("v3", Some("/bin/sh"));
    let id = ouvrir(&s);
    let mut w = ws(&s, id);
    let a = temoin("a");
    taper(
        &mut w,
        &format!("head -c 3000000 /dev/zero | tr '\\0' 'x'; echo FIN_$((1+1)); touch {a}\n"),
    );
    // Fermer avec de la sortie non lue enverrait un RST et perdrait la commande.
    lire_jusque(&mut w, &format!("touch {a}\r\n"), 10);
    drop(w);
    assert!(attendre(30, || std::path::Path::new(&a).exists()));
    // Sans client, encore 2 Mo de sortie.
    let mut w = ws(&s, id);
    taper(&mut w, "echo sans_client\n");
    lire_jusque(&mut w, "sans_client\r\n", 10);
    drop(w);
    let mut w = ws(&s, id);
    let b = temoin("b");
    taper(
        &mut w,
        &format!("head -c 2000000 /dev/zero | tr '\\0' 'y'; echo FIN_$((2+2)); touch {b}\n"),
    );
    // Fermer avec de la sortie non lue enverrait un RST et perdrait la commande.
    lire_jusque(&mut w, &format!("touch {b}\r\n"), 10);
    drop(w);
    assert!(attendre(10, || std::path::Path::new(&b).exists()));
    let fin = Instant::now() + Duration::from_secs(10);
    let (mut w, premier) = loop {
        let mut w = ws(&s, id);
        let premier = loop {
            if let Some(Some(b)) = recevoir(&mut w) {
                break b;
            }
        };
        if String::from_utf8_lossy(&premier).contains("FIN_4\r\n") || Instant::now() > fin {
            break (w, premier);
        }
        drop(w);
        std::thread::sleep(Duration::from_millis(100));
    };
    assert_eq!(premier.len(), 1024 * 1024);
    let t = String::from_utf8_lossy(&premier).into_owned();
    assert!(
        t.contains("FIN_4\r\n"),
        "la fin manque, {} octets : {:?}",
        t.len(),
        &t[t.len().saturating_sub(100)..]
    );
    taper(&mut w, "echo toujours_la_$((1+1))\n");
    lire_jusque(&mut w, "toujours_la_2\r\n", 10);
}

#[test]
fn un_client_lent_ne_bloque_ni_le_shell_ni_les_autres() {
    let s = lancer("lent", Some("/bin/sh"));
    let id = ouvrir(&s);
    let mut lent = ws(&s, id);
    let mut rapide = ws(&s, id);
    // `lent` ne lit jamais.
    taper(
        &mut rapide,
        "head -c 3000000 /dev/zero | tr '\\0' 'z'; echo FIN_$((3+3))\n",
    );
    lire_jusque(&mut rapide, "FIN_6\r\n", 40);
    taper(&mut rapide, "echo apres\n");
    lire_jusque(&mut rapide, "apres\r\n", 10);
    let mut neuf = ws(&s, id);
    taper(&mut neuf, "echo nouveau\n");
    lire_jusque(&mut neuf, "nouveau\r\n", 10);
    drop(lent.close(None));
}

#[test]
fn un_client_en_retard_est_coupe_sans_close_et_le_shell_reste() {
    let s = lancer("retard", Some("/bin/sh"));
    let id = ouvrir(&s);
    let mut lent = ws(&s, id);
    // `lent` ne lit rien pendant que le shell produit bien plus que les tampons.
    let b = temoin("b");
    taper(
        &mut lent,
        &format!("head -c 20000000 /dev/zero | tr '\\0' 'z'; echo FIN_$((4+4)); touch {b}\n"),
    );
    assert!(attendre(30, || std::path::Path::new(&b).exists()));
    let mut autre = ws(&s, id);
    lire_jusque(&mut autre, "FIN_8\r\n", 10);
    drop(autre);
    let mut close = false;
    let fin = Instant::now() + Duration::from_secs(30);
    // Le shell reste vivant : le serveur n'enverra plus de Close après FIN_8.
    let mut recu = Vec::new();
    while Instant::now() < fin {
        match lent.read() {
            Ok(Message::Close(_)) => {
                close = true;
                break;
            }
            Ok(Message::Binary(o)) => {
                recu.extend_from_slice(&o);
                if recu.windows(7).any(|w| w == b"FIN_8\r\n") {
                    break;
                }
                // On ne garde que la fin : de quoi reconnaître un FIN_8 coupé en deux.
                let trop = recu.len().saturating_sub(16);
                recu.drain(..trop);
            }
            Ok(_) => {}
            Err(tungstenite::Error::Io(e))
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(_) => break,
        }
    }
    assert!(!close, "un client en retard ne doit pas recevoir de Close");
    assert!(liste(&s).contains(&format!("[{id}]")));
    let mut neuf = ws(&s, id);
    taper(&mut neuf, "echo vivant_$((1+1))\n");
    lire_jusque(&mut neuf, "vivant_2\r\n", 10);
}

#[test]
fn req021_identifiant_d_instance_stable_puis_change_au_redemarrage() {
    let s = lancer("inst", Some("/bin/sh"));
    let extraire = |l: String| l.split("\"instance\":\"").nth(1).unwrap()[..16].to_string();
    let a = extraire(liste(&s));
    assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
    assert_eq!(a, extraire(liste(&s)));
    let t = lancer("inst2", Some("/bin/sh"));
    assert_ne!(a, extraire(liste(&t)));
}

fn arret_propre(signal: &str) {
    let s = &mut lancer_avec_env(
        &format!("arret-{signal}"),
        Some("/bin/bash"),
        &[("YAIDE_DELAI_SIGKILL_MS", "300")],
    );
    let mut pids = Vec::new();
    for _ in 0..2 {
        let mut w = ws(s, ouvrir(s));
        taper(
            &mut w,
            "(trap '' HUP TERM; exec sleep 300) & echo P1=$$ P2=$! E$((1+1))\n",
        );
        let t = lire_jusque(&mut w, "E2\r\n", 10);
        let ligne = t
            .lines()
            .find(|l| l.starts_with("P1="))
            .unwrap()
            .to_string();
        for m in ligne.split_whitespace().take(2) {
            pids.push(m[3..].parse::<u32>().unwrap());
        }
        taper(&mut w, "sleep 301\n");
    }
    assert!(pids.iter().all(|&p| vivant(p)));
    let tue = Command::new("kill")
        .args([&format!("-{signal}"), &s.child.id().to_string()])
        .status()
        .unwrap();
    assert!(tue.success());
    let fin = attendre(15, || s.child.try_wait().unwrap().is_some());
    assert!(fin, "Yaide ne s'est pas arrêté");
    assert!(
        attendre(5, || pids.iter().all(|&p| !vivant(p))),
        "processus restants parmi {pids:?} : {:?}",
        pids.iter()
            .map(|p| std::fs::read_to_string(format!("/proc/{p}/stat")).unwrap_or_default())
            .collect::<Vec<_>>()
    );
}

/// Code de la trame de fermeture reçue avant `secondes`.
fn code_de_fermeture(ws: &mut Ws, secondes: u64) -> Option<u16> {
    let fin = Instant::now() + Duration::from_secs(secondes);
    while Instant::now() < fin {
        match ws.read() {
            Ok(Message::Close(Some(c))) => return Some(u16::from(c.code)),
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

#[test]
fn req021_ac2_la_connexion_se_ferme_en_1001_a_l_arret_et_en_1000_apres_exit() {
    let s = &mut lancer("code-arret", Some("/bin/sh"));
    let mut sorti = ws(s, ouvrir(s));
    taper(&mut sorti, "exit\n");
    assert_eq!(code_de_fermeture(&mut sorti, 10), Some(1000));
    let mut reste = ws(s, ouvrir(s));
    let tue = Command::new("kill")
        .args(["-TERM", &s.child.id().to_string()])
        .status()
        .unwrap();
    assert!(tue.success());
    assert_eq!(code_de_fermeture(&mut reste, 15), Some(1001));
}

#[test]
fn req021_ac1_req073_ac2_term_int_hup_arretent_les_shells_et_leurs_processus() {
    std::thread::scope(|sc| {
        let fils: Vec<_> = ["TERM", "INT", "HUP"]
            .into_iter()
            .map(|signal| {
                std::thread::Builder::new()
                    .name(signal.to_string())
                    .spawn_scoped(sc, move || arret_propre(signal))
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

#[test]
fn acces_refuses_sans_session_ou_avec_mauvaise_origine() {
    let s = lancer("acces", Some("/bin/sh"));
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
    assert_eq!(http(s.port, "GET", "/api/shells", "", "").0, 401);
    assert_eq!(http(s.port, "POST", "/api/shells", "", "").0, 401);
}

#[test]
fn req035_ac2_fermer_arrete_le_shell_et_ses_programmes() {
    let s = lancer("fermer", Some("/bin/bash"));
    let a = ouvrir(&s);
    let b = ouvrir(&s);
    let mut w = ws(&s, a);
    taper(&mut w, "sleep 300 & echo P=$! E$((1+1))\n");
    let t = lire_jusque(&mut w, "E2\r\n", 10);
    let sommeil: u32 = t
        .lines()
        .find(|l| l.starts_with("P="))
        .unwrap()
        .split_whitespace()
        .next()
        .unwrap()[2..]
        .parse()
        .unwrap();
    assert!(vivant(sommeil));
    let (code, _) = http(s.port, "DELETE", &format!("/api/shells/{a}"), &s.cookie, "");
    assert_eq!(code, 204);
    assert_eq!(code_de_fermeture(&mut w, 10), Some(1000));
    assert!(attendre(10, || !vivant(sommeil)), "sleep 300 tourne encore");
    let l = liste(&s);
    assert!(
        !l.contains(&format!("[{a}")) && l.contains(&b.to_string()),
        "{l}"
    );
}

#[test]
fn req035_ac2_fermer_tue_ce_qui_ignore_hup_et_term() {
    let s = lancer_avec_env(
        "fermer-dur",
        Some("/bin/bash"),
        &[("YAIDE_DELAI_SIGKILL_MS", "300")],
    );
    let id = ouvrir(&s);
    let mut w = ws(&s, id);
    taper(
        &mut w,
        "(trap '' HUP TERM; exec sleep 300) & echo P2=$! E$((1+1))\n",
    );
    let t = lire_jusque(&mut w, "E2\r\n", 10);
    let ligne = t.lines().find(|l| l.starts_with("P2=")).unwrap();
    let pid: u32 = ligne[3..]
        .split_whitespace()
        .next()
        .unwrap()
        .parse()
        .unwrap();
    assert!(vivant(pid));
    let debut = Instant::now();
    let (code, _) = http(
        s.port,
        "DELETE",
        &format!("/api/shells/{id}"),
        &s.cookie,
        "",
    );
    assert_eq!(code, 204);
    assert!(
        debut.elapsed() < Duration::from_secs(2),
        "la réponse attend"
    );
    assert!(attendre(10, || !vivant(pid)), "le programme résiste");
}

#[test]
fn req035_ac6_fermer_exige_session_origine_et_shell_connu() {
    let s = lancer("fermer-acces", Some("/bin/sh"));
    let id = ouvrir(&s);
    let chemin = format!("/api/shells/{id}");
    assert_eq!(http(s.port, "DELETE", &chemin, "", "").0, 401);
    let (code, _) = http(
        s.port,
        "DELETE",
        &format!("/api/shells/{}", id + 50),
        &s.cookie,
        "",
    );
    assert_eq!(code, 404);
    let sortie = Command::new("curl")
        .args([
            "-sk",
            "-o",
            "/dev/null",
            "-w",
            "%{http_code}",
            "-X",
            "DELETE",
        ])
        .arg(format!("https://127.0.0.1:{}{chemin}", s.port))
        .args(["-H", "Origin: https://autre.example"])
        .args(["-H", &format!("Cookie: {}", s.cookie)])
        .output()
        .unwrap();
    assert_eq!(String::from_utf8_lossy(&sortie.stdout), "403");
    assert!(liste(&s).contains(&id.to_string()));
    assert_eq!(http(s.port, "DELETE", &chemin, &s.cookie, "").0, 204);
    assert_eq!(http(s.port, "DELETE", &chemin, &s.cookie, "").0, 404);
}

#[test]
fn req162_ac2_arret_ferme_la_session_et_arrete_yaide_et_les_shells() {
    let s = &mut lancer("arret-route", Some("/bin/bash"));
    let mut w = ws(s, ouvrir(s));
    taper(&mut w, "sleep 300 & echo P=$! E$((1+1)); wait\n");
    let t = lire_jusque(&mut w, "E2\r\n", 10);
    let ligne = t.lines().find(|l| l.starts_with("P=")).unwrap();
    let pid: u32 = ligne[2..]
        .split_whitespace()
        .next()
        .unwrap()
        .parse()
        .unwrap();
    assert!(vivant(pid));
    let sortie = Command::new("curl")
        .args(["-sk", "-i", "--max-time", "10", "-X", "POST"])
        .arg(format!("https://127.0.0.1:{}/api/arret", s.port))
        .args(["-H", &format!("Origin: https://127.0.0.1:{}", s.port)])
        .args(["-H", &format!("Cookie: {}", s.cookie)])
        .output()
        .unwrap();
    let texte = String::from_utf8_lossy(&sortie.stdout).to_lowercase();
    assert!(
        texte.starts_with("http/2 204") || texte.starts_with("http/1.1 204"),
        "{texte}"
    );
    assert!(
        texte.contains(&format!("set-cookie: yaide_session_{}=;", s.port))
            && texte.contains("max-age=0"),
        "{texte}"
    );
    let debut = Instant::now();
    let mut statut = None;
    while debut.elapsed() < Duration::from_secs(5) {
        statut = s.child.try_wait().unwrap();
        if statut.is_some() {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(statut.expect("Yaide ne s'est pas arrêté").success());
    assert!(attendre(5, || !vivant(pid)), "le shell tourne encore");
}

// ---- REQ-167 : intégration à bash et zsh ----

fn requete_json(s: &Serveur, methode: &str, chemin: &str, corps: &str) -> (u16, String) {
    http(s.port, methode, chemin, &s.cookie, corps)
}

/// Chemin du shell sur la machine, ou `None` (le test est alors sauté avec un message).
fn chemin_shell(nom: &str) -> Option<String> {
    let chemin = std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|d| d.join(nom))
        .find(|c| c.is_file())?;
    Some(chemin.to_string_lossy().into_owned())
}

/// Faux `cargo` (code 101) et faux `claude` qui lance `cargo test`, dans `dossier/bin`.
fn faux_outils(dossier: &std::path::Path) {
    use std::os::unix::fs::PermissionsExt;
    let bin = dossier.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    for (nom, corps) in [
        ("cargo", "#!/bin/sh\necho RAN$#\nexit 101\n"),
        (
            "claude",
            "#!/bin/sh\ncargo test\necho CLAUDE-FINI\nsleep 30\n",
        ),
    ] {
        std::fs::write(bin.join(nom), corps).unwrap();
        std::fs::set_permissions(bin.join(nom), std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

/// Une instance dont le `HOME` (sous `.test-data`) a un `.bashrc` et un `.zshrc` qui
/// définissent un alias et une invite ; `PATH` commence par les faux outils.
fn lancer_integration(nom: &str, shell: &str) -> Serveur {
    lancer_integration_avec(nom, shell, &[])
}

fn lancer_integration_avec(nom: &str, shell: &str, extra: &[(&str, &str)]) -> Serveur {
    let d = std::env::temp_dir().join(format!("shells-{nom}-{}", std::process::id()));
    let chemin = format!(
        "{}:{}",
        d.join("bin").display(),
        std::env::var("PATH").unwrap()
    );
    let mut env = vec![
        ("PATH", chemin.as_str()),
        ("YAIDE_INTERVALLE_BASE_MS", "100"),
    ];
    env.extend_from_slice(extra);
    let s = lancer_avec_env(nom, Some(shell), &env);
    let d = s.projet.parent().unwrap().to_path_buf();
    std::fs::write(
        d.join(".bashrc"),
        "alias ll='echo ALIAS-'$((20+1))\nPS1='INVITE> '\nHISTCONTROL=ignorespace\n",
    )
    .unwrap();
    std::fs::write(
        d.join(".zshrc"),
        "alias ll='echo ALIAS-'$((20+1))\nPROMPT='INVITE> '\n",
    )
    .unwrap();
    faux_outils(&d);
    s
}

fn declarer_agent(s: &Serveur, texte: &str) {
    let corps = format!(
        "{{\"nom\":\"Relecteur\",\"couleur\":\"vert\",\"declencheurs\":[{{\"type\":\"commande\",\"texte\":\"{texte}\"}}]}}"
    );
    let (code, rep) = requete_json(s, "PUT", "/api/agent/agents", &corps);
    assert_eq!(code, 200, "{rep}");
}

fn conversations(s: &Serveur) -> Vec<serde_json::Value> {
    let (code, corps) = requete_json(s, "GET", "/api/agent/conversations", "");
    assert_eq!(code, 200, "{corps}");
    serde_json::from_str::<serde_json::Value>(&corps)
        .unwrap()
        .as_array()
        .unwrap()
        .clone()
}

fn premier_message(s: &Serveur, c: &serde_json::Value) -> String {
    let (_, corps) = requete_json(
        s,
        "GET",
        &format!("/api/agent/conversations/{}", c["id"].as_str().unwrap()),
        "",
    );
    let v: serde_json::Value = serde_json::from_str(&corps).unwrap();
    v["entrees"][0]["texte"].as_str().unwrap().to_string()
}

fn attendre_conversations(s: &Serveur, n: usize) -> Vec<serde_json::Value> {
    let mut l = Vec::new();
    attendre(10, || {
        l = conversations(s);
        l.len() >= n
    });
    assert!(l.len() >= n, "moins de {n} conversations : {l:?}");
    l
}

fn parcours_commande(shell: &str) {
    let Some(chemin) = chemin_shell(shell) else {
        eprintln!("{shell} absent de la machine : test sauté");
        return;
    };
    let s = lancer_integration(&format!("integ-{shell}"), &chemin);
    declarer_agent(&s, "cargo test");
    let id = ouvrir(&s);
    let mut w = ws(&s, id);
    let projet = s.projet.to_string_lossy().into_owned();
    // AC-167-3 : l'invite et l'alias de l'utilisateur marchent, le shell est dans le projet,
    // et la sortie ne montre rien de l'intégration.
    lire_jusque(&mut w, "INVITE> ", 20);
    taper(&mut w, "ll; pwd; echo FIN$((1+1))\n");
    let vu = lire_jusque(&mut w, "FIN2", 20);
    assert!(vu.contains("ALIAS-21"), "alias absent : {vu}");
    assert!(
        vu.contains(&projet),
        "le shell n'est pas dans le projet : {vu}"
    );
    // Le chemin du projet contient le numéro du processus : il peut contenir « 7733 » sans que ce soit une séquence de l'intégration.
    let sans_chemin = vu.replace(&projet, "");
    assert!(
        !sans_chemin.contains("7733") && !vu.contains('\u{7}'),
        "séquence visible : {vu:?}"
    );
    // AC-167-2 : ni `echo cargo`, ni `Cargo test`.
    taper(&mut w, "echo cargo\n");
    lire_jusque(&mut w, "cargo\r\n", 20);
    taper(&mut w, "Cargo test; echo B$((1+1))\n");
    lire_jusque(&mut w, "B2", 20);
    // AC-167-1 : `cargo test --lib`, sorti en code 101.
    taper(&mut w, "cargo test --lib\n");
    lire_jusque(&mut w, "RAN2", 20);
    // Les évènements d'un shell arrivent dans l'ordre : si `echo cargo` ou `Cargo test` en avait
    // donné un, il serait là avant celui-ci, et le compte ci-dessous ne serait pas 1.
    let l = attendre_conversations(&s, 1);
    assert_eq!(l.len(), 1, "{l:?}");
    assert_eq!(
        premier_message(&s, &l[0]),
        format!(
            "Évènement : commande terminée, code de sortie 101.\nCommande : `cargo test --lib`\nDossier : `{projet}`"
        )
    );
    if shell == "bash" {
        // Une commande qui n'entre pas dans l'historique (HISTCONTROL=ignorespace) : aucun
        // évènement, et surtout pas celui de la commande précédente.
        taper(&mut w, " cargo test --lib\n");
        lire_jusque(&mut w, "RAN2", 20);
    }
    // AC-167-2 : `cd src && cargo test` donne un évènement.
    std::fs::create_dir_all(s.projet.join("src")).unwrap();
    taper(&mut w, "cd src && cargo test\n");
    // La commande précédente (` cargo test --lib`) n'a rien donné : son évènement serait avant
    // celui-ci, et le compte ne serait pas 2.
    let l = attendre_conversations(&s, 2);
    assert_eq!(l.len(), 2, "{l:?}");
    assert_eq!(
        premier_message(&s, &l[0]),
        format!(
            "Évènement : commande terminée, code de sortie 101.\nCommande : `cd src && cargo test`\nDossier : `{projet}/src`"
        )
    );
    // La sortie diffusée à un nouveau client, tirée du tampon, ne garde rien non plus.
    let mut w2 = ws(&s, id);
    let vu = lire_jusque(&mut w2, "INVITE> ", 20);
    assert!(!vu.contains("7733"), "séquence dans le tampon : {vu:?}");
}

#[test]
fn req167_ac1_ac2_ac3_bash() {
    parcours_commande("bash");
}

#[test]
fn req167_ac1_ac2_ac3_zsh() {
    parcours_commande("zsh");
}

#[test]
fn req167_ac4_session_claude_et_autre_shell_ne_declenchent_rien() {
    let Some(sh) = chemin_shell("sh") else {
        return;
    };
    let s = lancer_integration("integ-autre", &sh);
    declarer_agent(&s, "cargo test");
    // `SHELL=/bin/sh` : le shell marche comme avant, sans évènement.
    let id = ouvrir(&s);
    let mut w = ws(&s, id);
    taper(&mut w, "cargo test; echo FIN$((1+1))\n");
    let vu = lire_jusque(&mut w, "FIN2", 20);
    assert!(vu.contains("RAN1"), "le shell ne marche pas : {vu}");
    assert!(!vu.contains("7733"));
    // Une session Claude (faux `claude`) qui lance `cargo test`.
    let (code, corps) = requete_json(&s, "POST", "/api/claude", "");
    assert_eq!(code, 201, "{corps}");
    let cid = id_de(&corps);
    let mut wc = ws(&s, cid);
    let vu = lire_jusque(&mut wc, "CLAUDE-FINI", 20);
    assert!(vu.contains("RAN1"), "{vu}");
    std::thread::sleep(Duration::from_millis(1500));
    assert!(conversations(&s).is_empty(), "{:?}", conversations(&s));
}

// REQ-183 : lancement avec un environnement.

fn ouvrir_avec(s: &Serveur, chemin: &str, environnement: &str) -> u32 {
    let corps = format!("{{\"environnement\":\"{environnement}\"}}");
    let (code, rep) = requete_json(s, "POST", chemin, &corps);
    assert_eq!(code, 201, "{rep}");
    id_de(&rep)
}

fn id_de(corps: &str) -> u32 {
    let v: serde_json::Value = serde_json::from_str(corps).unwrap();
    v["id"].as_u64().unwrap() as u32
}

fn definir_env(s: &Serveur, nom: &str, variables: &str) {
    let corps = format!("{{\"nom\":\"{nom}\",\"variables\":{variables}}}");
    let (code, rep) = requete_json(s, "PUT", "/api/environnements", &corps);
    assert_eq!(code, 200, "{rep}");
}

fn echo_var(w: &mut Ws, var: &str) -> String {
    taper(w, &format!("echo \"<${{{var}}}>\"; echo FIN$((1+1))\n"));
    let vu = lire_jusque(w, "FIN2", 20);
    let debut = vu.rfind(&format!("echo \"<${{{var}}}>\"")).unwrap_or(0);
    let apres = &vu[debut..];
    apres
        .lines()
        .map(|l| l.rsplit('\r').next().unwrap_or(l).trim_end())
        .find(|l| l.starts_with('<') && l.ends_with('>'))
        .unwrap_or_else(|| panic!("pas de valeur : {vu:?}"))
        .to_string()
}

#[test]
fn req183_ac1_ac4_shell_avec_environnement_sans_corps_vide_modification_pour_le_suivant() {
    let s = lancer("env-shell", Some("/bin/sh"));
    definir_env(&s, "prod", "{\"YA_ENV\":\"prod\"}");
    let mut avec = ws(&s, ouvrir_avec(&s, "/api/shells", "prod"));
    assert_eq!(echo_var(&mut avec, "YA_ENV"), "<prod>");
    let mut sans = ws(&s, ouvrir(&s));
    assert_eq!(echo_var(&mut sans, "YA_ENV"), "<>");
    // AC-183-4 : modifié après l'ouverture.
    let corps = "{\"ancien\":\"prod\",\"nom\":\"prod\",\"variables\":{\"YA_ENV\":\"prod2\"}}";
    assert_eq!(requete_json(&s, "PUT", "/api/environnements", corps).0, 200);
    assert_eq!(echo_var(&mut avec, "YA_ENV"), "<prod>");
    let mut suivant = ws(&s, ouvrir_avec(&s, "/api/shells", "prod"));
    assert_eq!(echo_var(&mut suivant, "YA_ENV"), "<prod2>");
}

/// Faux `claude` : note son dossier et son environnement, puis garde le terminal.
fn faux_claude_env(nom: &str) -> (String, PathBuf) {
    use std::os::unix::fs::PermissionsExt;
    let bin = dossier(&format!("bin-{nom}"));
    let temoin = bin.join("temoin");
    let script = format!(
        "#!/bin/sh\n{{ echo \"args=$*\"; echo \"pwd=$(pwd)\"; env; echo FINI; }} > '{}'\nexec sleep 30\n",
        temoin.display()
    );
    let f = bin.join("claude");
    std::fs::write(&f, script).unwrap();
    std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
    (format!("{}:/usr/bin:/bin", bin.display()), temoin)
}

#[test]
fn req183_ac2_ac3_claude_avec_environnement_variables_de_l_environnement_l_emportent() {
    let (path, temoin) = faux_claude_env("env-claude");
    let s = lancer_avec_env(
        "env-claude",
        Some("/bin/sh"),
        &[
            ("PATH", &path),
            ("LANG", "fr_FR.UTF-8"),
            ("CLAUDECODE", "1"),
        ],
    );
    definir_env(
        &s,
        "prod",
        "{\"YA_ENV\":\"prod\",\"LANG\":\"C.UTF-8\",\"CLAUDECODE\":\"1\"}",
    );
    ouvrir_avec(&s, "/api/claude", "prod");
    assert!(attendre(10, || std::fs::read_to_string(&temoin)
        .map(|t| t.contains("FINI"))
        .unwrap_or(false)));
    let t = std::fs::read_to_string(&temoin).unwrap();
    let ligne = t.lines().next().unwrap();
    let uuid = ligne
        .strip_prefix("args=--session-id ")
        .unwrap_or_else(|| panic!("{t}"))
        .split(' ')
        .next()
        .unwrap();
    let p: Vec<&str> = uuid.split('-').collect();
    assert!(
        p.len() == 5
            && [8, 4, 4, 4, 12].iter().zip(&p).all(|(n, x)| x.len() == *n)
            && uuid
                .chars()
                .all(|c| c == '-' || c.is_ascii_digit() || ('a'..='f').contains(&c))
            && p[2].starts_with('4')
            && "89ab".contains(&p[3][..1]),
        "{t}"
    );
    assert!(t.contains(&format!("pwd={}\n", s.projet.display())), "{t}");
    for v in ["YA_ENV=prod", "LANG=C.UTF-8", "CLAUDECODE=1"] {
        assert!(t.lines().any(|l| l == v), "{v} : {t}");
    }
    // Un clic simple : pas de YA_ENV, et CLAUDECODE retiré.
    let _ = std::fs::remove_file(&temoin);
    let (code, rep) = requete_json(&s, "POST", "/api/claude", "");
    assert_eq!(code, 201, "{rep}");
    assert!(attendre(10, || std::fs::read_to_string(&temoin)
        .map(|t| t.contains("FINI"))
        .unwrap_or(false)));
    let t = std::fs::read_to_string(&temoin).unwrap();
    assert!(!t.contains("YA_ENV="), "{t}");
    assert!(!t.lines().any(|l| l.starts_with("CLAUDECODE=")), "{t}");
}

#[test]
fn req102_ac12_environnement_l_emporte_sur_l_ecran_alterne_et_shell_sans_variable() {
    let (path, temoin) = faux_claude_env("env-alterne");
    let s = lancer_avec_env("env-alterne", Some("/bin/sh"), &[("PATH", &path)]);
    definir_env(
        &s,
        "plein",
        "{\"CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN\":\"0\"}",
    );
    ouvrir_avec(&s, "/api/claude", "plein");
    assert!(attendre(10, || std::fs::read_to_string(&temoin)
        .map(|t| t.contains("FINI"))
        .unwrap_or(false)));
    let t = std::fs::read_to_string(&temoin).unwrap();
    assert!(
        t.lines()
            .any(|l| l == "CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=0"),
        "{t}"
    );
}

#[test]
fn req183_ac3_shell_lang_de_l_environnement_et_commande_remise_aux_declencheurs() {
    let Some(chemin) = chemin_shell("bash") else {
        eprintln!("bash absent de la machine : test sauté");
        return;
    };
    let s = lancer_integration_avec("env-integ", &chemin, &[("LANG", "fr_FR.UTF-8")]);
    declarer_agent(&s, "cargo test");
    definir_env(&s, "prod", "{\"LANG\":\"C.UTF-8\",\"YA_ENV\":\"prod\"}");
    let mut w = ws(&s, ouvrir_avec(&s, "/api/shells", "prod"));
    lire_jusque(&mut w, "INVITE> ", 20);
    assert_eq!(echo_var(&mut w, "LANG"), "<C.UTF-8>");
    taper(&mut w, "cargo test --lib\n");
    lire_jusque(&mut w, "RAN2", 20);
    let l = attendre_conversations(&s, 1);
    assert!(premier_message(&s, &l[0]).contains("Commande : `cargo test --lib`"));
}

#[test]
fn req183_ac5_environnement_absent_404_et_rien_de_lance() {
    let (path, temoin) = faux_claude_env("env-absent");
    let s = lancer_avec_env("env-absent", Some("/bin/sh"), &[("PATH", &path)]);
    for (chemin,) in [("/api/shells",), ("/api/claude",)] {
        let (code, rep) = requete_json(&s, "POST", chemin, "{\"environnement\":\"prod\"}");
        assert_eq!(code, 404, "{chemin} {rep}");
        assert_eq!(rep, "l'environnement prod n'existe plus");
    }
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&liste(&s)).unwrap()["shells"],
        serde_json::json!([])
    );
    assert!(!temoin.exists());
    // Corps invalide : 400.
    assert_eq!(
        requete_json(&s, "POST", "/api/shells", "pas du json").0,
        400
    );
}
