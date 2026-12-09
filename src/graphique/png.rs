//! PNG des graphiques (REQ-270, DEC-165) : le SVG de `svg.rs` rendu par resvg, 800 × 500,
//! avec les polices déjà embarquées dans Yaide (aucune police de la machine).

use resvg::{tiny_skia, usvg};
use std::sync::{Arc, OnceLock};

/// Polices embarquées une seule fois : le serveur les sert aussi (`/polices/`).
pub(crate) const JETBRAINS_MONO: &[u8] =
    include_bytes!("../../web/dist/polices/JetBrainsMono-Regular.ttf");
pub(crate) const NOTO_SANS_SC: &[u8] =
    include_bytes!("../../web/dist/polices/NotoSansSC-Regular.ttf");

fn polices() -> &'static usvg::FontdbResolver {
    static POLICES: OnceLock<usvg::FontdbResolver> = OnceLock::new();
    POLICES.get_or_init(|| {
        usvg::FontdbResolver::new(|| {
            let mut db = usvg::fontdb::Database::new();
            db.load_font_data(NOTO_SANS_SC.to_vec());
            db.load_font_data(JETBRAINS_MONO.to_vec());
            Arc::new(db)
        })
    })
}

/// Rend le SVG en PNG de 800 × 500 px.
pub fn rendre(svg: &str) -> Result<Vec<u8>, String> {
    let resolvers = usvg::Resolvers {
        font: polices(),
        ..Default::default()
    };
    let arbre = usvg::Tree::from_str(svg, &usvg::Options::default(), &resolvers)
        .map_err(|e| format!("SVG illisible : {e}"))?;
    let mut pixmap = tiny_skia::Pixmap::new(800, 500).ok_or("image impossible à créer")?;
    resvg::render(
        &arbre,
        tiny_skia::Transform::identity(),
        &mut pixmap.as_mut(),
    );
    pixmap.encode_png().map_err(|e| format!("PNG : {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graphique::{resoudre, svg, Parametres};
    use serde_json::json;
    use std::path::Path;

    fn png(p: serde_json::Value) -> tiny_skia::Pixmap {
        let p: Parametres = serde_json::from_value(p).unwrap();
        let svg = svg::dessiner(&resoudre(Path::new("."), &p).unwrap());
        tiny_skia::Pixmap::decode_png(&rendre(&svg).unwrap()).unwrap()
    }

    fn rgb(c: &str) -> [u8; 3] {
        let v = u32::from_str_radix(&c[1..], 16).unwrap();
        [(v >> 16) as u8, (v >> 8) as u8, v as u8]
    }

    fn contient(img: &tiny_skia::Pixmap, c: [u8; 3]) -> bool {
        img.pixels()
            .iter()
            .any(|p| p.alpha() == 255 && [p.red(), p.green(), p.blue()] == c)
    }

    /// Pixels sombres dans le rectangle `x0..x1` × `y0..y1`.
    fn sombres(img: &tiny_skia::Pixmap, x0: u32, x1: u32, y0: u32, y1: u32) -> usize {
        let mut n = 0;
        for y in y0..y1 {
            for x in x0..x1 {
                let p = img.pixel(x, y).unwrap();
                if p.red() < 100 && p.green() < 100 && p.blue() < 100 {
                    n += 1;
                }
            }
        }
        n
    }

    #[test]
    fn req270_ac4_png_800_500_fond_blanc_couleurs_et_titre() {
        let donnees = |titre: Option<&str>| {
            let mut p = json!({
                "type": "bar",
                "categories": ["jan", "fév", "mar"],
                "series": [
                    {"name": "Ventes", "values": [10, 20, 15]},
                    {"name": "Coûts", "values": [8, 12, 9]}
                ]
            });
            if let Some(t) = titre {
                p["title"] = json!(t);
            }
            p
        };
        let img = png(donnees(Some("Bilan")));
        assert_eq!((img.width(), img.height()), (800, 500));
        let coin = img.pixel(2, 2).unwrap();
        assert_eq!(
            [coin.red(), coin.green(), coin.blue(), coin.alpha()],
            [255; 4]
        );
        for c in &svg::PALETTE[..2] {
            assert!(contient(&img, rgb(c)), "{c}");
        }
        // zone du titre (centré en x = 400, ligne de base 32)
        assert!(sombres(&img, 360, 440, 14, 38) > 30);
        assert_eq!(sombres(&png(donnees(None)), 360, 440, 14, 38), 0);
        // le texte de la légende (police embarquée) est dessiné lui aussi
        assert!(sombres(&img, 650, 760, 55, 100) > 30);
    }

    #[test]
    fn req270_ac4_png_des_secteurs_et_svg_illisible() {
        let img = png(json!({"type": "donut", "categories": ["a", "b", "c"],
            "series": [{"values": [1, 2, 3]}]}));
        for c in &svg::PALETTE[..3] {
            assert!(contient(&img, rgb(c)), "{c}");
        }
        // trou au centre : blanc (zone du graphique : x 75..630, y 25..460)
        let centre = img.pixel(352, 242).unwrap();
        assert_eq!([centre.red(), centre.green(), centre.blue()], [255; 3]);
        assert!(rendre("pas du svg").is_err());
    }
}
