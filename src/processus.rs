//! Processus descendants de Yaide, lus dans `/proc` (Linux seulement) ; arrêt par SIGTERM (REQ-286).
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::Instant;

/// Temps CPU (ticks) et instant de la dernière lecture de chaque PID.
pub type Mesures = Mutex<HashMap<u32, (u64, Instant)>>;

#[derive(Serialize, Debug)]
pub struct Processus {
    pub pid: u32,
    pub commande: String,
    pub memoire_octets: u64,
    /// Part d'un cœur (1,0 = un cœur entier).
    pub cpu: f64,
}

#[derive(Debug, PartialEq)]
pub enum ErreurArret {
    Absent,
    Interdit,
    Systeme(String),
}

struct Stat {
    nom: String,
    ppid: u32,
    ticks: u64,
}

fn lire_stat(pid: u32) -> Option<Stat> {
    let texte = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    let debut = texte.find('(')?;
    let fin = texte.rfind(')')?;
    let champs: Vec<&str> = texte.get(fin + 1..)?.split_whitespace().collect();
    // Après le nom : état, PPID, …, utime (index 11), stime (index 12).
    Some(Stat {
        nom: texte.get(debut + 1..fin)?.to_string(),
        ppid: champs.get(1)?.parse().ok()?,
        ticks: champs.get(11)?.parse::<u64>().ok()? + champs.get(12)?.parse::<u64>().ok()?,
    })
}

fn commande(pid: u32, nom: &str) -> String {
    let brut = std::fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default();
    let texte = String::from_utf8_lossy(&brut);
    let texte = texte.trim_end_matches('\0').replace('\0', " ");
    if texte.trim().is_empty() {
        format!("[{nom}]")
    } else {
        texte
    }
}

fn memoire(pid: u32) -> u64 {
    let pages = std::fs::read_to_string(format!("/proc/{pid}/statm"))
        .ok()
        .and_then(|t| t.split_whitespace().nth(1)?.parse::<u64>().ok())
        .unwrap_or(0);
    // SAFETY: sysconf sans effet de bord.
    let page = unsafe { libc::sysconf(libc::_SC_PAGESIZE) }.max(1) as u64;
    pages * page
}

/// Tous les PID de `/proc` avec leur lecture de `stat`.
fn tous() -> HashMap<u32, Stat> {
    let mut table = HashMap::new();
    if let Ok(entrees) = std::fs::read_dir("/proc") {
        for e in entrees.flatten() {
            if let Some(pid) = e.file_name().to_str().and_then(|n| n.parse::<u32>().ok()) {
                if let Some(s) = lire_stat(pid) {
                    table.insert(pid, s);
                }
            }
        }
    }
    table
}

/// PID des descendants de Yaide (Yaide exclu).
fn descendants(table: &HashMap<u32, Stat>) -> HashSet<u32> {
    let moi = std::process::id();
    let mut trouves = HashSet::new();
    let mut avance = true;
    while avance {
        avance = false;
        for (&pid, s) in table {
            if pid != moi && !trouves.contains(&pid) && (s.ppid == moi || trouves.contains(&s.ppid))
            {
                trouves.insert(pid);
                avance = true;
            }
        }
    }
    trouves
}

/// Les descendants de Yaide, triés par PID croissant. Le CPU est mesuré depuis la lecture
/// précédente du même PID (0 à la première).
pub fn lister(mesures: &Mesures) -> Vec<Processus> {
    let table = tous();
    let mut pids: Vec<u32> = descendants(&table).into_iter().collect();
    pids.sort_unstable();
    // SAFETY: sysconf sans effet de bord.
    let hz = unsafe { libc::sysconf(libc::_SC_CLK_TCK) }.max(1) as f64;
    let now = Instant::now();
    let mut m = mesures.lock().unwrap_or_else(|e| e.into_inner());
    m.retain(|pid, _| pids.binary_search(pid).is_ok());
    pids.into_iter()
        .map(|pid| {
            let s = &table[&pid];
            let cpu = match m.insert(pid, (s.ticks, now)) {
                Some((avant, t)) => {
                    let secondes = now.duration_since(t).as_secs_f64();
                    if secondes > 0.0 {
                        s.ticks.saturating_sub(avant) as f64 / hz / secondes
                    } else {
                        0.0
                    }
                }
                None => 0.0,
            };
            Processus {
                pid,
                commande: commande(pid, &s.nom),
                memoire_octets: memoire(pid),
                cpu,
            }
        })
        .collect()
}

/// Envoie SIGTERM à `pid` s'il descend de Yaide.
pub fn arreter(pid: u32) -> Result<(), ErreurArret> {
    let table = tous();
    if !table.contains_key(&pid) {
        return Err(ErreurArret::Absent);
    }
    if !descendants(&table).contains(&pid) {
        return Err(ErreurArret::Interdit);
    }
    // SAFETY: `pid` est un descendant vérifié à l'instant.
    if unsafe { libc::kill(pid as libc::pid_t, libc::SIGTERM) } != 0 {
        let e = std::io::Error::last_os_error();
        return Err(if e.raw_os_error() == Some(libc::ESRCH) {
            ErreurArret::Absent
        } else {
            ErreurArret::Systeme(e.to_string())
        });
    }
    Ok(())
}
