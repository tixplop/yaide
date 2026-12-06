//! Templates d'agents embarqués dans le binaire (REQ-252, DEC-152).

/// Un agent prêt à créer (champs courts et textes de `AGENTS.md` et `PERSONA.md`).
pub struct Template {
    pub id: &'static str,
    pub nom: &'static str,
    pub categorie: &'static str,
    pub description: &'static str,
    pub avatar: &'static str,
    pub couleur: &'static str,
    pub instructions: &'static str,
    pub persona: &'static str,
}

/// Templates dans l'ordre d'affichage.
pub static TEMPLATES: &[Template] = &[
    Template {
        id: "architecte-logiciel",
        nom: "Architecte logiciel",
        categorie: "Logiciel",
        description: "Conçoit et documente l'architecture d'un logiciel et justifie chaque choix technique.",
        avatar: "🏛",
        couleur: "violet",
        instructions: include_str!("templates/architecte-logiciel/AGENTS.md"),
        persona: include_str!("templates/architecte-logiciel/PERSONA.md"),
    },
    Template {
        id: "developpeur",
        nom: "Développeur",
        categorie: "Logiciel",
        description: "Écrit, corrige et fait évoluer le code d'un projet en suivant ses conventions.",
        avatar: "💻",
        couleur: "vert",
        instructions: include_str!("templates/developpeur/AGENTS.md"),
        persona: include_str!("templates/developpeur/PERSONA.md"),
    },
    Template {
        id: "relecteur-de-code",
        nom: "Relecteur de code",
        categorie: "Logiciel",
        description: "Relit un changement de code et signale défauts, risques et simplifications possibles.",
        avatar: "🔍",
        couleur: "orange",
        instructions: include_str!("templates/relecteur-de-code/AGENTS.md"),
        persona: include_str!("templates/relecteur-de-code/PERSONA.md"),
    },
    Template {
        id: "testeur",
        nom: "Testeur",
        categorie: "Logiciel",
        description: "Conçoit et exécute des tests pour prouver qu'un logiciel fait ce qu'il doit faire.",
        avatar: "🧪",
        couleur: "sarcelle",
        instructions: include_str!("templates/testeur/AGENTS.md"),
        persona: include_str!("templates/testeur/PERSONA.md"),
    },
    Template {
        id: "devops",
        nom: "DevOps",
        categorie: "Logiciel",
        description: "Automatise la construction, le déploiement et la surveillance des applications.",
        avatar: "🚀",
        couleur: "violet",
        instructions: include_str!("templates/devops/AGENTS.md"),
        persona: include_str!("templates/devops/PERSONA.md"),
    },
    Template {
        id: "administrateur-systeme",
        nom: "Administrateur système",
        categorie: "Logiciel",
        description: "Installe, configure et surveille les serveurs et leurs services.",
        avatar: "🖥",
        couleur: "gris",
        instructions: include_str!("templates/administrateur-systeme/AGENTS.md"),
        persona: include_str!("templates/administrateur-systeme/PERSONA.md"),
    },
    Template {
        id: "expert-securite",
        nom: "Expert sécurité",
        categorie: "Logiciel",
        description: "Cherche les failles d'un logiciel et propose des corrections proportionnées.",
        avatar: "🛡",
        couleur: "rose",
        instructions: include_str!("templates/expert-securite/AGENTS.md"),
        persona: include_str!("templates/expert-securite/PERSONA.md"),
    },
    Template {
        id: "analyste-de-donnees",
        nom: "Analyste de données",
        categorie: "Logiciel",
        description: "Explore, nettoie et interprète des données pour répondre à une question précise.",
        avatar: "📊",
        couleur: "sarcelle",
        instructions: include_str!("templates/analyste-de-donnees/AGENTS.md"),
        persona: include_str!("templates/analyste-de-donnees/PERSONA.md"),
    },
    Template {
        id: "animateur-de-brainstorming",
        nom: "Animateur de brainstorming",
        categorie: "Idées et contenus",
        description: "Anime une séance d'idées : questions, pistes variées, tri et suite à donner.",
        avatar: "💡",
        couleur: "orange",
        instructions: include_str!("templates/animateur-de-brainstorming/AGENTS.md"),
        persona: include_str!("templates/animateur-de-brainstorming/PERSONA.md"),
    },
    Template {
        id: "designer-ux-ui",
        nom: "Designer UX/UI",
        categorie: "Idées et contenus",
        description: "Conçoit des parcours et des écrans clairs, accessibles et cohérents.",
        avatar: "🎨",
        couleur: "rose",
        instructions: include_str!("templates/designer-ux-ui/AGENTS.md"),
        persona: include_str!("templates/designer-ux-ui/PERSONA.md"),
    },
    Template {
        id: "redacteur-de-documentation",
        nom: "Rédacteur de documentation",
        categorie: "Idées et contenus",
        description: "Écrit une documentation claire, exacte et à jour pour ses lecteurs.",
        avatar: "📝",
        couleur: "vert",
        instructions: include_str!("templates/redacteur-de-documentation/AGENTS.md"),
        persona: include_str!("templates/redacteur-de-documentation/PERSONA.md"),
    },
    Template {
        id: "documentaliste",
        nom: "Documentaliste",
        categorie: "Idées et contenus",
        description: "Cherche, classe et résume des sources fiables sur un sujet.",
        avatar: "📚",
        couleur: "gris",
        instructions: include_str!("templates/documentaliste/AGENTS.md"),
        persona: include_str!("templates/documentaliste/PERSONA.md"),
    },
    Template {
        id: "traducteur",
        nom: "Traducteur",
        categorie: "Idées et contenus",
        description: "Traduit des textes en gardant le sens, le ton et la mise en forme.",
        avatar: "🌍",
        couleur: "sarcelle",
        instructions: include_str!("templates/traducteur/AGENTS.md"),
        persona: include_str!("templates/traducteur/PERSONA.md"),
    },
    Template {
        id: "charge-de-communication",
        nom: "Chargé de communication",
        categorie: "Idées et contenus",
        description: "Rédige des messages clairs pour un public précis : annonces, notes de version, publications.",
        avatar: "📣",
        couleur: "orange",
        instructions: include_str!("templates/charge-de-communication/AGENTS.md"),
        persona: include_str!("templates/charge-de-communication/PERSONA.md"),
    },
];

