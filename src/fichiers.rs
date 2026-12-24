use crate::depot;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

static COMPTEUR: AtomicU64 = AtomicU64::new(0);

/// Fichier temporaire d'une écriture atomique de Yaide (`.<nom>.yaide-<pid>-<n>.tmp`), qui
/// n'existe que le temps de l'écriture avant son renommage.
pub fn est_temporaire(nom: &str) -> bool {
    nom.starts_with('.')
        && nom.ends_with(".tmp")
        && nom.rsplit_once(".yaide-").is_some_and(|(_, fin)| {
            fin.trim_end_matches(".tmp")
                .split('-')
                .all(|n| n.parse::<u64>().is_ok())
        })
}

/// Chemin d'un fichier temporaire d'écriture atomique de `nom`, dans `parent`.
fn temporaire(parent: &Path, nom: &str) -> PathBuf {
    parent.join(format!(
        ".{nom}.yaide-{}-{}.tmp",
        std::process::id(),
        COMPTEUR.fetch_add(1, Ordering::Relaxed)
    ))
}

/// 5 × 1024 × 1024 octets.
pub const TAILLE_MAX: u64 = 5 * 1024 * 1024;
/// Limite propre aux whiteboards (REQ-008) : 20 × 1024 × 1024 octets.
pub const TAILLE_MAX_WHITEBOARD: u64 = 20 * 1024 * 1024;

/// Un whiteboard (REQ-128) : `.jdiag`, sans tenir compte de la casse.
pub fn est_whiteboard(chemin: &str) -> bool {
    chemin.to_lowercase().ends_with(".jdiag")
}

