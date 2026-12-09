//! Graphiques (REQ-270, DEC-165) : paramètres, validation et données prêtes au dessin.
//! Le dessin SVG est dans `svg.rs`, les échelles dans `axes.rs`. Commun aux outils des
//! agents et aux routes : aucune logique de graphique ailleurs.

pub mod axes;
pub mod fonction;
pub mod metadonnees;
pub mod plages;
pub mod png;
mod secteurs;
pub mod svg;

use serde::Deserialize;
use serde_json::Value;
use std::path::Path;

pub const MAX_SERIES: usize = 20;
pub const MAX_VALEURS: usize = 10_000;
/// Points calculés pour une série tirée d'une fonction (REQ-271).
const POINTS_FONCTION: usize = 200;

/// Origine des valeurs d'une série ou des catégories.
#[derive(Debug, Clone)]
pub enum Source {
    Values {
        values: Vec<Value>,
    },
    File {
        file: String,
        sheet: Option<String>,
        range: Option<String>,
    },
    Function {
        function: String,
        from: f64,
        to: f64,
    },
    /// Plus d'une des trois sources dans la même série.
    Plusieurs,
}

/// Champs d'une source tels qu'écrits : le choix de la source se fait après lecture,
/// pour repérer une série qui en a plusieurs.
#[derive(Deserialize)]
struct SourceBrute {
    values: Option<Vec<Value>>,
    file: Option<String>,
    sheet: Option<String>,
    range: Option<String>,
    function: Option<String>,
    from: Option<f64>,
    to: Option<f64>,
}

