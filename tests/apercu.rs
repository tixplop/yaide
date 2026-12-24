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
    entetes: String,
    corps: Vec<u8>,
}

impl Rep {
    fn entete(&self, nom: &str) -> Option<String> {
        let p = format!("{}:", nom.to_lowercase());
        self.entetes
            .lines()
            .find(|l| l.to_lowercase().starts_with(&p))
            .map(|l| l[p.len()..].trim().to_string())
    }
}

use crate::commun::port_libre;

/// Requête HTTPS directe ; `cookie` vide = aucun cookie, aucune `Origin`.
fn requete(port: u16, methode: &str, chemin: &str, cookie: &str, corps: &[u8]) -> Rep {
    let origine = format!("Origin: https://127.0.0.1:{port}");
    let cookie = format!("Cookie: {cookie}");
    let entetes: &[&str] = if cookie.len() > "Cookie: ".len() {
        &[&cookie, &origine]
    } else {
        &[]
    };
    // Serveur pas encore prêt : réponse vide, code 0.
    let rep = crate::commun::http::requete(
        &format!("https://127.0.0.1:{port}{chemin}"),
        methode,
        entetes,
        corps,
        Duration::from_secs(20),
    );
    Rep {
        code: rep.code,
        entetes: rep.entetes,
        corps: rep.corps,
    }
}

fn git(dossier: &Path, racine: &Path, args: &[&str]) {
    let s = Command::new("git")
        .arg("-C")
        .arg(dossier)
        .args(args)
        .env("HOME", racine)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CEILING_DIRECTORIES", racine)
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(s.status.success(), "git {args:?}");
}