pub enum Erreur {
    /// Le chemin sort du projet.
    Interdit,
    Introuvable,
    Existe,
    Binaire,
    NonUtf8,
    /// Porte la limite dépassée, en octets.
    TropGros(u64),
    /// Le disque a changé depuis la version de base ; porte la version du disque.
    Conflit(String),
    Droits,
    Invalide(&'static str),
    Autre(String),
}

impl From<std::io::Error> for Erreur {
    fn from(e: std::io::Error) -> Self {
        match e.kind() {
            ErrorKind::NotFound => Erreur::Introuvable,
            ErrorKind::PermissionDenied => Erreur::Droits,
            ErrorKind::AlreadyExists => Erreur::Existe,
            _ if e.raw_os_error() == Some(28) => Erreur::Autre("le disque est plein".into()),
            _ => Erreur::Autre(e.to_string()),
        }
    }
}

pub struct Entree {
    pub nom: String,
    pub dossier: bool,
    pub ignore: bool,
}

pub(crate) type Cache = Option<Vec<depot::Worktree>>;

/// Un chemin qui commence par `../` mène dans un worktree du dépôt : renvoie sa racine
/// et le reste du chemin. Les autres chemins restent dans `racine`.
pub(crate) fn aiguiller(
    racine: &Path,
    rel: &str,
    cache: &mut Cache,
) -> Result<(PathBuf, String), Erreur> {
    if rel != ".." && !rel.starts_with("../") {
        return Ok((racine.to_path_buf(), rel.to_string()));
    }
    let liste = cache.get_or_insert_with(|| depot::worktrees(racine));
    liste
        .iter()
        .filter(|w| {
            !w.chemin.is_empty()
                && (rel == w.chemin
                    || (rel.starts_with(&w.chemin) && rel[w.chemin.len()..].starts_with('/')))
        })
        .max_by_key(|w| w.chemin.len())
        .map(|w| {
            let reste = rel[w.chemin.len()..].trim_start_matches('/');
            (w.dossier.clone(), reste.to_string())
        })
        .ok_or(Erreur::Interdit)
}

/// Chemin réel de `rel` dans le projet ; refuse tout ce qui en sort
/// (`..`, chemin absolu, lien symbolique vers l'extérieur).
pub(crate) fn resoudre(racine: &Path, rel: &str) -> Result<PathBuf, Erreur> {
    if rel.contains('\0') {
        return Err(Erreur::Invalide("Chemin invalide."));
    }
    let p = Path::new(rel);
    if !p
        .components()
        .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
    {
        return Err(Erreur::Interdit);
    }
    let racine = racine.canonicalize()?;
    let mut base = racine.join(p);
    let mut reste = Vec::new();
    loop {
        if let Ok(reel) = base.canonicalize() {
            if !reel.starts_with(&racine) {
                return Err(Erreur::Interdit);
            }
            return Ok(reste.iter().rev().fold(reel, |r, n| r.join(n)));
        }
        let Some(nom) = base.file_name().map(|n| n.to_owned()) else {
            return Err(Erreur::Interdit);
        };
        reste.push(nom);
        base.pop();
    }
}

/// Vrai si `rel` (projet ou worktree) mène dans `.git`, liens suivis, sans tenir
/// compte de la casse (un disque Windows ne la distingue pas).
pub(crate) fn mene_dans_git(racine: &Path, rel: &str) -> Result<bool, Erreur> {
    let dans_git = |p: &Path| {
        p.components()
            .any(|c| c.as_os_str().eq_ignore_ascii_case(".git"))
    };
    // Avant `aiguiller` : la racine d'un worktree peut être sous `.git` (sous-module).
    if dans_git(Path::new(rel)) {
        return Ok(true);
    }
    let (racine, rel) = aiguiller(racine, rel, &mut None)?;
    let reel = resoudre(&racine, &rel)?;
    let racine = racine.canonicalize()?;
    Ok(dans_git(
        reel.strip_prefix(&racine).map_err(|_| Erreur::Interdit)?,
    ))
}

/// Comme `resoudre`, mais le dernier élément n'est pas suivi s'il est un lien :
/// on agit sur le lien lui-même (renommer, supprimer).
fn resoudre_lien(racine: &Path, rel: &str) -> Result<PathBuf, Erreur> {
    let p = Path::new(rel);
    match (p.parent(), p.file_name()) {
        (Some(parent), Some(nom)) if !rel.contains('\0') => {
            let parent = parent.to_str().ok_or(Erreur::Interdit)?;
            Ok(resoudre(racine, parent)?.join(nom))
        }
        _ => resoudre(racine, rel),
    }
}

fn existe(p: &Path) -> bool {
    fs::symlink_metadata(p).is_ok()
}

pub fn version_de(m: &fs::Metadata) -> String {
    let ns = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    format!("{ns}-{}", m.len())
}

pub fn lister(racine: &Path, rel: &str) -> Result<Vec<Entree>, Erreur> {
    let (racine, rel) = aiguiller(racine, rel, &mut None)?;
    let (racine, rel) = (racine.as_path(), rel.as_str());
    let dossier = resoudre(racine, rel)?;
    if !fs::metadata(&dossier)?.is_dir() {
        return Err(Erreur::Invalide("Ce n'est pas un dossier."));
    }
    let mut entrees = Vec::new();
    for e in fs::read_dir(&dossier)? {
        let e = e?;
        let nom = e.file_name().to_string_lossy().into_owned();
        if nom == ".git" {
            continue;
        }
        let dossier = fs::metadata(e.path()).is_ok_and(|m| m.is_dir());
        entrees.push(Entree {
            nom,
            dossier,
            ignore: false,
        });
    }
    entrees.sort_by_key(|e| (!e.dossier, e.nom.to_lowercase(), e.nom.clone()));
    let noms: Vec<String> = entrees.iter().map(|e| e.nom.clone()).collect();
    let ignores = depot::ignores(&dossier, &noms);
    for e in entrees.iter_mut() {
        e.ignore = ignores.contains(&e.nom);
    }
    Ok(entrees)
}

/// Octets du fichier (5 Mo au plus) et version.
pub fn lire_octets(racine: &Path, rel: &str) -> Result<(Vec<u8>, String), Erreur> {
    lire_octets_bornes(racine, rel, TAILLE_MAX)
}

fn lire_octets_bornes(racine: &Path, rel: &str, max: u64) -> Result<(Vec<u8>, String), Erreur> {
    let (racine, rel) = aiguiller(racine, rel, &mut None)?;
    let (racine, rel) = (racine.as_path(), rel.as_str());
    let chemin = resoudre(racine, rel)?;
    let f = fs::File::open(&chemin)?;
    let meta = f.metadata()?;
    if meta.is_dir() {
        return Err(Erreur::Invalide("C'est un dossier."));
    }
    if meta.len() > max {
        return Err(Erreur::TropGros(max));
    }
    let mut octets = Vec::new();
    f.take(max + 1).read_to_end(&mut octets)?;
    if octets.len() as u64 > max {
        return Err(Erreur::TropGros(max));
    }
    Ok((octets, version_de(&meta)))
}

/// Contenu (UTF-8) et version, 5 Mo au plus.
pub fn lire(racine: &Path, rel: &str) -> Result<(String, String), Erreur> {
    lire_texte(racine, rel, TAILLE_MAX)
}

/// Comme `lire`, à la limite des whiteboards.
pub fn lire_whiteboard(racine: &Path, rel: &str) -> Result<(String, String), Erreur> {
    lire_texte(racine, rel, TAILLE_MAX_WHITEBOARD)
}

fn lire_texte(racine: &Path, rel: &str, max: u64) -> Result<(String, String), Erreur> {
    let (octets, version) = lire_octets_bornes(racine, rel, max)?;
    if octets.contains(&0) {
        return Err(Erreur::Binaire);
    }
    let texte = String::from_utf8(octets).map_err(|_| Erreur::NonUtf8)?;
    Ok((texte, version))
}

/// Écrit par fichier temporaire puis renommage, en gardant les droits.
/// `base` : version que l'appelant a lue ; si le disque a changé, `Conflit`.
/// Un fichier absent est (re)créé. Renvoie la nouvelle version.
pub fn ecrire(
    racine: &Path,
    rel: &str,
    base: Option<&str>,
    contenu: &[u8],
) -> Result<String, Erreur> {
    let (racine, rel) = aiguiller(racine, rel, &mut None)?;
    let (racine, rel) = (racine.as_path(), rel.as_str());
    let chemin = resoudre(racine, rel)?;
    let existant = fs::metadata(&chemin).ok();
    if let Some(m) = &existant {
        if m.is_dir() {
            return Err(Erreur::Invalide("C'est un dossier."));
        }
        if let Some(b) = base {
            let actuelle = version_de(m);
            if actuelle != b {
                return Err(Erreur::Conflit(actuelle));
            }
        }
        // Le renommage ignorerait un fichier en lecture seule : on le vérifie ici.
        fs::OpenOptions::new().write(true).open(&chemin)?;
    }
    let parent = chemin
        .parent()
        .ok_or(Erreur::Invalide("Chemin invalide."))?;
    fs::create_dir_all(parent)?;
    let nom = chemin.file_name().unwrap().to_string_lossy();
    let temp = temporaire(parent, &nom);
    let r = (|| -> Result<(), Erreur> {
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        if let Some(m) = &existant {
            f.set_permissions(m.permissions())?;
        }
        f.write_all(contenu)?;
        f.sync_all()?;
        fs::rename(&temp, &chemin)?;
        Ok(())
    })();
    if let Err(e) = r {
        let _ = fs::remove_file(&temp);
        return Err(e);
    }
    Ok(version_de(&fs::metadata(&chemin)?))
}

/// Crée un dossier, ou un fichier qui contient `contenu` (vide si `None`).
pub fn creer(
    racine: &Path,
    rel: &str,
    dossier: bool,
    contenu: Option<&[u8]>,
) -> Result<(), Erreur> {
    let (racine, rel) = aiguiller(racine, rel, &mut None)?;
    let (racine, rel) = (racine.as_path(), rel.as_str());
    let chemin = resoudre(racine, rel)?;
    if chemin == racine.canonicalize()? {
        return Err(Erreur::Invalide("Chemin invalide."));
    }
    if existe(&chemin) {
        return Err(Erreur::Existe);
    }
    if let Some(parent) = chemin.parent() {
        fs::create_dir_all(parent)?;
    }
    if dossier {
        fs::create_dir(&chemin)?;
    } else {
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&chemin)?;
        if let Some(c) = contenu {
            if let Err(e) = f.write_all(c) {
                drop(f);
                let _ = fs::remove_file(&chemin);
                return Err(e.into());
            }
        }
    }
    Ok(())
}

