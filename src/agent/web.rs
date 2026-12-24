//! Outils `webfetch` et `websearch` (DEC-034) : pages web vues par le modèle, en texte.

use reqwest::redirect::Policy;
use std::future::Future;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;
use url::{Host, Url};

const OCTETS_MAX: usize = 5 * 1024 * 1024;
const CARACTERES_MAX: usize = 50_000;
const RESULTATS_MAX: usize = 10;
const REDIRECTIONS_MAX: usize = 10;
const URL_INVALIDE: &str = "Invalid URL.";
const ADRESSE_REFUSEE: &str =
    "This address is on this machine or a private network: webfetch cannot read it.";
const NAVIGATEUR: &str = "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0";

/// Balises dont le contenu n'est pas du texte de page.
const INVISIBLES: [&str; 3] = ["script", "style", "noscript"];
/// Balises qui coupent une ligne.
const BLOCS: [&str; 24] = [
    "br",
    "p",
    "div",
    "li",
    "ul",
    "ol",
    "tr",
    "table",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "section",
    "article",
    "header",
    "footer",
    "pre",
    "blockquote",
    "hr",
    "title",
    "dt",
    "dd",
];

fn delai_depasse(delai: Duration) -> String {
    format!("Timed out after {} s.", delai.as_secs())
}

fn erreur_reseau(e: &reqwest::Error, delai: Duration) -> String {
    if e.is_timeout() {
        delai_depasse(delai)
    } else {
        format!("Request failed: {e}")
    }
}

/// Texte de la page à `adresse`, sans balises HTML. Seules les adresses publiques sont lues, et la
/// lecture ne change pas d'hôte (DEC-192).
pub async fn recuperer(adresse: &str, delai: Duration) -> Result<String, String> {
    lire(adresse, delai, resoudre, adresse_publique).await
}

async fn resoudre(nom: String) -> std::io::Result<Vec<IpAddr>> {
    let adresses = tokio::net::lookup_host((nom, 0)).await?;
    Ok(adresses.map(|a| a.ip()).collect())
}

/// `recuperer` avec la résolution des noms et le contrôle des adresses en paramètres (tests).
/// Le délai couvre tout : résolutions, redirections et lecture du corps.
async fn lire<F: Future<Output = std::io::Result<Vec<IpAddr>>>>(
    adresse: &str,
    delai: Duration,
    resoudre: impl Fn(String) -> F,
    publique: fn(IpAddr) -> bool,
) -> Result<String, String> {
    tokio::time::timeout(delai, suivre(adresse, delai, resoudre, publique))
        .await
        .unwrap_or_else(|_| Err(delai_depasse(delai)))
}

/// Lit la page, redirections du même hôte comprises.
async fn suivre<F: Future<Output = std::io::Result<Vec<IpAddr>>>>(
    adresse: &str,
    delai: Duration,
    resoudre: impl Fn(String) -> F,
    publique: fn(IpAddr) -> bool,
) -> Result<String, String> {
    let mut url = Url::parse(adresse).map_err(|_| URL_INVALIDE.to_string())?;
    controler_schema(&url)?;
    for _ in 0..=REDIRECTIONS_MAX {
        let rep = demander(&url, delai, &resoudre, publique).await?;
        let Some(cible) = cible_de_redirection(&rep, &url)? else {
            return texte_de_page(rep, delai).await;
        };
        controler_schema(&cible)?;
        if !meme_hote(&url, &cible) {
            return Err(if hote_refuse(&cible, publique) {
                ADRESSE_REFUSEE.into()
            } else {
                format!("Redirected to {cible}. Call webfetch with this URL to read it.")
            });
        }
        url = cible;
    }
    Err("Too many redirects.".into())
}

fn controler_schema(url: &Url) -> Result<(), String> {
    if url.scheme() == "http" || url.scheme() == "https" {
        Ok(())
    } else {
        Err("Only http:// and https:// URLs are supported.".into())
    }
}

/// Une requête, sans redirection, vers les seules adresses vérifiées de l'hôte.
async fn demander<F: Future<Output = std::io::Result<Vec<IpAddr>>>>(
    url: &Url,
    delai: Duration,
    resoudre: impl Fn(String) -> F,
    publique: fn(IpAddr) -> bool,
) -> Result<reqwest::Response, String> {
    if hote_refuse(url, publique) {
        return Err(ADRESSE_REFUSEE.into());
    }
    let mut client = reqwest::Client::builder().redirect(Policy::none());
    // Une adresse IP écrite telle quelle vient d'être contrôlée : rien à résoudre.
    if let Some(Host::Domain(nom)) = url.host() {
        let adresses = resoudre(nom.to_string())
            .await
            .map_err(|e| format!("Request failed: {e}"))?;
        if !adresses.iter().all(|a| publique(*a)) {
            return Err(ADRESSE_REFUSEE.into());
        }
        // Port 0 : celui de l'adresse demandée.
        let adresses: Vec<SocketAddr> = adresses.into_iter().map(|a| (a, 0).into()).collect();
        client = client.resolve_to_addrs(nom, &adresses);
    }
    client
        .build()
        .map_err(|e| erreur_reseau(&e, delai))?
        .get(url.clone())
        .header("User-Agent", NAVIGATEUR)
        .send()
        .await
        .map_err(|e| erreur_reseau(&e, delai))
}

