//! Git côté serveur : on lance la commande `git`, comme dans le shell de l'utilisateur.
use crate::depot;
use std::io::Read;
use std::os::unix::process::CommandExt;
use std::path::{Component, Path};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MAX_DIFF: usize = 5 * 1024 * 1024;
const DELAI_COURT: Duration = Duration::from_secs(60);
const DELAI_RESEAU: Duration = Duration::from_secs(120);

#[derive(Debug)]
pub enum Erreur {
    PasDepot,
    AucunIndexe,
    MessageVide,
    Invalide(String),
    /// Message de git, tel quel.
    Git(String),
}

pub struct Changement {
    pub chemin: String,
    pub statut: &'static str,
    pub indexe: bool,
    /// Lettre courte : A, M, D, R, U ou C.
    pub lettre: &'static str,
}

pub struct Etat {
    pub branche: String,
    /// HEAD ne suit aucune branche : `branche` est alors un identifiant de commit.
    pub detachee: bool,
    pub branches: Vec<String>,
    pub changements: Vec<Changement>,
}

pub struct Diff {
    pub binaire: bool,
    pub trop_gros: bool,
    pub texte: String,
}

struct Sortie {
    ok: bool,
    code: Option<i32>,
    stdout: Vec<u8>,
    stderr: String,
}

impl Sortie {
    /// Ce que git a dit, stdout puis stderr, sans retouche.
    fn message(&self) -> String {
        let out = String::from_utf8_lossy(&self.stdout);
        [out.trim(), self.stderr.trim()]
            .iter()
            .filter(|s| !s.is_empty())
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    }
}

type Tampon = Arc<Mutex<Vec<u8>>>;

/// Lit le flux dans `tampon` jusqu'à `max` octets (un de plus si la sortie est plus grosse).
fn lire_borne(mut flux: impl Read, max: usize, tampon: Tampon) {
    let mut bloc = [0u8; 8192];
    loop {
        match flux.read(&mut bloc) {
            Ok(0) | Err(_) => return,
            Ok(n) => {
                let mut t = tampon.lock().unwrap();
                let reste = max + 1 - t.len().min(max + 1);
                t.extend_from_slice(&bloc[..n.min(reste)]);
                if t.len() > max {
                    return;
                }
            }
        }
    }
}

/// Attend un fil un court instant : un processus qui garde le tube ouvert
/// (hook qui lance un programme en arrière-plan) ne doit pas bloquer la réponse.
fn attendre_fil(fil: &std::thread::JoinHandle<()>) {
    let fin = Instant::now() + Duration::from_secs(1);
    while !fil.is_finished() && Instant::now() < fin {
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn lancer(
    dossier: &Path,
    args: &[&str],
    lecture: bool,
    max: usize,
    delai: Option<Duration>,
) -> Result<Sortie, Erreur> {
    let mut cmd = Command::new("git");
    cmd.current_dir(dossier).args(depot::SANS_FSMONITOR);
    if lecture {
        cmd.arg("--no-optional-locks");
    }
    cmd.args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .env("GIT_EDITOR", "true")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0);
    if std::env::var_os("GIT_SSH_COMMAND").is_none() && !ssh_configure(dossier) {
        cmd.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
    }
    let mut enfant = cmd
        .spawn()
        .map_err(|e| Erreur::Git(format!("Impossible de lancer git : {e}")))?;
    let pid = enfant.id() as i32;
    let tampon_out = Tampon::default();
    let tampon_err = Tampon::default();
    let out = enfant.stdout.take().unwrap();
    let err = enfant.stderr.take().unwrap();
    let t = tampon_out.clone();
    let fil_out = std::thread::spawn(move || lire_borne(out, max, t));
    let t = tampon_err.clone();
    let fil_err = std::thread::spawn(move || lire_borne(err, 1 << 20, t));
    let fin = delai.map(|d| Instant::now() + d);
    let mut delai_depasse = false;
    let statut = loop {
        match enfant.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) if fin.is_some_and(|f| Instant::now() >= f) => {
                delai_depasse = true;
                break None;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(10)),
            Err(_) => break None,
        }
        // Sortie plus grosse que la borne : on n'a plus besoin de git.
        if fil_out.is_finished() && tampon_out.lock().unwrap().len() > max {
            break None;
        }
    };
    // Tue git et ses sous-processus (ssh) s'il tourne encore.
    let statut = statut.or_else(|| {
        unsafe { libc::kill(-pid, libc::SIGKILL) };
        enfant.wait().ok()
    });
    attendre_fil(&fil_out);
    attendre_fil(&fil_err);
    let mut stdout = std::mem::take(&mut *tampon_out.lock().unwrap());
    let stderr = String::from_utf8_lossy(&tampon_err.lock().unwrap()).into_owned();
    let trop = stdout.len() > max;
    stdout.truncate(max);
    if delai_depasse {
        return Err(Erreur::Git(format!(
            "git n'a pas fini en {} s ; la commande a été arrêtée.",
            delai.map_or(0, |d| d.as_secs())
        )));
    }
    Ok(Sortie {
        ok: statut.is_some_and(|s| s.success()) || trop,
        code: statut.and_then(|s| s.code()),
        stdout,
        stderr,
    })
}

