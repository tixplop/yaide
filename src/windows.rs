//! Presse-papiers de Windows rempli par le serveur quand Yaide tourne dans WSL (REQ-181).
use crate::shells::trouver;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::time::{Duration, Instant};

/// Échec de la copie : `raison` est montrée telle quelle, `detail` est la sortie d'erreur.
#[derive(Debug)]
pub struct Erreur {
    pub raison: &'static str,
    pub detail: String,
}

/// Points de montage des lecteurs Windows dans une table de montages : type `drvfs`,
/// ou `9p` dont les options contiennent `aname=drvfs`. `\040` et autres `\ooo` sont décodés.
fn lecteurs_windows(table: &str) -> Vec<PathBuf> {
    table
        .lines()
        .filter_map(|ligne| {
            let mut champs = ligne.split_whitespace();
            let (_, point, type_, options) = (
                champs.next()?,
                champs.next()?,
                champs.next()?,
                champs.next().unwrap_or(""),
            );
            let drvfs = type_ == "drvfs" || (type_ == "9p" && options.contains("aname=drvfs"));
            drvfs.then(|| PathBuf::from(decoder_octal(point)))
        })
        .collect()
}

/// Décode les `\ooo` (octal, trois chiffres) d'un champ de la table des montages.
fn decoder_octal(champ: &str) -> String {
    let octets = champ.as_bytes();
    let mut sortie = Vec::new();
    let mut i = 0;
    while i < octets.len() {
        let code = octets
            .get(i + 1..i + 4)
            .filter(|c| octets[i] == b'\\' && c.iter().all(|b| (b'0'..=b'7').contains(b)))
            .and_then(|c| u8::from_str_radix(std::str::from_utf8(c).ok()?, 8).ok());
        match code {
            Some(o) => {
                sortie.push(o);
                i += 4;
            }
            None => {
                sortie.push(octets[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&sortie).into_owned()
}

/// `powershell.exe` : le `PATH`, puis chaque lecteur Windows monté (`YAIDE_MONTAGES` ou `/proc/mounts`).
fn trouver_powershell() -> Option<PathBuf> {
    let fichier = std::env::var_os("YAIDE_MONTAGES").unwrap_or_else(|| "/proc/mounts".into());
    let table = std::fs::read_to_string(fichier).unwrap_or_default();
    let secours: Vec<PathBuf> = lecteurs_windows(&table)
        .into_iter()
        .map(|p| p.join("Windows/System32/WindowsPowerShell/v1.0"))
        .collect();
    trouver("powershell.exe", &secours)
}

/// Dossiers où chercher `wslpath` s'il n'est pas dans le `PATH`, dans l'ordre.
const SECOURS_WSLPATH: [&str; 2] = ["/usr/bin", "/bin"];

/// `wslpath` : le `PATH`, puis `/usr/bin` et `/bin`.
fn trouver_wslpath() -> Option<PathBuf> {
    let secours: Vec<PathBuf> = SECOURS_WSLPATH.iter().map(PathBuf::from).collect();
    trouver("wslpath", &secours)
}

fn texte(chemin: Option<PathBuf>, defaut: &str) -> String {
    chemin.map_or_else(|| defaut.to_string(), |c| c.display().to_string())
}

/// Vrai si `powershell.exe` et `wslpath` sont trouvés (recherche refaite à chaque appel, REQ-284).
pub fn disponible() -> bool {
    trouver_powershell().is_some() && trouver_wslpath().is_some()
}

fn chemin_windows(wslpath: &str, chemin: &Path) -> Result<String, Erreur> {
    let sortie = Command::new(wslpath)
        .arg("-w")
        .arg(chemin)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| Erreur {
            raison: "Le chemin n'a pas pu être converti",
            detail: e.to_string(),
        })?;
    let texte = String::from_utf8_lossy(&sortie.stdout);
    let texte = texte.strip_suffix('\n').unwrap_or(&texte);
    if !sortie.status.success() || texte.is_empty() {
        return Err(Erreur {
            raison: "Le chemin n'a pas pu être converti",
            detail: String::from_utf8_lossy(&sortie.stderr).into_owned(),
        });
    }
    Ok(texte.to_string())
}

/// Essais au plus de la copie, et pause entre deux (DEC-170).
const ESSAIS: usize = 3;
const PAUSE: Duration = Duration::from_millis(200);

/// Met les chemins (absolus, dans l'ordre donné) dans le presse-papiers de Windows.
/// Les chemins passent par des variables d'environnement, jamais par le texte de la commande.
pub fn copier(chemins: &[PathBuf], delai: Duration) -> Result<Vec<String>, Erreur> {
    copier_avec(
        &texte(trouver_wslpath(), "wslpath"),
        &texte(trouver_powershell(), "powershell.exe"),
        chemins,
        delai,
    )
}

fn copier_avec(
    wslpath: &str,
    powershell: &str,
    chemins: &[PathBuf],
    delai: Duration,
) -> Result<Vec<String>, Erreur> {
    let windows = chemins
        .iter()
        .map(|c| chemin_windows(wslpath, c))
        .collect::<Result<Vec<_>, _>>()?;
    let noms: Vec<String> = (0..windows.len()).map(|i| format!("YAIDE_P{i}")).collect();
    let liste = noms
        .iter()
        .map(|n| format!("$env:{n}"))
        .collect::<Vec<_>>()
        .join(", ");
    let mut wslenv = std::env::var("WSLENV").unwrap_or_default();
    wslenv.truncate(wslenv.trim_end_matches(':').len());
    for n in &noms {
        if !wslenv.is_empty() {
            wslenv.push(':');
        }
        wslenv.push_str(n);
    }
    // Le presse-papiers est relu après la copie : `exit 3` s'il n'a pas exactement les chemins.
    let commande = format!(
        "Set-Clipboard -LiteralPath {liste}; \
         $lus = @(Get-Clipboard -Format FileDropList | ForEach-Object {{ $_.FullName }}); \
         $voulus = @({liste}); \
         if (($lus.Count -ne $voulus.Count) -or (Compare-Object $lus $voulus)) {{ exit 3 }}"
    );
    let debut = Instant::now();
    let mut detail = String::new();
    for essai in 0..ESSAIS {
        if essai > 0 {
            std::thread::sleep(PAUSE);
        }
        let Some(reste) = delai.checked_sub(debut.elapsed()) else {
            return Err(Erreur {
                raison: "Windows n'a pas répondu",
                detail: String::new(),
            });
        };
        let mut cmd = Command::new(powershell);
        cmd.args(["-NoProfile", "-NonInteractive", "-Command"])
            .arg(&commande)
            .env("WSLENV", &wslenv);
        for (n, w) in noms.iter().zip(&windows) {
            cmd.env(n, w);
        }
        let (statut, _, stderr) = lancer(cmd, reste)?;
        if statut.success() {
            return Ok(windows);
        }
        detail = stderr.trim_end().to_string();
    }
    Err(Erreur {
        raison: "PowerShell a échoué",
        detail,
    })
}

/// Lance `cmd` et l'arrête au bout de `delai` : rend son statut, sa sortie et sa sortie d'erreur.
fn lancer(mut cmd: Command, delai: Duration) -> Result<(ExitStatus, String, String), Erreur> {
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let echec = |e: std::io::Error| Erreur {
        raison: "PowerShell a échoué",
        detail: e.to_string(),
    };
    let mut enfant = cmd.spawn().map_err(echec)?;
    let lire = |mut flux: Box<dyn Read + Send>| {
        std::thread::spawn(move || {
            let mut o = Vec::new();
            let _ = flux.read_to_end(&mut o);
            String::from_utf8_lossy(&o).into_owned()
        })
    };
    let sortie = lire(Box::new(enfant.stdout.take().expect("stdout redirigé")));
    let erreur = lire(Box::new(enfant.stderr.take().expect("stderr redirigé")));
    let debut = Instant::now();
    let statut = loop {
        match enfant.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if debut.elapsed() >= delai => {
                let _ = enfant.kill();
                let _ = enfant.wait();
                return Err(Erreur {
                    raison: "Windows n'a pas répondu",
                    detail: String::new(),
                });
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(echec(e)),
        }
    };
    Ok((
        statut,
        sortie.join().unwrap_or_default(),
        erreur.join().unwrap_or_default(),
    ))
}

/// Vrai si le presse-papiers de Windows contient encore exactement `attendus` (REQ-180, DEC-170).
/// Hors WSL, sur erreur ou sans réponse dans `delai` : faux. Les chemins ne passent pas par la commande.
pub fn contient_encore(attendus: &[String], delai: Duration) -> bool {
    contient_encore_avec(
        &texte(trouver_powershell(), "powershell.exe"),
        attendus,
        delai,
    )
}

fn contient_encore_avec(powershell: &str, attendus: &[String], delai: Duration) -> bool {
    if attendus.is_empty() {
        return false;
    }
    let mut cmd = Command::new(powershell);
    cmd.args(["-NoProfile", "-NonInteractive", "-Command"]).arg(
        "[Console]::OutputEncoding = [Text.Encoding]::UTF8; \
         Get-Clipboard -Format FileDropList | ForEach-Object { $_.FullName }",
    );
    let Ok((statut, sortie, _)) = lancer(cmd, delai) else {
        return false;
    };
    let mut lus: Vec<&str> = sortie
        .lines()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !l.is_empty())
        .collect();
    let mut voulus: Vec<&str> = attendus.iter().map(String::as_str).collect();
    lus.sort_unstable();
    voulus.sort_unstable();
    statut.success() && lus == voulus
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn faux(nom: &str, script: &str) -> (PathBuf, String) {
        let d = PathBuf::from(std::env::var("TMPDIR").unwrap_or("/tmp".into()))
            .join(format!("windows-{nom}-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let wsl = d.join("wslpath");
        std::fs::write(
            &wsl,
            "#!/bin/sh\n[ \"$1\" = -w ] || exit 1\nprintf 'W:%s\\n' \"$2\"\n",
        )
        .unwrap();
        let ps = d.join("powershell.exe");
        std::fs::write(&ps, format!("#!/bin/sh\n{script}\n")).unwrap();
        for f in [&wsl, &ps] {
            std::fs::set_permissions(f, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        (wsl, ps.to_str().unwrap().to_string())
    }

    #[test]
    fn req284_ac3_wslpath_cherche_dans_usr_bin_puis_bin() {
        assert_eq!(SECOURS_WSLPATH, ["/usr/bin", "/bin"]);
    }

    #[test]
    fn req284_montages_drvfs_et_9p_retenus_autres_ignores_octal_decode() {
        let table = "C:\\134 /mnt/c 9p rw,noatime,aname=drvfs;path=C:\\;uid=1000 0 0\n\
                     D:\\ /mnt/d drvfs rw,noatime 0 0\n\
                     X: /mnt/mon\\040lecteur 9p rw,aname=drvfs 0 0\n\
                     /dev/sdb /mnt/e ext4 rw 0 0\n\
                     tools /usr/lib/wsl/lib 9p rw,aname=tools 0 0\n";
        assert_eq!(
            lecteurs_windows(table),
            [
                PathBuf::from("/mnt/c"),
                PathBuf::from("/mnt/d"),
                PathBuf::from("/mnt/mon lecteur")
            ]
        );
    }

    #[test]
    fn req181_ac6_delai_depasse_processus_tue() {
        let (wsl, ps) = faux("lent", "echo $$ > \"$(dirname \"$0\")/pid\"; exec sleep 5");
        let pid_fichier = PathBuf::from(&ps).with_file_name("pid");
        let t = Instant::now();
        let e = copier_avec(
            wsl.to_str().unwrap(),
            &ps,
            &[PathBuf::from("/a")],
            Duration::from_millis(200),
        )
        .unwrap_err();
        assert_eq!(e.raison, "Windows n'a pas répondu");
        assert!(t.elapsed() < Duration::from_secs(3));
        let pid = std::fs::read_to_string(pid_fichier).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        assert!(
            !Path::new("/proc").join(pid.trim()).exists(),
            "le processus doit être tué"
        );
    }

    fn echec_acces_refuse(wsl: &Path, ps: &str) {
        let e = copier_avec(
            wsl.to_str().unwrap(),
            ps,
            &[PathBuf::from("/a")],
            Duration::from_secs(5),
        )
        .unwrap_err();
        assert_eq!(e.raison, "PowerShell a échoué");
        assert_eq!(e.detail, "Accès refusé");
    }

    #[test]
    fn req181_ac6_code_non_nul_detail_stderr() {
        let (wsl, ps) = faux("echec", "echo 'Accès refusé' >&2; exit 1");
        echec_acces_refuse(&wsl, &ps);
    }

    fn compteur(ps: &str) -> usize {
        std::fs::read_to_string(PathBuf::from(ps).with_file_name("n"))
            .map(|t| t.lines().count())
            .unwrap_or(0)
    }

    const NOTE: &str = "echo \"$4\" >> \"$(dirname \"$0\")/n\"";

    #[test]
    fn req181_ac11_ac3_echec_puis_reussite_deux_lancements() {
        let (wsl, ps) = faux(
            "retente",
            &format!("{NOTE}; [ $(wc -l < \"$(dirname \"$0\")/n\") -ge 2 ]"),
        );
        let chemins = [PathBuf::from("/l'été $1.txt")];
        copier_avec(wsl.to_str().unwrap(), &ps, &chemins, Duration::from_secs(5)).unwrap();
        assert_eq!(compteur(&ps), 2);
        let notes = std::fs::read_to_string(PathBuf::from(&ps).with_file_name("n")).unwrap();
        for l in notes.lines() {
            assert!(l.contains("Get-Clipboard -Format FileDropList"));
            assert!(l.contains("Set-Clipboard -LiteralPath $env:YAIDE_P0"));
            assert!(!l.contains("été"), "aucun chemin dans la commande");
        }
    }

    #[test]
    fn req181_ac11_trois_echecs_trois_lancements() {
        let (wsl, ps) = faux("trois", &format!("{NOTE}; echo 'Accès refusé' >&2; exit 3"));
        echec_acces_refuse(&wsl, &ps);
        assert_eq!(compteur(&ps), 3);
    }

    /// Essai réel dans WSL, à lancer à la main (`--ignored`) : écrase le presse-papiers de Windows.
    #[test]
    #[ignore]
    fn req181_ac12_essai_reel_vingt_copies() {
        let d = PathBuf::from(std::env::var("TMPDIR").unwrap_or("/tmp".into()))
            .join(format!("windows-reel-{}", std::process::id()));
        std::fs::create_dir_all(d.join("dos")).unwrap();
        for i in 0..5 {
            std::fs::write(d.join(format!("f{i}.txt")), "x").unwrap();
        }
        for n in 0..20 {
            let chemins = [d.join(format!("f{}.txt", n % 5)), d.join("dos")];
            let liste = copier(&chemins, Duration::from_secs(10)).unwrap();
            assert!(contient_encore(&liste, Duration::from_secs(5)), "copie {n}");
        }
    }

    #[test]
    fn req181_ac6_reussite() {
        let (wsl, ps) = faux("ok", "exit 0");
        copier_avec(
            wsl.to_str().unwrap(),
            &ps,
            &[PathBuf::from("/a")],
            Duration::from_secs(5),
        )
        .unwrap();
    }

    #[test]
    fn req180_ac17_contient_encore_compare_les_chemins_sans_ordre() {
        let attendus = vec!["W:/a".to_string(), "W:/b".to_string()];
        let (_, ps) = faux("lit-ok", "printf 'W:/b\\r\\nW:/a\\r\\n'");
        assert!(contient_encore_avec(&ps, &attendus, Duration::from_secs(5)));
        let (_, ps) = faux("lit-autre", "printf 'W:/b\\nW:/c\\n'");
        assert!(!contient_encore_avec(
            &ps,
            &attendus,
            Duration::from_secs(5)
        ));
        let (_, ps) = faux("lit-plus", "printf 'W:/a\\nW:/b\\nW:/c\\n'");
        assert!(!contient_encore_avec(
            &ps,
            &attendus,
            Duration::from_secs(5)
        ));
        let (_, ps) = faux("lit-erreur", "printf 'W:/a\\nW:/b\\n'; exit 1");
        assert!(!contient_encore_avec(
            &ps,
            &attendus,
            Duration::from_secs(5)
        ));
        let (_, ps) = faux("lit-lent", "exec sleep 5");
        let t = Instant::now();
        assert!(!contient_encore_avec(
            &ps,
            &attendus,
            Duration::from_millis(200)
        ));
        assert!(t.elapsed() < Duration::from_secs(3));
        assert!(!contient_encore_avec(
            "absent-powershell.exe",
            &attendus,
            Duration::from_secs(1)
        ));
        assert!(!contient_encore_avec(&ps, &[], Duration::from_secs(1)));
    }
}
