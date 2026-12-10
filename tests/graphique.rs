//! Routes `/api/graphique` (REQ-273, REQ-274) : écrire, lire, rafraîchir.
use super::classeur::{lancer, lancer_avec, Rep, Serveur};
use serde_json::{json, Value};
use std::time::{Duration, Instant, SystemTime};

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

// REQ-280 : le serveur redessine les graphiques dont une source a changé.

const VITE: &[(&str, &str)] = &[("YAIDE_INTERVALLE_BASE_MS", "100")];

fn serie_csv() -> Value {
    json!({"type": "bar", "title": "Ventes", "series": [
        {"name": "ventes", "file": "ventes.csv", "range": "B2:B4"}
    ]})
}

fn serie_xlsx() -> Value {
    json!({"type": "bar", "series": [{"file": "calc.xlsx", "sheet": "Stats", "range": "B2:B4"}]})
}

fn csv_avec_b2(s: &Serveur, b2: i32) {
    let texte = format!("mois,ventes\njan,{b2}\nfév,20\nmar,15\n");
    std::fs::write(s.projet.join("ventes.csv"), texte).unwrap();
}

/// Ce que dessine `parametres` avec les sources du moment : une image témoin écrite sous `nom`.
fn temoin(s: &Serveur, nom: &str, parametres: Value) -> Vec<u8> {
    let r = s.ecrire_graphique(nom, parametres, true);
    assert_eq!(r.code, 200, "{}", r.texte());
    s.octets(nom)
}

