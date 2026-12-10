use std::io::Write;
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
}

impl Drop for Serveur {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct Rep {
    code: u16,
    entetes: String,
    corps: String,
}

impl Rep {
    fn version(&self) -> String {
        self.entetes
            .lines()
            .find_map(|l| {
                l.to_lowercase()
                    .strip_prefix("x-version:")
                    .map(|v| v.trim().to_string())
            })
            .unwrap_or_else(|| panic!("pas de X-Version : {}", self.entetes))
    }
}

fn port_libre() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn requete(
    port: u16,
    methode: &str,
    chemin: &str,
    cookie: &str,
    origine: &str,
    corps: &[u8],
) -> Rep {
    let mut cmd = Command::new("curl");
    cmd.args(["-sk", "-i", "--max-time", "20", "-X", methode])
        .arg(format!("https://127.0.0.1:{port}{chemin}"))
        .args(["-H", &format!("Origin: {origine}")])
        .args(["--data-binary", "@-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());
    if !cookie.is_empty() {
        cmd.args(["-H", &format!("Cookie: {cookie}")]);
    }
    let mut enfant = cmd.spawn().unwrap();
    let mut stdin = enfant.stdin.take().unwrap();
    let donnees = corps.to_vec();
    let fil = std::thread::spawn(move || {
        let _ = stdin.write_all(&donnees);
    });
    let sortie = enfant.wait_with_output().unwrap();
    fil.join().unwrap();
    let texte = String::from_utf8_lossy(&sortie.stdout).into_owned();
    let code = texte
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse().ok())
        .unwrap_or(0);
    let (entetes, corps) = texte
        .split_once("\r\n\r\n")
        .map_or((String::new(), String::new()), |(e, c)| {
            (e.to_string(), c.to_string())
        });
    Rep {
        code,
        entetes,
        corps,
    }
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'/' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

impl Serveur {
    fn appel(&self, methode: &str, chemin: &str, corps: &[u8]) -> Rep {
        let origine = format!("https://127.0.0.1:{}", self.port);
        requete(self.port, methode, chemin, &self.cookie, &origine, corps)
    }
    fn lire(&self, c: &str) -> Rep {
        self.appel("GET", &format!("/api/fichier?chemin={}", enc(c)), b"")
    }
    fn ecrire(&self, c: &str, version: Option<&str>, corps: &[u8]) -> Rep {
        let v = version.map_or(String::new(), |v| format!("&version={}", enc(v)));
        self.appel("PUT", &format!("/api/fichier?chemin={}{v}", enc(c)), corps)
    }
    fn lister(&self, c: &str) -> Rep {
        self.appel("GET", &format!("/api/fichiers?chemin={}", enc(c)), b"")
    }
    fn creer(&self, c: &str, type_: &str) -> Rep {
        self.appel(
            "POST",
            &format!("/api/fichiers/creer?chemin={}&type={type_}", enc(c)),
            b"",
        )
    }
    fn renommer(&self, de: &str, vers: &str) -> Rep {
        self.appel(
            "POST",
            &format!("/api/fichiers/renommer?de={}&vers={}", enc(de), enc(vers)),
            b"",
        )
    }
    fn copier(&self, de: &str, dans: &str) -> Rep {
        self.appel(
            "POST",
            &format!("/api/fichiers/copier?de={}&dans={}", enc(de), enc(dans)),
            b"",
        )
    }
    fn importer(&self, dans: &str, nom: &str, type_: &str, corps: &[u8]) -> Rep {
        self.appel(
            "POST",
            &format!(
                "/api/fichiers/importer?dans={}&nom={}&type={type_}",
                enc(dans),
                enc(nom)
            ),
            corps,
        )
    }
    fn supprimer(&self, c: &str) -> Rep {
        self.appel("DELETE", &format!("/api/fichier?chemin={}", enc(c)), b"")
    }
    fn versions(&self, chemins: &[&str]) -> Rep {
        self.appel(
            "POST",
            "/api/fichiers/versions",
            chemins.join("\n").as_bytes(),
        )
    }
    fn empreintes(&self, chemins: &[&str]) -> Rep {
        self.appel(
            "POST",
            "/api/fichiers/empreintes",
            chemins.join("\n").as_bytes(),
        )
    }
    fn ecrire_disque(&self, c: &str, contenu: &[u8]) {
        let p = self.projet.join(c);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, contenu).unwrap();
    }
}

fn lancer(nom: &str) -> Serveur {
    lancer_avec(nom, "")
}

/// Serveur dont le `PATH` ne contient ni `powershell.exe` ni `wslpath`, même sous WSL.
fn lancer_hors_wsl(nom: &str) -> Serveur {
    lancer_avec(nom, "hors")
}

/// Faux `wslpath` (rend `W:<chemin>`) et faux `powershell.exe` en tête du `PATH` du serveur :
/// le second note ses arguments et `YAIDE_P*` dans `appels`.
fn lancer_wsl(nom: &str) -> Serveur {
    lancer_avec(nom, "wsl")
}

fn lancer_avec(nom: &str, mode: &str) -> Serveur {
    let d = std::env::temp_dir().join(format!("fichiers-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let d = d.canonicalize().unwrap();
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
    c.stdin.take().unwrap().write_all(b"mdp\n").unwrap();
    assert!(c.wait().unwrap().success());
    let projet = d.join("projet");
    std::fs::create_dir_all(&projet).unwrap();
    let port = port_libre();
    let mut path = std::env::var("PATH").unwrap();
    if mode == "hors" {
        let vide = d.join("vide");
        std::fs::create_dir_all(&vide).unwrap();
        path = vide.display().to_string();
    }
    // `YAIDE_MONTAGES` : table vide par défaut, jamais le vrai `/proc/mounts` de la machine.
    let table = d.join("montages");
    std::fs::write(&table, "").unwrap();
    if mode == "wsl" || mode.starts_with("montage") {
        let faux = d.join("faux");
        std::fs::create_dir_all(&faux).unwrap();
        let ecrire = |dossier: &Path, nom: &str, script: String| {
            std::fs::create_dir_all(dossier).unwrap();
            let f = dossier.join(nom);
            std::fs::write(&f, script).unwrap();
            std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
        };
        ecrire(
            &faux,
            "wslpath",
            "#!/bin/sh\n[ \"$1\" = -w ] || exit 1\nprintf 'W:%s\\n' \"$2\"\n".into(),
        );
        let powershell = |marque: &str| {
            format!(
                "#!/bin/sh\ncase \"$*\" in *Set-Clipboard*) ;; *Get-Clipboard*) [ -e \"{0}/lent\" ] && exec sleep 5; [ -e \"{0}/erreur\" ] && exit 1; cat \"{0}/presse\" 2>/dev/null; exit 0;; esac\ncase \"$*\" in *Set-Clipboard*) [ -e \"{0}/echec-copie\" ] && exit 1;; esac\n{{ echo \"ARGS:$*\"; echo \"P0=$YAIDE_P0\"; echo \"P1=$YAIDE_P1\"; echo \"P2=$YAIDE_P2\"; echo \"WSLENV=$WSLENV\"; echo \"{1}\"; echo FIN; }} >> \"{0}/appels\"\n",
                d.display(),
                marque
            )
        };
        if mode.starts_with("montage") {
            // `PATH` maîtrisé : jamais le vrai `powershell.exe` de la machine.
            path = "/usr/bin:/bin".into();
        }
        if mode == "wsl" || mode == "montage-path" {
            ecrire(&faux, "powershell.exe", powershell("DEPUIS:path"));
            path = format!("{}:{path}", faux.display());
        } else {
            // `wslpath` seul est dans le `PATH` ; `powershell.exe` n'est que sur le lecteur monté.
            let sans_ps = d.join("seul");
            std::fs::create_dir_all(&sans_ps).unwrap();
            std::os::unix::fs::symlink(faux.join("wslpath"), sans_ps.join("wslpath")).unwrap();
            path = format!("{}:{path}", sans_ps.display());
        }
        if mode.starts_with("montage") {
            let lecteur = d.join("lecteur");
            ecrire(
                &lecteur.join("Windows/System32/WindowsPowerShell/v1.0"),
                "powershell.exe",
                powershell("DEPUIS:montage"),
            );
            let l = lecteur.display();
            let ligne = match mode {
                "montage-drvfs" => format!("C:\\ {l} drvfs rw,noatime 0 0\n"),
                "montage-ext4" => format!("/dev/sdb {l} ext4 rw 0 0\n"),
                _ => format!("C:\\134 {l} 9p rw,noatime,aname=drvfs;path=C:\\;uid=1000 0 0\n"),
            };
            std::fs::write(
                &table,
                format!("tools /usr/lib/wsl/lib 9p rw,aname=tools 0 0\n{ligne}"),
            )
            .unwrap();
        }
    }
    let child = Command::new(EXE)
        .env("PATH", path)
        .env("YAIDE_MONTAGES", &table)
        .arg(&projet)
        .args(["--port", &port.to_string()])
        .env("XDG_CONFIG_HOME", &cfg)
        .env("HOME", &d)
        .env("GIT_CEILING_DIRECTORIES", &d)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let mut s = Serveur {
        child,
        port,
        cookie: String::new(),
        projet,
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

fn git(dossier: &Path, args: &[&str]) {
    let ok = Command::new("git")
        .arg("-C")
        .arg(dossier)
        .args(args)
        .output()
        .unwrap()
        .status
        .success();
    assert!(ok, "git {args:?}");
}

fn noms(r: &Rep) -> Vec<String> {
    r.corps
        .split("\"nom\":\"")
        .skip(1)
        .map(|s| s.split('"').next().unwrap().to_string())
        .collect()
}

#[test]
fn req006_ac1_sans_session_401() {
    let s = lancer("ac6-1");
    s.ecrire_disque("a.txt", b"a");
    let origine = format!("https://127.0.0.1:{}", s.port);
    for (m, c) in [
        ("GET", "/api/fichiers?chemin="),
        ("GET", "/api/fichier?chemin=a.txt"),
        ("PUT", "/api/fichier?chemin=a.txt"),
        ("DELETE", "/api/fichier?chemin=a.txt"),
        ("POST", "/api/fichiers/creer?chemin=b&type=fichier"),
        ("POST", "/api/fichiers/renommer?de=a.txt&vers=b.txt"),
        ("POST", "/api/fichiers/versions"),
        ("POST", "/api/fichiers/empreintes"),
    ] {
        let r = requete(s.port, m, c, "", &origine, b"x");
        assert_eq!(r.code, 401, "{m} {c}");
    }
    assert_eq!(std::fs::read(s.projet.join("a.txt")).unwrap(), b"a");
    assert!(!s.projet.join("b").exists() && !s.projet.join("b.txt").exists());
}

#[test]
fn req006_ac2_origine_etrangere_403() {
    let s = lancer("ac6-2");
    s.ecrire_disque("a.txt", b"a");
    for (m, c) in [
        ("PUT", "/api/fichier?chemin=a.txt"),
        ("DELETE", "/api/fichier?chemin=a.txt"),
        ("POST", "/api/fichiers/creer?chemin=b&type=fichier"),
        ("POST", "/api/fichiers/renommer?de=a.txt&vers=b.txt"),
    ] {
        let r = requete(s.port, m, c, &s.cookie, "https://autre.example", b"x");
        assert_eq!(r.code, 403, "{m} {c}");
    }
    assert_eq!(std::fs::read(s.projet.join("a.txt")).unwrap(), b"a");
}

#[test]
fn req006_ac3_chemins_hors_projet_refuses() {
    let s = lancer("ac6-3");
    let hors = s.projet.parent().unwrap().join("hors.txt");
    std::fs::write(&hors, "secret").unwrap();
    s.ecrire_disque("a.txt", b"a");
    std::os::unix::fs::symlink(&hors, s.projet.join("lien.txt")).unwrap();
    let absolu = hors.to_str().unwrap().to_string();
    for c in ["../hors.txt", "a/../../hors.txt", "/etc/passwd", &absolu] {
        assert_eq!(s.lire(c).code, 403, "lire {c}");
        assert_eq!(s.ecrire(c, None, b"pwn").code, 403, "écrire {c}");
        assert_eq!(s.supprimer(c).code, 403, "supprimer {c}");
        assert_eq!(s.creer(c, "fichier").code, 403, "créer {c}");
        assert_eq!(s.renommer(c, "x.txt").code, 403, "renommer de {c}");
        assert_eq!(s.renommer("a.txt", c).code, 403, "renommer vers {c}");
        assert_eq!(s.versions(&[c]).code, 403, "versions {c}");
        assert_eq!(s.empreintes(&[c]).code, 403, "empreintes {c}");
    }
    // Un lien vers l'extérieur ne se lit ni ne s'écrit ; supprimer ou renommer n'agit que sur le lien.
    assert_eq!(s.lire("lien.txt").code, 403);
    assert_eq!(s.ecrire("lien.txt", None, b"pwn").code, 403);
    assert_eq!(s.versions(&["lien.txt"]).code, 403);
    assert_eq!(s.creer("lien.txt", "fichier").code, 403);
    assert_eq!(s.renommer("a.txt", "lien.txt").code, 403);
    assert_eq!(s.lister("..").code, 403);
    assert_eq!(s.lister("/").code, 403);
    assert_eq!(std::fs::read_to_string(&hors).unwrap(), "secret");
    assert!(s.projet.join("a.txt").exists());
    assert!(!s.projet.join("x.txt").exists());
    assert!(s.projet.join("a.txt").exists());

    // Renommer le lien : seul le lien bouge.
    assert_eq!(s.renommer("lien.txt", "lien2.txt").code, 204);
    assert!(std::fs::symlink_metadata(s.projet.join("lien2.txt")).is_ok());
    assert!(std::fs::symlink_metadata(s.projet.join("lien.txt")).is_err());
    assert_eq!(std::fs::read_to_string(&hors).unwrap(), "secret");
    // Supprimer le lien : le lien disparaît, la cible reste.
    assert_eq!(s.supprimer("lien2.txt").code, 204);
    assert!(std::fs::symlink_metadata(s.projet.join("lien2.txt")).is_err());
    assert_eq!(std::fs::read_to_string(&hors).unwrap(), "secret");

    // Un dossier parent lié vers l'extérieur : rien ne passe par lui.
    let ext = s.projet.parent().unwrap().join("ext");
    std::fs::create_dir_all(&ext).unwrap();
    std::fs::write(ext.join("f"), "ext").unwrap();
    std::os::unix::fs::symlink(&ext, s.projet.join("lienext")).unwrap();
    assert_eq!(s.supprimer("lienext/f").code, 403);
    assert_eq!(s.renommer("lienext/f", "g").code, 403);
    assert_eq!(std::fs::read_to_string(ext.join("f")).unwrap(), "ext");
}

#[test]
fn req007_ac1_ac3_liste_tri_et_git_cache() {
    let s = lancer("ac7-1");
    for f in ["b.txt", "A.txt", "zeta/x", "Alpha/x", ".cache", ".git/HEAD"] {
        s.ecrire_disque(f, b"x");
    }
    let r = s.lister("");
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(noms(&r), ["Alpha", "zeta", ".cache", "A.txt", "b.txt"]);
    assert!(r.corps.contains("\"nom\":\"zeta\",\"dossier\":true"));
    assert_eq!(noms(&s.lister("zeta")), ["x"]);
}

#[test]
fn req007_ac2_dossier_ignore_et_contenu_marques() {
    let s = lancer("ac7-2");
    git(&s.projet, &["init", "-q"]);
    s.ecrire_disque(".gitignore", b"target/\n");
    s.ecrire_disque("target/debug/x", b"x");
    s.ecrire_disque("src/main.rs", b"fn main() {}");
    let r = s.lister("");
    assert!(
        r.corps
            .contains("\"nom\":\"target\",\"dossier\":true,\"ignore\":true"),
        "{}",
        r.corps
    );
    assert!(
        r.corps
            .contains("\"nom\":\"src\",\"dossier\":true,\"ignore\":false"),
        "{}",
        r.corps
    );
    let r = s.lister("target");
    assert!(
        r.corps
            .contains("\"nom\":\"debug\",\"dossier\":true,\"ignore\":true"),
        "{}",
        r.corps
    );
    let r = s.lister("target/debug");
    assert!(
        r.corps
            .contains("\"nom\":\"x\",\"dossier\":false,\"ignore\":true"),
        "{}",
        r.corps
    );
}

#[test]
fn req007_ac4_hors_git_rien_de_grise() {
    let s = lancer("ac7-4");
    s.ecrire_disque(".gitignore", b"target/\n");
    s.ecrire_disque("target/x", b"x");
    let r = s.lister("");
    assert_eq!(r.code, 200);
    assert!(!r.corps.contains("\"ignore\":true"), "{}", r.corps);
    assert!(!s.lister("target").corps.contains("\"ignore\":true"));
}

#[test]
fn req008_ac1_lire_un_fichier() {
    let s = lancer("ac8-1");
    s.ecrire_disque("src/main.rs", "fn main() {} // é".as_bytes());
    let r = s.lire("src/main.rs");
    assert_eq!(r.code, 200);
    assert_eq!(r.corps, "fn main() {} // é");
    assert!(!r.version().is_empty());
    assert_eq!(s.lire("absent.txt").code, 404);
    assert_eq!(s.lire("src").code, 400);
}

#[test]
fn req008_ac3_binaire_et_non_utf8_causes_distinctes() {
    let s = lancer("ac8-3");
    s.ecrire_disque("notes.bin", &[b'a', 0, b'b']);
    s.ecrire_disque("latin.txt", &[b'c', b'a', b'f', 0xe9]);
    let a = s.lire("notes.bin");
    let b = s.lire("latin.txt");
    assert_eq!(a.code, 415);
    assert_eq!(b.code, 415);
    assert!(a.corps.contains("\"cause\":\"binaire\""), "{}", a.corps);
    assert!(b.corps.contains("\"cause\":\"non-utf8\""), "{}", b.corps);
}

#[test]
fn req008_ac4_limite_5_mo() {
    let s = lancer("ac8-4");
    let mo5 = 5 * 1024 * 1024;
    s.ecrire_disque("pile.log", &vec![b'a'; mo5]);
    s.ecrire_disque("gros.log", &vec![b'a'; mo5 + 1]);
    let r = s.lire("pile.log");
    assert_eq!(r.code, 200);
    assert_eq!(r.corps.len(), mo5);
    let g = s.lire("gros.log");
    assert_eq!(g.code, 413);
    assert!(g.corps.contains("\"cause\":\"trop-gros\""), "{}", g.corps);
}

#[test]
fn req009_ac1_creer_fichier_et_dossier() {
    let s = lancer("ac9-1");
    assert_eq!(s.creer("neuf.txt", "fichier").code, 201);
    assert_eq!(s.creer("rep/sous", "dossier").code, 201);
    assert_eq!(s.creer("rep/f.txt", "fichier").code, 201);
    assert_eq!(std::fs::read(s.projet.join("neuf.txt")).unwrap(), b"");
    assert!(s.projet.join("rep/sous").is_dir());
    assert!(s.projet.join("rep/f.txt").is_file());
    assert!(noms(&s.lister("")).contains(&"neuf.txt".to_string()));
    assert_eq!(s.creer("x", "autre").code, 400);
}

#[test]
fn req009_ac2_ac3_renommer_et_deplacer() {
    let s = lancer("ac9-2");
    s.ecrire_disque("a.txt", b"contenu");
    s.ecrire_disque("src/y.rs", b"y");
    assert_eq!(s.renommer("a.txt", "b.txt").code, 204);
    assert!(!s.projet.join("a.txt").exists());
    assert_eq!(std::fs::read(s.projet.join("b.txt")).unwrap(), b"contenu");
    assert_eq!(s.renommer("b.txt", "src/a.txt").code, 204);
    assert_eq!(
        std::fs::read(s.projet.join("src/a.txt")).unwrap(),
        b"contenu"
    );
    assert_eq!(s.renommer("src", "lib").code, 204);
    assert!(s.projet.join("lib/y.rs").exists() && !s.projet.join("src").exists());
    assert_eq!(s.renommer("absent", "z").code, 404);
    assert_eq!(s.renommer("lib", "lib/dedans").code, 400);
    assert!(s.projet.join("lib/y.rs").exists());
}

#[test]
fn req009_ac4_nom_deja_pris() {
    let s = lancer("ac9-4");
    s.ecrire_disque("a.txt", b"A");
    s.ecrire_disque("b.txt", b"B");
    let r = s.creer("a.txt", "fichier");
    assert_eq!(r.code, 409);
    assert!(r.corps.contains("\"cause\":\"existe\""), "{}", r.corps);
    assert_eq!(s.creer("a.txt", "dossier").code, 409);
    assert_eq!(s.renommer("a.txt", "b.txt").code, 409);
    assert_eq!(std::fs::read(s.projet.join("a.txt")).unwrap(), b"A");
    assert_eq!(std::fs::read(s.projet.join("b.txt")).unwrap(), b"B");
}

#[test]
fn req010_ac1_supprimer_fichier_et_dossier() {
    let s = lancer("ac10-1");
    s.ecrire_disque("notes.txt", b"n");
    s.ecrire_disque("src/a/b.rs", b"b");
    assert_eq!(s.supprimer("notes.txt").code, 204);
    assert!(!s.projet.join("notes.txt").exists());
    assert_eq!(s.supprimer("src").code, 204);
    assert!(!s.projet.join("src").exists());
    assert_eq!(s.supprimer("notes.txt").code, 404);
    assert_eq!(s.supprimer("").code, 400);
    assert_eq!(s.supprimer(".").code, 400);
    assert!(s.projet.is_dir());
}

#[test]
fn req013_ac1_ecrire_avec_version_de_base() {
    let s = lancer("ac13-1");
    s.ecrire_disque("main.rs", b"v1");
    let v1 = s.lire("main.rs").version();
    let r = s.ecrire("main.rs", Some(&v1), b"v2 \xc3\xa9");
    assert_eq!(r.code, 200, "{}", r.corps);
    assert_eq!(
        std::fs::read(s.projet.join("main.rs")).unwrap(),
        "v2 é".as_bytes()
    );
    let v2 = r.version();
    assert_eq!(v2, s.lire("main.rs").version());
    // Écrire avec la version à jour réussit encore.
    assert_eq!(s.ecrire("main.rs", Some(&v2), b"v3").code, 200);
    // Aucun fichier temporaire ne reste.
    let restes: Vec<_> = std::fs::read_dir(&s.projet).unwrap().collect();
    assert_eq!(restes.len(), 1);
}

#[test]
fn req013_ac1_conflit_412_sans_ecriture() {
    let s = lancer("ac13-412");
    s.ecrire_disque("main.rs", b"v1");
    let v1 = s.lire("main.rs").version();
    s.ecrire_disque("main.rs", "changé ailleurs".as_bytes());
    let r = s.ecrire("main.rs", Some(&v1), b"mien");
    assert_eq!(r.code, 412);
    assert!(r.corps.contains("\"cause\":\"conflit\""), "{}", r.corps);
    assert_eq!(
        std::fs::read(s.projet.join("main.rs")).unwrap(),
        "changé ailleurs".as_bytes()
    );
    // Sans version de base : écrase (choix « garder ma version »).
    assert_eq!(s.ecrire("main.rs", None, b"mien").code, 200);
    assert_eq!(std::fs::read(s.projet.join("main.rs")).unwrap(), b"mien");
}

#[test]
fn req013_ac1_droits_gardes_et_fichier_recree() {
    let s = lancer("ac13-droits");
    s.ecrire_disque("run.sh", b"#!/bin/sh");
    std::fs::set_permissions(
        s.projet.join("run.sh"),
        std::fs::Permissions::from_mode(0o750),
    )
    .unwrap();
    assert_eq!(s.ecrire("run.sh", None, b"#!/bin/sh\necho").code, 200);
    let mode = std::fs::metadata(s.projet.join("run.sh"))
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o750);
    // Fichier supprimé hors de Yaide : l'écriture le recrée, dossiers compris.
    assert_eq!(s.ecrire("neuf/f.txt", Some("1-1"), b"texte").code, 200);
    assert_eq!(
        std::fs::read(s.projet.join("neuf/f.txt")).unwrap(),
        b"texte"
    );
}

#[test]
fn req013_ac3_ecriture_impossible_message() {
    let s = lancer("ac13-3");
    s.ecrire_disque("ro.txt", b"intact");
    std::fs::set_permissions(
        s.projet.join("ro.txt"),
        std::fs::Permissions::from_mode(0o444),
    )
    .unwrap();
    s.ecrire_disque("rep/f.txt", b"intact");
    let r = s.ecrire("ro.txt", None, b"autre");
    // Root passe outre les droits : le test ne vaut que pour un utilisateur ordinaire.
    if unsafe { libc::geteuid() } != 0 {
        assert_eq!(r.code, 403, "{}", r.corps);
        assert!(r.corps.contains("\"cause\":\"droits\""), "{}", r.corps);
        assert!(r.corps.contains("\"message\":\""), "{}", r.corps);
        assert_eq!(std::fs::read(s.projet.join("ro.txt")).unwrap(), b"intact");
    }
    assert_eq!(s.ecrire("rep", None, b"x").code, 400);
}

#[test]
fn req017_ac1_etat_des_versions() {
    let s = lancer("ac17-1");
    s.ecrire_disque("a.txt", b"a");
    s.ecrire_disque("b.txt", b"b");
    let va = s.lire("a.txt").version();
    let r = s.versions(&["a.txt", "b.txt", "absent.txt"]);
    assert_eq!(r.code, 200, "{}", r.corps);
    assert!(
        r.corps.contains(&format!("\"a.txt\":\"{va}\"")),
        "{}",
        r.corps
    );
    assert!(r.corps.contains("\"b.txt\":\""), "{}", r.corps);
    assert!(r.corps.contains("\"absent.txt\":null"), "{}", r.corps);
    s.ecrire_disque("a.txt", b"plus long");
    let r = s.versions(&["a.txt"]);
    assert!(!r.corps.contains(&va), "{}", r.corps);
    assert_eq!(s.versions(&[]).corps, "{}");
}

#[test]
fn req281_ac4_empreinte_du_contenu_une_date_seule_ne_compte_pas() {
    let s = lancer("ac281-4");
    s.ecrire_disque("a.txt", b"abc");
    let r = s.empreintes(&["a.txt", "absent.txt"]);
    assert_eq!(r.code, 200, "{}", r.corps);
    assert!(r.corps.contains("\"absent.txt\":null"), "{}", r.corps);
    assert!(!r.corps.contains("\"a.txt\":null"), "{}", r.corps);
    let avant = s.versions(&["a.txt"]).corps;
    // Même contenu, autre date : la version change, l'empreinte non.
    std::thread::sleep(std::time::Duration::from_millis(20));
    s.ecrire_disque("a.txt", b"abc");
    assert_ne!(s.versions(&["a.txt"]).corps, avant);
    assert_eq!(s.empreintes(&["a.txt", "absent.txt"]).corps, r.corps);
    // Même taille, autre contenu : l'empreinte change.
    s.ecrire_disque("a.txt", b"abd");
    assert_ne!(s.empreintes(&["a.txt", "absent.txt"]).corps, r.corps);
    assert_eq!(s.empreintes(&[]).corps, "{}");
}

#[test]
fn req006_ac3_supprimer_un_lien_garde_la_cible() {
    let s = lancer("lien-suppr");
    s.ecrire_disque("vrai/f.txt", b"f");
    std::os::unix::fs::symlink("vrai", s.projet.join("lienrep")).unwrap();
    assert_eq!(s.supprimer("lienrep").code, 204);
    assert!(std::fs::symlink_metadata(s.projet.join("lienrep")).is_err());
    assert_eq!(std::fs::read(s.projet.join("vrai/f.txt")).unwrap(), b"f");
}

#[test]
fn req009_ac2_renommer_un_lien_garde_la_cible() {
    let s = lancer("lien-renom");
    s.ecrire_disque("vrai/f.txt", b"f");
    std::os::unix::fs::symlink("vrai", s.projet.join("lienrep")).unwrap();
    assert_eq!(s.renommer("lienrep", "autre").code, 204);
    assert!(std::fs::symlink_metadata(s.projet.join("autre"))
        .unwrap()
        .file_type()
        .is_symlink());
    assert!(std::fs::symlink_metadata(s.projet.join("lienrep")).is_err());
    assert_eq!(std::fs::read(s.projet.join("vrai/f.txt")).unwrap(), b"f");
}

#[test]
fn req013_ac1_ecriture_par_temporaire_puis_renommage() {
    use std::os::unix::fs::MetadataExt;
    let s = lancer("ac13-inode");
    s.ecrire_disque("a.txt", b"v1");
    let avant = std::fs::metadata(s.projet.join("a.txt")).unwrap().ino();
    assert_eq!(s.ecrire("a.txt", None, b"v2").code, 200);
    let apres = std::fs::metadata(s.projet.join("a.txt")).unwrap().ino();
    assert_ne!(avant, apres);
}

#[test]
fn req013_ac1_ecriture_de_plus_de_5_mo() {
    let s = lancer("ac13-gros");
    let gros = vec![b'x'; 6 * 1024 * 1024];
    assert_eq!(s.ecrire("gros.txt", None, &gros).code, 200);
    assert_eq!(std::fs::read(s.projet.join("gros.txt")).unwrap(), gros);
}

#[test]
fn req013_ac1_ecritures_simultanees() {
    let s = lancer("ac13-simul");
    s.ecrire_disque("a.txt", b"v0");
    let codes: Vec<u16> = std::thread::scope(|sc| {
        let fils: Vec<_> = (0..12)
            .map(|i| {
                let s = &s;
                sc.spawn(move || s.ecrire("a.txt", None, format!("v{i}").as_bytes()).code)
            })
            .collect();
        fils.into_iter().map(|f| f.join().unwrap()).collect()
    });
    assert_eq!(codes, vec![200; 12]);
    let restes = std::fs::read_dir(&s.projet).unwrap().count();
    assert_eq!(restes, 1);
}

fn chemin_cree(r: &Rep) -> String {
    assert_eq!(r.code, 200, "{}", r.corps);
    r.corps
        .split("\"chemin\":\"")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap()
        .to_string()
}

#[test]
fn req125_ac3_noms_libres() {
    let s = lancer("ac125-3");
    s.ecrire_disque("a.txt", b"a");
    s.ecrire_disque("src/a.txt", b"dans src");
    s.ecrire_disque("lib/x.txt", b"x");
    s.ecrire_disque(".env", b"e");
    s.ecrire_disque("Makefile", b"m");
    assert_eq!(chemin_cree(&s.copier("a.txt", "")), "a copie.txt");
    assert_eq!(chemin_cree(&s.copier("a.txt", "")), "a copie 2.txt");
    assert_eq!(chemin_cree(&s.copier("a.txt", "src")), "src/a copie.txt");
    assert_eq!(
        std::fs::read_to_string(s.projet.join("src/a.txt")).unwrap(),
        "dans src"
    );
    assert_eq!(
        std::fs::read_to_string(s.projet.join("src/a copie.txt")).unwrap(),
        "a"
    );
    assert_eq!(chemin_cree(&s.copier("lib", "")), "lib copie");
    assert_eq!(chemin_cree(&s.copier(".env", "")), ".env copie");
    assert_eq!(chemin_cree(&s.copier("Makefile", "")), "Makefile copie");
    assert!(s.projet.join("lib copie/x.txt").is_file());
}

#[test]
fn req125_ac4_dossier_complet_avec_ignore_et_lien() {
    let s = lancer("ac125-4");
    git(&s.projet, &["init", "-q"]);
    s.ecrire_disque("a.txt", b"a");
    s.ecrire_disque(".gitignore", b"secret.log\n");
    s.ecrire_disque("lib/x/y.txt", b"contenu y");
    s.ecrire_disque("lib/secret.log", b"ignore");
    s.ecrire_disque("doc/.gardien", b"");
    std::os::unix::fs::symlink("../a.txt", s.projet.join("lib/lien")).unwrap();
    assert_eq!(chemin_cree(&s.copier("lib", "doc")), "doc/lib");
    let p = &s.projet;
    assert_eq!(
        std::fs::read_to_string(p.join("doc/lib/x/y.txt")).unwrap(),
        "contenu y"
    );
    assert_eq!(
        std::fs::read_to_string(p.join("doc/lib/secret.log")).unwrap(),
        "ignore"
    );
    assert_eq!(
        std::fs::read_link(p.join("doc/lib/lien")).unwrap(),
        Path::new("../a.txt")
    );
    assert_eq!(
        std::fs::read_to_string(p.join("lib/x/y.txt")).unwrap(),
        "contenu y"
    );
    assert!(std::fs::symlink_metadata(p.join("lib/lien")).is_ok());
}

#[test]
fn req125_ac6_dossier_dans_lui_meme_ou_sous_dossier() {
    let s = lancer("ac125-6");
    s.ecrire_disque("src/lib/x.txt", b"x");
    let r = s.copier("src", "src");
    assert_eq!(r.code, 400, "{}", r.corps);
    assert!(r
        .corps
        .contains("Un dossier ne peut pas être copié dans lui-même."));
    let r = s.copier("src", "src/lib");
    assert_eq!(r.code, 400, "{}", r.corps);
    assert!(r
        .corps
        .contains("Un dossier ne peut pas être copié dans un de ses sous-dossiers."));
    assert!(!s.projet.join("src/src").exists());
    assert!(!s.projet.join("src/lib/src").exists());
    assert!(!s.projet.join("src copie").exists());
}

#[test]
fn req125_ac7_contenu_lu_au_moment_de_la_copie() {
    let s = lancer("ac125-7");
    s.ecrire_disque("a.txt", b"avant");
    s.ecrire_disque("src/.gardien", b"");
    s.ecrire_disque("a.txt", b"apres");
    assert_eq!(chemin_cree(&s.copier("a.txt", "src")), "src/a.txt");
    assert_eq!(
        std::fs::read_to_string(s.projet.join("src/a.txt")).unwrap(),
        "apres"
    );
}

#[test]
fn req125_ac8_source_absente_404() {
    let s = lancer("ac125-8");
    s.ecrire_disque("src/.gardien", b"");
    let r = s.copier("a.txt", "src");
    assert_eq!(r.code, 404, "{}", r.corps);
    assert!(r.corps.contains("\"introuvable\""), "{}", r.corps);
    assert!(!s.projet.join("src/a.txt").exists());
}

#[test]
fn req125_ac11_rien_dans_l_index_git() {
    let s = lancer("ac125-11");
    git(&s.projet, &["init", "-q"]);
    s.ecrire_disque("a.txt", b"a");
    s.ecrire_disque("src/.gardien", b"");
    assert_eq!(s.copier("a.txt", "src").code, 200);
    let sortie = Command::new("git")
        .arg("-C")
        .arg(&s.projet)
        .args(["diff", "--cached", "--name-only"])
        .output()
        .unwrap();
    assert!(sortie.status.success());
    assert!(sortie.stdout.is_empty());
}

#[test]
fn req125_ac12_chemins_hors_projet_refuses() {
    let s = lancer("ac125-12");
    let hors = s.projet.parent().unwrap().join("hors");
    std::fs::create_dir_all(&hors).unwrap();
    std::fs::write(hors.join("secret.txt"), "secret").unwrap();
    s.ecrire_disque("a.txt", b"a");
    s.ecrire_disque("src/.gardien", b"");
    std::os::unix::fs::symlink(&hors, s.projet.join("sortie")).unwrap();
    std::os::unix::fs::symlink(hors.join("secret.txt"), s.projet.join("lien.txt")).unwrap();
    let absolu = hors.to_str().unwrap().to_string();
    let secret = hors.join("secret.txt").to_str().unwrap().to_string();
    for c in [
        "../x",
        "../hors",
        "/etc/passwd",
        &absolu,
        &secret,
        "sortie",
        "lien.txt",
    ] {
        assert_eq!(s.copier(c, "src").code, 403, "de {c}");
        assert_eq!(s.copier("a.txt", c).code, 403, "dans {c}");
    }
    assert_eq!(s.copier("sortie/secret.txt", "src").code, 403);
    assert_eq!(s.copier("a.txt", "sortie").code, 403);
    assert_eq!(s.copier("lien.txt", "src").code, 403);
    assert_eq!(
        std::fs::read_dir(&hors).unwrap().count(),
        1,
        "rien n'est créé hors du projet"
    );
    assert!(!s.projet.join("src/a.txt").exists());
    assert!(!s.projet.join("src/secret.txt").exists());
}

fn chemin_importe(r: &Rep) -> String {
    assert_eq!(r.code, 201, "{}", r.corps);
    r.corps
        .split("\"chemin\":\"")
        .nth(1)
        .unwrap()
        .split('"')
        .next()
        .unwrap()
        .to_string()
}

#[test]
fn req180_ac1_binaire_identique_a_l_octet_pres() {
    let s = lancer("ac180-1");
    s.ecrire_disque("src/.gardien", b"");
    let octets: Vec<u8> = (0..5_000_000u32).map(|i| (i * 31 % 256) as u8).collect();
    assert_eq!(
        chemin_importe(&s.importer("src", "logo.png", "fichier", &octets)),
        "src/logo.png"
    );
    assert_eq!(
        std::fs::read(s.projet.join("src/logo.png")).unwrap(),
        octets
    );
    assert_eq!(
        chemin_importe(&s.importer("", "a.txt", "fichier", b"a")),
        "a.txt"
    );
    let restes: Vec<_> = std::fs::read_dir(s.projet.join("src"))
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
        .filter(|n| n.ends_with(".tmp"))
        .collect();
    assert!(restes.is_empty());
}

fn motif_pseudo_aleatoire(n: usize) -> Vec<u8> {
    let mut x: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut v = Vec::with_capacity(n);
    while v.len() < n {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        v.extend_from_slice(&x.to_le_bytes());
    }
    v.truncate(n);
    v
}

/// Lance `curl -T -` en `Transfer-Encoding: chunked` vers l'import d'un fichier.
fn curl_flux(s: &Serveur, dans: &str, nom: &str) -> Child {
    Command::new("curl")
        .args(["-sk", "--max-time", "60", "-X", "POST", "-H", "Expect:"])
        .args(["-H", &format!("Origin: https://127.0.0.1:{}", s.port)])
        .args(["-H", &format!("Cookie: {}", s.cookie)])
        .args(["-T", "-"])
        .arg(format!(
            "https://127.0.0.1:{}/api/fichiers/importer?dans={}&nom={}&type=fichier",
            s.port,
            enc(dans),
            enc(nom)
        ))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap()
}

#[test]
fn req180_ac13_corps_en_flux_de_64_mo_identique() {
    let s = lancer("ac180-13");
    s.ecrire_disque("src/.gardien", b"");
    let octets = motif_pseudo_aleatoire(64 * 1024 * 1024);
    std::fs::write(
        std::env::temp_dir().join(format!("flux-{}.bin", std::process::id())),
        &octets,
    )
    .unwrap();
    let mut enfant = curl_flux(&s, "src", "gros.bin");
    let mut stdin = enfant.stdin.take().unwrap();
    let a_ecrire = octets.clone();
    let fil = std::thread::spawn(move || {
        let _ = stdin.write_all(&a_ecrire);
    });
    let sortie = enfant.wait_with_output().unwrap();
    fil.join().unwrap();
    let texte = String::from_utf8_lossy(&sortie.stdout);
    assert!(texte.contains("\"chemin\":\"src/gros.bin\""), "{texte}");
    assert!(
        std::fs::read(s.projet.join("src/gros.bin")).unwrap() == octets,
        "contenu différent"
    );
    let _ =
        std::fs::remove_file(std::env::temp_dir().join(format!("flux-{}.bin", std::process::id())));
}

#[test]
fn req180_ac14_envoi_interrompu_ne_laisse_rien() {
    let s = lancer("ac180-14");
    s.ecrire_disque("src/.gardien", b"");
    let dossier = s.projet.join("src");
    let noms = || -> Vec<String> {
        std::fs::read_dir(&dossier)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .filter(|n| n != ".gardien")
            .collect()
    };
    let mut enfant = curl_flux(&s, "src", "coupe.bin");
    let mut stdin = enfant.stdin.take().unwrap();
    stdin
        .write_all(&motif_pseudo_aleatoire(3 * 1024 * 1024))
        .unwrap();
    stdin.flush().unwrap();
    // le serveur écrit au fil de l'arrivée : un temporaire apparaît avant la fin du corps
    let debut = std::time::Instant::now();
    while !noms().iter().any(|n| n.ends_with(".tmp")) {
        assert!(
            debut.elapsed() < Duration::from_secs(10),
            "aucun temporaire écrit"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
    enfant.kill().unwrap();
    let _ = enfant.wait();
    let debut = std::time::Instant::now();
    while !noms().is_empty() {
        assert!(
            debut.elapsed() < Duration::from_secs(10),
            "restes : {:?}",
            noms()
        );
        std::thread::sleep(Duration::from_millis(20));
    }
    drop(stdin);
    assert!(!dossier.join("coupe.bin").exists());
}

#[test]
fn req180_ac3_noms_libres_sans_ecraser() {
    let s = lancer("ac180-3");
    s.ecrire_disque("src/a.txt", b"ancien");
    s.ecrire_disque("src/photos/x.jpg", b"x");
    assert_eq!(
        chemin_importe(&s.importer("src", "a.txt", "fichier", b"nouveau")),
        "src/a copie.txt"
    );
    assert_eq!(
        chemin_importe(&s.importer("src", "photos", "dossier", b"")),
        "src/photos copie"
    );
    assert_eq!(
        chemin_importe(&s.importer("src/photos copie", "a.jpg", "fichier", b"aj")),
        "src/photos copie/a.jpg"
    );
    let p = &s.projet;
    assert_eq!(std::fs::read(p.join("src/a.txt")).unwrap(), b"ancien");
    assert_eq!(
        std::fs::read(p.join("src/a copie.txt")).unwrap(),
        b"nouveau"
    );
    assert_eq!(std::fs::read(p.join("src/photos/x.jpg")).unwrap(), b"x");
    assert!(!p.join("src/photos/a.jpg").exists());
    assert_eq!(
        std::fs::read(p.join("src/photos copie/a.jpg")).unwrap(),
        b"aj"
    );
}

#[test]
fn req180_ac8_refus_hors_du_projet() {
    let s = lancer("ac180-8");
    s.ecrire_disque("src/.gardien", b"");
    let dehors = s.projet.parent().unwrap().join("dehors");
    std::fs::create_dir_all(&dehors).unwrap();
    std::os::unix::fs::symlink(&dehors, s.projet.join("lien")).unwrap();
    for (dans, nom) in [
        ("src", "../x"),
        ("src", "/etc/x"),
        ("src", "a/b"),
        ("src", "a\\b"),
        ("src", ""),
        ("src", "."),
        ("src", ".."),
        ("../x", "y"),
        ("/etc", "y"),
        ("..", "y"),
        ("lien", "y"),
        ("src/.gardien", "y"),
    ] {
        for t in ["fichier", "dossier"] {
            let r = s.importer(dans, nom, t, b"x");
            assert!(
                r.code == 400 || r.code == 403,
                "{dans} {nom} {t}: {} {}",
                r.code,
                r.corps
            );
        }
    }
    assert!(std::fs::read_dir(&dehors).unwrap().next().is_none());
    assert!(!s.projet.join("x").exists());
    assert!(!s.projet.parent().unwrap().join("x").exists());
    assert_eq!(std::fs::read_dir(s.projet.join("src")).unwrap().count(), 1);
    assert_eq!(s.importer("src", "y", "autre", b"").code, 400);
}

impl Serveur {
    fn windows(&self, chemins: &[&str]) -> Rep {
        let liste: Vec<String> = chemins
            .iter()
            .map(|c| format!("\"{}\"", c.replace('\\', "\\\\").replace('"', "\\\"")))
            .collect();
        self.appel(
            "POST",
            "/api/fichiers/presse-papiers-windows",
            format!("{{\"chemins\":[{}]}}", liste.join(",")).as_bytes(),
        )
    }
    /// Ce que le faux `powershell.exe` rend pour `Get-Clipboard` (une ligne par chemin).
    fn presse(&self, texte: &str) {
        std::fs::write(self.projet.parent().unwrap().join("presse"), texte).unwrap();
    }
    fn marque(&self, nom: &str) {
        std::fs::write(self.projet.parent().unwrap().join(nom), "").unwrap();
    }
    fn windows_contient_encore(&self) -> String {
        let r = self.appel("GET", "/api/fichiers/presse-papiers-windows", b"");
        assert_eq!(r.code, 200, "{}", r.corps);
        r.corps
    }
    fn appels(&self) -> String {
        std::fs::read_to_string(self.projet.parent().unwrap().join("appels")).unwrap_or_default()
    }
}

#[test]
fn req181_ac1_un_lancement_chemins_windows_dans_l_ordre() {
    let s = lancer_wsl("ac181-1");
    s.ecrire_disque("a.txt", b"a");
    s.ecrire_disque("photos/2024/b.jpg", b"b");
    let r = s.windows(&["a.txt", "photos"]);
    assert_eq!((r.code, r.corps.as_str()), (200, "{\"wsl\":true}"));
    let a = s.appels();
    assert_eq!(a.matches("FIN").count(), 1, "{a}");
    assert!(a.contains("ARGS:-NoProfile -NonInteractive -Command Set-Clipboard -LiteralPath $env:YAIDE_P0, $env:YAIDE_P1; "), "{a}");
    assert!(a.contains("Get-Clipboard -Format FileDropList"), "{a}");
    let p = s.projet.display();
    assert!(a.contains(&format!("P0=W:{p}/a.txt\n")), "{a}");
    assert!(a.contains(&format!("P1=W:{p}/photos\n")), "{a}");
    assert!(
        a.contains("YAIDE_P0:YAIDE_P1\n") && !a.contains("::"),
        "{a}"
    );
}

#[test]
fn req181_ac2_worktree_chemins_du_worktree() {
    let s = lancer_wsl("ac181-2");
    git(&s.projet, &["init", "-q"]);
    s.ecrire_disque("a.txt", b"a");
    git(&s.projet, &["add", "."]);
    git(
        &s.projet,
        &[
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "-qm",
            "i",
        ],
    );
    git(
        &s.projet,
        &["worktree", "add", "-q", "../essai", "-b", "essai"],
    );
    let r = s.windows(&["../essai/a.txt"]);
    assert_eq!(r.code, 200, "{}", r.corps);
    let wt = s.projet.parent().unwrap().join("essai/a.txt");
    assert!(
        s.appels().contains(&format!("P0=W:{}\n", wt.display())),
        "{}",
        s.appels()
    );
}

#[test]
fn req181_ac3_nom_special_tel_quel_hors_du_texte_de_la_commande() {
    let s = lancer_wsl("ac181-3");
    s.ecrire_disque("l'été $1.txt", b"x");
    let r = s.windows(&["l'été $1.txt"]);
    assert_eq!(r.code, 200, "{}", r.corps);
    let a = s.appels();
    assert!(a.contains("P0=W:") && a.contains("/l'été $1.txt\n"), "{a}");
    let args = a.lines().find(|l| l.starts_with("ARGS:")).unwrap();
    assert!(!args.contains("été") && !args.contains("$1"), "{args}");
}

#[test]
fn req181_ac4_chemins_hors_projet_refuses_rien_lance() {
    let s = lancer_wsl("ac181-4");
    let hors = s.projet.parent().unwrap().join("hors");
    std::fs::create_dir_all(&hors).unwrap();
    std::fs::write(hors.join("secret.txt"), "s").unwrap();
    s.ecrire_disque("a.txt", b"a");
    std::os::unix::fs::symlink(&hors, s.projet.join("sortie")).unwrap();
    std::os::unix::fs::symlink(hors.join("secret.txt"), s.projet.join("lien.txt")).unwrap();
    let absolu = hors.to_str().unwrap().to_string();
    for c in [
        "../x",
        "/etc/passwd",
        &absolu,
        "sortie",
        "lien.txt",
        "sortie/secret.txt",
    ] {
        assert_eq!(s.windows(&[c]).code, 403, "{c}");
        assert_eq!(s.windows(&["a.txt", c]).code, 403, "a.txt + {c}");
    }
    assert_eq!(s.appels(), "", "powershell.exe ne doit pas être lancé");
}

/// Serveur dont `powershell.exe` n'est que sur un lecteur déclaré par `YAIDE_MONTAGES`
/// (`mode` : `montage-9p`, `montage-drvfs`, `montage-ext4`) ou aussi dans le `PATH` (`montage-path`).
fn copie_par_montage(nom: &str, mode: &str) -> (Serveur, Rep) {
    let s = lancer_avec(nom, mode);
    s.ecrire_disque("a.txt", b"a");
    let r = s.windows(&["a.txt"]);
    (s, r)
}

#[test]
fn req284_ac1_powershell_trouve_sur_le_lecteur_monte_9p_et_drvfs() {
    for mode in ["montage-9p", "montage-drvfs"] {
        let (s, r) = copie_par_montage(&format!("ac284-1{mode}"), mode);
        assert_eq!(
            (r.code, r.corps.as_str()),
            (200, "{\"wsl\":true}"),
            "{mode}"
        );
        let a = s.appels();
        assert_eq!(a.matches("FIN").count(), 1, "{mode} {a}");
        assert!(a.contains("DEPUIS:montage"), "{mode} {a}");
        assert!(
            a.contains("Set-Clipboard -LiteralPath $env:YAIDE_P0; "),
            "{a}"
        );
        assert!(
            a.contains(&format!("P0=W:{}", s.projet.join("a.txt").display())),
            "{a}"
        );
    }
}

#[test]
fn req284_ac1_montage_d_un_autre_type_non_retenu() {
    let (s, r) = copie_par_montage("ac284-1e", "montage-ext4");
    assert_eq!((r.code, r.corps.as_str()), (200, "{\"wsl\":false}"));
    assert_eq!(s.appels(), "");
}

#[test]
fn req284_ac2_powershell_du_path_prime_sur_le_montage() {
    let (s, r) = copie_par_montage("ac284-2", "montage-path");
    assert_eq!((r.code, r.corps.as_str()), (200, "{\"wsl\":true}"));
    let a = s.appels();
    assert_eq!(a.matches("FIN").count(), 1, "{a}");
    assert!(
        a.contains("DEPUIS:path") && !a.contains("DEPUIS:montage"),
        "{a}"
    );
}

#[test]
fn req181_ac5_hors_wsl_rien_lance() {
    let s = lancer_hors_wsl("ac181-5");
    s.ecrire_disque("a.txt", b"a");
    let r = s.windows(&["a.txt"]);
    assert_eq!((r.code, r.corps.as_str()), (200, "{\"wsl\":false}"));
    assert_eq!(s.appels(), "");
}

#[test]
fn req180_ac17_get_presse_papiers_windows_identique_autre_erreur_et_delai() {
    let s = lancer_wsl("ac180-17");
    s.ecrire_disque("a.txt", b"a");
    let p = s.projet.display();
    // aucune liste copiée : faux, sans lancer powershell.exe
    assert_eq!(s.windows_contient_encore(), "{\"yaide\":false}");
    assert_eq!(s.appels(), "");
    assert_eq!(s.windows(&["a.txt"]).code, 200);
    s.presse(&format!("W:{p}/a.txt\r\n"));
    assert_eq!(s.windows_contient_encore(), "{\"yaide\":true}");
    s.presse("W:/ailleurs/a.txt\n");
    assert_eq!(s.windows_contient_encore(), "{\"yaide\":false}");
    s.presse("");
    assert_eq!(s.windows_contient_encore(), "{\"yaide\":false}");
    s.presse(&format!("W:{p}/a.txt\n"));
    s.marque("erreur");
    assert_eq!(s.windows_contient_encore(), "{\"yaide\":false}");
    std::fs::remove_file(s.projet.parent().unwrap().join("erreur")).unwrap();
    s.marque("lent");
    let t = std::time::Instant::now();
    assert_eq!(s.windows_contient_encore(), "{\"yaide\":false}");
    assert!(t.elapsed() < Duration::from_secs(4), "{:?}", t.elapsed());
}

#[test]
fn req180_ac17_get_presse_papiers_windows_hors_wsl_faux() {
    let s = lancer_hors_wsl("ac180-17h");
    s.ecrire_disque("a.txt", b"a");
    assert_eq!(s.windows(&["a.txt"]).code, 200);
    assert_eq!(s.windows_contient_encore(), "{\"yaide\":false}");
}

#[test]
fn req180_ac17_copier_en_echec_vide_la_liste_et_ctrl_v_importe() {
    let s = lancer_wsl("ac180-17e");
    s.ecrire_disque("a.txt", b"a");
    s.ecrire_disque("b.txt", b"b");
    let p = s.projet.display();
    assert_eq!(s.windows(&["a.txt"]).code, 200);
    s.presse(&format!("W:{p}/a.txt\n"));
    assert_eq!(s.windows_contient_encore(), "{\"yaide\":true}");
    s.marque("echec-copie"); // le « Copier » suivant échoue : Windows garde l'ancienne liste
    assert_eq!(s.windows(&["b.txt"]).code, 500);
    assert_eq!(s.windows_contient_encore(), "{\"yaide\":false}");
}