pub fn renommer(racine: &Path, de: &str, vers: &str) -> Result<(), Erreur> {
    let mut cache = None;
    let (racine_de, de) = aiguiller(racine, de, &mut cache)?;
    let (racine_vers, vers) = aiguiller(racine, vers, &mut cache)?;
    if racine_de != racine_vers {
        return Err(Erreur::Interdit);
    }
    let (racine, de, vers) = (racine_de.as_path(), de.as_str(), vers.as_str());
    let source = resoudre_lien(racine, de)?;
    let cible = resoudre(racine, vers)?;
    let reel = racine.canonicalize()?;
    if source == reel || cible == reel {
        return Err(Erreur::Invalide("Chemin invalide."));
    }
    if !existe(&source) {
        return Err(Erreur::Introuvable);
    }
    if existe(&cible) {
        return Err(Erreur::Existe);
    }
    if cible.starts_with(&source) {
        return Err(Erreur::Invalide(
            "Un dossier ne peut pas être déplacé dans lui-même.",
        ));
    }
    if let Some(parent) = cible.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(&source, &cible)?;
    Ok(())
}

/// Nom de la copie : celui de `nom` s'il est libre dans `dossier`, sinon `<base> copie<.ext>`,
/// `<base> copie 2<.ext>`…
fn nom_libre(dossier: &Path, nom: &str, est_dossier: bool) -> String {
    if !existe(&dossier.join(nom)) {
        return nom.to_string();
    }
    let (base, ext) = match nom.rfind('.') {
        Some(i) if i > 0 && !est_dossier => nom.split_at(i),
        _ => (nom, ""),
    };
    (1u64..)
        .map(|n| match n {
            1 => format!("{base} copie{ext}"),
            _ => format!("{base} copie {n}{ext}"),
        })
        .find(|c| !existe(&dossier.join(c)))
        .unwrap_or_default()
}

