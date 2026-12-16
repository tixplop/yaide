//! Client HTTP/1.1 bloquant des tests d'intégration, à la place de `curl` (un processus de moins par
//! requête) : certificat non vérifié, une connexion neuve par requête, `Connection: close`.
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, ClientConnection, DigitallySignedStruct, SignatureScheme, StreamOwned};
use std::io::{ErrorKind, Read, Write};
use std::net::TcpStream;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

/// Vérificateur de certificat qui accepte tout (certificat auto-signé de Yaide).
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

/// Configuration TLS d'un client qui ne vérifie pas le certificat.
pub fn config_tls() -> Arc<ClientConfig> {
    static CONFIG: OnceLock<Arc<ClientConfig>> = OnceLock::new();
    CONFIG
        .get_or_init(|| {
            Arc::new(
                ClientConfig::builder_with_provider(Arc::new(
                    rustls::crypto::ring::default_provider(),
                ))
                .with_safe_default_protocol_versions()
                .unwrap()
                .dangerous()
                .with_custom_certificate_verifier(Arc::new(Tout))
                .with_no_client_auth(),
            )
        })
        .clone()
}

/// Réponse : code (0 si la connexion échoue), en-têtes (ligne d'état comprise) et corps décodé.
pub struct Rep {
    pub code: u16,
    pub entetes: String,
    pub corps: Vec<u8>,
}

impl Rep {
    pub fn texte(&self) -> String {
        String::from_utf8_lossy(&self.corps).into_owned()
    }
    /// En-têtes puis corps, comme la sortie de `curl -i`.
    pub fn complet(&self) -> String {
        if self.code == 0 {
            return String::new();
        }
        format!("{}\r\n\r\n{}", self.entetes, self.texte())
    }
}

fn echec() -> Rep {
    Rep {
        code: 0,
        entetes: String::new(),
        corps: Vec::new(),
    }
}

/// Requête `methode` vers `url` (`http://` ou `https://`) ; `entetes` : lignes `Nom: valeur`.
/// Le chemin part tel quel. Au-delà de `delai`, rend ce qui est déjà reçu.
pub fn requete(url: &str, methode: &str, entetes: &[&str], corps: &[u8], delai: Duration) -> Rep {
    let fin = Instant::now() + delai;
    let (tls, reste) = match url.split_once("://") {
        Some(("https", r)) => (true, r),
        Some(("http", r)) => (false, r),
        _ => panic!("adresse non prise en charge : {url}"),
    };
    let (hote_port, chemin) = match reste.find('/') {
        Some(i) => (&reste[..i], &reste[i..]),
        None => (reste, "/"),
    };
    let hote = hote_port.rsplit_once(':').map_or(hote_port, |(h, _)| h);
    let Ok(tcp) = TcpStream::connect(hote_port) else {
        return echec();
    };
    let _ = tcp.set_nodelay(true);
    let mut requete = format!("{methode} {chemin} HTTP/1.1\r\nConnection: close\r\n");
    if !entetes
        .iter()
        .any(|e| e.to_lowercase().starts_with("host:"))
    {
        requete.push_str(&format!("Host: {hote_port}\r\n"));
    }
    for e in entetes {
        requete.push_str(e);
        requete.push_str("\r\n");
    }
    if !corps.is_empty() || !matches!(methode, "GET" | "HEAD") {
        requete.push_str(&format!("Content-Length: {}\r\n", corps.len()));
    }
    requete.push_str("\r\n");
    let mut envoi = requete.into_bytes();
    envoi.extend_from_slice(corps);
    let mut recu = Vec::new();
    if tls {
        let Ok(nom) = ServerName::try_from(hote.to_string()) else {
            return echec();
        };
        let conn = ClientConnection::new(config_tls(), nom).unwrap();
        lire_tout(StreamOwned::new(conn, tcp), &envoi, fin, &mut recu, |f| {
            &f.sock
        });
    } else {
        lire_tout(tcp, &envoi, fin, &mut recu, |t| t);
    }
    analyser(&recu)
}

