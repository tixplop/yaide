//! Application d'un `WorkspaceEdit` d'un serveur de langage sur le disque (REQ-238, DEC-140) :
//! formes `changes` et `documentChanges`, texte seulement. Tout est vérifié avant la première
//! écriture ; chaque fichier est écrit par `fichiers::ecrire`, comme l'outil `edit`.
use crate::agent::outils::phrase;
use crate::depot;
use crate::fichiers;
use crate::lsp::relais::decalage;
use serde_json::Value;
use std::path::{Path, PathBuf};

/// Les modifications d'un fichier : son chemin dans le projet (`../worktree/...` pour un worktree),
/// son texte d'origine et ses modifications.
struct Fichier {
    chemin: String,
    texte: String,
    edits: Vec<Value>,
}

fn texte_seul() -> String {
    "Not applied: only text edits are supported.".to_string()
}

/// Le chemin dans le projet du fichier `chemin` : celui du projet ou d'un de ses worktrees.
fn chemin_du_projet(projet: &Path, chemin: &Path) -> Option<String> {
    let reel: PathBuf = chemin
        .canonicalize()
        .unwrap_or_else(|_| chemin.to_path_buf());
    let mut racines: Vec<(String, PathBuf)> = depot::worktrees(projet)
        .into_iter()
        .map(|w| (w.chemin, w.dossier))
        .collect();
    if racines.is_empty() {
        racines.push((String::new(), projet.to_path_buf()));
    }
    let (prefixe, dossier) = racines
        .iter()
        .filter(|(_, d)| reel.starts_with(d))
        .max_by_key(|(_, d)| d.as_os_str().len())?;
    let reste = reel.strip_prefix(dossier).ok()?.to_string_lossy();
    Some(if prefixe.is_empty() {
        reste.into_owned()
    } else {
        format!("{prefixe}/{reste}")
    })
}

fn invalide() -> String {
    "Not applied: a text edit has an invalid range.".to_string()
}

/// Le décalage en octets d'une position LSP ; une ligne absente du texte est refusée.
fn indice(texte: &str, pos: &Value) -> Result<usize, String> {
    let ligne = pos["line"].as_u64().ok_or_else(invalide)?;
    if (texte.matches('\n').count() as u64) < ligne {
        return Err(invalide());
    }
    Ok(decalage(texte, pos))
}

/// Applique les modifications d'un fichier : le nouveau texte et les lignes modifiées (depuis 1).
fn appliquer_texte(texte: &str, edits: &[Value]) -> Result<(String, Vec<u64>), String> {
    let mut liste = Vec::new();
    for e in edits {
        let debut = indice(texte, &e["range"]["start"])?;
        let fin = indice(texte, &e["range"]["end"])?;
        let nouveau = e["newText"].as_str().ok_or_else(invalide)?;
        if fin < debut {
            return Err(invalide());
        }
        let ligne = e["range"]["start"]["line"].as_u64().unwrap_or(0);
        let lignes_ote = e["range"]["end"]["line"]
            .as_u64()
            .unwrap_or(0)
            .saturating_sub(ligne);
        // Des lignes entières (fin de plage au début d'une ligne, texte qui finit par un saut) :
        // la ligne qui suit le dernier saut n'est pas modifiée.
        let entieres = nouveau.ends_with('\n') && e["range"]["end"]["character"] == 0;
        liste.push((debut, fin, nouveau, ligne, lignes_ote, entieres));
    }
    // Ordre stable : deux insertions au même endroit gardent l'ordre du serveur.
    liste.sort_by_key(|e| (e.0, e.1));
    if liste.windows(2).any(|w| w[0].1 > w[1].0) {
        return Err("Not applied: the text edits overlap.".to_string());
    }
    let (mut sortie, mut curseur) = (String::new(), 0);
    let (mut lignes, mut decalage) = (Vec::new(), 0i64);
    for (debut, fin, nouveau, ligne, ote, entieres) in liste {
        sortie.push_str(&texte[curseur..debut]);
        sortie.push_str(nouveau);
        curseur = fin;
        let premiere = (ligne as i64 + decalage) as u64 + 1;
        let ajoutees = nouveau.matches('\n').count() as u64;
        lignes.extend(premiere..=premiere + ajoutees - u64::from(entieres));
        decalage += ajoutees as i64 - ote as i64;
    }
    sortie.push_str(&texte[curseur..]);
    lignes.dedup();
    Ok((sortie, lignes))
}