fn copier_recursif(source: &Path, cible: &Path, premier: bool) -> Result<(), Erreur> {
    let type_ = fs::symlink_metadata(source)?.file_type();
    if type_.is_symlink() {
        std::os::unix::fs::symlink(fs::read_link(source)?, cible)?;
    } else if type_.is_dir() {
        fs::create_dir(cible)?;
        for e in fs::read_dir(source)? {
            let e = e?;
            copier_recursif(&e.path(), &cible.join(e.file_name()), false)?;
        }
    } else if premier {
        let mut entree = fs::File::open(source)?;
        let mut sortie = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(cible)?;
        std::io::copy(&mut entree, &mut sortie)?;
        fs::set_permissions(cible, fs::metadata(source)?.permissions())?;
    } else {
        fs::copy(source, cible)?;
    }
    Ok(())
}

/// Copie `de` dans le dossier `dans` (la racine si vide) sous le premier nom libre.
/// Rend le chemin créé, au format de l'arbre.
pub fn copier(racine: &Path, de: &str, dans: &str) -> Result<String, Erreur> {
    let mut cache = None;
    let (racine_de, rel_de) = aiguiller(racine, de, &mut cache)?;
    let (racine_dans, rel_dans) = aiguiller(racine, dans, &mut cache)?;
    let source = resoudre_lien(&racine_de, &rel_de)?;
    // Un lien de premier niveau ne doit pas mener hors du projet.
    resoudre(&racine_de, &rel_de)?;
    let dossier = resoudre(&racine_dans, &rel_dans)?;
    if source == racine_de.canonicalize()? {
        return Err(Erreur::Invalide("Chemin invalide."));
    }
    let meta = fs::symlink_metadata(&source)?;
    if !fs::metadata(&dossier)?.is_dir() {
        return Err(Erreur::Invalide("La destination n'est pas un dossier."));
    }
    if meta.is_dir() {
        if dossier == source {
            return Err(Erreur::Invalide(
                "Un dossier ne peut pas être copié dans lui-même.",
            ));
        }
        if dossier.starts_with(&source) {
            return Err(Erreur::Invalide(
                "Un dossier ne peut pas être copié dans un de ses sous-dossiers.",
            ));
        }
    }
    let nom = source
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or(Erreur::Invalide("Chemin invalide."))?;
    let nom = nom_libre(&dossier, nom, meta.is_dir());
    copier_recursif(&source, &dossier.join(&nom), true)?;
    Ok(if dans.is_empty() {
        nom
    } else {
        format!("{}/{nom}", dans.trim_end_matches('/'))
    })
}

