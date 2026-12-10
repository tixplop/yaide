//! Suivi des graphiques de Yaide par le serveur (REQ-280) : quand un fichier cité par une plage
//! change de contenu, l'image est redessinée en silence, réglages inchangés.

use super::{fichiers_cites, parametres_de, redessiner};
use crate::agent::declencheurs::marcher;
use crate::fichiers;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::path::Path;
use std::time::SystemTime;

/// Une image vue : sa taille et sa date au dernier relevé, et le contenu de ses sources
/// (`None` : fichier absent ou illisible). Sans source, l'image n'est jamais redessinée.
struct Image {
    taille: u64,
    date: Option<SystemTime>,
    sources: Vec<(String, Option<u64>)>,
}

#[derive(Default)]
pub struct Suivi {
    images: HashMap<String, Image>,
    /// Pour chaque source : sa version (taille et date) et l'empreinte de son contenu à ce moment.
    contenus: HashMap<String, (Option<String>, Option<u64>)>,
}

fn est_image(rel: &str) -> bool {
    let bas = rel.to_lowercase();
    bas.ends_with(".svg") || bas.ends_with(".png")
}

impl Suivi {
    /// Empreinte du contenu d'une source, recalculée seulement si sa taille ou sa date a changé.
    fn empreinte(&mut self, projet: &Path, fichier: &str) -> Option<u64> {
        let version = fichiers::versions(projet, &[fichier])
            .ok()
            .and_then(|mut v| v.pop()?.1);
        if let Some((v, h)) = self.contenus.get(fichier) {
            if *v == version {
                return *h;
            }
        }
        let hash = fichiers::lire_octets(projet, fichier).ok().map(|(o, _)| {
            let mut h = DefaultHasher::new();
            o.hash(&mut h);
            h.finish()
        });
        self.contenus.insert(fichier.into(), (version, hash));
        hash
    }

    /// Une passe : relève les images du projet, redessine celles dont une source a changé.
    /// Une image n'est relue que si sa taille ou sa date a changé ; une image vue pour la
    /// première fois est redessinée si une de ses sources est plus récente qu'elle.
    pub fn passer(&mut self, projet: &Path) {
        let mut anciennes = std::mem::take(&mut self.images);
        for e in marcher(projet, "") {
            let rel = e
                .path()
                .strip_prefix(projet)
                .unwrap_or(e.path())
                .to_string_lossy()
                .into_owned();
            if !est_image(&rel) {
                continue;
            }
            let Ok(m) = e.metadata() else {
                continue;
            };
            let (taille, date) = (m.len(), m.modified().ok());
            let ancienne = anciennes.remove(&rel);
            let mut image = match ancienne {
                Some(a) if a.taille == taille && a.date == date => a,
                autre => {
                    let sources = fichiers::lire_octets(projet, &rel)
                        .ok()
                        .and_then(|(o, _)| parametres_de(&o))
                        .map(|p| fichiers_cites(&p))
                        .unwrap_or_default();
                    let sources = sources
                        .into_iter()
                        .map(|f| {
                            let h = self.empreinte(projet, &f);
                            (f, h)
                        })
                        .collect::<Vec<_>>();
                    let plus_recente = autre.is_none()
                        && sources.iter().any(|(f, _)| {
                            let d = std::fs::metadata(projet.join(f)).and_then(|m| m.modified());
                            matches!((d.ok(), date), (Some(d), Some(i)) if d > i)
                        });
                    let mut image = Image {
                        taille,
                        date,
                        sources,
                    };
                    if plus_recente {
                        Self::redessiner(projet, &rel, &mut image);
                    }
                    self.images.insert(rel, image);
                    continue;
                }
            };
            let mut change = false;
            for (f, avant) in image.sources.iter_mut() {
                let h = self.empreinte(projet, f);
                if h != *avant {
                    *avant = h;
                    change = true;
                }
            }
            if change {
                Self::redessiner(projet, &rel, &mut image);
            }
            self.images.insert(rel, image);
        }
    }

    /// Redessine en silence : un échec laisse l'image et ses réglages, la source peut revenir.
    fn redessiner(projet: &Path, rel: &str, image: &mut Image) {
        if matches!(redessiner(projet, rel), Ok(true)) {
            if let Ok(m) = std::fs::metadata(projet.join(rel)) {
                image.taille = m.len();
                image.date = m.modified().ok();
            }
        }
    }
}