/// Attend (au plus 5 s) que `chemin` soit identique au témoin.
fn attendre_egal(s: &Serveur, chemin: &str, attendu: &[u8]) {
    let fin = Instant::now() + Duration::from_secs(5);
    while Instant::now() < fin {
        if s.octets(chemin) == attendu {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("{chemin} n'a pas été redessiné en moins de 5 s");
}

fn date(s: &Serveur, chemin: &str) -> SystemTime {
    std::fs::metadata(s.projet.join(chemin))
        .unwrap()
        .modified()
        .unwrap()
}

/// Le serveur a fait au moins quelques passes (intervalle de 100 ms).
fn laisser_passer() {
    std::thread::sleep(Duration::from_millis(1500));
}

#[test]
fn req280_ac1_source_csv_changee_redessine_svg_et_png_avec_les_memes_parametres() {
    let s = lancer_avec("graphique-suivi-ac1", VITE);
    csv_avec_b2(&s, 10);
    for (nom, p) in [("g/v.svg", serie_csv()), ("g/v.png", serie_csv())] {
        assert_eq!(s.ecrire_graphique(nom, p, false).code, 200);
    }
    let avant = s.octets("g/v.svg");
    let params = corps(&s.lire_graphique("g/v.svg"));

    csv_avec_b2(&s, 30);
    let svg = temoin(&s, "t/v.svg", serie_csv());
    let png = temoin(&s, "t/v.png", serie_csv());
    assert_ne!(svg, avant);
    attendre_egal(&s, "g/v.svg", &svg);
    attendre_egal(&s, "g/v.png", &png);
    assert_eq!(corps(&s.lire_graphique("g/v.svg")), params);
}

#[test]
fn req280_ac2_rien_d_ecrit_si_le_dessin_est_identique_ou_sans_plage() {
    let s = lancer_avec("graphique-suivi-ac2", VITE);
    csv_avec_b2(&s, 10);
    let sin = json!({"type": "line", "series": [{"function": "sin(x)", "from": 0, "to": 3}]});
    assert_eq!(s.ecrire_graphique("g/sin.svg", sin, false).code, 200);
    assert_eq!(s.ecrire_graphique("g/v.svg", serie_csv(), false).code, 200);
    let (sin_octets, sin_date) = (s.octets("g/sin.svg"), date(&s, "g/sin.svg"));
    let (v_octets, v_date) = (s.octets("g/v.svg"), date(&s, "g/v.svg"));

    // Réécrit à l'identique, puis changé hors de la plage citée.
    csv_avec_b2(&s, 10);
    laisser_passer();
    std::fs::write(
        s.projet.join("ventes.csv"),
        "mois,ventes\njan,10\nfév,20\nmar,15\navr,99\n",
    )
    .unwrap();
    laisser_passer();
    assert_eq!(s.octets("g/v.svg"), v_octets);
    assert_eq!(date(&s, "g/v.svg"), v_date);
    assert_eq!(s.octets("g/sin.svg"), sin_octets);
    assert_eq!(date(&s, "g/sin.svg"), sin_date);

    // Témoin : un vrai changement est bien redessiné, donc la surveillance tournait.
    csv_avec_b2(&s, 30);
    let neuf = temoin(&s, "t/v.svg", serie_csv());
    attendre_egal(&s, "g/v.svg", &neuf);
    assert_eq!(s.octets("g/sin.svg"), sin_octets);
    assert_eq!(date(&s, "g/sin.svg"), sin_date);
}

#[test]
fn req280_ac3_source_absente_ou_invalide_laisse_l_image_et_les_parametres() {
    let s = lancer_avec("graphique-suivi-ac3", VITE);
    csv_avec_b2(&s, 10);
    s.poser("calc.xlsx", "calc.xlsx");
    assert_eq!(s.ecrire_graphique("g/v.svg", serie_csv(), false).code, 200);
    assert_eq!(
        s.ecrire_graphique("g/stats.svg", serie_xlsx(), false).code,
        200
    );
    let (v, stats) = (s.octets("g/v.svg"), s.octets("g/stats.svg"));

    std::fs::remove_file(s.projet.join("ventes.csv")).unwrap();
    // Feuille « Stats » renommée : le classeur n'a plus que d'autres feuilles.
    s.poser("vide.xlsx", "calc.xlsx");
    laisser_passer();
    assert_eq!(s.octets("g/v.svg"), v);
    assert_eq!(s.octets("g/stats.svg"), stats);
    assert!(String::from_utf8(v).unwrap().contains("yaide-graphique"));

    // La source revient avec B2 = 40.
    csv_avec_b2(&s, 40);
    let neuf = temoin(&s, "t/v.svg", serie_csv());
    attendre_egal(&s, "g/v.svg", &neuf);
    assert_eq!(s.octets("g/stats.svg"), stats);
}

#[test]
fn req280_ac4_changement_pendant_l_arret_copies_et_dossier_ignore() {
    let mut s = lancer_avec("graphique-suivi-ac4", VITE);
    let git = std::process::Command::new("git")
        .args(["init", "-q"])
        .arg(&s.projet)
        .status()
        .unwrap();
    assert!(git.success());
    std::fs::write(s.projet.join(".gitignore"), "ignore/\n").unwrap();
    csv_avec_b2(&s, 10);
    assert_eq!(s.ecrire_graphique("g/v.svg", serie_csv(), false).code, 200);
    assert_eq!(
        s.ecrire_graphique("ignore/v.svg", serie_csv(), false).code,
        200
    );
    let ignore = s.octets("ignore/v.svg");

    // Yaide arrêté, source changée, Yaide relancé.
    s.arreter();
    csv_avec_b2(&s, 30);
    s.relancer();
    let neuf = temoin(&s, "t/v.svg", serie_csv());
    attendre_egal(&s, "g/v.svg", &neuf);

    // Une copie faite par un shell est suivie comme l'original.
    std::fs::copy(s.projet.join("g/v.svg"), s.projet.join("g/copie.svg")).unwrap();
    laisser_passer();
    csv_avec_b2(&s, 50);
    let neuf = temoin(&s, "t/v.svg", serie_csv());
    attendre_egal(&s, "g/v.svg", &neuf);
    attendre_egal(&s, "g/copie.svg", &neuf);
    assert_eq!(s.octets("ignore/v.svg"), ignore);
}
