//! Réglages d'un graphique gardés dans l'image (REQ-274, DEC-167) : SVG, élément
//! `<metadata id="yaide-graphique">` ; PNG, bloc `tEXt` de mot-clé `yaide-graphique`.
//! Le contenu est le JSON des paramètres. En PNG, il est écrit en ASCII (`\uXXXX`),
//! car `tEXt` est en Latin-1 ; c'est le même JSON.

const MOT_CLE: &str = "yaide-graphique";
const OUVERTURE: &str = "<metadata id=\"yaide-graphique\">";
const FERMETURE: &str = "</metadata>";
const SIGNATURE_PNG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

fn desechapper_xml(t: &str) -> String {
    t.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
}

fn ascii_json(json: &str) -> String {
    let mut s = String::new();
    for c in json.chars() {
        if c.is_ascii() {
            s.push(c);
        } else {
            let mut u = [0u16; 2];
            for unite in c.encode_utf16(&mut u) {
                s.push_str(&format!("\\u{unite:04x}"));
            }
        }
    }
    s
}

pub fn est_png(octets: &[u8]) -> bool {
    octets.starts_with(&SIGNATURE_PNG)
}

/// Position de l'élément `<metadata>` dans un SVG : (début, début du contenu, fin du contenu, fin).
fn element_svg(svg: &str) -> Option<(usize, usize, usize, usize)> {
    let debut = svg.find(OUVERTURE)?;
    let contenu = debut + OUVERTURE.len();
    let fin = contenu + svg[contenu..].find(FERMETURE)?;
    Some((debut, contenu, fin, fin + FERMETURE.len()))
}

/// Bloc d'un PNG : (début, fin, type, données).
type Bloc<'a> = (usize, usize, [u8; 4], &'a [u8]);

fn blocs(png: &[u8]) -> Option<Vec<Bloc<'_>>> {
    if !est_png(png) {
        return None;
    }
    let mut res = Vec::new();
    let mut i = SIGNATURE_PNG.len();
    while i + 12 <= png.len() {
        let n = u32::from_be_bytes(png[i..i + 4].try_into().ok()?) as usize;
        let fin = i.checked_add(12)?.checked_add(n)?;
        if fin > png.len() {
            return None;
        }
        res.push((
            i,
            fin,
            png[i + 4..i + 8].try_into().ok()?,
            &png[i + 8..i + 8 + n],
        ));
        i = fin;
    }
    Some(res)
}

fn est_nos_reglages(type_: &[u8; 4], donnees: &[u8]) -> bool {
    type_ == b"tEXt"
        && donnees.starts_with(MOT_CLE.as_bytes())
        && donnees.get(MOT_CLE.len()) == Some(&0)
}

/// Ajoute les réglages à un SVG, juste après la balise `<svg …>`.
pub fn ecrire_svg(svg: &str, json: &str) -> Result<String, String> {
    let debut = svg.find("<svg").ok_or("ce n'est pas un SVG")?;
    let fin = debut + svg[debut..].find('>').ok_or("balise svg ouverte")? + 1;
    Ok(format!(
        "{}{OUVERTURE}{}{FERMETURE}{}",
        &svg[..fin],
        super::svg::echapper(json),
        &svg[fin..]
    ))
}

/// Ajoute le bloc `tEXt` avant `IEND`.
pub fn ecrire_png(png: &[u8], json: &str) -> Result<Vec<u8>, String> {
    let iend = blocs(png)
        .and_then(|b| b.into_iter().find(|b| &b.2 == b"IEND"))
        .ok_or("ce n'est pas un PNG")?
        .0;
    let mut donnees = format!("{MOT_CLE}\0").into_bytes();
    donnees.extend_from_slice(ascii_json(json).as_bytes());
    let mut bloc = (donnees.len() as u32).to_be_bytes().to_vec();
    bloc.extend_from_slice(b"tEXt");
    bloc.extend_from_slice(&donnees);
    bloc.extend_from_slice(&crc32fast::hash(&bloc[4..]).to_be_bytes());
    let mut res = png[..iend].to_vec();
    res.extend_from_slice(&bloc);
    res.extend_from_slice(&png[iend..]);
    Ok(res)
}