/// Envoie `envoi` puis lit jusqu'à la fermeture ou `fin`. Une erreur d'envoi (le serveur a déjà
/// répondu et fermé) n'empêche pas de lire la réponse.
fn lire_tout<S: Read + Write>(
    mut flux: S,
    envoi: &[u8],
    fin: Instant,
    recu: &mut Vec<u8>,
    tcp: impl Fn(&S) -> &TcpStream,
) {
    let _ = tcp(&flux).set_write_timeout(Some(Duration::from_secs(20)));
    let _ = flux.write_all(envoi).and_then(|()| flux.flush());
    let mut tampon = [0u8; 16384];
    loop {
        let reste = fin.saturating_duration_since(Instant::now());
        if reste.is_zero() {
            return;
        }
        let _ = tcp(&flux).set_read_timeout(Some(reste));
        match flux.read(&mut tampon) {
            Ok(0) => return,
            Ok(n) => {
                recu.extend_from_slice(&tampon[..n]);
                // Une bascule de protocole (101) n'a pas de corps : la réponse est complète.
                if recu.starts_with(b"HTTP/1.1 101") && recu.windows(4).any(|w| w == b"\r\n\r\n") {
                    return;
                }
            }
            Err(e) if e.kind() == ErrorKind::Interrupted => {}
            Err(_) => return,
        }
    }
}

fn analyser(recu: &[u8]) -> Rep {
    let Some(i) = recu.windows(4).position(|w| w == b"\r\n\r\n") else {
        return echec();
    };
    let entetes = String::from_utf8_lossy(&recu[..i]).into_owned();
    let code = entetes
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse().ok())
        .unwrap_or(0);
    let brut = &recu[i + 4..];
    let morcele = entetes
        .lines()
        .any(|l| l.to_lowercase().replace(' ', "") == "transfer-encoding:chunked");
    let corps = if morcele {
        decoder_morceaux(brut)
    } else {
        brut.to_vec()
    };
    Rep {
        code,
        entetes,
        corps,
    }
}

/// Décode un corps `chunked` ; un corps coupé en route rend ce qui est complet.
fn decoder_morceaux(mut brut: &[u8]) -> Vec<u8> {
    let mut sortie = Vec::new();
    while let Some(i) = brut.windows(2).position(|w| w == b"\r\n") {
        let taille = String::from_utf8_lossy(&brut[..i]);
        let Ok(n) = usize::from_str_radix(taille.split(';').next().unwrap().trim(), 16) else {
            break;
        };
        brut = &brut[i + 2..];
        if n == 0 {
            break;
        }
        let n = n.min(brut.len());
        sortie.extend_from_slice(&brut[..n]);
        brut = &brut[n..];
        brut = brut.strip_prefix(b"\r\n").unwrap_or(brut);
    }
    sortie
}

/// Requête HTTPS vers `127.0.0.1:port` avec `Origin: <origine>` et `Cookie: <cookie>`, chacun omis
/// s'il est vide.
pub fn requete_locale(
    port: u16,
    methode: &str,
    chemin: &str,
    cookie: &str,
    origine: &str,
    corps: &[u8],
    delai: Duration,
) -> Rep {
    let origine = format!("Origin: {origine}");
    let cookie = format!("Cookie: {cookie}");
    let entetes: Vec<&str> = [&origine, &cookie]
        .into_iter()
        .filter(|e| !e.ends_with(": "))
        .map(String::as_str)
        .collect();
    requete(
        &format!("https://127.0.0.1:{port}{chemin}"),
        methode,
        &entetes,
        corps,
        delai,
    )
}

/// Ouvre une session avec le mot de passe « mdp » et rend le cookie (`nom=valeur`).
pub fn cookie_de(port: u16) -> String {
    let rep = requete_locale(
        port,
        "POST",
        "/api/connexion",
        "",
        &format!("https://127.0.0.1:{port}"),
        b"mdp",
        Duration::from_secs(10),
    );
    let ligne = rep
        .entetes
        .lines()
        .find(|l| l.to_lowercase().starts_with("set-cookie:"))
        .expect("pas de Set-Cookie");
    ligne[11..].trim().split(';').next().unwrap().to_string()
}