/// Copie (`deplacer` faux) ou déplace `de` vers le chemin `vers`, un fichier qui est remplacé s'il
/// existe (un dossier est refusé) ; les dossiers manquants sont créés (workflows, REQ-195).
pub fn remplacer(racine: &Path, de: &str, vers: &str, deplacer: bool) -> Result<(), Erreur> {
    let source = resoudre_lien(racine, de)?;
    resoudre(racine, de)?;
    let cible = resoudre(racine, vers)?;
    let reel = racine.canonicalize()?;
    if source == reel || cible == reel {
        return Err(Erreur::Invalide("Chemin invalide."));
    }
    if !existe(&source) {
        return Err(Erreur::Introuvable);
    }
    if existe(&cible) && fs::symlink_metadata(&cible)?.is_dir() {
        return Err(Erreur::Invalide(
            "la destination est un dossier ; donnez le chemin complet, nom compris.",
        ));
    }
    if source == cible {
        return Ok(());
    }
    if cible.starts_with(&source) || source.starts_with(&cible) {
        return Err(Erreur::Invalide(
            "Un dossier ne peut pas être copié ou déplacé dans lui-même.",
        ));
    }
    let parent = cible.parent().ok_or(Erreur::Invalide("Chemin invalide."))?;
    fs::create_dir_all(parent)?;
    if !existe(&cible) {
        if deplacer {
            fs::rename(&source, &cible)?;
        } else {
            copier_recursif(&source, &cible, true)?;
        }
        return Ok(());
    }
    // La cible est un fichier : copie vers un temporaire du même dossier, puis renommage dessus.
    // Un échec supprime le temporaire et laisse la source et la cible intactes.
    let nom = cible.file_name().unwrap().to_string_lossy();
    let temp = temporaire(parent, &nom);
    let r = (|| -> Result<(), Erreur> {
        copier_recursif(&source, &temp, true)?;
        if fs::symlink_metadata(&temp)?.is_dir() {
            fs::remove_file(&cible)?;
        }
        fs::rename(&temp, &cible)?;
        Ok(())
    })();
    if r.is_err() {
        match fs::symlink_metadata(&temp) {
            Ok(m) if m.is_dir() => drop(fs::remove_dir_all(&temp)),
            Ok(_) => drop(fs::remove_file(&temp)),
            Err(_) => {}
        }
        return r;
    }
    if deplacer {
        if fs::symlink_metadata(&source)?.is_dir() {
            fs::remove_dir_all(&source)?;
        } else {
            fs::remove_file(&source)?;
        }
    }
    Ok(())
}