/// Les lignes écrites `5, 9` ou `10-12`, avec `line` ou `lines`.
fn decrire_lignes(lignes: &[u64]) -> String {
    let mut plages: Vec<(u64, u64)> = Vec::new();
    for &l in lignes {
        match plages.last_mut() {
            Some(p) if p.1 + 1 == l => p.1 = l,
            _ => plages.push((l, l)),
        }
    }
    let texte: Vec<String> = plages
        .iter()
        .map(|&(a, b)| {
            if a == b {
                a.to_string()
            } else {
                format!("{a}-{b}")
            }
        })
        .collect();
    let pluriel = plages.len() > 1 || plages.iter().any(|p| p.0 != p.1);
    format!(
        "{} {}",
        if pluriel { "lines" } else { "line" },
        texte.join(", ")
    )
}

/// Lit un `WorkspaceEdit` : les fichiers touchés, dans l'ordre, avec leurs modifications.
fn lire(
    edit: &Value,
    projet: &Path,
    texte_de: &dyn Fn(&str) -> Option<String>,
) -> Result<Vec<Fichier>, String> {
    let mut demandes: Vec<(String, Vec<Value>)> = Vec::new();
    if let Some(l) = edit["documentChanges"].as_array() {
        for c in l {
            if c.get("kind").is_some() {
                return Err(texte_seul());
            }
            let uri = c.pointer("/textDocument/uri").and_then(Value::as_str);
            let edits = c["edits"].as_array();
            let (Some(uri), Some(edits)) = (uri, edits) else {
                return Err(texte_seul());
            };
            demandes.push((uri.to_string(), edits.clone()));
        }
    } else if let Some(m) = edit["changes"].as_object() {
        for (uri, edits) in m {
            demandes.push((uri.clone(), edits.as_array().cloned().unwrap_or_default()));
        }
    }
    let mut fichiers: Vec<Fichier> = Vec::new();
    for (uri, edits) in demandes {
        if edits.is_empty() {
            continue;
        }
        let chemin = url::Url::parse(&uri)
            .ok()
            .and_then(|u| u.to_file_path().ok())
            .ok_or_else(|| format!("Not applied: {uri} is not a file."))?;
        let rel = chemin_du_projet(projet, &chemin).ok_or_else(|| {
            format!(
                "Not applied: {} is outside the project and its worktrees.",
                chemin.display()
            )
        })?;
        if let Some(f) = fichiers.iter_mut().find(|f| f.chemin == rel) {
            f.edits.extend(edits);
            continue;
        }
        let texte = texte_de(&uri)
            .ok_or_else(|| format!("Not applied: {} cannot be read.", chemin.display()))?;
        fichiers.push(Fichier {
            chemin: rel,
            texte,
            edits,
        });
    }
    Ok(fichiers)
}