impl<'de> Deserialize<'de> for Source {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Source, D::Error> {
        use serde::de::Error;
        let b = SourceBrute::deserialize(d)?;
        let nb = [b.values.is_some(), b.file.is_some(), b.function.is_some()];
        if nb.iter().filter(|v| **v).count() > 1 {
            return Ok(Source::Plusieurs);
        }
        match b {
            SourceBrute {
                values: Some(values),
                ..
            } => Ok(Source::Values { values }),
            SourceBrute {
                file: Some(file),
                sheet,
                range,
                ..
            } => Ok(Source::File { file, sheet, range }),
            SourceBrute {
                function: Some(function),
                from: Some(from),
                to: Some(to),
                ..
            } => Ok(Source::Function { function, from, to }),
            SourceBrute {
                function: Some(_), ..
            } => Err(D::Error::custom("function needs `from` and `to`")),
            _ => Err(D::Error::custom(
                "a source needs `values`, `file` or `function`",
            )),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct Serie {
    pub name: Option<String>,
    #[serde(flatten)]
    pub source: Source,
}

/// Catégories : une liste de valeurs, ou une source.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum Categories {
    Liste(Vec<Value>),
    Source(Source),
}

fn vrai() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize)]
pub struct Parametres {
    #[serde(rename = "type")]
    pub type_: String,
    pub title: Option<String>,
    pub x_label: Option<String>,
    pub y_label: Option<String>,
    #[serde(default = "vrai")]
    pub legend: bool,
    pub categories: Option<Categories>,
    #[serde(default)]
    pub series: Vec<Serie>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Type {
    Line,
    Scatter,
    Area,
    Bar,
    Barh,
    StackedBar,
    Histogram,
    Pie,
    Donut,
}

const TYPES: [(&str, Type); 9] = [
    ("line", Type::Line),
    ("scatter", Type::Scatter),
    ("area", Type::Area),
    ("bar", Type::Bar),
    ("barh", Type::Barh),
    ("stacked_bar", Type::StackedBar),
    ("histogram", Type::Histogram),
    ("pie", Type::Pie),
    ("donut", Type::Donut),
];

impl Type {
    fn depuis_nom(nom: &str) -> Option<Type> {
        TYPES.iter().find(|(n, _)| *n == nom).map(|(_, t)| *t)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Svg,
    Png,
}

/// Partie des paramètres en cause dans un refus.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Partie {
    Serie(usize),
    Series,
    Categories,
    Type,
    Chemin,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Cause {
    TypeInconnu(String),
    AucuneSerie,
    TropDeSeries(usize),
    TropDeValeurs(usize),
    UneSerieSeulement(usize),
    ValeurNegative,
    Extension(String),
    SourceNonPrise,
    FichierAbsent(String),
    HorsProjet(String),
    ExtensionSource(String),
    FeuilleInconnue { feuille: String, fichier: String },
    PlageInvalide(String),
    PlageManquante,
    FichierIllisible(String),
    PlusieursSources,
    FonctionHorsType,
    Bornes,
    FonctionIllisible(usize),
    FonctionInconnue(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Erreur {
    pub partie: Partie,
    pub cause: Cause,
}

impl Erreur {
    fn nouvelle(partie: Partie, cause: Cause) -> Erreur {
        Erreur { partie, cause }
    }

    /// Message anglais (outils des agents).
    pub fn en(&self) -> String {
        let cause = match &self.cause {
            Cause::TypeInconnu(t) => format!(
                "unknown chart type \"{t}\" (expected {})",
                TYPES.map(|(n, _)| n).join(", ")
            ),
            Cause::AucuneSerie => "at least one series is required".into(),
            Cause::TropDeSeries(n) => format!("{n} series, at most {MAX_SERIES} allowed"),
            Cause::TropDeValeurs(n) => format!("{n} values, at most {MAX_VALEURS} allowed"),
            Cause::UneSerieSeulement(n) => format!("pie and donut take a single series, got {n}"),
            Cause::ValeurNegative => "pie and donut do not accept negative values".into(),
            Cause::Extension(e) => format!("path extension \"{e}\" is not .svg or .png"),
            Cause::SourceNonPrise => "this kind of source is not supported here".into(),
            Cause::FichierAbsent(f) => format!("file not found: {f}"),
            Cause::HorsProjet(f) => format!("the path {f} is outside the project"),
            Cause::ExtensionSource(f) => format!("{f} is not a .csv, .xlsx or .ods file"),
            Cause::FeuilleInconnue { feuille, fichier } => {
                format!("the sheet {feuille} does not exist in {fichier}")
            }
            Cause::PlageInvalide(r) => format!("invalid range: {r}"),
            Cause::PlageManquante => "`range` is required with `file`".into(),
            Cause::FichierIllisible(f) => format!("{f} cannot be read"),
            Cause::PlusieursSources => {
                "a series takes one source only: values, file or function".into()
            }
            Cause::FonctionHorsType => {
                "a function is only allowed in line, scatter and area charts".into()
            }
            Cause::Bornes => "`from` must be less than `to`".into(),
            Cause::FonctionIllisible(p) => {
                format!("unreadable function at character {p}. Example: sin(x)*2.")
            }
            Cause::FonctionInconnue(n) => {
                format!("unknown function \"{n}\". Available: {}.", fonction::noms())
            }
        };
        match &self.partie {
            Partie::Serie(n) => format!("series {n}: {cause}"),
            Partie::Categories => format!("categories: {cause}"),
            _ => cause,
        }
    }

    /// Message français (routes, interface).
    pub fn fr(&self) -> String {
        let cause = match &self.cause {
            Cause::TypeInconnu(t) => format!(
                "type de graphique inconnu « {t} » (attendu : {})",
                TYPES.map(|(n, _)| n).join(", ")
            ),
            Cause::AucuneSerie => "il faut au moins une série".into(),
            Cause::TropDeSeries(n) => format!("{n} séries, {MAX_SERIES} au plus"),
            Cause::TropDeValeurs(n) => format!("{n} valeurs, {MAX_VALEURS} au plus"),
            Cause::UneSerieSeulement(n) => {
                format!("les secteurs et l'anneau n'ont qu'une série, pas {n}")
            }
            Cause::ValeurNegative => {
                "les secteurs et l'anneau n'acceptent pas de valeur négative".into()
            }
            Cause::Extension(e) => format!("l'extension « {e} » n'est ni .svg ni .png"),
            Cause::SourceNonPrise => "ce genre de source n'est pas pris en charge ici".into(),
            Cause::FichierAbsent(f) => format!("fichier introuvable : {f}"),
            Cause::HorsProjet(f) => format!("le chemin {f} sort du projet"),
            Cause::ExtensionSource(f) => format!("{f} n'est ni un .csv, ni un .xlsx, ni un .ods"),
            Cause::FeuilleInconnue { feuille, fichier } => {
                format!("la feuille {feuille} n'existe pas dans {fichier}")
            }
            Cause::PlageInvalide(r) => format!("plage invalide : {r}"),
            Cause::PlageManquante => "`range` est requis avec `file`".into(),
            Cause::FichierIllisible(f) => format!("{f} est illisible"),
            Cause::PlusieursSources => {
                "une série n'a qu'une source : valeurs, fichier ou fonction".into()
            }
            Cause::FonctionHorsType => {
                "une fonction n'entre que dans les graphiques line, scatter et area".into()
            }
            Cause::Bornes => "`from` doit être inférieur à `to`".into(),
            Cause::FonctionIllisible(p) => {
                format!("fonction illisible au caractère {p}. Exemple : sin(x)*2.")
            }
            Cause::FonctionInconnue(n) => {
                format!(
                    "fonction inconnue « {n} ». Disponibles : {}.",
                    fonction::noms()
                )
            }
        };
        match &self.partie {
            Partie::Serie(n) => format!("Série {n} : {cause}"),
            Partie::Categories => format!("Catégories : {cause}"),
            _ => cause,
        }
    }
}

/// Série prête au dessin.
#[derive(Debug, Clone, PartialEq)]
pub struct SerieDonnees {
    pub nom: String,
    pub valeurs: Vec<Option<f64>>,
    /// Abscisses propres à la série (fonction de `x`, REQ-271) ; sinon celles du graphique.
    pub abscisses: Option<Vec<f64>>,
}

/// Graphique prêt au dessin.
#[derive(Debug, Clone, PartialEq)]
pub struct Donnees {
    pub type_: Type,
    pub titre: Option<String>,
    pub x_label: Option<String>,
    pub y_label: Option<String>,
    pub legende: bool,
    /// Texte des catégories (vide : abscisses 1, 2, 3…).
    pub categories: Vec<String>,
    /// Abscisses numériques, si l'axe des abscisses est à l'échelle.
    pub abscisses: Option<Vec<f64>>,
    pub series: Vec<SerieDonnees>,
}

/// Format et chemin d'écriture d'après l'extension (casse libre) ; sans extension : `.svg`.
pub fn format_du_chemin(chemin: &str) -> Result<(String, Format), Erreur> {
    let nom = chemin.rsplit('/').next().unwrap_or(chemin);
    match nom.rsplit_once('.') {
        None => Ok((format!("{chemin}.svg"), Format::Svg)),
        Some((_, ext)) if ext.eq_ignore_ascii_case("svg") => Ok((chemin.into(), Format::Svg)),
        Some((_, ext)) if ext.eq_ignore_ascii_case("png") => Ok((chemin.into(), Format::Png)),
        Some((_, ext)) => Err(Erreur::nouvelle(
            Partie::Chemin,
            Cause::Extension(format!(".{ext}")),
        )),
    }
}

fn nombre(v: &Value) -> Option<f64> {
    v.as_f64().filter(|x| x.is_finite())
}

fn texte(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        autre => autre.to_string(),
    }
}

/// Valide les paramètres et rend les données prêtes au dessin. Les plages de fichiers sont lues
/// dans `projet` ; tout refus survient avant le dessin et avant toute écriture.
pub fn resoudre(projet: &Path, p: &Parametres) -> Result<Donnees, Erreur> {
    let type_ = Type::depuis_nom(&p.type_)
        .ok_or_else(|| Erreur::nouvelle(Partie::Type, Cause::TypeInconnu(p.type_.clone())))?;
    if p.series.is_empty() {
        return Err(Erreur::nouvelle(Partie::Series, Cause::AucuneSerie));
    }
    if p.series.len() > MAX_SERIES {
        return Err(Erreur::nouvelle(
            Partie::Series,
            Cause::TropDeSeries(p.series.len()),
        ));
    }
    let circulaire = matches!(type_, Type::Pie | Type::Donut);
    if circulaire && p.series.len() > 1 {
        return Err(Erreur::nouvelle(
            Partie::Series,
            Cause::UneSerieSeulement(p.series.len()),
        ));
    }
    let mut series = Vec::new();
    for (i, s) in p.series.iter().enumerate() {
        let n = i + 1;
        let erreur = |cause| Erreur::nouvelle(Partie::Serie(n), cause);
        let mut abscisses_serie = None;
        let valeurs: Vec<Option<f64>> = match &s.source {
            Source::Values { values } => {
                if values.len() > MAX_VALEURS {
                    return Err(erreur(Cause::TropDeValeurs(values.len())));
                }
                values.iter().map(nombre).collect()
            }
            Source::Function { function, from, to } => {
                if !matches!(type_, Type::Line | Type::Scatter | Type::Area) {
                    return Err(erreur(Cause::FonctionHorsType));
                }
                if !(from.is_finite() && to.is_finite() && from < to) {
                    return Err(erreur(Cause::Bornes));
                }
                let expr = fonction::analyser(function).map_err(|e| {
                    erreur(match e {
                        fonction::ErreurFonction::Illisible(p) => Cause::FonctionIllisible(p),
                        fonction::ErreurFonction::Inconnue(nom) => Cause::FonctionInconnue(nom),
                    })
                })?;
                let (xs, ys) = fonction::echantillonner(&expr, *from, *to, POINTS_FONCTION);
                abscisses_serie = Some(xs);
                ys
            }
            Source::Plusieurs => return Err(erreur(Cause::PlusieursSources)),
            Source::File { file, sheet, range } => {
                let lues = plages::lire(projet, file, sheet.as_deref(), range.as_deref())
                    .map_err(erreur)?;
                lues.iter().map(nombre).collect()
            }
        };
        if circulaire && valeurs.iter().flatten().any(|v| *v < 0.0) {
            return Err(Erreur::nouvelle(Partie::Serie(n), Cause::ValeurNegative));
        }
        let nom = match s.name.as_deref() {
            Some(nom) if !nom.is_empty() => nom.to_string(),
            _ => format!("Série {n}"),
        };
        series.push(SerieDonnees {
            nom,
            valeurs,
            abscisses: abscisses_serie,
        });
    }
    let liste: Vec<Value> = match &p.categories {
        None => Vec::new(),
        Some(Categories::Liste(l)) | Some(Categories::Source(Source::Values { values: l })) => {
            l.clone()
        }
        Some(Categories::Source(Source::File { file, sheet, range })) => {
            plages::lire(projet, file, sheet.as_deref(), range.as_deref())
                .map_err(|c| Erreur::nouvelle(Partie::Categories, c))?
        }
        Some(Categories::Source(Source::Plusieurs)) => {
            return Err(Erreur::nouvelle(
                Partie::Categories,
                Cause::PlusieursSources,
            ))
        }
        Some(Categories::Source(Source::Function { .. })) => {
            return Err(Erreur::nouvelle(Partie::Categories, Cause::SourceNonPrise))
        }
    };
    if liste.len() > MAX_VALEURS {
        return Err(Erreur::nouvelle(
            Partie::Categories,
            Cause::TropDeValeurs(liste.len()),
        ));
    }
    let abscisses = if !liste.is_empty() && liste.iter().all(|v| nombre(v).is_some()) {
        Some(liste.iter().filter_map(nombre).collect())
    } else {
        None
    };
    Ok(Donnees {
        type_,
        titre: p.title.clone().filter(|t| !t.is_empty()),
        x_label: p.x_label.clone().filter(|t| !t.is_empty()),
        y_label: p.y_label.clone().filter(|t| !t.is_empty()),
        legende: p.legend,
        categories: liste.iter().map(texte).collect(),
        abscisses,
        series,
    })
}

/// Fichiers cités par une plage qui n'existent plus (REQ-274) : une feuille ou une plage
/// invalide dans un fichier présent n'en fait pas partie.
pub fn sources_absentes(projet: &Path, p: &Parametres) -> Vec<String> {
    let categories = match &p.categories {
        Some(Categories::Source(s)) => Some(s),
        _ => None,
    };
    let mut absents: Vec<String> = Vec::new();
    for s in p.series.iter().map(|s| &s.source).chain(categories) {
        if let Source::File { file, .. } = s {
            if !absents.contains(file) && plages::disparu(projet, file) {
                absents.push(file.clone());
            }
        }
    }
    absents
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn params(v: Value) -> Parametres {
        serde_json::from_value(v).unwrap()
    }

    fn refus(v: Value) -> Erreur {
        resoudre(Path::new("."), &params(v)).unwrap_err()
    }

    fn valeurs(n: usize) -> Vec<i32> {
        (0..n as i32).collect()
    }

    #[test]
    fn req270_ac5_type_inconnu() {
        let e = refus(json!({"type": "radar", "series": [{"values": [1]}]}));
        assert_eq!(e.partie, Partie::Type);
        assert_eq!(e.cause, Cause::TypeInconnu("radar".into()));
        assert!(e.en().contains("unknown chart type \"radar\""));
        assert!(e.fr().contains("type de graphique inconnu"));
    }

    #[test]
    fn req270_ac5_aucune_serie() {
        for p in [
            json!({"type": "line", "series": []}),
            json!({"type": "line"}),
        ] {
            let e = refus(p);
            assert_eq!((e.partie, e.cause), (Partie::Series, Cause::AucuneSerie));
        }
    }

    #[test]
    fn req270_ac5_vingt_et_une_series_et_dix_mille_une_valeurs() {
        let serie = json!({"values": [1, 2]});
        let e = refus(json!({"type": "bar", "series": vec![serie.clone(); 21]}));
        assert_eq!(e.cause, Cause::TropDeSeries(21));
        let d = resoudre(
            Path::new("."),
            &params(json!({"type": "bar", "series": vec![serie; 20]})),
        );
        assert_eq!(d.unwrap().series.len(), 20);
        let e = refus(
            json!({"type": "line", "series": [{"values": [1]}, {"values": valeurs(10_001)}]}),
        );
        assert_eq!(e.partie, Partie::Serie(2));
        assert_eq!(e.cause, Cause::TropDeValeurs(10_001));
        assert!(e.fr().starts_with("Série 2 : "));
        assert!(e.en().starts_with("series 2: "));
        let ok = resoudre(
            Path::new("."),
            &params(json!({"type": "line", "series": [{"values": valeurs(10_000)}]})),
        );
        assert!(ok.is_ok());
    }

    #[test]
    fn req270_ac5_secteurs_deux_series_ou_valeur_negative() {
        for t in ["pie", "donut"] {
            let e = refus(json!({"type": t, "series": [{"values": [1]}, {"values": [2]}]}));
            assert_eq!(
                (e.partie, e.cause),
                (Partie::Series, Cause::UneSerieSeulement(2))
            );
            let e = refus(json!({"type": t, "series": [{"values": [3, -1]}]}));
            assert_eq!(
                (e.partie, e.cause),
                (Partie::Serie(1), Cause::ValeurNegative)
            );
        }
        let ok = resoudre(
            Path::new("."),
            &params(json!({"type": "bar", "series": [{"values": [-1]}, {"values": [2]}]})),
        );
        assert!(ok.is_ok());
    }

    #[test]
    fn req270_ac5_extension_du_chemin() {
        for ch in ["g/v.svg", "g/V.SVG", "g/v.Svg"] {
            assert_eq!(format_du_chemin(ch).unwrap(), (ch.to_string(), Format::Svg));
        }
        assert_eq!(format_du_chemin("g/v.PNG").unwrap().1, Format::Png);
        assert_eq!(
            format_du_chemin("g.d/v").unwrap(),
            ("g.d/v.svg".to_string(), Format::Svg)
        );
        let e = format_du_chemin("g/v.jpg").unwrap_err();
        assert_eq!(e.partie, Partie::Chemin);
        assert_eq!(e.cause, Cause::Extension(".jpg".into()));
        assert!(e.en().contains(".jpg"));
        assert!(format_du_chemin("g/v.svg.txt").is_err());
    }

    #[test]
    fn req270_ac5_refus_d_une_source_nomme_la_partie() {
        let e = refus(json!({"type": "line", "series": [{"file": "a.csv", "range": "A1:A2"}]}));
        assert_eq!(
            (e.partie, e.cause),
            (Partie::Serie(1), Cause::FichierAbsent("a.csv".into()))
        );
        let e = refus(
            json!({"type": "line", "categories": {"function": "x", "from": 0, "to": 1}, "series": [{"values": [1]}]}),
        );
        assert_eq!(
            (e.partie.clone(), e.cause.clone()),
            (Partie::Categories, Cause::SourceNonPrise)
        );
        assert!(e.fr().starts_with("Catégories : "));
    }

    fn fonctions(type_: &str, f: &[&str], from: f64, to: f64) -> Value {
        let series: Vec<Value> = f
            .iter()
            .map(|f| json!({"function": f, "from": from, "to": to}))
            .collect();
        json!({"type": type_, "series": series})
    }

    #[test]
    fn req271_ac3_deux_courbes_de_200_points() {
        let d = resoudre(
            Path::new("."),
            &params(fonctions(
                "line",
                &["sin(x)", "cos(x)^2"],
                0.0,
                2.0 * std::f64::consts::PI,
            )),
        )
        .unwrap();
        assert_eq!(d.series.len(), 2);
        let xs = d.series[0].abscisses.clone().unwrap();
        assert_eq!(xs.len(), 200);
        assert_eq!((xs[0], xs[199]), (0.0, 2.0 * std::f64::consts::PI));
        for s in &d.series {
            assert_eq!(s.valeurs.len(), 200);
            assert!(s.valeurs.iter().all(Option::is_some));
        }
        assert_eq!(d.series[0].valeurs[0], Some(0.0));
        assert_eq!(d.series[1].valeurs[0], Some(1.0));
    }

    #[test]
    fn req271_ac3_resultat_non_fini_laisse_un_trou() {
        let d = resoudre(
            Path::new("."),
            &params(fonctions("line", &["ln(x)"], -1.0, 1.0)),
        )
        .unwrap();
        let xs = d.series[0].abscisses.as_ref().unwrap();
        for (x, y) in xs.iter().zip(&d.series[0].valeurs) {
            assert_eq!(y.is_some(), *x > 0.0, "x = {x}");
        }
        let p = params(fonctions("line", &["1/(x-1)"], 0.0, 2.0));
        let d = resoudre(Path::new("."), &p).unwrap();
        assert!(d.series[0].valeurs.iter().flatten().all(|v| v.is_finite()));
        let svg = crate::graphique::svg::dessiner(&d);
        assert!(!svg.contains("inf") && !svg.contains("NaN"));
        let d = resoudre(
            Path::new("."),
            &params(fonctions("area", &["1/(x-1)", "ln(x)"], 0.0, 2.0)),
        )
        .unwrap();
        let svg = crate::graphique::svg::dessiner(&d);
        assert!(!svg.contains("inf") && !svg.contains("NaN"));
    }

    #[test]
    fn req271_ac3_pole_sur_un_point_laisse_un_trou() {
        for f in ["1/x", "ln(x)"] {
            let d = resoudre(Path::new("."), &params(fonctions("line", &[f], 0.0, 1.0))).unwrap();
            assert_eq!(d.series[0].valeurs[0], None, "{f}");
            assert!(d.series[0].valeurs[1..].iter().all(Option::is_some));
            let svg = crate::graphique::svg::dessiner(&d);
            assert!(!svg.contains("inf") && !svg.contains("NaN"), "{f}");
        }
    }

    #[test]
    fn req271_ac3_chaque_serie_garde_ses_abscisses() {
        let d = resoudre(
            Path::new("."),
            &params(json!({"type": "line", "legend": false, "series": [
                {"function": "x", "from": 0, "to": 10},
                {"function": "x", "from": 100, "to": 110}
            ]})),
        )
        .unwrap();
        assert_eq!(d.series[0].abscisses.as_ref().unwrap()[199], 10.0);
        assert_eq!(d.series[1].abscisses.as_ref().unwrap()[0], 100.0);
    }

    #[test]
    fn req271_ac4_refus_des_fonctions() {
        let e = refus(fonctions("line", &["sin("], 0.0, 1.0));
        assert_eq!(
            (e.partie.clone(), e.cause.clone()),
            (Partie::Serie(1), Cause::FonctionIllisible(5))
        );
        assert!(e
            .fr()
            .contains("fonction illisible au caractère 5. Exemple : sin(x)*2."));
        assert!(e.en().contains("unreadable function at character 5"));
        let e = refus(fonctions("line", &["sin(x)", "foo(x)"], 0.0, 1.0));
        assert_eq!(
            (e.partie.clone(), e.cause.clone()),
            (Partie::Serie(2), Cause::FonctionInconnue("foo".into()))
        );
        assert!(e.fr().contains("« foo »") && e.en().contains("\"foo\""));
        for t in ["bar", "barh", "stacked_bar", "histogram", "pie", "donut"] {
            let e = refus(fonctions(t, &["x"], 0.0, 1.0));
            assert_eq!(e.cause, Cause::FonctionHorsType, "{t}");
        }
        for t in ["line", "scatter", "area"] {
            assert!(resoudre(Path::new("."), &params(fonctions(t, &["x"], 0.0, 1.0))).is_ok());
        }
        for (a, b) in [(1.0, 1.0), (2.0, 1.0)] {
            let e = refus(fonctions("line", &["x"], a, b));
            assert_eq!((e.partie, e.cause), (Partie::Serie(1), Cause::Bornes));
        }
    }

    #[test]
    fn req271_ac4_refus_de_plus_d_une_source() {
        for serie in [
            json!({"values": [1], "function": "x", "from": 0, "to": 1}),
            json!({"values": [1], "file": "a.csv"}),
            json!({"file": "a.csv", "function": "x", "from": 0, "to": 1}),
        ] {
            let e = refus(json!({"type": "line", "series": [{"values": [1]}, serie]}));
            assert_eq!(
                (e.partie, e.cause),
                (Partie::Serie(2), Cause::PlusieursSources)
            );
        }
    }

    #[test]
    fn resolution_noms_trous_et_abscisses() {
        let d = resoudre(
            Path::new("."),
            &params(json!({
                "type": "line",
                "categories": ["jan", "fév"],
                "series": [{"name": "Ventes", "values": [1, "x", null]}, {"values": [2.5]}]
            })),
        )
        .unwrap();
        assert!(d.legende && d.abscisses.is_none());
        assert_eq!(d.categories, ["jan", "fév"]);
        assert_eq!(d.series[0].nom, "Ventes");
        assert_eq!(d.series[0].valeurs, [Some(1.0), None, None]);
        assert_eq!(d.series[1].nom, "Série 2");
        let d = resoudre(
            Path::new("."),
            &params(json!({"type": "scatter", "legend": false, "categories": [1, 2, 10], "series": [{"values": [1, 2, 3]}]})),
        )
        .unwrap();
        assert!(!d.legende);
        assert_eq!(d.abscisses, Some(vec![1.0, 2.0, 10.0]));
    }
}