/// Refus connu sans résoudre de nom : `localhost`, ou une adresse IP non publique.
fn hote_refuse(url: &Url, publique: fn(IpAddr) -> bool) -> bool {
    match url.host() {
        Some(Host::Domain(nom)) => {
            let nom = nom.trim_end_matches('.');
            nom == "localhost" || nom.ends_with(".localhost")
        }
        Some(Host::Ipv4(a)) => !publique(a.into()),
        Some(Host::Ipv6(a)) => !publique(a.into()),
        None => false,
    }
}

/// Fausse pour la machine, les réseaux privés, partagés et de lien local, et le non attribuable.
fn adresse_publique(adresse: IpAddr) -> bool {
    match adresse {
        IpAddr::V4(a) => ipv4_publique(a),
        IpAddr::V6(a) => ipv6_publique(a),
    }
}

fn ipv4_publique(adresse: Ipv4Addr) -> bool {
    let [a, b, c, _] = adresse.octets();
    !matches!(
        (a, b, c),
        (0 | 10 | 127 | 224.., _, _)
            | (100, 64..=127, _)
            | (169, 254, _)
            | (172, 16..=31, _)
            | (192, 0, 0 | 2)
            | (192, 168, _)
            | (198, 18 | 19, _)
            | (198, 51, 100)
            | (203, 0, 113)
    )
}

fn ipv6_publique(adresse: Ipv6Addr) -> bool {
    let s = adresse.segments();
    let contenue = |haut: u16, bas: u16| {
        ipv4_publique(Ipv4Addr::from((u32::from(haut) << 16) | u32::from(bas)))
    };
    match s {
        // IPv4 portée par une IPv6 : `::ffff:0:0/96`, `64:ff9b::/96`, `2002::/16`.
        [0, 0, 0, 0, 0, 0xffff, haut, bas] | [0x64, 0xff9b, 0, 0, 0, 0, haut, bas] => {
            contenue(haut, bas)
        }
        [0x2002, haut, bas, ..] => contenue(haut, bas),
        [0x2001, 0xdb8 | 0, ..] => false,
        _ => s[0] & 0xe000 == 0x2000,
    }
}

/// L'hôte sans le `www.` de devant, qui ne change pas de site.
pub fn sans_www(hote: &str) -> &str {
    hote.strip_prefix("www.").unwrap_or(hote)
}

/// Même hôte, avec ou sans `www.` devant.
fn meme_hote(a: &Url, b: &Url) -> bool {
    a.host_str().map(sans_www) == b.host_str().map(sans_www)
}

/// L'hôte que joindrait une adresse `http://` ou `https://` valide (REQ-291).
pub fn hote(adresse: &str) -> Option<String> {
    let url = Url::parse(adresse).ok()?;
    controler_schema(&url).ok()?;
    url.host_str().map(String::from)
}

/// Les hôtes des adresses `http://` et `https://` écrites dans un texte, sans la ponctuation
/// qui les suit (REQ-291).
pub fn hotes_du_texte(texte: &str) -> impl Iterator<Item = String> + '_ {
    let bas = texte.to_ascii_lowercase();
    let debuts: Vec<usize> = bas
        .match_indices("http")
        .map(|(i, _)| i)
        .filter(|&i| bas[i..].starts_with("http://") || bas[i..].starts_with("https://"))
        .collect();
    debuts.into_iter().filter_map(move |i| {
        let reste = &texte[i..];
        let fin = reste
            .find(|c: char| c.is_whitespace() || "\"'«»“”‘’<>`)]".contains(c))
            .unwrap_or(reste.len());
        hote(reste[..fin].trim_end_matches(['.', ',', ';', ':', '!', '?', '…', '*', '_']))
    })
}

/// L'adresse où la réponse redirige, relative à `url` ou complète.
fn cible_de_redirection(rep: &reqwest::Response, url: &Url) -> Result<Option<Url>, String> {
    if !matches!(rep.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
        return Ok(None);
    }
    let Some(lieu) = rep.headers().get("location") else {
        return Ok(None);
    };
    url.join(&String::from_utf8_lossy(lieu.as_bytes()))
        .map(Some)
        .map_err(|_| URL_INVALIDE.to_string())
}

