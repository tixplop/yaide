//! Processus descendants de Yaide, lus dans `/proc` (Linux seulement) ; arrêt par SIGTERM (REQ-286).
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::Instant;

/// Dernières lectures : temps CPU (ticks) et instant.
#[derive(Default)]
pub struct EtatMesures {
    /// Chaque descendant (purgé à chaque `lister`).
    descendants: HashMap<u32, (u64, Instant)>,
    /// Yaide lui-même, à part.
    yaide: Option<(u64, Instant)>,
}
pub type Mesures = Mutex<EtatMesures>;

/// Consommation du seul processus de Yaide.
#[derive(Serialize, Debug)]
pub struct Consommation {
    /// Part d'un cœur (1,0 = un cœur entier).
    pub cpu: f64,
    pub memoire_octets: u64,
    /// Mémoire / mémoire totale de la machine, entre 0 et 1.
    pub part_memoire: f64,
}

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
    /// Démarrage, en ticks depuis le démarrage de la machine.
    debut: u64,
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
        debut: champs.get(19)?.parse().ok()?,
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

/// CPU (part d'un cœur) depuis la lecture précédente ; `None` sans lecture précédente.
fn cpu_depuis(avant: Option<(u64, Instant)>, ticks: u64, now: Instant, hz: f64) -> Option<f64> {
    let (anciens, t) = avant?;
    let secondes = now.duration_since(t).as_secs_f64();
    Some(if secondes > 0.0 {
        ticks.saturating_sub(anciens) as f64 / hz / secondes
    } else {
        0.0
    })
}

/// Valeur de `cle` (en kB) de `/proc/meminfo`, en octets.
fn meminfo(cle: &str) -> Option<u64> {
    let texte = std::fs::read_to_string("/proc/meminfo").ok()?;
    let ligne = texte
        .lines()
        .find_map(|l| l.strip_prefix(cle)?.strip_prefix(':'))?;
    Some(ligne.split_whitespace().next()?.parse::<u64>().ok()? * 1024)
}

/// Consommation du processus de Yaide seul. CPU mesuré depuis la lecture précédente ; à la
/// première, temps CPU divisé par la durée de vie du processus.
pub fn consommation(mesures: &Mesures) -> Consommation {
    let moi = std::process::id();
    // SAFETY: sysconf sans effet de bord.
    let hz = unsafe { libc::sysconf(libc::_SC_CLK_TCK) }.max(1) as f64;
    let now = Instant::now();
    let stat = lire_stat(moi);
    let ticks = stat.as_ref().map_or(0, |s| s.ticks);
    let avant = mesures
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .yaide
        .replace((ticks, now));
    let cpu = cpu_depuis(avant, ticks, now, hz).unwrap_or_else(|| {
        let uptime = std::fs::read_to_string("/proc/uptime")
            .ok()
            .and_then(|t| t.split_whitespace().next()?.parse::<f64>().ok())
            .unwrap_or(0.0);
        let vie = uptime - stat.map_or(0, |s| s.debut) as f64 / hz;
        if vie > 0.0 {
            ticks as f64 / hz / vie
        } else {
            0.0
        }
    });
    let memoire_octets = memoire(moi);
    let part_memoire = match meminfo("MemTotal") {
        Some(total) if total > 0 => (memoire_octets as f64 / total as f64).min(1.0),
        _ => 0.0,
    };
    Consommation {
        cpu,
        memoire_octets,
        part_memoire,
    }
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
    let m = &mut m.descendants;
    m.retain(|pid, _| pids.binary_search(pid).is_ok());
    pids.into_iter()
        .map(|pid| {
            let s = &table[&pid];
            let cpu = cpu_depuis(m.insert(pid, (s.ticks, now)), s.ticks, now, hz).unwrap_or(0.0);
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    #[test]
    fn req286_ac6_consommation_du_processus_courant() {
        let mesures = Mesures::default();
        // De quoi avoir un temps CPU et une durée de vie non nuls.
        let debut = Instant::now();
        while debut.elapsed().as_millis() < 300 {
            std::hint::spin_loop();
        }
        // Première lecture : temps CPU / durée de vie, calculé directement.
        let texte = std::fs::read_to_string("/proc/self/stat").unwrap();
        let champs: Vec<&str> = texte[texte.rfind(')').unwrap() + 2..]
            .split_whitespace()
            .collect();
        let hz = unsafe { libc::sysconf(libc::_SC_CLK_TCK) } as f64;
        let ticks: f64 = champs[11].parse::<f64>().unwrap() + champs[12].parse::<f64>().unwrap();
        let debut: f64 = champs[19].parse::<f64>().unwrap() / hz;
        let uptime: f64 = std::fs::read_to_string("/proc/uptime")
            .unwrap()
            .split_whitespace()
            .next()
            .unwrap()
            .parse()
            .unwrap();
        let attendu = ticks / hz / (uptime - debut);
        let premiere = consommation(&mesures);
        assert!(
            (premiere.cpu - attendu).abs() <= attendu * 0.1 + 0.02,
            "{} contre {attendu}",
            premiere.cpu
        );
        assert!(premiere.memoire_octets > 0);
        assert!(premiere.part_memoire > 0.0 && premiere.part_memoire <= 1.0);

        // Sans fil actif : sous 20 %.
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let calme = consommation(&mesures);
        assert!(calme.cpu < 0.2, "{}", calme.cpu);

        // Avec un fil en boucle active : au-dessus de 50 %.
        let stop = Arc::new(AtomicBool::new(false));
        let fil = {
            let stop = stop.clone();
            std::thread::spawn(move || {
                while !stop.load(Ordering::Relaxed) {
                    std::hint::spin_loop();
                }
            })
        };
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let actif = consommation(&mesures);
        stop.store(true, Ordering::Relaxed);
        fil.join().unwrap();
        assert!(actif.cpu > 0.5, "{}", actif.cpu);
    }
}
