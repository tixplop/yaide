//! Graphiques (REQ-270, DEC-165) : paramètres, validation et données prêtes au dessin.
//! Le dessin SVG est dans `svg.rs`, les échelles dans `axes.rs`. Commun aux outils des
//! agents et aux routes : aucune logique de graphique ailleurs.

pub mod axes;
pub mod metadonnees;
pub mod png;
mod secteurs;
pub mod svg;

use serde::Deserialize;
use serde_json::Value;
use std::path::Path;

pub const MAX_SERIES: usize = 20;
pub const MAX_VALEURS: usize = 10_000;

/// Origine des valeurs d'une série ou des catégories.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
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

/// Valide les paramètres et rend les données prêtes au dessin. Aucun refus ne dépend du
/// disque : tout refus survient avant le dessin et avant toute écriture.
pub fn resoudre(_projet: &Path, p: &Parametres) -> Result<Donnees, Erreur> {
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
        let Source::Values { values } = &s.source else {
            return Err(Erreur::nouvelle(Partie::Serie(n), Cause::SourceNonPrise));
        };
        if values.len() > MAX_VALEURS {
            return Err(Erreur::nouvelle(
                Partie::Serie(n),
                Cause::TropDeValeurs(values.len()),
            ));
        }
        let valeurs: Vec<Option<f64>> = values.iter().map(nombre).collect();
        if circulaire && valeurs.iter().flatten().any(|v| *v < 0.0) {
            return Err(Erreur::nouvelle(Partie::Serie(n), Cause::ValeurNegative));
        }
        let nom = match s.name.as_deref() {
            Some(nom) if !nom.is_empty() => nom.to_string(),
            _ => format!("Série {n}"),
        };
        series.push(SerieDonnees { nom, valeurs });
    }
    let liste: &[Value] = match &p.categories {
        None => &[],
        Some(Categories::Liste(l)) => l,
        Some(Categories::Source(Source::Values { values })) => values,
        Some(Categories::Source(_)) => {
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
    fn req270_ac5_source_non_prise_nomme_la_partie() {
        let e = refus(json!({"type": "line", "series": [{"file": "a.csv"}]}));
        assert_eq!(
            (e.partie, e.cause),
            (Partie::Serie(1), Cause::SourceNonPrise)
        );
        let e = refus(
            json!({"type": "line", "categories": {"file": "a.csv"}, "series": [{"values": [1]}]}),
        );
        assert_eq!(e.partie, Partie::Categories);
        assert!(e.fr().starts_with("Catégories : "));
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