/// L'utilisateur a-t-il réglé `core.sshCommand` ? Alors on n'y touche pas.
fn ssh_configure(dossier: &Path) -> bool {
    Command::new("git")
        .current_dir(dossier)
        .args(["config", "--get", "core.sshCommand"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

fn court(d: &Path, args: &[&str], lecture: bool) -> Result<Sortie, Erreur> {
    lancer(d, args, lecture, 64 << 20, Some(DELAI_COURT))
}

/// Action qui modifie le dépôt : pas de limite de temps (un hook peut être long).
fn reussi(d: &Path, args: &[&str]) -> Result<Sortie, Erreur> {
    let s = lancer(d, args, false, 64 << 20, None)?;
    if s.ok {
        Ok(s)
    } else {
        Err(Erreur::Git(s.message()))
    }
}

fn verifier_depot(d: &Path) -> Result<(), Erreur> {
    if depot::est_un_depot(d) {
        Ok(())
    } else {
        Err(Erreur::PasDepot)
    }
}

fn verifier_chemin(chemin: &str) -> Result<(), Erreur> {
    let p = Path::new(chemin);
    let ok = !chemin.is_empty()
        && !chemin.contains('\0')
        && p.components().all(|c| matches!(c, Component::Normal(_)));
    if ok {
        Ok(())
    } else {
        Err(Erreur::Invalide("Ce chemin n'est pas valide.".into()))
    }
}

/// Nom de la branche courante et vrai si HEAD est détachée.
fn branche_courante(d: &Path) -> (String, bool) {
    if let Ok(s) = court(d, &["symbolic-ref", "--short", "-q", "HEAD"], true) {
        if s.ok {
            return (String::from_utf8_lossy(&s.stdout).trim().to_string(), false);
        }
    }
    match court(d, &["rev-parse", "--short", "HEAD"], true) {
        Ok(s) if s.ok => (String::from_utf8_lossy(&s.stdout).trim().to_string(), true),
        _ => (String::new(), false),
    }
}

fn liste_branches(d: &Path) -> Vec<String> {
    match court(
        d,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
        true,
    ) {
        Ok(s) if s.ok => String::from_utf8_lossy(&s.stdout)
            .lines()
            .map(str::to_string)
            .collect(),
        _ => Vec::new(),
    }
}

fn statut_de(x: u8, y: u8) -> (&'static str, bool, &'static str) {
    if x == b'U' || y == b'U' || (x == b'A' && y == b'A') || (x == b'D' && y == b'D') {
        ("conflit", false, "C")
    } else if x == b'?' {
        ("nouveau", false, "U")
    } else if x != b' ' {
        let lettre = match x {
            b'A' => "A",
            b'D' => "D",
            b'R' | b'C' => "R",
            _ => "M",
        };
        (
            if lettre == "R" { "renommé" } else { "indexé" },
            true,
            lettre,
        )
    } else {
        match y {
            b'D' => ("supprimé", false, "D"),
            b'R' | b'C' => ("renommé", false, "R"),
            _ => ("modifié", false, "M"),
        }
    }
}

pub fn etat(d: &Path) -> Result<Etat, Erreur> {
    verifier_depot(d)?;
    let s = court(
        d,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=all",
            "--",
            ".",
        ],
        true,
    )?;
    // Les chemins de `status` partent de la racine du dépôt ; ceux de Yaide, du projet.
    let prefixe = court(d, &["rev-parse", "--show-prefix"], true)?;
    let prefixe = String::from_utf8_lossy(&prefixe.stdout).trim().to_string();
    if !s.ok {
        return Err(Erreur::Git(s.message()));
    }
    let mut champs = s.stdout.split(|&o| o == 0).filter(|c| !c.is_empty());
    let mut changements = Vec::new();
    while let Some(c) = champs.next() {
        if c.len() < 4 {
            continue;
        }
        let (x, y) = (c[0], c[1]);
        if x == b'R' || x == b'C' || y == b'R' || y == b'C' {
            champs.next(); // ancien nom
        }
        let (statut, indexe, lettre) = statut_de(x, y);
        let chemin = String::from_utf8_lossy(&c[3..]).into_owned();
        let Some(chemin) = chemin.strip_prefix(&prefixe) else {
            continue;
        };
        changements.push(Changement {
            chemin: chemin.to_string(),
            statut,
            indexe,
            lettre,
        });
    }
    let (branche, detachee) = branche_courante(d);
    let mut branches = liste_branches(d);
    if !detachee && !branche.is_empty() && !branches.contains(&branche) {
        branches.push(branche.clone());
    }
    Ok(Etat {
        branche,
        detachee,
        branches,
        changements,
    })
}

pub fn diff(d: &Path, chemin: &str) -> Result<Diff, Erreur> {
    verifier_depot(d)?;
    verifier_chemin(chemin)?;
    let suivi = court(d, &["ls-files", "--error-unmatch", "--", chemin], true)?.ok;
    let indexe = !court(d, &["diff", "--cached", "--quiet", "--", chemin], true)?.ok;
    let a_head = court(d, &["rev-parse", "--verify", "-q", "HEAD"], true)?.ok;
    let sur_disque = d.join(chemin).symlink_metadata().is_ok();
    let no_index = !suivi && sur_disque;
    let args: Vec<&str> = if no_index {
        vec!["diff", "--no-index", "--", "/dev/null", chemin]
    } else if a_head {
        vec!["diff", "HEAD", "--", chemin]
    } else if indexe {
        vec!["diff", "--cached", "--", chemin]
    } else {
        vec!["diff", "--", chemin]
    };
    let s = lancer(d, &args, true, MAX_DIFF, Some(DELAI_COURT))?;
    // `--no-index` sort avec 1 quand il y a une différence.
    if !s.ok && !(no_index && s.code == Some(1)) {
        return Err(Erreur::Git(s.message()));
    }
    let texte = String::from_utf8_lossy(&s.stdout).into_owned();
    let trop_gros = s.stdout.len() >= MAX_DIFF;
    let binaire = !trop_gros
        && texte
            .lines()
            .any(|l| l.starts_with("Binary files ") && l.ends_with(" differ"));
    Ok(Diff {
        binaire,
        trop_gros,
        texte: if binaire || trop_gros {
            String::new()
        } else {
            texte
        },
    })
}

pub struct Commit {
    pub hash: String,
    pub parents: Vec<String>,
    pub branches: Vec<String>,
    pub tags: Vec<String>,
    pub auteur: String,
    pub date: String,
    pub message: String,
}

pub struct Historique {
    pub commits: Vec<Commit>,
    /// Commit de HEAD (vide sans commit).
    pub head: String,
    /// Il y avait plus de `MAX_COMMITS` commits.
    pub limite: bool,
}

pub const MAX_COMMITS: usize = 500;

/// Les commits des branches locales et des tags (DEC-169), du plus récent au plus ancien.
pub fn historique(d: &Path) -> Result<Historique, Erreur> {
    verifier_depot(d)?;
    let head = court(d, &["rev-parse", "--verify", "-q", "HEAD"], true)?;
    let head = if head.ok {
        String::from_utf8_lossy(&head.stdout).trim().to_string()
    } else {
        String::new()
    };
    let refs = court(
        d,
        &["for-each-ref", "--count=1", "refs/heads", "refs/tags"],
        true,
    )?;
    if refs.stdout.is_empty() {
        return Ok(Historique {
            commits: Vec::new(),
            head,
            limite: false,
        });
    }
    let limite = format!("-n{}", MAX_COMMITS + 1);
    let s = court(
        d,
        &[
            "log",
            "--branches",
            "--tags",
            "--topo-order",
            "--decorate-refs=refs/heads/",
            "--decorate-refs=refs/tags/",
            &limite,
            "--format=%H%x1f%P%x1f%D%x1f%an%x1f%aI%x1f%B%x1e",
        ],
        true,
    )?;
    if !s.ok {
        return Err(Erreur::Git(s.message()));
    }
    let texte = String::from_utf8_lossy(&s.stdout);
    let mut commits: Vec<Commit> = texte
        .split('\x1e')
        .filter_map(|bloc| {
            let c: Vec<&str> = bloc.trim_start_matches('\n').splitn(6, '\x1f').collect();
            if c.len() < 6 {
                return None;
            }
            let (mut branches, mut tags) = (Vec::new(), Vec::new());
            for ref_ in c[2].split(", ").filter(|r| !r.is_empty()) {
                if let Some(t) = ref_.strip_prefix("tag: ") {
                    tags.push(t.to_string());
                } else if ref_ != "HEAD" {
                    branches.push(ref_.strip_prefix("HEAD -> ").unwrap_or(ref_).to_string());
                }
            }
            Some(Commit {
                hash: c[0].to_string(),
                parents: c[1].split_whitespace().map(str::to_string).collect(),
                branches,
                tags,
                auteur: c[3].to_string(),
                date: c[4].to_string(),
                message: c[5].trim_end().to_string(),
            })
        })
        .collect();
    let limite = commits.len() > MAX_COMMITS;
    commits.truncate(MAX_COMMITS);
    Ok(Historique {
        commits,
        head,
        limite,
    })
}

/// Hash hexadécimal de 4 à 40 caractères d'un commit qui existe ; sinon `Invalide`.
fn verifier_commit(d: &Path, commit: &str) -> Result<(), Erreur> {
    let ok = (4..=40).contains(&commit.len()) && commit.bytes().all(|b| b.is_ascii_hexdigit());
    if !ok
        || !court(
            d,
            &["cat-file", "-e", &format!("{commit}^{{commit}}")],
            true,
        )?
        .ok
    {
        return Err(Erreur::Invalide("Ce commit n'existe pas.".into()));
    }
    Ok(())
}

/// Fichiers qui diffèrent entre le disque et `commit`, avec la lettre de statut vue
/// depuis le disque (D : absent du disque, U : non suivi). Chemins depuis `d`.
pub fn fichiers_differents(d: &Path, commit: &str) -> Result<Vec<(String, &'static str)>, Erreur> {
    verifier_depot(d)?;
    verifier_commit(d, commit)?;
    let s = court(
        d,
        &[
            "diff",
            "--name-status",
            "-z",
            "--no-renames",
            "--relative",
            commit,
            "--",
            ".",
        ],
        true,
    )?;
    if !s.ok {
        return Err(Erreur::Git(s.message()));
    }
    let mut fichiers = Vec::new();
    let mut champs = s.stdout.split(|&o| o == 0).filter(|c| !c.is_empty());
    while let (Some(lettre), Some(chemin)) = (champs.next(), champs.next()) {
        let lettre = match lettre[0] {
            b'A' => "A",
            b'D' => "D",
            _ => "M",
        };
        fichiers.push((String::from_utf8_lossy(chemin).into_owned(), lettre));
    }
    let autres = court(
        d,
        &[
            "ls-files",
            "--others",
            "--exclude-standard",
            "-z",
            "--",
            ".",
        ],
        true,
    )?;
    for chemin in autres.stdout.split(|&o| o == 0).filter(|c| !c.is_empty()) {
        let chemin = String::from_utf8_lossy(chemin).into_owned();
        // Non suivi mais présent dans le commit : `diff` le dit absent (D) ; le disque
        // le montre, identique (rien à lister) ou modifié (M).
        let Some(i) = fichiers.iter().position(|(c, l)| *c == chemin && *l == "D") else {
            fichiers.push((chemin, "U"));
            continue;
        };
        let dans_commit = court(d, &["rev-parse", &format!("{commit}:./{chemin}")], true)?;
        let sur_disque = court(d, &["hash-object", "--", &chemin], true)?;
        if dans_commit.ok && sur_disque.ok && dans_commit.stdout == sur_disque.stdout {
            fichiers.remove(i);
        } else {
            fichiers[i].1 = "M";
        }
    }
    fichiers.sort();
    Ok(fichiers)
}

pub struct Contenu {
    /// Texte du disque, `None` si le fichier n'y est pas.
    pub disque: Option<String>,
    /// Texte du commit, `None` si le fichier n'y est pas.
    pub commit: Option<String>,
    pub binaire: bool,
    pub trop_gros: bool,
}

/// Texte de `chemin` sur le disque et dans `commit`.
pub fn contenu_commit(d: &Path, commit: &str, chemin: &str) -> Result<Contenu, Erreur> {
    verifier_depot(d)?;
    verifier_commit(d, commit)?;
    verifier_chemin(chemin)?;
    let vide = |binaire, trop_gros| Contenu {
        disque: None,
        commit: None,
        binaire,
        trop_gros,
    };
    // Un lien n'est jamais suivi : son texte est sa cible, comme dans git.
    let disque = match std::fs::symlink_metadata(d.join(chemin)) {
        Ok(m) if m.len() > MAX_DIFF as u64 => return Ok(vide(false, true)),
        Ok(m) if m.is_symlink() => Some(
            std::fs::read_link(d.join(chemin))
                .map_err(|e| Erreur::Git(e.to_string()))?
                .into_os_string()
                .into_encoded_bytes(),
        ),
        Ok(m) if m.is_file() => {
            Some(std::fs::read(d.join(chemin)).map_err(|e| Erreur::Git(e.to_string()))?)
        }
        _ => None,
    };
    let objet = format!("{commit}:./{chemin}");
    let present = court(d, &["cat-file", "-e", &objet], true)?.ok;
    let dans_commit = if present {
        let s = lancer(
            d,
            &["cat-file", "blob", &objet],
            true,
            MAX_DIFF,
            Some(DELAI_COURT),
        )?;
        if !s.ok {
            return Err(Erreur::Git(s.message()));
        }
        if s.stdout.len() > MAX_DIFF {
            return Ok(vide(false, true));
        }
        Some(s.stdout)
    } else {
        None
    };
    let binaire = [&disque, &dans_commit]
        .iter()
        .any(|o| o.as_ref().is_some_and(|b| b.contains(&0)));
    let texte = |o: Option<Vec<u8>>| o.map(|b| String::from_utf8_lossy(&b).into_owned());
    if binaire {
        return Ok(vide(true, false));
    }
    Ok(Contenu {
        disque: texte(disque),
        commit: texte(dans_commit),
        binaire: false,
        trop_gros: false,
    })
}

pub fn indexer(d: &Path, chemin: &str) -> Result<(), Erreur> {
    verifier_depot(d)?;
    verifier_chemin(chemin)?;
    reussi(d, &["add", "--", chemin]).map(|_| ())
}

pub fn commit(d: &Path, message: &str) -> Result<(), Erreur> {
    verifier_depot(d)?;
    if court(d, &["diff", "--cached", "--quiet"], true)?.ok {
        return Err(Erreur::AucunIndexe);
    }
    if message.trim().is_empty() {
        return Err(Erreur::MessageVide);
    }
    reussi(d, &["commit", "-m", message]).map(|_| ())
}

pub fn changer_branche(d: &Path, nom: &str) -> Result<(), Erreur> {
    verifier_depot(d)?;
    if !liste_branches(d).iter().any(|b| b == nom) {
        return Err(Erreur::Invalide("Cette branche n'existe pas.".into()));
    }
    reussi(d, &["switch", nom]).map(|_| ())
}

/// Supprime une branche déjà fusionnée (`-d`, jamais `-D`) ; pas la branche courante.
pub fn supprimer_branche(d: &Path, nom: &str) -> Result<(), Erreur> {
    verifier_depot(d)?;
    if !liste_branches(d).iter().any(|b| b == nom) {
        return Err(Erreur::Invalide("Cette branche n'existe pas.".into()));
    }
    let (courante, detachee) = branche_courante(d);
    if !detachee && courante == nom {
        return Err(Erreur::Invalide(
            "Git ne supprime pas la branche courante.".into(),
        ));
    }
    reussi(d, &["branch", "-d", nom]).map(|_| ())
}

/// Supprime le worktree de racine `racine`, sans `--force`.
pub fn supprimer_worktree(projet: &Path, racine: &Path) -> Result<(), Erreur> {
    let Some(racine) = racine.to_str() else {
        return Err(Erreur::Invalide("Ce chemin n'est pas valide.".into()));
    };
    reussi(projet, &["worktree", "remove", racine]).map(|_| ())
}

/// `pull` ou `push` : 120 s au plus, rien n'est demandé à l'écran.
pub fn synchroniser(d: &Path, commande: &str) -> Result<String, Erreur> {
    verifier_depot(d)?;
    let s = lancer(d, &[commande], false, 64 << 20, Some(DELAI_RESEAU))?;
    if s.ok {
        Ok(s.message())
    } else {
        Err(Erreur::Git(s.message()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lancer_arrete_la_commande_au_bout_du_delai() {
        let d = std::env::temp_dir();
        let debut = Instant::now();
        let r = lancer(
            &d,
            &["-c", "alias.lent=!sleep 30", "lent"],
            true,
            1024,
            Some(Duration::from_millis(200)),
        );
        assert!(matches!(r, Err(Erreur::Git(_))));
        assert!(debut.elapsed() < Duration::from_secs(5));
    }
}