async fn texte_de_page(mut rep: reqwest::Response, delai: Duration) -> Result<String, String> {
    if !rep.status().is_success() {
        return Err(format!("The server answered {}.", rep.status().as_u16()));
    }
    let type_ = rep
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let html = type_.contains("html");
    let texte = type_.is_empty()
        || type_.starts_with("text/")
        || ["json", "xml", "javascript"]
            .iter()
            .any(|t| type_.contains(t));
    if !html && !texte {
        return Err(format!("Unsupported content type: {type_}."));
    }
    let mut octets = Vec::new();
    while let Some(morceau) = rep.chunk().await.map_err(|e| erreur_reseau(&e, delai))? {
        octets.extend_from_slice(&morceau);
        if octets.len() >= OCTETS_MAX {
            octets.truncate(OCTETS_MAX);
            break;
        }
    }
    let corps = String::from_utf8_lossy(&octets);
    let corps = if html {
        html_en_texte(&corps)
    } else {
        corps.into_owned()
    };
    Ok(couper(corps, CARACTERES_MAX, "\n[page truncated]"))
}

fn couper(texte: String, max: usize, mention: &str) -> String {
    match texte.char_indices().nth(max) {
        Some((i, _)) => format!("{}{mention}", &texte[..i]),
        None => texte,
    }
}

/// Résultats de recherche (titre, adresse, extrait) tirés de la page HTML de `base`.
pub async fn chercher(
    client: &reqwest::Client,
    base: &str,
    requete: &str,
    delai: Duration,
) -> Result<String, String> {
    let mut url = Url::parse(base).map_err(|_| "Invalid search engine address.".to_string())?;
    url.query_pairs_mut().append_pair("q", requete);
    let rep = client
        .get(url)
        .header("User-Agent", NAVIGATEUR)
        .timeout(delai)
        .send()
        .await
        .map_err(|e| erreur_reseau(&e, delai))?;
    let code = rep.status().as_u16();
    let refus = || format!("The search engine refused the request ({code}).");
    if !rep.status().is_success() {
        return Err(refus());
    }
    let page = rep.text().await.map_err(|e| erreur_reseau(&e, delai))?;
    let resultats = analyser_resultats(&page);
    if resultats.is_empty() {
        return Err(if page.contains("anomaly") {
            refus()
        } else {
            "No results.".into()
        });
    }
    let lignes: Vec<String> = resultats
        .iter()
        .enumerate()
        .map(|(i, (titre, adresse, extrait))| {
            // Sur une seule ligne : `hotes_des_resultats` ne lit que celle-là.
            let adresse = adresse.replace(['\r', '\n'], "");
            let mut s = format!("{}. {titre}\n   {adresse}", i + 1);
            if !extrait.is_empty() {
                s.push_str(&format!("\n   {extrait}"));
            }
            s
        })
        .collect();
    Ok(lignes.join("\n\n"))
}

/// Les hôtes des résultats rendus par `chercher` : la ligne d'adresse de chacun, la deuxième,
/// jamais le titre ni l'extrait (REQ-291).
pub fn hotes_des_resultats(resultats: &str) -> impl Iterator<Item = String> + '_ {
    resultats
        .split("\n\n")
        .filter_map(|bloc| hote(bloc.lines().nth(1)?.trim()))
}

/// (titre, adresse, extrait) de chaque `a.result__a`, avec le `.result__snippet` qui suit.
fn analyser_resultats(page: &str) -> Vec<(String, String, String)> {
    let bas = page.to_ascii_lowercase();
    let mut resultats: Vec<(String, String, String)> = Vec::new();
    let mut i = 0;
    while let Some(p) = page[i..].find('<') {
        let debut = i + p;
        let fin = fin_de_balise(page, debut);
        i = fin;
        let balise = &page[debut + 1..fin.saturating_sub(1).max(debut + 1)];
        if balise.starts_with(['/', '!']) {
            continue;
        }
        let Some(classes) = attribut(balise, "class") else {
            continue;
        };
        let titre = classes.split_whitespace().any(|c| c == "result__a");
        let extrait = classes.split_whitespace().any(|c| c == "result__snippet");
        if !titre && !extrait {
            continue;
        }
        let nom: String = balise
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric())
            .collect::<String>()
            .to_ascii_lowercase();
        let ferme = bas[fin..]
            .find(&format!("</{nom}"))
            .map_or(page.len(), |q| fin + q);
        let texte = html_en_texte(&page[fin..ferme]).replace('\n', " ");
        if titre {
            let href = attribut(balise, "href").unwrap_or_default();
            if resultats.len() == RESULTATS_MAX {
                break;
            }
            resultats.push((texte, adresse_reelle(&href), String::new()));
        } else if let Some(dernier) = resultats.last_mut() {
            if dernier.2.is_empty() {
                dernier.2 = texte;
            }
        }
    }
    resultats
}