/// JSON des réglages gardés dans l'image (SVG ou PNG), `None` s'il n'y en a pas.
pub fn lire(octets: &[u8]) -> Option<String> {
    if est_png(octets) {
        let b = blocs(octets)?;
        let (_, _, _, d) = b.iter().find(|b| est_nos_reglages(&b.2, b.3))?;
        return Some(String::from_utf8_lossy(&d[MOT_CLE.len() + 1..]).into_owned());
    }
    let svg = std::str::from_utf8(octets).ok()?;
    let (_, c, f, _) = element_svg(svg)?;
    Some(desechapper_xml(&svg[c..f]))
}

/// Le fichier sans les réglages, le reste à l'octet près ; `None` s'il n'en a pas.
pub fn retirer(octets: &[u8]) -> Option<Vec<u8>> {
    if est_png(octets) {
        let b = blocs(octets)?;
        if !b.iter().any(|b| est_nos_reglages(&b.2, b.3)) {
            return None;
        }
        let mut res = octets[..SIGNATURE_PNG.len()].to_vec();
        for (d, f, t, donnees) in &b {
            if !est_nos_reglages(t, donnees) {
                res.extend_from_slice(&octets[*d..*f]);
            }
        }
        return Some(res);
    }
    let svg = std::str::from_utf8(octets).ok()?;
    let (d, _, _, f) = element_svg(svg)?;
    Some([&svg[..d], &svg[f..]].concat().into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graphique::{png, resoudre, svg, Parametres};
    use resvg::tiny_skia::Pixmap;
    use serde_json::{json, Value};
    use std::path::Path;

    fn reglages() -> Value {
        json!({"type": "pie", "title": "Café <1> & \"thé\" 😀", "series": [{"values": [1, 2]}]})
    }

    fn images() -> (String, Vec<u8>) {
        let p: Parametres = serde_json::from_value(reglages()).unwrap();
        let s = svg::dessiner(&resoudre(Path::new("."), &p).unwrap());
        let png = png::rendre(&s).unwrap();
        (s, png)
    }

    #[test]
    fn req274_ac1_reglages_dans_le_svg() {
        let (s, _) = images();
        let json = reglages().to_string();
        let avec = ecrire_svg(&s, &json).unwrap();
        assert!(avec.contains("<metadata id=\"yaide-graphique\">"));
        assert!(!avec.contains("<1>"));
        let lu: Value = serde_json::from_str(&lire(avec.as_bytes()).unwrap()).unwrap();
        assert_eq!(lu, reglages());
        assert_eq!(lire(s.as_bytes()), None);
        assert!(ecrire_svg("pas du svg", &json).is_err());
    }

    #[test]
    fn req274_ac1_reglages_dans_le_png_qui_reste_lisible() {
        let (_, p) = images();
        let json = reglages().to_string();
        let avec = ecrire_png(&p, &json).unwrap();
        // bloc tEXt avant IEND, CRC valide, PNG toujours décodable
        let b = blocs(&avec).unwrap();
        let n = b.len();
        assert_eq!(&b[n - 1].2, b"IEND");
        assert_eq!(&b[n - 2].2, b"tEXt");
        let (d, f, _, _) = b[n - 2];
        assert_eq!(
            avec[f - 4..f],
            crc32fast::hash(&avec[d + 4..f - 4]).to_be_bytes()
        );
        let img = Pixmap::decode_png(&avec).unwrap();
        assert_eq!((img.width(), img.height()), (800, 500));
        assert_eq!(img.data(), Pixmap::decode_png(&p).unwrap().data());
        let lu: Value = serde_json::from_str(&lire(&avec).unwrap()).unwrap();
        assert_eq!(lu, reglages());
        assert_eq!(lire(&p), None);
        assert!(ecrire_png(b"pas un png", &json).is_err());
    }

    #[test]
    fn req274_ac4_retrait_a_l_octet_pres_en_svg() {
        let (s, _) = images();
        let avec = ecrire_svg(&s, &reglages().to_string()).unwrap();
        assert_eq!(retirer(avec.as_bytes()).unwrap(), s.as_bytes());
        assert_eq!(retirer(s.as_bytes()), None);
    }

    #[test]
    fn req274_ac4_retrait_au_pixel_pres_en_png() {
        let (_, p) = images();
        let avec = ecrire_png(&p, &reglages().to_string()).unwrap();
        let sans = retirer(&avec).unwrap();
        assert_eq!(sans, p);
        assert_eq!(
            Pixmap::decode_png(&sans).unwrap().data(),
            Pixmap::decode_png(&p).unwrap().data()
        );
        assert_eq!(lire(&sans), None);
        assert_eq!(retirer(&p), None);
        assert_eq!(retirer(b"\x89PNG\r\n\x1a\nabc"), None);
    }
}