/// Applique `edit` : tout est vérifié, puis chaque fichier est écrit. `texte_de(uri)` donne le
/// texte que voit le serveur. Résultat : `Modified n files (m edits):` et une ligne par fichier,
/// ou `No changes.`.
pub fn appliquer(
    edit: &Value,
    projet: &Path,
    texte_de: &dyn Fn(&str) -> Option<String>,
) -> Result<String, String> {
    let fichiers = lire(edit, projet, texte_de)?;
    if fichiers.is_empty() {
        return Ok("No changes.".to_string());
    }
    let mut neufs = Vec::new();
    for f in &fichiers {
        neufs.push(appliquer_texte(&f.texte, &f.edits)?);
    }
    for (f, (texte, _)) in fichiers.iter().zip(&neufs) {
        fichiers::ecrire(projet, &f.chemin, None, texte.as_bytes()).map_err(phrase)?;
    }
    let n = fichiers.len();
    let m: usize = fichiers.iter().map(|f| f.edits.len()).sum();
    let mut sortie = vec![format!(
        "Modified {n} file{} ({m} edit{}):",
        if n == 1 { "" } else { "s" },
        if m == 1 { "" } else { "s" }
    )];
    for (f, (_, lignes)) in fichiers.iter().zip(&neufs) {
        sortie.push(format!("{}: {}", f.chemin, decrire_lignes(lignes)));
    }
    Ok(sortie.join("\n"))
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;
    use serde_json::json;

    fn uri(p: &Path, f: &str) -> String {
        url::Url::from_file_path(p.join(f)).unwrap().to_string()
    }

    fn dossier(nom: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("modif-{nom}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("src")).unwrap();
        d.canonicalize().unwrap()
    }

    fn edit(l: u64, a: u64, b: u64, t: &str) -> Value {
        json!({"range": {"start": {"line": l, "character": a}, "end": {"line": l, "character": b}}, "newText": t})
    }

    #[test]
    fn REQ238_AC1_deux_fichiers_lignes_du_nouveau_texte_et_plages() {
        let d = dossier("ac1");
        std::fs::write(d.join("src/a.rs"), "x\naide\nz\naide\n").unwrap();
        std::fs::write(d.join("src/b.rs"), "é aide\n").unwrap();
        let e = json!({"changes": {
            uri(&d, "src/a.rs"): [edit(1, 0, 4, "aider"), edit(3, 0, 4, "aider\naider")],
            uri(&d, "src/b.rs"): [edit(0, 2, 6, "aider")],
        }});
        let lire = |u: &str| {
            url::Url::parse(u)
                .ok()?
                .to_file_path()
                .ok()
                .and_then(|p| std::fs::read_to_string(p).ok())
        };
        let r = appliquer(&e, &d, &lire).unwrap();
        assert_eq!(
            r,
            "Modified 2 files (3 edits):\nsrc/a.rs: lines 2, 4-5\nsrc/b.rs: line 1"
        );
        assert_eq!(
            std::fs::read_to_string(d.join("src/a.rs")).unwrap(),
            "x\naider\nz\naider\naider\n"
        );
        assert_eq!(
            std::fs::read_to_string(d.join("src/b.rs")).unwrap(),
            "é aider\n"
        );
    }

    #[test]
    fn REQ238_AC3_hors_du_projet_operation_de_fichier_et_vide_n_ecrivent_rien() {
        let d = dossier("ac3");
        std::fs::write(d.join("src/a.rs"), "aide\n").unwrap();
        let lire = |_: &str| Some("aide\n".to_string());
        let hors = json!({"changes": {
            uri(&d, "src/a.rs"): [edit(0, 0, 4, "aider")],
            "file:///usr/lib/rust/lib.rs": [edit(0, 0, 1, "x")],
        }});
        assert_eq!(
            appliquer(&hors, &d, &lire).unwrap_err(),
            "Not applied: /usr/lib/rust/lib.rs is outside the project and its worktrees."
        );
        let creation = json!({"documentChanges": [
            {"textDocument": {"uri": uri(&d, "src/a.rs"), "version": null}, "edits": [edit(0, 0, 4, "aider")]},
            {"kind": "create", "uri": uri(&d, "src/neuf.rs")},
        ]});
        assert_eq!(
            appliquer(&creation, &d, &lire).unwrap_err(),
            "Not applied: only text edits are supported."
        );
        assert_eq!(
            std::fs::read_to_string(d.join("src/a.rs")).unwrap(),
            "aide\n"
        );
        assert!(!d.join("src/neuf.rs").exists());
        for vide in [json!(null), json!({}), json!({"changes": {}})] {
            assert_eq!(appliquer(&vide, &d, &lire).unwrap(), "No changes.");
        }
    }

    #[test]
    fn REQ238_AC1_lignes_entieres_ne_comptent_pas_la_ligne_apres_le_dernier_saut() {
        let d = dossier("entieres");
        let lire = |_: &str| Some("a\nb\nc\nd\ne\nf\n".to_string());
        let entiere = json!({"range": {"start": {"line": 4, "character": 0}, "end": {"line": 5, "character": 0}}, "newText": "x\n"});
        let e = json!({"changes": {uri(&d, "src/a.rs"): [entiere]}});
        assert_eq!(
            appliquer(&e, &d, &lire).unwrap(),
            "Modified 1 file (1 edit):\nsrc/a.rs: line 5"
        );
        assert_eq!(
            std::fs::read_to_string(d.join("src/a.rs")).unwrap(),
            "a\nb\nc\nd\nx\nf\n"
        );
    }

    #[test]
    fn REQ238_AC1_modifications_qui_se_chevauchent_refusees() {
        let d = dossier("chevauche");
        let lire = |_: &str| Some("abcdef\n".to_string());
        let e = json!({"changes": {uri(&d, "src/a.rs"): [edit(0, 0, 3, "x"), edit(0, 2, 4, "y")]}});
        assert!(appliquer(&e, &d, &lire).unwrap_err().contains("overlap"));
    }
}
