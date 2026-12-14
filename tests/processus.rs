use crate::shells::{http, http_origine, lancer, lire_jusque, ouvrir, taper, vivant, ws, Serveur};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

/// Processus lancé hors de Yaide, tué à la fin du test.
struct Etranger(Child);

impl Drop for Etranger {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn etranger() -> Etranger {
    Etranger(
        Command::new("sleep")
            .arg("301")
            .stdin(Stdio::null())
            .spawn()
            .unwrap(),
    )
}

/// Tue (SIGKILL) les PID lancés par un shell du test.
struct Nettoyage(Vec<u32>);

impl Drop for Nettoyage {
    fn drop(&mut self) {
        for p in &self.0 {
            unsafe { libc::kill(*p as libc::pid_t, libc::SIGKILL) };
        }
    }
}

fn lire_liste(s: &Serveur) -> Vec<serde_json::Value> {
    let (code, corps) = http(s.port, "GET", "/api/processus", &s.cookie, "");
    assert_eq!(code, 200, "{corps}");
    let v: serde_json::Value = serde_json::from_str(&corps).unwrap();
    v["processus"].as_array().unwrap().clone()
}

fn trouver(liste: &[serde_json::Value], pid: u32) -> Option<&serde_json::Value> {
    liste.iter().find(|p| p["pid"] == pid)
}

/// Valeur de `nom=<nombre>` dans la sortie d'un shell.
fn nombre(sortie: &str, nom: &str) -> u32 {
    let motif = format!("{nom}=");
    sortie
        .rsplit(&motif)
        .next()
        .unwrap()
        .chars()
        .take_while(char::is_ascii_digit)
        .collect::<String>()
        .parse()
        .unwrap_or_else(|_| panic!("{nom} absent de {sortie}"))
}

#[test]
fn req286_ac1_ac3_liste_puis_arret_du_sleep() {
    let s = lancer("liste", Some("/bin/bash"));
    let hors = etranger();
    let mut w = ws(&s, ouvrir(&s));
    taper(&mut w, "sleep 300 & echo SH=$$ SL=$! E$((1+1))\n");
    let sortie = lire_jusque(&mut w, "E2", 10);
    let (sh, sl) = (nombre(&sortie, "SH"), nombre(&sortie, "SL"));
    let _nettoyage = Nettoyage(vec![sl]);

    let liste = lire_liste(&s);
    for (pid, attendu) in [(sh, "bash"), (sl, "sleep 300")] {
        let p = trouver(&liste, pid).unwrap_or_else(|| panic!("{pid} absent de {liste:?}"));
        assert!(p["commande"].as_str().unwrap().contains(attendu), "{p}");
        assert!(p["memoire_octets"].as_u64().unwrap() > 0, "{p}");
        assert!(p["cpu"].is_f64() || p["cpu"].is_u64(), "{p}");
    }
    assert!(trouver(&liste, s.child.id()).is_none(), "Yaide listé");
    assert!(
        trouver(&liste, hors.0.id()).is_none(),
        "processus étranger listé"
    );
    let pids: Vec<u64> = liste.iter().map(|p| p["pid"].as_u64().unwrap()).collect();
    assert!(pids.windows(2).all(|d| d[0] < d[1]), "pas trié : {pids:?}");

    let (code, corps) = http(
        s.port,
        "POST",
        &format!("/api/processus/{sl}/arreter"),
        &s.cookie,
        "",
    );
    assert_eq!(code, 204, "{corps}");
    let fin = Instant::now() + Duration::from_secs(10);
    loop {
        let liste = lire_liste(&s);
        if trouver(&liste, sl).is_none() {
            assert!(trouver(&liste, sh).is_some(), "le shell a disparu");
            break;
        }
        assert!(Instant::now() < fin, "sleep toujours listé");
        std::thread::sleep(Duration::from_millis(100));
    }
    taper(&mut w, "echo VIVANT$((1+1))\n");
    lire_jusque(&mut w, "VIVANT2", 10);
}

#[test]
fn req286_ac2_cpu_boucle_active_et_processus_endormi() {
    let s = lancer("cpu", Some("/bin/bash"));
    let mut w = ws(&s, ouvrir(&s));
    taper(
        &mut w,
        "sh -c 'while :; do :; done' & echo BO=$! ; sleep 300 & echo SL=$! E$((1+1))\n",
    );
    let sortie = lire_jusque(&mut w, "E2", 10);
    let (bo, sl) = (nombre(&sortie, "BO"), nombre(&sortie, "SL"));
    let _nettoyage = Nettoyage(vec![bo, sl]);

    let premiere = lire_liste(&s);
    assert_eq!(
        trouver(&premiere, bo).unwrap()["cpu"].as_f64().unwrap(),
        0.0
    );
    std::thread::sleep(Duration::from_millis(1500));
    let seconde = lire_liste(&s);
    let boucle = trouver(&seconde, bo).unwrap()["cpu"].as_f64().unwrap();
    let dort = trouver(&seconde, sl).unwrap()["cpu"].as_f64().unwrap();
    assert!(boucle > 0.5, "boucle active : {boucle}");
    assert!(dort < 0.05, "processus endormi : {dort}");
}

#[test]
fn req286_ac4_arret_refuse_hors_descendants_inconnu_et_acces() {
    let s = lancer("refus", Some("/bin/bash"));
    let hors = etranger();
    let arreter = |pid: u32| {
        http(
            s.port,
            "POST",
            &format!("/api/processus/{pid}/arreter"),
            &s.cookie,
            "",
        )
        .0
    };
    assert_eq!(arreter(s.child.id()), 403);
    assert_eq!(arreter(hors.0.id()), 403);
    assert_eq!(arreter(4_000_000_000), 404);
    assert!(vivant(s.child.id()), "Yaide arrêté");
    assert!(
        vivant(hors.0.id()),
        "le processus étranger a reçu un signal"
    );

    let o = format!("https://127.0.0.1:{}", s.port);
    // Un PID inexistant rendrait 404 : seul le contrôle d'Origin peut donner 403.
    let arret = "/api/processus/4000000000/arreter";
    assert_eq!(
        http_origine(s.port, "GET", "/api/processus", "", &o, "").0,
        401
    );
    assert_eq!(http_origine(s.port, "POST", arret, "", &o, "").0, 401);
    assert_eq!(
        http_origine(s.port, "POST", arret, &s.cookie, "https://exemple.org", "").0,
        403
    );
}

#[test]
fn req286_ac5_consommation_de_yaide() {
    let s = lancer("conso", Some("/bin/bash"));
    let (code, corps) = http(s.port, "GET", "/api/processus", &s.cookie, "");
    assert_eq!(code, 200, "{corps}");
    let v: serde_json::Value = serde_json::from_str(&corps).unwrap();
    let pid = s.child.id();
    assert!(trouver(v["processus"].as_array().unwrap(), pid).is_none());
    let y = &v["yaide"];
    assert!(y["cpu"].as_f64().unwrap() >= 0.0, "{y}");
    let statm = std::fs::read_to_string(format!("/proc/{pid}/statm")).unwrap();
    let pages: f64 = statm.split_whitespace().nth(1).unwrap().parse().unwrap();
    let page = unsafe { libc::sysconf(libc::_SC_PAGESIZE) } as f64;
    let attendu = pages * page;
    let memoire = y["memoire_octets"].as_f64().unwrap();
    assert!(
        (memoire - attendu).abs() <= attendu * 0.1,
        "{memoire} / {attendu}"
    );
    let total: f64 = std::fs::read_to_string("/proc/meminfo")
        .unwrap()
        .lines()
        .find_map(|l| l.strip_prefix("MemTotal:"))
        .unwrap()
        .split_whitespace()
        .next()
        .unwrap()
        .parse::<f64>()
        .unwrap()
        * 1024.0;
    let part = y["part_memoire"].as_f64().unwrap();
    let attendue = memoire / total;
    assert!(
        (part - attendue).abs() <= attendue * 0.1,
        "{part} / {attendue}"
    );
}