/// Serveur sur `<d>/depot`, avec un worktree `<d>/essai` ; `<d>/hors` est hors du projet.
fn lancer(nom: &str) -> Serveur {
    let d = std::env::temp_dir().join(format!("apercu-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let d = d.canonicalize().unwrap();
    let cfg = d.join("cfg");
    crate::commun::definir_mot_de_passe(&cfg);
    std::fs::write(
        d.join(".gitconfig"),
        "[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n",
    )
    .unwrap();
    let projet = d.join("depot");
    std::fs::create_dir_all(projet.join("docs")).unwrap();
    std::fs::write(d.join("hors.txt"), "secret").unwrap();
    std::fs::write(projet.join("index.html"), "<!DOCTYPE html><h1>Accueil</h1>").unwrap();
    std::fs::write(projet.join("docs/index.html"), "<p>docs</p>").unwrap();
    std::fs::write(projet.join("style.css"), "h1{color:red}").unwrap();
    std::fs::write(projet.join("app.js"), "console.log(1)").unwrap();
    std::fs::write(projet.join("lib.mjs"), "export default 1").unwrap();
    std::fs::write(projet.join("donnees.json"), "{\"a\":1}").unwrap();
    std::fs::write(projet.join("logo.png"), PNG).unwrap();
    std::fs::write(
        projet.join("logo.svg"),
        "<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
    )
    .unwrap();
    std::fs::write(
        projet.join("police.woff2"),
        [0x77, 0x4f, 0x46, 0x32, 0xff, 0x00],
    )
    .unwrap();
    std::os::unix::fs::symlink(d.join("hors.txt"), projet.join("lien.txt")).unwrap();
    git(&projet, &d, &["init", "-q"]);
    git(&projet, &d, &["add", "."]);
    git(&projet, &d, &["commit", "-q", "-m", "premier"]);
    git(
        &projet,
        &d,
        &["worktree", "add", "-q", "../essai", "-b", "essai"],
    );
    std::fs::write(d.join("essai/style.css"), "h1{color:blue}").unwrap();
    let port = port_libre();
    let child = Command::new(EXE)
        .arg(&projet)
        .args(["--port", &port.to_string()])
        .env("XDG_CONFIG_HOME", &cfg)
        .env("HOME", &d)
        .env("GIT_CEILING_DIRECTORIES", &d)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let mut s = Serveur {
        child,
        port,
        cookie: String::new(),
        projet,
        racine: d,
    };
    for _ in 0..1000 {
        if requete(port, "GET", "/api/info", "", b"").code == 200 {
            let r = requete(port, "POST", "/api/connexion", "x=y", b"mdp");
            s.cookie = r
                .entete("set-cookie")
                .expect("pas de Set-Cookie")
                .split(';')
                .next()
                .unwrap()
                .to_string();
            return s;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("le serveur ne répond pas");
}

const PNG: &[u8] = &[
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x00, 0x80,
];

fn jeton(s: &Serveur) -> String {
    let r = requete(s.port, "GET", "/api/apercu", &s.cookie, b"");
    assert_eq!(r.code, 200);
    let t = String::from_utf8(r.corps).unwrap();
    t.split('"').nth(3).expect("jeton").to_string()
}

#[test]
fn req058_ac17_jeton_protege_et_different_a_chaque_lancement() {
    let a = lancer("jeton-a");
    let b = lancer("jeton-b");
    assert_eq!(requete(a.port, "GET", "/api/apercu", "", b"").code, 401);
    let (ja, jb) = (jeton(&a), jeton(&b));
    assert_eq!(ja.len(), 64);
    assert!(ja.bytes().all(|c| c.is_ascii_hexdigit()));
    assert_ne!(ja, jb);
}

#[test]
fn req058_ac17_fichiers_servis_sans_cookie_avec_type_et_en_tetes() {
    let s = lancer("fichiers");
    let j = jeton(&s);
    let cas: [(&str, &str); 9] = [
        ("index.html", "text/html; charset=utf-8"),
        ("style.css", "text/css; charset=utf-8"),
        ("app.js", "text/javascript; charset=utf-8"),
        ("lib.mjs", "text/javascript; charset=utf-8"),
        ("donnees.json", "application/json"),
        ("logo.png", "image/png"),
        ("logo.svg", "image/svg+xml"),
        ("police.woff2", "font/woff2"),
        ("docs/", "text/html; charset=utf-8"),
    ];
    for (chemin, genre) in cas {
        let r = requete(s.port, "GET", &format!("/apercu/{j}/{chemin}"), "", b"");
        assert_eq!(r.code, 200, "{chemin}");
        assert_eq!(r.entete("content-type").as_deref(), Some(genre), "{chemin}");
        assert_eq!(
            r.entete("content-security-policy").as_deref(),
            Some("sandbox allow-scripts allow-forms")
        );
        assert_eq!(r.entete("cache-control").as_deref(), Some("no-store"));
        assert_eq!(
            r.entete("access-control-allow-origin").as_deref(),
            Some("*")
        );
        if !genre.starts_with("text/html") {
            let sur_disque = std::fs::read(s.projet.join(chemin)).unwrap();
            assert_eq!(r.corps, sur_disque, "{chemin}");
        }
    }
    // Page HTML : contenu d'origine plus le script de défilement, après le doctype.
    let r = requete(s.port, "GET", &format!("/apercu/{j}/"), "", b"");
    let t = String::from_utf8(r.corps).unwrap();
    assert!(t.starts_with("<!DOCTYPE html><script>"));
    assert!(t.ends_with("</script><h1>Accueil</h1>"));
    let r = requete(s.port, "GET", &format!("/apercu/{j}/docs"), "", b"");
    assert!(String::from_utf8(r.corps).unwrap().ends_with("<p>docs</p>"));
}

#[test]
fn req120_ac9_ac3_images_servies_avec_leur_type_et_leurs_octets() {
    let s = lancer("images");
    let j = jeton(&s);
    let cas = [
        ("a.png", "image/png"),
        ("a.jpg", "image/jpeg"),
        ("a.jpeg", "image/jpeg"),
        ("a.gif", "image/gif"),
        ("a.webp", "image/webp"),
        ("a.avif", "image/avif"),
        ("a.bmp", "image/bmp"),
        ("a.ico", "image/x-icon"),
        ("PHOTO.JPG", "image/jpeg"),
    ];
    for (chemin, genre) in cas {
        let octets = [chemin.as_bytes(), &[0u8, 0xff, 0x80, 0x01]].concat();
        std::fs::write(s.projet.join(chemin), &octets).unwrap();
        let r = requete(s.port, "GET", &format!("/apercu/{j}/{chemin}"), "", b"");
        assert_eq!(r.code, 200, "{chemin}");
        assert_eq!(r.entete("content-type").as_deref(), Some(genre), "{chemin}");
        assert_eq!(r.corps, octets, "{chemin}");
    }
    // Plus de 5 Mo : servi sans limite.
    let gros = vec![0x89u8; 5 * 1024 * 1024 + 10];
    std::fs::write(s.projet.join("gros.png"), &gros).unwrap();
    let r = requete(s.port, "GET", &format!("/apercu/{j}/gros.png"), "", b"");
    assert_eq!(r.code, 200);
    assert_eq!(r.corps.len(), gros.len());
}

#[test]
fn req008_ac13_un_whiteboard_est_servi_jusqu_a_20_mo() {
    let s = lancer("wb-20mo");
    let j = jeton(&s);
    let mo20 = 20 * 1024 * 1024;
    for nom in ["plan.jdiag", "PLAN.JDIAG"] {
        let f = std::fs::File::create(s.projet.join(nom)).unwrap();
        let lire = |taille: u64| {
            f.set_len(taille).unwrap();
            requete(s.port, "GET", &format!("/apercu/{j}/{nom}"), "", b"")
        };
        let r = lire(mo20);
        assert_eq!(r.code, 200, "{nom}");
        assert_eq!(r.corps.len() as u64, mo20, "{nom}");
        assert_eq!(lire(mo20 + 1).code, 404, "{nom}");
    }
}

#[test]
fn req058_ac17_fichier_d_un_worktree() {
    let s = lancer("worktree");
    let j = jeton(&s);
    let r = requete(
        s.port,
        "GET",
        &format!("/apercu/{j}/%2E%2E/essai/style.css"),
        "",
        b"",
    );
    assert_eq!(r.code, 200);
    assert_eq!(r.corps, b"h1{color:blue}");
    let r = requete(s.port, "GET", &format!("/apercu/{j}/style.css"), "", b"");
    assert_eq!(r.corps, b"h1{color:red}");
}

#[test]
fn req058_ac17_refus_404_et_405() {
    let s = lancer("refus");
    let j = jeton(&s);
    let faux = "0".repeat(64);
    let _ = std::fs::remove_file(s.projet.join("docs/index.html"));
    let sans_index = std::fs::create_dir(s.projet.join("vide")).is_ok();
    assert!(sans_index);
    let chemins = [
        format!("/apercu/{faux}/index.html"),
        format!("/apercu/{j}x/index.html"),
        "/apercu/".to_string(),
        "/apercu//index.html".to_string(),
        format!("/apercu/{j}/absent.html"),
        format!("/apercu/{j}/%2E%2E/hors.txt"),
        format!("/apercu/{j}/%2e%2e/%2e%2e/hors.txt"),
        format!("/apercu/{j}/..%2Fhors.txt"),
        format!("/apercu/{j}/lien.txt"),
        format!("/apercu/{j}/docs/"),
        format!("/apercu/{j}/vide/"),
    ];
    for c in &chemins {
        let r = requete(s.port, "GET", c, "", b"");
        assert_eq!(r.code, 404, "{c}");
        assert_ne!(r.corps, b"secret", "{c}");
    }
    let r = requete(
        s.port,
        "POST",
        &format!("/apercu/{j}/index.html"),
        &s.cookie,
        b"x",
    );
    assert_eq!(r.code, 405);
    let _ = &s.racine;
}

/// REQ-294 : la page dit « n'existe plus » sur 404, « ne peut pas être lu » sur le reste.
#[test]
fn req294_ac4_ac10_404_si_le_fichier_manque_403_s_il_ne_se_lit_pas() {
    use std::os::unix::fs::PermissionsExt;
    let s = lancer("illisible");
    let j = jeton(&s);
    let image = s.projet.join("logo.png");
    std::fs::set_permissions(&image, std::fs::Permissions::from_mode(0o000)).unwrap();
    let lire = || requete(s.port, "GET", &format!("/apercu/{j}/logo.png"), "", b"").code;
    assert_eq!(lire(), 403);
    std::fs::remove_file(&image).unwrap();
    assert_eq!(lire(), 404);
}

const SECRET: &str = "s3cr3t-cache";

/// Écrit `contenu` dans le fichier `rel` de `base`, dossiers compris.
fn ecrire(base: &Path, rel: &str, contenu: &str) {
    let f = base.join(rel);
    std::fs::create_dir_all(f.parent().unwrap()).unwrap();
    std::fs::write(f, contenu).unwrap();
}

/// Chaque chemin répond 403, avec ou sans session, sans rien du fichier.
fn refuses(s: &Serveur, j: &str, chemins: &[&str]) {
    for chemin in chemins {
        for cookie in ["", s.cookie.as_str()] {
            let r = requete(s.port, "GET", &format!("/apercu/{j}/{chemin}"), cookie, b"");
            assert_eq!(r.code, 403, "{chemin}");
            let corps = String::from_utf8_lossy(&r.corps);
            assert!(!corps.contains(SECRET), "{chemin} : {corps}");
        }
    }
}

/// Chaque chemin est servi (200), avec ou sans session, et son contenu finit par celui attendu.
fn servis(s: &Serveur, j: &str, cas: &[(&str, &str)]) {
    for (chemin, contenu) in cas {
        for cookie in ["", s.cookie.as_str()] {
            let r = requete(s.port, "GET", &format!("/apercu/{j}/{chemin}"), cookie, b"");
            assert_eq!(r.code, 200, "{chemin}");
            assert!(r.corps.ends_with(contenu.as_bytes()), "{chemin}");
        }
    }
}

#[test]
fn req058_ac28_fichiers_caches_refuses() {
    let s = lancer("caches");
    let j = jeton(&s);
    for rel in [
        ".env",
        ".github/logo.png",
        "docs/.prive/a.txt",
        ".cache/index.html",
    ] {
        ecrire(&s.projet, rel, SECRET);
    }
    ecrire(&s.racine, "essai/.env", SECRET);
    ecrire(&s.projet, "docs/a.b.txt", "points");
    git(&s.projet, &s.racine, &["config", "yaide.secret", SECRET]);
    std::os::unix::fs::symlink(".env", s.projet.join("notes.txt")).unwrap();
    refuses(
        &s,
        &j,
        &[
            ".env",
            ".git/config",
            ".github/logo.png",
            "docs/.prive/a.txt",
            "%2E%2E/essai/.env",
            ".cache",
            ".cache/",
            "notes.txt",
        ],
    );
    servis(
        &s,
        &j,
        &[
            ("index.html", "<h1>Accueil</h1>"),
            ("docs/a.b.txt", "points"),
            ("%2E%2E/essai/style.css", "h1{color:blue}"),
        ],
    );
}

#[test]
fn req058_ac29_worktree_range_dans_un_dossier_cache() {
    let s = lancer("wt-cache");
    let j = jeton(&s);
    git(
        &s.projet,
        &s.racine,
        &["worktree", "add", "-q", ".claude/worktrees/x", "-b", "x"],
    );
    ecrire(&s.projet, ".claude/worktrees/x/style.css", "h1{color:lime}");
    ecrire(&s.projet, ".claude/worktrees/x/.env", SECRET);
    ecrire(&s.projet, ".claude/a.txt", SECRET);
    servis(
        &s,
        &j,
        &[(".claude/worktrees/x/style.css", "h1{color:lime}")],
    );
    refuses(&s, &j, &[".claude/worktrees/x/.env", ".claude/a.txt"]);
}

/// Git annonce alors le dossier git comme un worktree : ce n'en est pas un.
#[test]
fn req058_ac28_dossier_git_separe_refuse() {
    let s = lancer("git-separe");
    let j = jeton(&s);
    git(
        &s.projet,
        &s.racine,
        &["init", "-q", "--separate-git-dir=.depot"],
    );
    git(&s.projet, &s.racine, &["config", "yaide.secret", SECRET]);
    refuses(&s, &j, &[".depot/config"]);
}