/// Un lien de redirection `//duckduckgo.com/l/?uddg=<adresse>` rend l'adresse d'origine.
fn adresse_reelle(href: &str) -> String {
    let complet = if href.starts_with("//") {
        format!("https:{href}")
    } else {
        href.to_string()
    };
    if let Ok(u) = Url::parse(&complet) {
        if u.host_str() == Some("duckduckgo.com") && u.path() == "/l/" {
            if let Some((_, v)) = u.query_pairs().find(|(k, _)| k == "uddg") {
                return v.into_owned();
            }
        }
    }
    complet
}

/// Valeur (entités décodées) de l'attribut `nom` dans le texte d'une balise.
fn attribut(balise: &str, nom: &str) -> Option<String> {
    let bas = balise.to_ascii_lowercase();
    let mut depart = 0;
    while let Some(p) = bas[depart..].find(&format!("{nom}=")) {
        let debut = depart + p;
        depart = debut + nom.len() + 1;
        if !bas[..debut].ends_with(|c: char| c.is_whitespace()) {
            continue;
        }
        let reste = &balise[depart..];
        let valeur = match reste.chars().next() {
            Some(q @ ('"' | '\'')) => reste[1..].split(q).next().unwrap_or(""),
            _ => reste.split_whitespace().next().unwrap_or(""),
        };
        return Some(decoder(valeur));
    }
    None
}

/// Index qui suit le `>` fermant la balise ouverte en `debut` (les guillemets des valeurs sont respectés).
fn fin_de_balise(html: &str, debut: usize) -> usize {
    let oct = html.as_bytes();
    let mut guillemet = None;
    let mut i = debut + 1;
    while i < oct.len() {
        let c = oct[i];
        match guillemet {
            Some(q) if c == q => guillemet = None,
            Some(_) => {}
            None if (c == b'"' || c == b'\'') && oct[i - 1] == b'=' => guillemet = Some(c),
            None if c == b'>' => return i + 1,
            None => {}
        }
        i += 1;
    }
    oct.len()
}

/// Le texte d'une page HTML : sans balises, ni `script`, `style`, `noscript`, ni commentaires.
pub fn html_en_texte(html: &str) -> String {
    let bas = html.to_ascii_lowercase();
    let mut sortie = String::new();
    let mut i = 0;
    while i < html.len() {
        let Some(p) = html[i..].find('<') else {
            sortie.push_str(&html[i..]);
            break;
        };
        sortie.push_str(&html[i..i + p]);
        i += p;
        if html[i..].starts_with("<!--") {
            i = html[i..].find("-->").map_or(html.len(), |q| i + q + 3);
            continue;
        }
        let suite = html.as_bytes().get(i + 1).copied().unwrap_or(b' ');
        if !(suite.is_ascii_alphabetic() || suite == b'/' || suite == b'!') {
            sortie.push('<');
            i += 1;
            continue;
        }
        let fin = fin_de_balise(html, i);
        let interieur = &bas[i + 1..fin.saturating_sub(1).max(i + 1)];
        let ferme = interieur.starts_with('/');
        let nom: String = interieur
            .trim_start_matches('/')
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric())
            .collect();
        i = fin;
        if !ferme && INVISIBLES.contains(&nom.as_str()) {
            i = bas[fin..]
                .find(&format!("</{nom}"))
                .map_or(html.len(), |q| fin_de_balise(html, fin + q));
        } else if BLOCS.contains(&nom.as_str()) {
            sortie.push('\n');
        } else if nom == "td" || nom == "th" {
            sortie.push(' ');
        }
    }
    tasser(&decoder(&sortie))
}

/// Entités courantes (`&amp;`, `&#39;`, `&#x41;`…) ; une entité inconnue reste telle quelle.
fn decoder(texte: &str) -> String {
    let mut s = String::with_capacity(texte.len());
    let mut reste = texte;
    while let Some(p) = reste.find('&') {
        s.push_str(&reste[..p]);
        reste = &reste[p..];
        let fin = reste.char_indices().take(11).find(|(_, c)| *c == ';');
        let rendu = fin.and_then(|(q, _)| {
            let nom = &reste[1..q];
            let c = match nom {
                "amp" => '&',
                "lt" => '<',
                "gt" => '>',
                "quot" => '"',
                "apos" => '\'',
                "nbsp" => ' ',
                _ => {
                    let n = nom.strip_prefix('#')?;
                    let code = match n.strip_prefix(['x', 'X']) {
                        Some(h) => u32::from_str_radix(h, 16).ok()?,
                        None => n.parse().ok()?,
                    };
                    char::from_u32(code)?
                }
            };
            Some((c, q + 1))
        });
        match rendu {
            Some((c, long)) => {
                s.push(c);
                reste = &reste[long..];
            }
            None => {
                s.push('&');
                reste = &reste[1..];
            }
        }
    }
    s.push_str(reste);
    s
}

/// Espaces tassés dans chaque ligne ; au plus une ligne vide de suite.
fn tasser(texte: &str) -> String {
    let mut lignes: Vec<String> = Vec::new();
    for l in texte.lines() {
        let l = l.split_whitespace().collect::<Vec<_>>().join(" ");
        if l.is_empty() && lignes.last().is_none_or(|d| d.is_empty()) {
            continue;
        }
        lignes.push(l);
    }
    lignes.join("\n").trim_end().to_string()
}

