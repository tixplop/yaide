use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

const EXE: &str = env!("CARGO_BIN_EXE_yaide");

struct Serveur {
    child: Child,
    port: u16,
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

fn dossier(nom: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("lancement-{nom}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn passwd(cfg: &Path, entree: &str) -> std::process::Output {
    let mut c = Command::new(EXE)
        .arg("passwd")
        .env("XDG_CONFIG_HOME", cfg)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut c.stdin.take().unwrap(), entree.as_bytes()).unwrap();
    c.wait_with_output().unwrap()
}

fn curl(args: &[&str]) -> Option<String> {
    let out = Command::new("curl")
        .args(["-sk", "--max-time", "3"])
        .args(args)
        .output()
        .unwrap();
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

fn lancer_sur(cfg: &Path, dossier: &Path, port: u16) -> Serveur {
    let child = Command::new(EXE)
        .arg(dossier)
        .args(["--port", &port.to_string()])
        .env("XDG_CONFIG_HOME", cfg)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let s = Serveur { child, port };
    for _ in 0..1000 {
        if curl(&[&format!("https://127.0.0.1:{port}/")]).is_some() {
            return s;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("le serveur ne répond pas");
}

fn prete(nom: &str) -> (PathBuf, PathBuf) {
    let d = dossier(nom);
    let cfg = d.join("cfg");
    assert!(passwd(&cfg, "mdp\n").status.success());
    (d, cfg)
}

#[test]
fn req001_ac1_passwd_ecrit_un_fichier_hache_en_600() {
    use std::os::unix::fs::PermissionsExt;
    let d = dossier("p1");
    let cfg = d.join("cfg");
    assert!(passwd(&cfg, "clair-secret\n").status.success());
    let f = cfg.join("yaide/mot-de-passe");
    let t = std::fs::read_to_string(&f).unwrap();
    assert!(!t.contains("clair-secret"));
    assert_eq!(
        std::fs::metadata(&f).unwrap().permissions().mode() & 0o777,
        0o600
    );
}

#[test]
fn req001_ac2_deux_instances_meme_configuration() {
    let (d, cfg) = prete("p2");
    let a = lancer_sur(&cfg, &d, port_libre());
    let b = lancer_sur(&cfg, &d, port_libre());
    assert_ne!(a.port, b.port);
}

#[test]
fn req001_ac3_nouveau_passwd_remplace_le_fichier_sans_arreter_l_instance() {
    let (d, cfg) = prete("p3");
    let s = lancer_sur(&cfg, &d, port_libre());
    let f = cfg.join("yaide/mot-de-passe");
    let avant = std::fs::read_to_string(&f).unwrap();
    assert!(passwd(&cfg, "nouveau\n").status.success());
    assert_ne!(avant, std::fs::read_to_string(&f).unwrap());
    assert!(curl(&[&format!("https://127.0.0.1:{}/", s.port)]).is_some());
}

#[test]
fn req001_ac4_mot_de_passe_vide_refuse_et_ancien_conserve() {
    let (_, cfg) = prete("p4");
    let f = cfg.join("yaide/mot-de-passe");
    let avant = std::fs::read_to_string(&f).unwrap();
    let out = passwd(&cfg, "\n");
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&out.stderr).contains("vide"));
    assert_eq!(avant, std::fs::read_to_string(&f).unwrap());
}

#[test]
fn req002_ac1_port_par_defaut_8443() {
    if std::net::TcpListener::bind("0.0.0.0:8443").is_err() {
        eprintln!("8443 occupé, test ignoré");
        return;
    }
    let (d, cfg) = prete("d1");
    let child = Command::new(EXE)
        .arg(&d)
        .env("XDG_CONFIG_HOME", &cfg)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let _s = Serveur { child, port: 8443 };
    let mut ok = false;
    for _ in 0..100 {
        if curl(&["https://127.0.0.1:8443/"]).is_some() {
            ok = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    assert!(ok);
}

#[test]
fn req002_ac1_option_port() {
    let (d, cfg) = prete("d2");
    let p = port_libre();
    let _s = lancer_sur(&cfg, &d, p);
    assert!(curl(&[&format!("https://127.0.0.1:{p}/")])
        .unwrap()
        .contains("<title>yaide</title>"));
}

#[test]
fn req002_ac2_deux_instances_deux_dossiers() {
    let (d, cfg) = prete("d3");
    let (d1, d2) = (d.join("un"), d.join("deux"));
    std::fs::create_dir_all(&d1).unwrap();
    std::fs::create_dir_all(&d2).unwrap();
    let a = lancer_sur(&cfg, &d1, port_libre());
    let b = lancer_sur(&cfg, &d2, port_libre());
    assert_ne!(a.port, b.port);
    assert!(curl(&[&format!("https://127.0.0.1:{}/", a.port)]).is_some());
    assert!(curl(&[&format!("https://127.0.0.1:{}/", b.port)]).is_some());
}

#[test]
fn req002_ac3_sans_mot_de_passe_refus() {
    let d = dossier("d4");
    let out = Command::new(EXE)
        .arg(&d)
        .args(["--port", &port_libre().to_string()])
        .env("XDG_CONFIG_HOME", d.join("cfg"))
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&out.stderr).contains("yaide passwd"));
}

#[test]
fn req002_ac4_port_occupe_prend_le_suivant() {
    use std::io::{BufRead, BufReader};
    let (d, cfg) = prete("d5");
    let occupe = std::net::TcpListener::bind("0.0.0.0:0").unwrap();
    let p = occupe.local_addr().unwrap().port();
    let mut child = Command::new(EXE)
        .arg(&d)
        .args(["--port", &p.to_string()])
        .env("XDG_CONFIG_HOME", &cfg)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut lignes = Vec::new();
    for l in BufReader::new(child.stdout.take().unwrap()).lines() {
        let l = l.unwrap();
        let fin = l.contains("https://localhost:");
        lignes.push(l);
        if fin {
            break;
        }
    }
    let s = Serveur { child, port: p };
    let texte = lignes.join("\n");
    let q: u16 = lignes
        .last()
        .and_then(|l| l.rsplit(':').next())
        .and_then(|n| n.trim().parse().ok())
        .unwrap_or_else(|| panic!("{texte}"));
    assert!(q > p && q <= p + 10, "{texte}");
    assert_eq!(
        lignes[0],
        format!("Le port {p} est occupé : Yaide utilise le port {q}.")
    );
    assert!(
        texte.contains(&format!("Yaide écoute sur le port {q},")),
        "{texte}"
    );
    let mut ok = false;
    for _ in 0..100 {
        if curl(&[&format!("https://localhost:{q}/")]).is_some() {
            ok = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    drop(s);
    assert!(ok, "localhost:{q} ne répond pas");
}

#[test]
fn req002_ac7_onze_ports_occupes_refus() {
    let (d, cfg) = prete("d7");
    let mut tenus = Vec::new();
    let mut debut = 40000u16;
    let p = 'cherche: loop {
        tenus.clear();
        for i in 0..11 {
            match std::net::TcpListener::bind(("0.0.0.0", debut + i)) {
                Ok(l) => tenus.push(l),
                Err(_) => {
                    debut += 13;
                    assert!(debut < 60000, "pas de plage libre");
                    continue 'cherche;
                }
            }
        }
        break debut;
    };
    let out = Command::new(EXE)
        .arg(&d)
        .args(["--port", &p.to_string()])
        .env("XDG_CONFIG_HOME", &cfg)
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(1));
    let e = String::from_utf8_lossy(&out.stderr);
    assert!(
        e.contains(&p.to_string()) && e.contains(&(p + 10).to_string()) && e.contains("--port"),
        "{e}"
    );
    drop(tenus);
}

#[test]
fn req002_ac5_dossier_absent_ou_inexistant() {
    let (d, cfg) = prete("d6");
    let fichier = d.join("fichier");
    std::fs::write(&fichier, "x").unwrap();
    for arg in [Some(d.join("nexiste-pas")), Some(fichier), None] {
        let mut c = Command::new(EXE);
        if let Some(a) = &arg {
            c.arg(a);
        }
        let out = c
            .args(["--port", &port_libre().to_string()])
            .env("XDG_CONFIG_HOME", &cfg)
            .output()
            .unwrap();
        assert!(!out.status.success());
        let e = String::from_utf8_lossy(&out.stderr);
        if arg.is_some() {
            assert!(e.contains("absent") && e.contains("dossier"), "{e}");
        } else {
            assert!(e.contains("usage"), "{e}");
        }
    }
}

#[test]
fn req003_ac1_ac2_certificat_cree_puis_reutilise() {
    use std::os::unix::fs::PermissionsExt;
    let (d, cfg) = prete("t1");
    let cle = cfg.join("yaide/cle.pem");
    let cert = cfg.join("yaide/certificat.pem");
    assert!(!cert.exists());
    let p = port_libre();
    let s = lancer_sur(&cfg, &d, p);
    assert_eq!(
        std::fs::metadata(&cle).unwrap().permissions().mode() & 0o777,
        0o600
    );
    let premier = std::fs::read(&cert).unwrap();
    let out = Command::new("sh")
        .arg("-c")
        .arg(format!(
            "echo | timeout 5 openssl s_client -connect 127.0.0.1:{p} 2>/dev/null | openssl x509 -noout -subject -issuer -enddate"
        ))
        .output()
        .unwrap();
    let t = String::from_utf8_lossy(&out.stdout).into_owned();
    let champ = |n: &str| {
        t.lines()
            .find(|l| l.starts_with(n))
            .unwrap_or_else(|| panic!("{t}"))
            .split_once('=')
            .unwrap()
            .1
            .trim()
            .to_string()
    };
    assert_eq!(champ("subject"), champ("issuer"), "{t}");
    drop(s);
    let _s2 = lancer_sur(&cfg, &d, port_libre());
    assert_eq!(premier, std::fs::read(&cert).unwrap());
}

#[test]
fn req003_ac3_http_simple_n_obtient_aucune_page() {
    let (d, cfg) = prete("t2");
    let s = lancer_sur(&cfg, &d, port_libre());
    let r = curl(&[&format!("http://127.0.0.1:{}/", s.port)]).unwrap_or_default();
    assert!(!r.contains("Yaide") && !r.contains("<html"), "{r}");
}

#[test]
fn req001_ac4_deux_saisies_differentes_sous_terminal_refusees() {
    let (_, cfg) = prete("p5");
    let f = cfg.join("yaide/mot-de-passe");
    let avant = std::fs::read_to_string(&f).unwrap();
    let mut c = Command::new("script")
        .args(["-qec", &format!("{EXE} passwd"), "/dev/null"])
        .env("XDG_CONFIG_HOME", &cfg)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut c.stdin.take().unwrap(), b"premier\nsecond\n").unwrap();
    let out = c.wait_with_output().unwrap();
    let texte = String::from_utf8_lossy(&out.stdout);
    assert_eq!(out.status.code(), Some(1), "{texte}");
    assert!(texte.contains("Encore une fois"), "{texte}");
    assert!(texte.contains("différentes"), "{texte}");
    assert_eq!(avant, std::fs::read_to_string(&f).unwrap());
}

#[test]
fn req002_ac6_affiche_une_adresse_qui_s_ouvre() {
    use std::io::Read;
    let (d, cfg) = prete("d6");
    let p = port_libre();
    let mut child = Command::new(EXE)
        .arg(&d)
        .args(["--port", &p.to_string()])
        .env("XDG_CONFIG_HOME", &cfg)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut sortie = child.stdout.take().unwrap();
    let mut ok = false;
    for _ in 0..100 {
        if curl(&[&format!("https://localhost:{p}/")]).is_some() {
            ok = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
    let _ = child.wait();
    let mut texte = String::new();
    sortie.read_to_string(&mut texte).unwrap();
    assert!(ok, "localhost ne répond pas");
    assert!(texte.contains(&format!("https://localhost:{p}")), "{texte}");
    assert!(
        texte.contains(&format!(
            "Yaide écoute sur le port {p}, sur toutes les adresses de la machine."
        )),
        "{texte}"
    );
    assert!(
        texte.contains(&format!("https://<adresse de la machine>:{p}")),
        "{texte}"
    );
    assert!(!texte.contains("0.0.0.0"), "{texte}");
}

fn avec_entree(args: &[&str], cfg: &Path, entree: &str) -> std::process::Output {
    let mut c = Command::new(EXE)
        .args(args)
        .env("XDG_CONFIG_HOME", cfg)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    std::io::Write::write_all(&mut c.stdin.take().unwrap(), entree.as_bytes()).ok();
    c.wait_with_output().unwrap()
}

#[test]
fn req082_ac2_ac5_aide_sans_effet() {
    let d = dossier("aide");
    let cfg = d.join("absent");
    let port = port_libre();
    let absent = d.join("pas-la");
    let p = port.to_string();
    let essais: Vec<Vec<&str>> = vec![
        vec!["--help"],
        vec![absent.to_str().unwrap(), "--help"],
        vec!["--port", &p, "--help"],
        vec!["passwd", "--help"],
    ];
    for args in essais {
        let o = avec_entree(&args, &cfg, "mdp\n");
        assert_eq!(o.status.code(), Some(0), "{args:?}");
        let out = String::from_utf8_lossy(&o.stdout);
        assert!(
            out.contains("Usage") || out.contains("Usages"),
            "{args:?} : {out}"
        );
        assert!(!cfg.exists(), "{args:?}");
        assert!(
            std::net::TcpStream::connect(("127.0.0.1", port)).is_err(),
            "{args:?}"
        );
    }
}

#[test]
fn req082_ac3_passwd_help_ne_change_pas_le_mot_de_passe() {
    let (_d, cfg) = prete("aide-passwd");
    let f = cfg.join("yaide/mot-de-passe");
    let avant = std::fs::read(&f).unwrap();
    let o = avec_entree(&["passwd", "-h"], &cfg, "autre\n");
    assert_eq!(o.status.code(), Some(0));
    assert!(String::from_utf8_lossy(&o.stdout).starts_with("Usage : yaide passwd"));
    assert_eq!(std::fs::read(&f).unwrap(), avant);
}

/// Lance sans `--port` ; rend le serveur et le port annoncé sur la sortie standard, une fois qu'il répond.
fn lancer_sans_port(cfg: &Path, dossier: &Path, args: &[&str]) -> (Serveur, u16) {
    let sortie = cfg.join("sortie.txt");
    let child = Command::new(EXE)
        .arg(dossier)
        .args(args)
        .env("XDG_CONFIG_HOME", cfg)
        .stdout(std::fs::File::create(&sortie).unwrap())
        .spawn()
        .unwrap();
    let mut s = Serveur { child, port: 0 };
    for _ in 0..1000 {
        let texte = std::fs::read_to_string(&sortie).unwrap_or_default();
        if let Some(p) = texte
            .split("Yaide écoute sur le port ")
            .nth(1)
            .and_then(|r| r.split(',').next())
            .and_then(|n| n.parse::<u16>().ok())
        {
            if curl(&[&format!("https://127.0.0.1:{p}/")]).is_some() {
                s.port = p;
                return (s, p);
            }
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("le serveur ne répond pas");
}

fn ports_json(cfg: &Path) -> serde_json::Value {
    let t = std::fs::read_to_string(cfg.join("yaide/ports.json")).unwrap();
    serde_json::from_str(&t).unwrap()
}

fn cle(dossier: &Path) -> String {
    dossier
        .canonicalize()
        .unwrap()
        .to_str()
        .unwrap()
        .to_string()
}

#[test]
fn req002_ac8_relance_sans_port_reprend_le_port_et_autre_dossier_non() {
    let (d, cfg) = prete("pref1");
    let p = port_libre();
    drop(lancer_sur(&cfg, &d, p));
    let (_s, pris) = lancer_sans_port(&cfg, &d, &[]);
    assert_eq!(pris, p);
    let d2 = dossier("pref1b");
    let q = port_libre();
    drop(lancer_sur(&cfg, &d2, q));
    let ports = ports_json(&cfg);
    assert_eq!(ports[cle(&d)], p);
    assert_eq!(ports[cle(&d2)], q);
}

#[test]
fn req002_ac9_prefere_occupe_prend_le_suivant_puis_port_explicite_remplace() {
    let (d, cfg) = prete("pref2");
    let p = port_libre();
    drop(lancer_sur(&cfg, &d, p));
    let _occupe = std::net::TcpListener::bind(("0.0.0.0", p)).unwrap();
    let (s, q) = lancer_sans_port(&cfg, &d, &[]);
    assert!(q > p && q <= p + 10, "{q}");
    assert!(std::fs::read_to_string(cfg.join("sortie.txt"))
        .unwrap()
        .contains(&format!(
            "Le port {p} est occupé : Yaide utilise le port {q}."
        )));
    assert_eq!(ports_json(&cfg)[cle(&d)], q);
    drop(s);
    let (s, q2) = lancer_sans_port(&cfg, &d, &[]);
    assert_eq!(q2, q);
    drop(s);
    let r = port_libre();
    let _s = lancer_sur(&cfg, &d, r);
    assert_eq!(ports_json(&cfg)[cle(&d)], r);
}

#[test]
fn req002_ac10_ports_illisible_demarre_et_port_zero_ne_change_rien() {
    let (d, cfg) = prete("pref3");
    std::fs::write(cfg.join("yaide/ports.json"), "pas du json").unwrap();
    let p = port_libre();
    drop(lancer_sur(&cfg, &d, p));
    assert_eq!(ports_json(&cfg)[cle(&d)], p);
    let avant = std::fs::read(cfg.join("yaide/ports.json")).unwrap();
    let (_s, zero) = lancer_sans_port(&cfg, &d, &["--port", "0"]);
    assert_ne!(zero, 0);
    assert_eq!(std::fs::read(cfg.join("yaide/ports.json")).unwrap(), avant);
}

#[test]
fn req002_ac10_ecriture_impossible_demarre_quand_meme() {
    // `ecrire_atomique` remet 700 sur le dossier : l'échec d'écriture vient d'un
    // `ports.json` qui est un dossier non vide, que le renommage ne peut pas remplacer.
    let (d, cfg) = prete("pref4");
    let ports = cfg.join("yaide/ports.json");
    std::fs::create_dir_all(&ports).unwrap();
    std::fs::write(ports.join("x"), "x").unwrap();
    let s = lancer_sur(&cfg, &d, port_libre());
    assert!(curl(&[&format!("https://127.0.0.1:{}/", s.port)]).is_some());
    assert!(ports.is_dir() && ports.join("x").exists());
}
