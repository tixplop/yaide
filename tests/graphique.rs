//! Routes `/api/graphique` (REQ-273, REQ-274) : écrire, lire, rafraîchir.
use super::classeur::{lancer, Rep, Serveur};
use serde_json::{json, Value};

fn enc(s: &str) -> String {
    s.replace('/', "%2F")
}

fn corps(rep: &Rep) -> Value {
    serde_json::from_slice(&rep.corps).unwrap_or_else(|_| panic!("pas du JSON : {}", rep.texte()))
}

impl Serveur {
    fn ecrire_graphique(&self, chemin: &str, parametres: Value, remplacer: bool) -> Rep {
        let c = json!({"chemin": chemin, "parametres": parametres, "remplacer": remplacer});
        self.appel("POST", "/api/graphique", c.to_string().as_bytes())
    }
    fn lire_graphique(&self, chemin: &str) -> Rep {
        self.appel(
            "GET",
            &format!("/api/graphique?chemin={}", enc(chemin)),
            b"",
        )
    }
    fn rafraichir_graphique(&self, chemin: &str) -> Rep {
        let url = format!("/api/graphique/rafraichir?chemin={}", enc(chemin));
        self.appel("POST", &url, b"")
    }
    fn octets(&self, chemin: &str) -> Vec<u8> {
        std::fs::read(self.projet.join(chemin)).unwrap()
    }
}

fn depuis_csv() -> Value {
    json!({"type": "line", "title": "Ventes", "x_label": "Mois", "series": [
        {"name": "ventes", "file": "ventes.csv", "range": "B2:B4"},
        {"name": "carré", "function": "x^2", "from": 0, "to": 3}
    ]})
}

fn poser_csv(s: &Serveur) {
    std::fs::write(
        s.projet.join("ventes.csv"),
        "mois,ventes\njan,10\nfév,20\nmar,15\n",
    )
    .unwrap();
}

#[test]
fn req273_ac4_ecriture_refus_et_nom_deja_pris() {
    let s = lancer("graphique-ecriture");
    poser_csv(&s);
    let r = s.ecrire_graphique("g/v.svg", depuis_csv(), false);
    assert_eq!(r.code, 200, "{}", r.texte());
    assert_eq!(corps(&r), json!({"chemin": "g/v.svg"}));
    let svg = String::from_utf8(s.octets("g/v.svg")).unwrap();
    assert!(svg.contains("<metadata id=\"yaide-graphique\">"));

    // Le fichier existe, `remplacer` faux : 409, le fichier n'a pas changé.
    let avant = s.octets("g/v.svg");
    let r = s.ecrire_graphique("g/v.svg", depuis_csv(), false);
    assert_eq!(r.code, 409, "{}", r.texte());
    assert_eq!(
        corps(&r)["message"],
        "Ce nom est déjà pris. Choisissez-en un autre."
    );
    assert_eq!(s.octets("g/v.svg"), avant);
    assert_eq!(s.ecrire_graphique("g/v.svg", depuis_csv(), true).code, 200);

    // Refus : 400 avec la partie en cause, rien n'est écrit.
    let faux = json!({"type": "line", "series": [
        {"values": [1, 2]},
        {"function": "sin(", "from": 0, "to": 3}
    ]});
    let r = s.ecrire_graphique("g/faux.svg", faux, false);
    assert_eq!(r.code, 400, "{}", r.texte());
    let c = corps(&r);
    assert_eq!(c["partie"], "serie-2");
    assert!(c["message"].as_str().unwrap().starts_with("Série 2 : "));
    assert!(!s.projet.join("g/faux.svg").exists());

    // Corps illisible : 400, pas de panique.
    let r = s.appel("POST", "/api/graphique", b"{ pas du json");
    assert_eq!(r.code, 400);
    assert!(corps(&r)["message"].is_string());
}

#[test]
fn req274_ac3_lecture_et_autre_chemin_laisse_l_ancienne_image() {
    let s = lancer("graphique-autre-chemin");
    poser_csv(&s);
    assert_eq!(s.ecrire_graphique("g/v.svg", depuis_csv(), false).code, 200);
    let r = s.lire_graphique("g/v.svg");
    assert_eq!(r.code, 200, "{}", r.texte());
    let p = &corps(&r)["parametres"];
    assert_eq!(p["type"], "line");
    assert_eq!(p["x_label"], "Mois");
    assert_eq!(p["series"][1]["function"], "x^2");

    let ancienne = s.octets("g/v.svg");
    let mut modif = p.clone();
    modif["type"] = json!("area");
    modif["series"][1]["function"] = json!("cos(x)");
    modif["series"][0] = json!({"values": [1, 2, 3]});
    let r = s.ecrire_graphique("g/w.svg", modif.clone(), false);
    assert_eq!(r.code, 200, "{}", r.texte());
    assert_eq!(s.octets("g/v.svg"), ancienne);
    let relu = corps(&s.lire_graphique("g/w.svg"));
    assert_eq!(relu["parametres"]["type"], "area");
    assert_eq!(relu["parametres"]["series"][1]["function"], "cos(x)");
}

#[test]
fn req274_ac4_sources_disparues_feuille_renommee_et_fonction_seule() {
    let s = lancer("graphique-sources");
    poser_csv(&s);
    s.poser("calc.xlsx", "calc.xlsx");
    let ecrit = |chemin: &str, p: Value| {
        let r = s.ecrire_graphique(chemin, p, false);
        assert_eq!(r.code, 200, "{}", r.texte());
    };
    ecrit("v.svg", depuis_csv());
    ecrit(
        "stats.svg",
        json!({"type": "bar", "series": [{"file": "calc.xlsx", "sheet": "Stats", "range": "B2:B4"}]}),
    );
    ecrit(
        "sin.svg",
        json!({"type": "line", "series": [{"function": "sin(x)", "from": 0, "to": 3}]}),
    );
    std::fs::write(
        s.projet.join("plain.svg"),
        "<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
    )
    .unwrap();
    assert_eq!(
        corps(&s.lire_graphique("plain.svg")),
        json!({"aucun": true})
    );

    // Feuille renommée : erreur au rafraîchissement, réglages gardés.
    s.poser("vide.xlsx", "calc.xlsx");
    let r = s.rafraichir_graphique("stats.svg");
    assert_eq!(r.code, 400, "{}", r.texte());
    assert_eq!(
        corps(&r)["message"],
        "Série 1 : la feuille Stats n'existe pas dans calc.xlsx"
    );
    assert_eq!(
        corps(&s.lire_graphique("stats.svg"))["parametres"]["series"][0]["sheet"],
        "Stats"
    );

    // Graphique de la seule fonction : rien n'est retiré.
    assert!(corps(&s.lire_graphique("sin.svg"))["parametres"].is_object());

    // Source supprimée : réglages retirés, le dessin reste.
    let avant = String::from_utf8(s.octets("v.svg")).unwrap();
    std::fs::remove_file(s.projet.join("ventes.csv")).unwrap();
    let r = s.lire_graphique("v.svg");
    assert_eq!(r.code, 200, "{}", r.texte());
    assert_eq!(
        corps(&r),
        json!({"simple": true,
               "message": "Les sources de v.svg n'existent plus : c'est maintenant une simple image."})
    );
    let apres = String::from_utf8(s.octets("v.svg")).unwrap();
    assert!(!apres.contains("yaide-graphique"));
    assert!(apres.contains("<svg") && apres.len() < avant.len());
    assert_eq!(corps(&s.lire_graphique("v.svg")), json!({"aucun": true}));
}