#[cfg(test)]
mod tests {
    #![allow(non_snake_case)]
    use super::*;
    use axum::{
        body::Body,
        extract::Query,
        http::{header, HeaderMap, StatusCode, Uri},
        response::{IntoResponse, Redirect},
        routing::get,
        Router,
    };
    use std::collections::HashMap;
    use std::pin::Pin;
    use std::sync::{Arc, Mutex};
    use std::task::{Context, Poll};

    fn client() -> reqwest::Client {
        let _ = rustls::crypto::ring::default_provider().install_default();
        reqwest::Client::new()
    }

    async fn serveur(app: Router) -> String {
        let ecoute = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let adresse = format!("http://{}", ecoute.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(ecoute, app).await.unwrap() });
        adresse
    }

    const PAGE_RECHERCHE: &str = r#"<html><body><div id="links" class="results">
<div class="result results_links results_links_deep web-result">
 <div class="links_main links_deep result__body">
  <h2 class="result__title">
   <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.rust-lang.org%2Ffr%2F&amp;rut=abc">Rust <b>Programming</b> Language &amp; co</a>
  </h2>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.rust-lang.org%2Ffr%2F&amp;rut=abc">Un langage <b>fiable</b> et rapide.</a>
 </div>
</div>
<div class="result results_links web-result">
 <h2 class="result__title"><a rel="nofollow" class="result__a" href="https://exemple.org/direct">Direct</a></h2>
 <a class="result__snippet" href="https://exemple.org/direct">Sans redirection.</a>
