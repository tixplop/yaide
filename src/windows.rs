//! Presse-papiers de Windows rempli par le serveur quand Yaide tourne dans WSL (REQ-181).
use crate::shells::dans_le_path;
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

/// Vrai si `powershell.exe` et `wslpath` sont dans le `PATH` (lu à chaque appel).
pub fn disponible() -> bool {
    dans_le_path("powershell.exe").is_some() && dans_le_path("wslpath").is_some()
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

/// Met les chemins (absolus, dans l'ordre donné) dans le presse-papiers de Windows.
/// Les chemins passent par des variables d'environnement, jamais par le texte de la commande.
pub fn copier(chemins: &[PathBuf], delai: Duration) -> Result<Vec<String>, Erreur> {
    copier_avec("wslpath", "powershell.exe", chemins, delai)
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
    let mut cmd = Command::new(powershell);
    cmd.args(["-NoProfile", "-NonInteractive", "-Command"])
        .arg(format!("Set-Clipboard -LiteralPath {liste}"))
        .env("WSLENV", wslenv);
    for (n, w) in noms.iter().zip(&windows) {
        cmd.env(n, w);
    }
    let (statut, _, detail) = lancer(cmd, delai)?;
    if statut.success() {
        Ok(windows)
    } else {
        Err(Erreur {
            raison: "PowerShell a échoué",
            detail: detail.trim_end().to_string(),
        })
    }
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
    contient_encore_avec("powershell.exe", attendus, delai)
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

    #[test]
    fn req181_ac6_code_non_nul_detail_stderr() {
        let (wsl, ps) = faux("echec", "echo 'Accès refusé' >&2; exit 1");
        let e = copier_avec(
            wsl.to_str().unwrap(),
            &ps,
            &[PathBuf::from("/a")],
            Duration::from_secs(5),
        )
        .unwrap_err();
        assert_eq!(e.raison, "PowerShell a échoué");
        assert_eq!(e.detail, "Accès refusé");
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