/// Importe un élément venu de l'extérieur dans le dossier `dans` (la racine si vide), sous le
/// premier nom libre : un dossier vide, ou un fichier écrit par temporaire puis renommage, au fil
/// de la lecture de `contenu` (une erreur de lecture supprime le temporaire).
/// Rend le chemin créé, au format de l'arbre.
pub fn importer(
    racine: &Path,
    dans: &str,
    nom: &str,
    dossier: bool,
    mut contenu: impl Read,
) -> Result<String, Erreur> {
    if nom.is_empty() || nom == "." || nom == ".." || nom.contains(['/', '\\', '\0']) {
        return Err(Erreur::Invalide("Nom invalide."));
    }
    let (racine, rel) = aiguiller(racine, dans, &mut None)?;
    let cible = resoudre(&racine, &rel)?;
    if !fs::metadata(&cible)?.is_dir() {
        return Err(Erreur::Invalide("La destination n'est pas un dossier."));
    }
    let libre = nom_libre(&cible, nom, dossier);
    let chemin = cible.join(&libre);
    if dossier {
        fs::create_dir(&chemin)?;
    } else {
        let temp = temporaire(&cible, &libre);
        let r = (|| -> Result<(), Erreur> {
            let mut f = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp)?;
            std::io::copy(&mut contenu, &mut f)?;
            f.sync_all()?;
            fs::rename(&temp, &chemin)?;
            Ok(())
        })();
        if let Err(e) = r {
            let _ = fs::remove_file(&temp);
            return Err(e);
        }
    }
    Ok(if dans.is_empty() {
        libre
    } else {
        format!("{}/{libre}", dans.trim_end_matches('/'))
    })
}

pub fn supprimer(racine: &Path, rel: &str) -> Result<(), Erreur> {
    let (racine, rel) = aiguiller(racine, rel, &mut None)?;
    let (racine, rel) = (racine.as_path(), rel.as_str());
    let chemin = resoudre_lien(racine, rel)?;
    if chemin == racine.canonicalize()? {
        return Err(Erreur::Invalide("Le dossier du projet ne se supprime pas."));
    }
    if fs::symlink_metadata(&chemin)?.is_dir() {
        fs::remove_dir_all(&chemin)?;
    } else {
        fs::remove_file(&chemin)?;
    }
    Ok(())
}

/// Version de chaque chemin ; `None` pour un fichier absent.
pub fn versions(racine: &Path, chemins: &[&str]) -> Result<Vec<(String, Option<String>)>, Erreur> {
    let mut cache = None;
    chemins
        .iter()
        .map(|c| {
            let (r, rel) = aiguiller(racine, c, &mut cache)?;
            let p = resoudre(&r, &rel)?;
            Ok((c.to_string(), fs::metadata(p).ok().map(|m| version_de(&m))))
        })
        .collect()
}

/// Empreinte du contenu de chaque chemin ; `None` pour un fichier absent (REQ-281). Le fichier n'est relu
/// que si sa date ou sa taille a changé depuis la dernière empreinte : un `touch` ne change pas l'empreinte.
pub fn empreintes(
    racine: &Path,
    chemins: &[&str],
) -> Result<Vec<(String, Option<String>)>, Erreur> {
    static CONNUES: OnceLock<Mutex<HashMap<PathBuf, (String, String)>>> = OnceLock::new();
    let connues = CONNUES.get_or_init(Default::default);
    let mut cache = None;
    chemins
        .iter()
        .map(|c| {
            let (r, rel) = aiguiller(racine, c, &mut cache)?;
            let p = resoudre(&r, &rel)?;
            let Ok(m) = fs::metadata(&p) else {
                return Ok((c.to_string(), None));
            };
            let version = version_de(&m);
            let mut table = connues.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((_, e)) = table.get(&p).filter(|(v, _)| *v == version) {
                return Ok((c.to_string(), Some(e.clone())));
            }
            let Ok(octets) = fs::read(&p) else {
                return Ok((c.to_string(), None));
            };
            let mut h = DefaultHasher::new();
            octets.hash(&mut h);
            let empreinte = format!("{:016x}-{}", h.finish(), octets.len());
            table.insert(p, (version, empreinte.clone()));
            Ok((c.to_string(), Some(empreinte)))
        })
        .collect()
}