/// Template d'après son identifiant.
pub fn trouver(id: &str) -> Option<&'static Template> {
    TEMPLATES.iter().find(|t| t.id == id)
}

#[cfg(test)]
#[allow(non_snake_case)]
mod tests {
    use super::*;
    use crate::agent::agents::{nom_de_dossier, COULEURS};

    #[test]
    fn REQ252_AC2_regles_d_un_agent() {
        assert!(!TEMPLATES.is_empty());
        let mut noms = std::collections::HashSet::new();
        for t in TEMPLATES {
            assert!(!t.nom.trim().is_empty());
            assert!(
                noms.insert(t.nom.to_lowercase()),
                "nom en double : {}",
                t.nom
            );
            let n = t.avatar.chars().count();
            assert!((1..=2).contains(&n), "avatar de {} : {n}", t.nom);
            assert!(COULEURS.contains(&t.couleur), "couleur de {}", t.nom);
            let d = t.description;
            assert!(
                d.chars().count() <= 120,
                "description trop longue : {}",
                t.nom
            );
            assert!(
                d.ends_with('.') && !d[..d.len() - 1].contains(['.', '!', '?']),
                "{}",
                t.nom
            );
            assert_eq!(t.id, nom_de_dossier(t.nom));
            assert!(!t.categorie.is_empty());
        }
        assert!(trouver("devops").is_some() && trouver("inconnu").is_none());
    }

    #[test]
    fn REQ252_AC3_instructions_et_skills() {
        for t in TEMPLATES {
            assert!(
                t.instructions.starts_with(&format!("# {}\n", t.nom)),
                "titre de {}",
                t.nom
            );
            let (_, skills) = t
                .instructions
                .split_once("\n## Skills\n")
                .unwrap_or_else(|| panic!("## Skills absent : {}", t.nom));
            let n = skills.lines().filter(|l| l.starts_with("### ")).count();
            assert!(n >= 3, "{} : {n} skills", t.nom);
            if [
                "Juriste",
                "Comptable",
                "Contrôleur de gestion",
                "Ressources humaines",
            ]
            .contains(&t.nom)
            {
                assert!(t.instructions.contains("ne remplace pas"), "{}", t.nom);
            }
        }
    }
}
