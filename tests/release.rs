//! REQ-292 : le workflow de release épingle ses actions et réserve l'écriture à `publier`.

use std::fs;

fn workflow() -> String {
    let chemin = format!(
        "{}/.github/workflows/release.yml",
        env!("CARGO_MANIFEST_DIR")
    );
    fs::read_to_string(chemin).expect("release.yml lisible")
}

/// Corps (lignes) d'un job de premier niveau, découpé par indentation.
fn job(texte: &str, nom: &str) -> Vec<String> {
    let mut dedans = false;
    let mut jobs = false;
    let mut lignes = Vec::new();
    for l in texte.lines() {
        if l.starts_with("jobs:") {
            jobs = true;
            continue;
        }
        if !jobs {
            continue;
        }
        if l.starts_with("  ") && !l.starts_with("   ") && l.trim_end().ends_with(':') {
            dedans = l.trim() == format!("{nom}:");
            continue;
        }
        if dedans {
            lignes.push(l.to_string());
        }
    }
    lignes
}

#[test]
fn req292_ac1_chaque_uses_est_epingle_a_un_sha() {
    let texte = workflow();
    let mut n = 0;
    for l in texte.lines().filter(|l| l.trim_start().contains("uses:")) {
        n += 1;
        let apres = l.split("uses:").nth(1).unwrap().trim();
        let (action, reste) = apres.split_once(" #").unwrap_or((apres, ""));
        let (_, sha) = action
            .trim()
            .split_once('@')
            .unwrap_or_else(|| panic!("sans @ : {l}"));
        assert!(
            sha.len() == 40 && sha.chars().all(|c| c.is_ascii_hexdigit()),
            "SHA attendu : {l}"
        );
        assert!(
            !reste.trim().is_empty(),
            "commentaire de version attendu : {l}"
        );
    }
    assert!(n >= 6, "uses: trouvés : {n}");
}

#[test]
fn req292_ac2_droits_par_defaut_en_lecture_et_ecriture_dans_publier_seul() {
    let texte = workflow();
    let haut: Vec<&str> = texte
        .lines()
        .take_while(|l| !l.starts_with("jobs:"))
        .collect();
    let i = haut
        .iter()
        .position(|l| l.starts_with("permissions:"))
        .expect("permissions");
    assert_eq!(haut[i + 1].trim(), "contents: read");
    assert!(
        haut.get(i + 2).is_none_or(|l| !l.starts_with("  ")),
        "un seul droit par défaut"
    );
    assert_eq!(texte.matches("contents: write").count(), 1);
    assert!(job(&texte, "publier")
        .iter()
        .any(|l| l.trim() == "contents: write"));
    let ecritures = texte
        .lines()
        .filter(|l| l.trim_end().ends_with(": write") || l.trim_end().ends_with(": write-all"))
        .count();
    assert_eq!(ecritures, 1, "aucun autre droit d'écriture");
}

#[test]
fn req292_ac3_publier_attend_linux_et_ne_fait_que_publier() {
    let texte = workflow();
    let p = job(&texte, "publier").join("\n");
    assert!(p.contains("needs: linux"));
    for interdit in [
        "actions/checkout",
        "npm",
        "cargo",
        "setup-node",
        "rust-toolchain",
    ] {
        assert!(!p.contains(interdit), "{interdit} interdit dans publier");
    }
    let uses: Vec<&str> = p.lines().filter(|l| l.contains("uses:")).collect();
    assert_eq!(uses.len(), 1);
    assert!(uses[0].contains("actions/download-artifact@"));
}

#[test]
fn req292_ac4_memes_fichiers_publies() {
    let texte = workflow();
    let l = job(&texte, "linux").join("\n");
    assert!(l.contains("nom=\"yaide-$TAG-x86_64-linux\""));
    assert!(l.contains("dist/*.tar.gz"));
    assert!(l.contains("dist/*.tar.gz.sha256"));
    let p = job(&texte, "publier").join("\n");
    assert!(p.contains("ARCHIVE=\"dist/yaide-$TAG-x86_64-linux.tar.gz\""));
    assert!(p.contains("\"$ARCHIVE\" \"$ARCHIVE.sha256\""));
}