</div>
</div></body></html>"#;

    #[tokio::test]
    async fn REQ057_AC6_websearch_lit_titre_adresse_extrait() {
        let recue = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        let r = recue.clone();
        let app = Router::new().route(
            "/html/",
            get(move |Query(q): Query<HashMap<String, String>>, h: axum::http::HeaderMap| async move {
                *r.lock().unwrap() = format!(
                    "{}|{}",
                    q["q"],
                    h.get("user-agent").unwrap().to_str().unwrap()
                );
                ([(header::CONTENT_TYPE, "text/html")], PAGE_RECHERCHE)
            }),
        );
        let base = serveur(app).await;
        let texte = chercher(
            &client(),
            &format!("{base}/html/"),
            "rust & co",
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(
            texte,
            "1. Rust Programming Language & co\n   https://www.rust-lang.org/fr/\n   Un langage fiable et rapide.\n\n2. Direct\n   https://exemple.org/direct\n   Sans redirection."
        );
        let vue = recue.lock().unwrap().clone();
        assert!(vue.starts_with("rust & co|Mozilla/5.0"), "{vue}");
    }

    #[test]
    fn REQ291_AC29_AC30_adresses_ecrites_dans_un_message() {
        let hotes = |t: &str| hotes_du_texte(t).collect::<Vec<_>>();
        for texte in [
            "Lis https://docs.example.",
            "(https://docs.example)",
            "[le guide](https://docs.example) !",
            "« https://docs.example »",
            "\"https://docs.example\", <https://docs.example>, `https://docs.example`",
            "HTTPS://Docs.Example, puis",
        ] {
            let lus = hotes(texte);
            assert!(
                !lus.is_empty() && lus.iter().all(|h| h == "docs.example"),
                "{texte} : {lus:?}"
            );
        }
        assert_eq!(
            hotes("é http://a.example/x?y=1 et https://b.example:8080/"),
            ["a.example", "b.example"]
        );
        assert_eq!(
            hotes("docs.example README.md ftp://c.example http:d.example https://"),
            Vec::<String>::new()
        );
    }

    #[tokio::test]
    async fn REQ291_AC29_AC30_seule_la_ligne_d_adresse_d_un_resultat_compte() {
        let page = r#"<a class="result__a" href="https://a.example/">https://titre.example/<br>x</a>
<a class="result__snippet" href="/">Voir<br><br>https://extrait.example/</a>
<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fb.example%2F%0A%0Ax%0A%20%20%20https%3A%2F%2Finjecte.example%2F">B</a>
<a class="result__a" href="https://c.example/">C</a>"#;
        let app = Router::new().route("/html/", get(move || async move { page }));
        let base = serveur(app).await;
        let texte = chercher(
            &client(),
            &format!("{base}/html/"),
            "x",
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(
            hotes_des_resultats(&texte).collect::<Vec<_>>(),
            ["a.example", "b.example", "c.example"],
            "{texte}"
        );
    }

    #[tokio::test]
    async fn REQ057_AC6_websearch_limite_a_dix() {
        let page: String = (0..15)
            .map(|i| format!(r#"<a class="result__a" href="https://x.org/{i}">T{i}</a>"#))
            .collect();
        let app = Router::new().route("/html/", get(move || async move { page.clone() }));
        let base = serveur(app).await;
        let texte = chercher(
            &client(),
            &format!("{base}/html/"),
            "x",
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert!(
            texte.contains("10. T9") && !texte.contains("T10"),
            "{texte}"
        );
    }

    #[tokio::test]
    async fn REQ057_AC6_websearch_refus_du_moteur() {
        let app = Router::new()
            .route(
                "/refus/",
                get(|| async { (StatusCode::TOO_MANY_REQUESTS, "non") }),
            )
            .route(
                "/defi/",
                get(|| async { "<html><div class=\"anomaly-modal\">anomaly</div></html>" }),
            )
            .route("/vide/", get(|| async { "<html><p>Rien</p></html>" }));
        let base = serveur(app).await;
        let d = Duration::from_secs(5);
        let c = client();
        assert_eq!(
            chercher(&c, &format!("{base}/refus/"), "x", d).await,
            Err("The search engine refused the request (429).".into())
        );
        assert_eq!(
            chercher(&c, &format!("{base}/defi/"), "x", d).await,
            Err("The search engine refused the request (200).".into())
        );
        assert_eq!(
            chercher(&c, &format!("{base}/vide/"), "x", d).await,
            Err("No results.".into())
        );
    }

    #[tokio::test]
    async fn REQ057_AC7_webfetch_sans_balises_ni_script() {
        let html = "<html><head><title>Titre</title><style>p{color:red}</style>\
<script>var a = '<b>x</b>';</script></head><body><!-- caché -->\
<h1>Bonjour</h1><p>A &amp; B &lt;ok&gt; &quot;q&quot; it&#39;s&nbsp;la &#233; &#x41;</p>\n\n\n\n\
<noscript>Activez JS</noscript><p>Fin   <a href=\"x>y\">lien</a></p>5 < 6</body></html>";
        let app = Router::new().route(
            "/p",
            get(
                move || async move { ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], html) },
            ),
        );
        let base = serveur(app).await;
        let texte = local(&format!("{base}/p"), Duration::from_secs(5))
            .await
            .unwrap();
        assert_eq!(
            texte,
            "Titre\n\nBonjour\n\nA & B <ok> \"q\" it's la é A\n\nFin lien\n5 < 6"
        );
    }

    #[tokio::test]
    async fn REQ057_AC7_webfetch_texte_brut_et_binaire() {
        let app = Router::new()
            .route(
                "/t",
                get(|| async { ([(header::CONTENT_TYPE, "text/plain")], "<b> &amp; brut") }),
            )
            .route(
                "/b",
                get(|| async { ([(header::CONTENT_TYPE, "image/png")], vec![0u8, 1]) }),
            )
            .route("/e", get(|| async { (StatusCode::NOT_FOUND, "x") }));
        let base = serveur(app).await;
        let d = Duration::from_secs(5);
        assert_eq!(
            local(&format!("{base}/t"), d).await.unwrap(),
            "<b> &amp; brut"
        );
        assert_eq!(
            local(&format!("{base}/b"), d).await,
            Err("Unsupported content type: image/png.".into())
        );
        assert_eq!(
            local(&format!("{base}/e"), d).await,
            Err("The server answered 404.".into())
        );
    }

    #[tokio::test]
    async fn REQ057_AC7_webfetch_refuse_ftp_et_coupe_a_50000() {
        let d = Duration::from_secs(5);
        for url in [
            "ftp://exemple.org/f",
            "file:///etc/passwd",
            "pas une adresse",
        ] {
            assert!(recuperer(url, d).await.is_err(), "{url}");
        }
        assert_eq!(
            recuperer("ftp://exemple.org/f", d).await,
            Err("Only http:// and https:// URLs are supported.".into())
        );
        let app = Router::new().route(
            "/long",
            get(|| async { ([(header::CONTENT_TYPE, "text/plain")], "é".repeat(60_000)) }),
        );
        let base = serveur(app).await;
        let texte = local(&format!("{base}/long"), d).await.unwrap();
        assert_eq!(texte, format!("{}\n[page truncated]", "é".repeat(50_000)));
    }

    /// Un corps qui n'arrive jamais.
    struct Muet;

    impl futures_core::Stream for Muet {
        type Item = std::io::Result<Vec<u8>>;

        fn poll_next(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Option<Self::Item>> {
            Poll::Pending
        }
    }

    #[tokio::test]
    async fn REQ057_AC7_webfetch_delai() {
        // Chaque étape tient dans le délai ; leur somme le dépasse.
        async fn etape(vers: Option<&'static str>) -> axum::response::Response {
            tokio::time::sleep(Duration::from_millis(600)).await;
            match vers {
                Some(v) => Redirect::temporary(v).into_response(),
                None => "tard".into_response(),
            }
        }
        let app = Router::new()
            .route("/a", get(|| etape(Some("/b"))))
            .route("/b", get(|| etape(None)))
            .route("/corps", get(|| async { Body::from_stream(Muet) }));
        let base = serveur(app).await;
        let d = Duration::from_secs(1);
        let (redirections, corps) = (format!("{base}/a"), format!("{base}/corps"));
        let debut = std::time::Instant::now();
        let (a, b, c) = tokio::join!(
            local(&redirections, d),
            local(&corps, d),
            lire(
                "http://docs.example/",
                d,
                |_| std::future::pending(),
                boucle
            ),
        );
        for r in [a, b, c] {
            assert_eq!(r, Err("Timed out after 1 s.".into()));
        }
        assert!(debut.elapsed() < Duration::from_secs(5));
    }

    const LOCALE: IpAddr = IpAddr::V4(Ipv4Addr::LOCALHOST);

    /// Seul le serveur de test est permis.
    fn boucle(ip: IpAddr) -> bool {
        ip == LOCALE
    }

    /// Résolution qui mène tout nom au serveur de test et note les noms demandés.
    fn notee(demandes: &Mutex<Vec<String>>) -> impl Fn(String) -> Resolution + '_ {
        move |nom| {
            demandes.lock().unwrap().push(nom);
            std::future::ready(Ok(vec![LOCALE]))
        }
    }

    type Resolution = std::future::Ready<std::io::Result<Vec<IpAddr>>>;

    /// `lire` où tout nom mène au serveur de test.
    async fn local(adresse: &str, delai: Duration) -> Result<String, String> {
        client(); // installe le fournisseur TLS
        lire(adresse, delai, notee(&Mutex::default()), boucle).await
    }

    type Vues = Arc<Mutex<Vec<String>>>;

    /// Serveur qui note « hôte chemin » de chaque requête. `/vers/<code>?<cible>` redirige vers
    /// `cible`, `/chaine/<n>` fait `n` redirections, le reste répond « lu ».
    async fn temoin() -> (u16, Vues) {
        let vues = Vues::default();
        let v = vues.clone();
        let app = Router::new().fallback(move |uri: Uri, h: HeaderMap| async move {
            let hote = h[header::HOST].to_str().unwrap();
            v.lock().unwrap().push(format!("{hote} {}", uri.path()));
            let redirige = |code: u16, vers: String| {
                let code = StatusCode::from_u16(code).unwrap();
                (code, [(header::LOCATION, vers)]).into_response()
            };
            if let Some(code) = uri.path().strip_prefix("/vers/") {
                return redirige(code.parse().unwrap(), uri.query().unwrap().into());
            }
            match uri.path().strip_prefix("/chaine/") {
                Some(n) if n != "0" => redirige(302, format!("{}", n.parse::<u32>().unwrap() - 1)),
                _ => "lu".into_response(),
            }
        });
        let base = serveur(app).await;
        (base.rsplit(':').next().unwrap().parse().unwrap(), vues)
    }

    const REFUS: &str =
        "This address is on this machine or a private network: webfetch cannot read it.";

    #[tokio::test]
    async fn REQ057_AC9_webfetch_refuse_la_machine_et_les_reseaux_prives() {
        client();
        let (port, vues) = temoin().await;
        let d = Duration::from_secs(5);
        for hote in [
            "localhost",
            "LOCALHOST.",
            "api.localhost",
            "127.0.0.1",
            "2130706433",
            "0.0.0.0",
            "10.0.0.1",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "100.64.0.1",
            "100.127.255.255",
            "169.254.169.254",
            "192.0.0.1",
            "192.0.2.1",
            "198.18.0.1",
            "198.19.255.255",
            "198.51.100.1",
            "203.0.113.1",
            "224.0.0.1",
            "240.0.0.1",
            "255.255.255.255",
            "[::]",
            "[::1]",
            "[fc00::1]",
            "[fe80::1]",
            "[ff02::1]",
            "[::ffff:127.0.0.1]",
            "[64:ff9b::7f00:1]",
            "[2002:7f00:1::]",
            "[2001:db8::1]",
            "[2001::1]",
        ] {
            for schema in ["http", "https"] {
                let adresse = format!("{schema}://{hote}:{port}/x");
                assert_eq!(recuperer(&adresse, d).await, Err(REFUS.into()), "{adresse}");
            }
        }
        assert!(vues.lock().unwrap().is_empty());
        for hote in [
            "8.8.8.8",
            "172.32.0.1",
            "100.128.0.1",
            "198.20.0.1",
            "223.255.255.255",
            "[2606:4700:4700::1111]",
            "[2001:4860:4860::8888]",
            "[2002:808:808::]",
            "[::ffff:8.8.8.8]",
            "[64:ff9b::808:808]",
        ] {
            let url = Url::parse(&format!("http://{hote}/")).unwrap();
            assert!(!hote_refuse(&url, adresse_publique), "{hote}");
        }
    }

    #[tokio::test]
    async fn REQ057_AC10_webfetch_nom_resolu_controle_puis_impose() {
        client();
        let (port, vues) = temoin().await;
        let d = Duration::from_secs(5);
        let adresse = format!("http://docs.example:{port}/page");
        let privee = IpAddr::from([10, 0, 0, 1]);
        for (ips, permise) in [
            (vec![LOCALE], adresse_publique as fn(IpAddr) -> bool),
            (vec![LOCALE, privee], boucle),
            (vec![privee, LOCALE], boucle),
        ] {
            let resoudre = |_| std::future::ready(Ok(ips.clone()));
            let r = lire(&adresse, d, resoudre, permise).await;
            assert_eq!(r, Err(REFUS.into()), "{ips:?}");
        }
        assert!(vues.lock().unwrap().is_empty());

        // Le nom n'existe pas : la connexion ne peut venir que de l'adresse vérifiée.
        let demandes = Mutex::new(Vec::new());
        let r = lire(&adresse, d, notee(&demandes), boucle).await;
        assert_eq!(r, Ok("lu".into()));
        assert_eq!(*demandes.lock().unwrap(), ["docs.example"]);
        assert_eq!(
            *vues.lock().unwrap(),
            [format!("docs.example:{port} /page")]
        );
    }

    #[tokio::test]
    async fn REQ057_AC11_webfetch_suit_le_meme_hote() {
        client();
        let (port, vues) = temoin().await;
        let (port2, vues2) = temoin().await;
        let d = Duration::from_secs(5);
        let base = format!("http://docs.example:{port}");
        for code in [301, 302, 303, 307, 308] {
            let r = local(&format!("{base}/vers/{code}?/fin"), d).await;
            assert_eq!(r, Ok("lu".into()), "{code}");
        }
        assert_eq!(vues.lock().unwrap().len(), 10);

        // Avec ou sans `www.`, port changé ; chaque étape résout son nom.
        let demandes = Mutex::new(Vec::new());
        let adresse = format!(
            "{base}/vers/301?http://www.docs.example:{port}/vers/302?http://docs.example:{port2}/fin"
        );
        let r = lire(&adresse, d, notee(&demandes), boucle).await;
        assert_eq!(r, Ok("lu".into()));
        assert_eq!(
            *demandes.lock().unwrap(),
            ["docs.example", "www.docs.example", "docs.example"]
        );
        assert_eq!(
            *vues2.lock().unwrap(),
            [format!("docs.example:{port2} /fin")]
        );

        vues.lock().unwrap().clear();
        assert_eq!(
            local(&format!("{base}/chaine/10"), d).await,
            Ok("lu".into())
        );
        assert_eq!(vues.lock().unwrap().len(), 11);
        vues.lock().unwrap().clear();
        assert_eq!(
            local(&format!("{base}/chaine/11"), d).await,
            Err("Too many redirects.".into())
        );
        assert_eq!(vues.lock().unwrap().len(), 11);
    }

    #[tokio::test]
    async fn REQ057_AC11_webfetch_controle_chaque_redirection() {
        client();
        let (port, _) = temoin().await;
        let (port2, cible) = temoin().await;
        let d = Duration::from_secs(5);
        let base = format!("http://docs.example:{port}/vers/302?");

        // Même hôte : le schéma et les adresses du nom sont contrôlés de nouveau.
        assert_eq!(
            local(&format!("{base}ftp://docs.example/f"), d).await,
            Err("Only http:// and https:// URLs are supported.".into())
        );
        let resoudre = |nom: String| {
            let dernier = if nom.starts_with("www.") { 2 } else { 1 };
            std::future::ready(Ok(vec![IpAddr::from([127, 0, 0, dernier])]))
        };
        let adresse = format!("{base}http://www.docs.example:{port2}/");
        assert_eq!(lire(&adresse, d, resoudre, boucle).await, Err(REFUS.into()));

        // Autre hôte refusé.
        for vers in [
            format!("http://localhost:{port2}/"),
            format!("http://127.0.0.2:{port2}/"),
            "http://[::1]/".into(),
        ] {
            let r = local(&format!("{base}{vers}"), d).await;
            assert_eq!(r, Err(REFUS.into()), "{vers}");
        }

        // Autre hôte : non suivi, et son nom n'est pas résolu.
        for vers in [
            format!("http://autre.example:{port2}/page"),
            format!("http://api.docs.example:{port2}/page"),
            format!("http://127.0.0.1:{port2}/page"),
        ] {
            let demandes = Mutex::new(Vec::new());
            let r = lire(&format!("{base}{vers}"), d, notee(&demandes), boucle).await;
            assert_eq!(
                r,
                Err(format!(
                    "Redirected to {vers}. Call webfetch with this URL to read it."
                ))
            );
            assert_eq!(*demandes.lock().unwrap(), ["docs.example"]);
        }
        assert!(cible.lock().unwrap().is_empty());
    }
}
