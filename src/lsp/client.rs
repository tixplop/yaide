//! Client LSP des outils `lsp_*` (REQ-237, DEC-142) : une `Connexion` au processus partagé du
//! serveur de langage, comme celle d'une page, dont l'outil se sert le temps d'un appel.

use crate::accords;
use crate::agent::outils::phrase;
use crate::environnements;
use crate::fichiers;
use crate::lsp::modifications;
use crate::lsp::processus::{serveur_pour, Connexion, Echec, Environnement, Gestionnaire, Serveur};
use crate::recherche;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Délai d'une réponse du serveur.
const DELAI: Duration = Duration::from_secs(60);

/// Les capacités de l'`initialize`, celles qu'envoie la page (`web/src/lsp.js`, comparées par un test).
const CAPACITES: &str = include_str!("capacites.json");

const SERVEURS: &str = ".rs (rust-analyzer), .js .ts (typescript-language-server), .c .cpp (clangd), .java (jdtls), .py (pyright), .go (gopls)";

const GENRES: [&str; 26] = [
    "file",
    "module",
    "namespace",
    "package",
    "class",
    "method",
    "property",
    "field",
    "constructor",
    "enum",
    "interface",
    "function",
    "variable",
    "constant",
    "string",
    "number",
    "boolean",
    "array",
    "object",
    "key",
    "null",
    "enum member",
    "struct",
    "event",
    "operator",
    "type parameter",
];

/// Le genre d'un symbole (1 à 26 du protocole) en un mot.
pub fn genre(sorte: u64) -> &'static str {
    GENRES
        .get((sorte as usize).wrapping_sub(1))
        .copied()
        .unwrap_or("symbol")
}

fn sans_point(m: &str) -> &str {
    m.trim_end().trim_end_matches('.')
}

fn sans_serveur(chemin: &str) -> String {
    let cible = match Path::new(chemin).extension().and_then(|e| e.to_str()) {
        Some(e) => format!(".{e} files"),
        None => "this file".to_string(),
    };
    format!("No language server for {cible}. Language servers: {SERVEURS}.")
}

fn installation_impossible(e: &Echec) -> String {
    match &e.programme {
        Some(p) => format!("{p} could not be installed: {}.", sans_point(&e.raison)),
        None => format!("{}.", sans_point(&e.raison)),
    }
}

fn sans_reponse(serveur: &str) -> String {
    format!("{serveur} did not answer within {} s.", DELAI.as_secs())
}

fn sans_capacite(serveur: &str, operation: &str) -> String {
    format!("{serveur} does not support {operation}.")
}

fn refus(serveur: &str, message: &str) -> String {
    format!("{serveur}: {}.", sans_point(message))
}

/// La clé de capacité du serveur et le nom de l'opération pour les messages, d'une méthode.
fn capacite(methode: &str) -> Option<(&'static str, &'static str)> {
    Some(match methode {
        "textDocument/definition" => ("definitionProvider", "definition"),
        "textDocument/implementation" => ("implementationProvider", "implementation"),
        "textDocument/hover" => ("hoverProvider", "hover"),
        "textDocument/references" => ("referencesProvider", "references"),
        "textDocument/documentSymbol" => ("documentSymbolProvider", "document symbols"),
        "workspace/symbol" => ("workspaceSymbolProvider", "workspace symbols"),
        "textDocument/codeAction" => ("codeActionProvider", "code actions"),
        "textDocument/rename" => ("renameProvider", "rename"),
        "textDocument/formatting" => ("documentFormattingProvider", "formatting"),
        "textDocument/rangeFormatting" => ("documentRangeFormattingProvider", "range formatting"),
        _ => return None,
    })
}

/// La racine du fichier `rel` du projet : le projet ou le worktree qui le contient, et le reste
/// du chemin dans cette racine. Même règle pour la page (`ws_lsp`) et les outils.
pub fn racine_du_fichier(projet: &Path, rel: &str) -> Result<(PathBuf, String), fichiers::Erreur> {
    let (dossier, reste) = fichiers::aiguiller(projet, rel, &mut None)?;
    fichiers::resoudre(&dossier, &reste)?;
    Ok((dossier.canonicalize()?, reste))
}

/// L'environnement par défaut de l'utilisateur : son nom et ses variables.
fn environnement_par_defaut(config: &Path) -> Option<Environnement> {
    environnements::lister(&config.join("environnements.json"))
        .ok()?
        .into_iter()
        .find(|e| e.defaut)
        .map(|e| (e.nom, e.variables.0))
}

/// Comme `encodeURIComponent` de la page, pour que les deux écrivent la même adresse.
fn encoder(segment: &str) -> String {
    segment
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn uri_de(racine_uri: &str, reste: &str) -> String {
    let segments: Vec<String> = reste
        .split('/')
        .filter(|s| !s.is_empty())
        .map(encoder)
        .collect();
    format!(
        "{}/{}",
        racine_uri.trim_end_matches('/'),
        segments.join("/")
    )
}

fn language_id(chemin: &str) -> &'static str {
    match Path::new(chemin).extension().and_then(|e| e.to_str()) {
        Some("rs") => "rust",
        Some("js" | "mjs" | "cjs") => "javascript",
        Some("jsx") => "javascriptreact",
        Some("ts" | "mts" | "cts") => "typescript",
        Some("tsx") => "typescriptreact",
        Some("c" | "h") => "c",
        Some("cc" | "cpp" | "cxx" | "hpp" | "hh" | "hxx") => "cpp",
        Some("java") => "java",
        Some("py" | "pyi") => "python",
        Some("go") => "go",
        _ => "plaintext",
    }
}

/// Les lignes d'un texte, comme les compte le protocole.
pub fn lignes_du_texte(texte: &str) -> impl Iterator<Item = &str> {
    texte.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l))
}

/// Ligne et colonne (à partir de 1, en caractères) → position du protocole (ligne depuis 0,
/// caractère en unités UTF-16). Erreur : la position est hors du texte.
pub fn vers_lsp(texte: &str, ligne: usize, colonne: usize) -> Result<(u32, u32), String> {
    let hors = || format!("Position {ligne}:{colonne} is outside the file.");
    let l = lignes_du_texte(texte).nth(ligne.checked_sub(1).ok_or_else(hors)?);
    let l = l.ok_or_else(hors)?;
    let avant = colonne.checked_sub(1).ok_or_else(hors)?;
    if avant > l.chars().count() {
        return Err(hors());
    }
    let car: usize = l.chars().take(avant).map(char::len_utf16).sum();
    Ok(((ligne - 1) as u32, car as u32))
}

/// Caractère du protocole (UTF-16) dans `ligne` → colonne à partir de 1, en caractères.
pub fn depuis_lsp(ligne: &str, caractere: u64) -> usize {
    let (mut unites, mut n) = (0, 0);
    for c in ligne.chars() {
        if unites >= caractere {
            break;
        }
        unites += c.len_utf16() as u64;
        n += 1;
    }
    n + 1
}

struct Symbole {
    niveau: usize,
    nom: String,
    sorte: u64,
    ligne: u64,
    caractere: u64,
}

/// Les symboles d'une réponse `documentSymbol` (hiérarchique ou à plat), dans l'ordre du fichier.
fn symboles(reponse: &Value) -> Vec<Symbole> {
    fn visiter(liste: &[Value], niveau: usize, sortie: &mut Vec<Symbole>) {
        for s in liste {
            let debut = s
                .pointer("/selectionRange/start")
                .or_else(|| s.pointer("/location/range/start"));
            if let (Some(nom), Some(d)) = (s["name"].as_str(), debut) {
                sortie.push(Symbole {
                    niveau,
                    nom: nom.to_string(),
                    sorte: s["kind"].as_u64().unwrap_or(0),
                    ligne: d["line"].as_u64().unwrap_or(0),
                    caractere: d["character"].as_u64().unwrap_or(0),
                });
            }
            if let Some(enfants) = s["children"].as_array() {
                visiter(enfants, niveau + 1, sortie);
            }
        }
    }
    let mut sortie = Vec::new();
    if let Some(l) = reponse.as_array() {
        visiter(l, 0, &mut sortie);
    }
    sortie
}

impl Symbole {
    /// `nom (genre) ligne:colonne`, la colonne comptée sur la ligne de `texte`.
    fn decrire(&self, texte: &str) -> String {
        let l = lignes_du_texte(texte)
            .nth(self.ligne as usize)
            .unwrap_or("");
        format!(
            "{} ({}) {}:{}",
            self.nom,
            genre(self.sorte),
            self.ligne + 1,
            depuis_lsp(l, self.caractere)
        )
    }
}

/// La position LSP du symbole `nom` d'une réponse `documentSymbol`. Erreur : aucun symbole de
/// ce nom, ou plusieurs (listés avec leur ligne et leur colonne).
fn position_du_symbole(
    reponse: &Value,
    texte: &str,
    nom: &str,
    chemin: &str,
) -> Result<Value, String> {
    let trouves: Vec<Symbole> = symboles(reponse)
        .into_iter()
        .filter(|s| s.nom == nom)
        .collect();
    match trouves.as_slice() {
        [] => Err(format!("No symbol named {nom} in {chemin}.")),
        [s] => Ok(json!({"line": s.ligne, "character": s.caractere})),
        _ => {
            let liste: Vec<String> = trouves.iter().map(|s| s.decrire(texte)).collect();
            Err(format!(
                "Several symbols named {nom} in {chemin}; give line and column of one:\n{}",
                liste.join("\n")
            ))
        }
    }
}

/// Les symboles d'un fichier, un par ligne, `nom (genre) ligne:colonne`, les symboles imbriqués
/// en retrait de deux espaces.
pub fn arbre(reponse: &Value, texte: &str) -> Vec<String> {
    symboles(reponse)
        .iter()
        .map(|s| format!("{}{}", "  ".repeat(s.niveau), s.decrire(texte)))
        .collect()
}

/// La durée d'une seconde d'attente des diagnostics ; les tests la réduisent par
/// `YAIDE_LSP_SECONDE_MS` (millisecondes).
fn seconde() -> Duration {
    let ms = std::env::var("YAIDE_LSP_SECONDE_MS")
        .ok()
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(1000);
    Duration::from_millis(ms)
}

/// Un fichier par serveur de langage dont le projet a au moins un fichier non ignoré.
/// Erreur : aucun.
pub async fn fichiers_par_serveur(projet: &Path) -> Result<Vec<String>, String> {
    let racine = projet.to_path_buf();
    let tous = tokio::task::spawn_blocking(move || recherche::lister(&racine))
        .await
        .map_err(|e| e.to_string())?;
    let mut vus = Vec::new();
    let mut fichiers = Vec::new();
    for f in tous {
        if let Some(s) = serveur_pour(&f) {
            if !vus.contains(&s.nom) {
                vus.push(s.nom);
                fichiers.push(f);
            }
        }
    }
    if fichiers.is_empty() {
        return Err("No file of the project has a language server.".to_string());
    }
    Ok(fichiers)
}

/// `lsp_diagnostics` sans `path` : les derniers diagnostics publiés par les serveurs des
/// langages du projet, attendus un peu pour un serveur qui vient de démarrer.
pub async fn diagnostics_projet(
    lsp: &Gestionnaire,
    projet: &Path,
    config: &Path,
) -> Result<String, String> {
    let mut lieux = Vec::new();
    let mut mentions = Vec::new();
    for chemin in fichiers_par_serveur(projet).await? {
        let mut c = Client::ouvrir(lsp, projet, config, &chemin).await?;
        if c.connexion.neuf && c.attendre_diagnostics(None, 2, 30).await {
            mentions.push(format!(
                "{} was still publishing after 30 s: the list may be incomplete.",
                c.serveur.nom
            ));
        }
        lieux.extend(c.diagnostics(None));
    }
    Ok(rendre_diagnostics(lieux, mentions))
}

/// Les diagnostics triés, un par ligne, puis les mentions ; `No errors or warnings.` s'il n'y en a pas.
pub fn rendre_diagnostics(mut lieux: Vec<Lieu>, mentions: Vec<String>) -> String {
    lieux.sort();
    let mut lignes: Vec<String> = lieux.iter().map(Lieu::to_string).collect();
    if lignes.is_empty() {
        lignes.push("No errors or warnings.".to_string());
    }
    lignes.extend(mentions);
    lignes.join("\n")
}

/// `lsp_symbols` avec `query` : la recherche de symboles de chaque serveur des langages du projet.
pub async fn symboles_projet(
    lsp: &Gestionnaire,
    projet: &Path,
    config: &Path,
    requete: &str,
) -> Result<Vec<String>, String> {
    let mut lignes = Vec::new();
    for chemin in fichiers_par_serveur(projet).await? {
        let mut c = Client::ouvrir(lsp, projet, config, &chemin).await?;
        if !c.sait("workspace/symbol") {
            continue;
        }
        let rep = c
            .demander("workspace/symbol", json!({"query": requete}))
            .await?;
        lignes.extend(c.symboles_du_serveur(&rep));
    }
    Ok(lignes)
}

/// La réponse du client à une requête du serveur (DEC-142).
fn reponse_au_serveur(requete: &Value) -> Value {
    let id = requete["id"].clone();
    match requete["method"].as_str() {
        Some("workspace/configuration") => {
            let n = requete
                .pointer("/params/items")
                .and_then(Value::as_array)
                .map_or(0, Vec::len);
            json!({"jsonrpc": "2.0", "id": id, "result": vec![Value::Null; n]})
        }
        Some("client/registerCapability" | "window/workDoneProgress/create") => {
            json!({"jsonrpc": "2.0", "id": id, "result": null})
        }
        _ => {
            json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": "Method not found"}})
        }
    }
}

/// La liste numérotée des actions de code, une par ligne : `1. Import foo (quickfix, preferred)`.
pub fn lister_actions(actions: &[Value]) -> String {
    if actions.is_empty() {
        return "No code actions available.".to_string();
    }
    let lignes: Vec<String> = actions
        .iter()
        .enumerate()
        .map(|(i, a)| {
            let mut marques: Vec<&str> = a["kind"].as_str().into_iter().collect();
            if a["isPreferred"] == true {
                marques.push("preferred");
            }
            let marques = if marques.is_empty() {
                String::new()
            } else {
                format!(" ({})", marques.join(", "))
            };
            format!("{}. {}{marques}", i + 1, a["title"].as_str().unwrap_or(""))
        })
        .collect();
    lignes.join("\n")
}

/// Le texte d'un survol, tel que le serveur l'écrit ; `No hover information.` s'il est vide.
pub fn survol(reponse: &Value) -> String {
    fn texte(c: &Value) -> String {
        match c {
            Value::String(s) => s.clone(),
            Value::Array(l) => l.iter().map(texte).collect::<Vec<_>>().join("\n\n"),
            Value::Object(o) => match (o.get("language").and_then(Value::as_str), o.get("value")) {
                (Some(l), Some(v)) => format!("```{l}\n{}\n```", v.as_str().unwrap_or("")),
                (None, Some(v)) => v.as_str().unwrap_or("").to_string(),
                _ => String::new(),
            },
            _ => String::new(),
        }
    }
    let t = texte(&reponse["contents"]);
    if t.trim().is_empty() {
        "No hover information.".to_string()
    } else {
        t
    }
}

/// Un emplacement rendu : `chemin:ligne:colonne: texte`, triés par chemin puis position.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
pub struct Lieu {
    chemin: String,
    ligne: u64,
    colonne: usize,
    texte: String,
}

impl std::fmt::Display for Lieu {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let s = format!(
            "{}:{}:{}: {}",
            self.chemin, self.ligne, self.colonne, self.texte
        );
        f.write_str(s.trim_end())
    }
}

/// Un document vu par le serveur le temps d'un appel.
pub struct Document {
    pub uri: String,
    pub texte: String,
    /// Ouvert par l'outil : il le ferme ensuite. Sinon une page l'a ouvert.
    ouvert: bool,
}

impl Document {
    /// L'outil a ouvert ce document (aucune page ne l'avait ouvert).
    pub fn ouvert_par_outil(&self) -> bool {
        self.ouvert
    }
}

/// La connexion d'un outil au serveur de langage d'un fichier.
pub struct Client {
    connexion: Connexion,
    serveur: &'static Serveur,
    /// Le projet, tel que les chemins rendus s'y rapportent.
    projet: PathBuf,
    racine: PathBuf,
    racine_uri: String,
    capacites: Value,
    suivant: u64,
    /// Le fichier de l'appel : son chemin donné, et son reste dans la racine.
    chemin: String,
    reste: String,
    /// Résultat de chaque `workspace/applyEdit` reçu du serveur, dans l'ordre (REQ-238).
    edits_recus: Vec<Result<String, String>>,
}

/// L'erreur des outils `lsp_*` sans accord de confiance du projet (REQ-290).
const SANS_CONFIANCE: &str = "Language servers are off: the user has not trusted this project in Yaide. Ask the user to open a code file in Yaide, or to reload the page, and to accept.";

impl Client {
    /// Se connecte au serveur du fichier `chemin` (relatif au projet), lancé et installé au
    /// besoin, et l'initialise. Erreur : le message à rendre au modèle.
    pub async fn ouvrir(
        lsp: &Gestionnaire,
        projet: &Path,
        config: &Path,
        chemin: &str,
    ) -> Result<Client, String> {
        if !accords::confiance(config, projet) {
            return Err(SANS_CONFIANCE.to_string());
        }
        let serveur = serveur_pour(chemin).ok_or_else(|| sans_serveur(chemin))?;
        let (p, c) = (projet.to_path_buf(), chemin.to_string());
        let (racine, reste) = tokio::task::spawn_blocking(move || racine_du_fichier(&p, &c))
            .await
            .map_err(|e| e.to_string())?
            .map_err(phrase)?;
        let (suivi, _progres) = tokio::sync::mpsc::unbounded_channel();
        let connexion = lsp
            .connecter(&racine, serveur, environnement_par_defaut(config), &suivi)
            .await
            .map_err(|e| installation_impossible(&e))?;
        let racine_uri =
            url::Url::from_file_path(&racine).map_or_else(|_| String::new(), String::from);
        let mut client = Client {
            connexion,
            serveur,
            projet: projet.canonicalize().unwrap_or(projet.to_path_buf()),
            racine,
            racine_uri,
            capacites: Value::Null,
            suivant: 0,
            chemin: chemin.to_string(),
            reste,
            edits_recus: Vec::new(),
        };
        let capacites: Value = serde_json::from_str(CAPACITES).map_err(|e| e.to_string())?;
        let rep = client
            .requete(
                "initialize",
                json!({
                    "processId": null,
                    "clientInfo": {"name": "yaide"},
                    "rootUri": client.racine_uri,
                    "capabilities": capacites,
                }),
            )
            .await?;
        client.capacites = rep["capabilities"].clone();
        client
            .connexion
            .envoyer(json!({"jsonrpc": "2.0", "method": "initialized", "params": {}}));
        Ok(client)
    }

    /// Une requête et sa réponse, au plus 60 s ; les requêtes du serveur reçoivent leur réponse.
    async fn requete(&mut self, methode: &str, params: Value) -> Result<Value, String> {
        self.suivant += 1;
        let id = json!(self.suivant);
        let nom = self.serveur.nom;
        self.connexion
            .envoyer(json!({"jsonrpc": "2.0", "id": id, "method": methode, "params": params}));
        let attente = async {
            loop {
                let Some(m) = self.connexion.recu.recv().await else {
                    return Err(format!("{nom} stopped before it answered."));
                };
                match (m.get("method"), m.get("id")) {
                    (Some(_), Some(_)) => {
                        let r = self.repondre(&m);
                        self.connexion.envoyer(r);
                    }
                    (None, Some(r)) if *r == id => return Ok(m),
                    _ => {}
                }
            }
        };
        let Ok(rep) = tokio::time::timeout(DELAI, attente).await else {
            self.connexion.envoyer(
                json!({"jsonrpc": "2.0", "method": "$/cancelRequest", "params": {"id": id}}),
            );
            return Err(sans_reponse(nom));
        };
        let rep = rep?;
        match rep.pointer("/error/message").and_then(Value::as_str) {
            Some(m) => Err(refus(nom, m)),
            None => Ok(rep["result"].clone()),
        }
    }

    /// La réponse à une requête du serveur : `workspace/applyEdit` est appliqué (REQ-238), le
    /// serveur reçoit `applied`.
    fn repondre(&mut self, m: &Value) -> Value {
        if m["method"] != "workspace/applyEdit" {
            return reponse_au_serveur(m);
        }
        let r = self.appliquer(&m["params"]["edit"]);
        let applied = r.is_ok();
        self.edits_recus.push(r);
        json!({"jsonrpc": "2.0", "id": m["id"], "result": {"applied": applied}})
    }

    /// Comme `requete`, après avoir vérifié que le serveur sait faire cette opération.
    pub async fn demander(&mut self, methode: &str, params: Value) -> Result<Value, String> {
        if !self.sait(methode) {
            let operation = capacite(methode).map_or(methode, |(_, o)| o);
            return Err(sans_capacite(self.serveur.nom, operation));
        }
        self.requete(methode, params).await
    }

    /// Le serveur sait-il faire cette opération ?
    pub fn sait(&self, methode: &str) -> bool {
        capacite(methode).is_none_or(|(cle, _)| {
            !matches!(
                self.capacites.get(cle),
                None | Some(Value::Null | Value::Bool(false))
            )
        })
    }

    /// Le fichier de l'appel, tel que le serveur le voit : le texte de l'onglet d'une page si
    /// elle l'a ouvert, sinon le disque, que l'outil ouvre auprès du serveur (`fermer`).
    pub fn document(&self) -> Result<Document, String> {
        let uri = uri_de(&self.racine_uri, &self.reste);
        if let Some(texte) = self.connexion.texte(&uri) {
            return Ok(Document {
                uri,
                texte,
                ouvert: false,
            });
        }
        let (texte, _) = fichiers::lire(&self.racine, &self.reste).map_err(phrase)?;
        self.connexion.envoyer(json!({
            "jsonrpc": "2.0",
            "method": "textDocument/didOpen",
            "params": {"textDocument": {
                "uri": uri,
                "languageId": language_id(&self.chemin),
                "version": 1,
                "text": texte,
            }},
        }));
        Ok(Document {
            uri,
            texte,
            ouvert: true,
        })
    }

    /// Ferme le document que `document` a ouvert.
    pub fn fermer(&self, doc: &Document) {
        if doc.ouvert {
            self.connexion.envoyer(json!({
                "jsonrpc": "2.0",
                "method": "textDocument/didClose",
                "params": {"textDocument": {"uri": doc.uri}},
            }));
        }
    }

    /// La position LSP désignée par `line` et `column`, ou par `symbol` (cherché dans les
    /// symboles du fichier).
    pub async fn position(&mut self, doc: &Document, a: &Value) -> Result<Value, String> {
        let entier = |c: &str| a[c].as_u64().filter(|n| *n >= 1);
        if let (Some(l), Some(c)) = (entier("line"), entier("column")) {
            let (ligne, car) = vers_lsp(&doc.texte, l as usize, c as usize)?;
            return Ok(json!({"line": ligne, "character": car}));
        }
        let Some(nom) = a["symbol"].as_str().filter(|n| !n.is_empty()) else {
            return Err("Give line and column, or symbol.".to_string());
        };
        let rep = self
            .demander(
                "textDocument/documentSymbol",
                json!({"textDocument": {"uri": doc.uri}}),
            )
            .await?;
        position_du_symbole(&rep, &doc.texte, nom, &self.chemin)
    }

    /// Les emplacements d'une réponse (`Location`, liste de `Location` ou de `LocationLink`),
    /// un par ligne : `chemin:ligne:colonne: texte de la ligne`, triés si `trier`.
    pub fn emplacements(&self, reponse: &Value, trier: bool) -> Vec<String> {
        let liste = match reponse {
            Value::Array(l) => l.clone(),
            Value::Object(_) => vec![reponse.clone()],
            _ => Vec::new(),
        };
        let mut textes: HashMap<String, Option<String>> = HashMap::new();
        let mut lieux = Vec::new();
        for e in &liste {
            let uri = e["uri"].as_str().or_else(|| e["targetUri"].as_str());
            let debut = e
                .pointer("/range/start")
                .or_else(|| e.pointer("/targetSelectionRange/start"));
            let (Some(uri), Some(debut)) = (uri, debut) else {
                continue;
            };
            let texte = textes
                .entry(uri.to_string())
                .or_insert_with(|| self.lire(uri))
                .as_deref()
                .unwrap_or("");
            lieux.push(self.lieu(uri, Some(debut), texte));
        }
        if trier {
            lieux.sort();
        }
        lieux.iter().map(Lieu::to_string).collect()
    }

    /// L'emplacement `debut` (position LSP, 0:0 si absente) de `uri`, dont le texte est `texte` :
    /// chemin affiché, ligne et colonne depuis 1, et la ligne comme texte.
    fn lieu(&self, uri: &str, debut: Option<&Value>, texte: &str) -> Lieu {
        let nombre = |c: &str| debut.map_or(0, |d| d[c].as_u64().unwrap_or(0));
        let ligne = nombre("line");
        let l = lignes_du_texte(texte).nth(ligne as usize).unwrap_or("");
        Lieu {
            chemin: self.afficher(uri),
            ligne: ligne + 1,
            colonne: depuis_lsp(l, nombre("character")),
            texte: l.to_string(),
        }
    }

    /// Les symboles d'une réponse `workspace/symbol`, un par ligne : `nom (genre) chemin:ligne:colonne`.
    pub fn symboles_du_serveur(&self, reponse: &Value) -> Vec<String> {
        let mut textes: HashMap<String, Option<String>> = HashMap::new();
        let mut sortie = Vec::new();
        for s in reponse.as_array().into_iter().flatten() {
            let (Some(nom), Some(uri)) = (s["name"].as_str(), s.pointer("/location/uri")) else {
                continue;
            };
            let uri = uri.as_str().unwrap_or("");
            let texte = textes
                .entry(uri.to_string())
                .or_insert_with(|| self.lire(uri))
                .as_deref()
                .unwrap_or("");
            let l = self.lieu(uri, s.pointer("/location/range/start"), texte);
            sortie.push(format!(
                "{nom} ({}) {}:{}:{}",
                genre(s["kind"].as_u64().unwrap_or(0)),
                l.chemin,
                l.ligne,
                l.colonne
            ));
        }
        sortie
    }

    /// Les erreurs et avertissements publiés par le serveur, de `uri` ou de tous les documents.
    pub fn diagnostics(&self, uri: Option<&str>) -> Vec<Lieu> {
        let mut lieux = Vec::new();
        for (u, liste) in self.connexion.diagnostics() {
            if uri.is_some_and(|x| x != u) {
                continue;
            }
            let texte = self.lire(&u).unwrap_or_default();
            for d in liste {
                let gravite = match d["severity"].as_u64() {
                    Some(1) => "error",
                    Some(2) => "warning",
                    _ => continue,
                };
                let source = d["source"]
                    .as_str()
                    .map_or(String::new(), |s| format!(" ({s})"));
                let mut l = self.lieu(&u, d.pointer("/range/start"), &texte);
                l.texte = format!("{gravite}: {}{source}", d["message"].as_str().unwrap_or(""));
                lieux.push(l);
            }
        }
        lieux
    }

    /// Attend les diagnostics : `calme` secondes sans publication (après une première pour `uri`
    /// si donné), au plus `max` secondes. Vrai : la limite a coupé une publication qui continuait.
    pub async fn attendre_diagnostics(&mut self, uri: Option<&str>, calme: u32, max: u32) -> bool {
        let (calme, debut) = (seconde() * calme, tokio::time::Instant::now());
        let fin = debut + seconde() * max;
        let (mut derniere, mut publie) = (debut, uri.is_none());
        loop {
            let limite = publie && derniere + calme > fin;
            let echeance = if publie {
                (derniere + calme).min(fin)
            } else {
                fin
            };
            let Ok(m) = tokio::time::timeout_at(echeance, self.connexion.recu.recv()).await else {
                return limite;
            };
            let Some(m) = m else { return false };
            match (m["method"].as_str(), m.get("id")) {
                (Some(_), Some(_)) => self.connexion.envoyer(reponse_au_serveur(&m)),
                (Some("textDocument/publishDiagnostics"), None)
                    if uri.is_none_or(|u| m.pointer("/params/uri") == Some(&json!(u))) =>
                {
                    publie = true;
                    derniere = tokio::time::Instant::now();
                }
                _ => {}
            }
        }
    }

    /// Écrit sur le disque les modifications d'un `WorkspaceEdit` rendu par le serveur, sur le
    /// texte qu'il voit (REQ-238) ; le résultat à rendre au modèle.
    pub fn appliquer(&self, edit: &Value) -> Result<String, String> {
        modifications::appliquer(edit, &self.projet, &|uri| self.lire(uri))
    }

    /// Les actions de code de la place `debut`..`fin` (positions LSP) du document, dans l'ordre
    /// de REQ-231 : les préférées d'abord, les désactivées retirées. Le contexte porte les
    /// diagnostics qui touchent la plage.
    pub async fn actions(
        &mut self,
        doc: &Document,
        debut: &Value,
        fin: &Value,
    ) -> Result<Vec<Value>, String> {
        let cle = |p: &Value| (p["line"].as_u64(), p["character"].as_u64());
        let diagnostics: Vec<Value> = self
            .connexion
            .diagnostics()
            .get(&doc.uri)
            .into_iter()
            .flatten()
            .filter(|d| {
                cle(&d["range"]["start"]) <= cle(fin) && cle(&d["range"]["end"]) >= cle(debut)
            })
            .cloned()
            .collect();
        let reponse = self
            .demander(
                "textDocument/codeAction",
                json!({
                    "textDocument": {"uri": doc.uri},
                    "range": {"start": debut, "end": fin},
                    "context": {"diagnostics": diagnostics},
                }),
            )
            .await?;
        let liste: Vec<&Value> = reponse
            .as_array()
            .into_iter()
            .flatten()
            .filter(|a| a.get("disabled").is_none())
            .collect();
        let preferee = |a: &&Value| a["isPreferred"] == true;
        Ok(liste
            .iter()
            .copied()
            .filter(preferee)
            .chain(liste.iter().copied().filter(|a| !preferee(a)))
            .cloned()
            .collect())
    }

    /// Applique une action de code (REQ-238) : `codeAction/resolve` si elle n'a ni modification
    /// ni commande, sa modification, puis sa commande ; les `workspace/applyEdit` que le serveur
    /// envoie pendant la commande sont appliqués aussi. Le résultat à rendre au modèle.
    pub async fn appliquer_action(&mut self, action: &Value) -> Result<String, String> {
        let titre = action["title"].as_str().unwrap_or("");
        let mut action = action.clone();
        if action.get("edit").is_none() && action.get("command").is_none() {
            let resolue = self.requete("codeAction/resolve", action.clone()).await?;
            if resolue.is_object() {
                action = resolue;
            }
        }
        let mut resultats = Vec::new();
        if action["edit"].is_object() {
            resultats.push(self.appliquer(&action["edit"])?);
        }
        let commande = if action["command"].is_object() {
            Some(&action["command"])
        } else {
            action["command"].is_string().then_some(&action)
        };
        if let Some(c) = commande {
            let mut params = json!({"command": c["command"]});
            if c["arguments"].is_array() {
                params["arguments"] = c["arguments"].clone();
            }
            self.edits_recus.clear();
            self.requete("workspace/executeCommand", params).await?;
            for r in std::mem::take(&mut self.edits_recus) {
                resultats.push(r?);
            }
        }
        resultats.retain(|r| r != "No changes.");
        if resultats.is_empty() {
            resultats.push("No changes.".to_string());
        }
        Ok(format!("Applied: {titre}.\n{}", resultats.join("\n")))
    }

    /// Le texte d'un document : celui d'une page qui l'a ouvert, sinon celui du disque.
    fn lire(&self, uri: &str) -> Option<String> {
        self.connexion.texte(uri).or_else(|| {
            let chemin = url::Url::parse(uri).ok()?.to_file_path().ok()?;
            std::fs::read_to_string(chemin).ok()
        })
    }

    /// Le chemin d'un document : relatif au projet, absolu en dehors.
    fn afficher(&self, uri: &str) -> String {
        let Some(chemin) = url::Url::parse(uri)
            .ok()
            .and_then(|u| u.to_file_path().ok())
        else {
            return uri.to_string();
        };
        match chemin.strip_prefix(&self.projet) {
            Ok(r) => r.display().to_string(),
            Err(_) => chemin.display().to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(non_snake_case)]
    use super::*;

    #[test]
    fn REQ237_AC3_positions_en_caracteres_vers_utf16_et_retour() {
        // `let é = aide();` colonne 9 (le `a`) : é compte 1 en UTF-16, caractère 8.
        assert_eq!(vers_lsp("fn x() {}\nlet é = aide();\n", 2, 9), Ok((1, 8)));
        // 😀 compte 2 : caractère 9 pour la colonne 9.
        assert_eq!(vers_lsp("let 😀 = aide();", 1, 9), Ok((0, 9)));
        // Fin de ligne permise, au-delà refusée ; ligne 0 ou colonne 0 refusées.
        assert_eq!(vers_lsp("ab\r\ncd", 1, 3), Ok((0, 2)));
        assert_eq!(vers_lsp("ab\r\ncd", 2, 1), Ok((1, 0)));
        assert!(vers_lsp("ab", 1, 4).is_err());
        assert!(vers_lsp("ab", 2, 1).is_err());
        assert!(vers_lsp("ab", 0, 1).is_err());
        assert!(vers_lsp("ab", 1, 0).is_err());
        // Retour : la colonne rendue compte les caractères.
        assert_eq!(depuis_lsp("let é = aide();", 8), 9);
        assert_eq!(depuis_lsp("let 😀 = aide();", 9), 9);
        assert_eq!(depuis_lsp("ab", 99), 3);
    }

    fn symbole(nom: &str, sorte: u64, ligne: u64, car: u64, enfants: Value) -> Value {
        let p = json!({"line": ligne, "character": car});
        json!({"name": nom, "kind": sorte, "children": enfants,
            "range": {"start": p, "end": p}, "selectionRange": {"start": p, "end": p}})
    }

    const TEXTE: &str = "struct Outils;\nimpl Outils {\n    pub fn aide() {}\n}\nfn libre() {}\n";

    #[test]
    fn REQ237_AC3_symbole_cherche_par_nom_imbrique_deux_symboles_absent() {
        let imbrique = json!([
            symbole("Outils", 23, 0, 7, json!([])),
            symbole(
                "Outils",
                2,
                1,
                5,
                json!([symbole("aide", 6, 2, 11, json!([]))])
            ),
            symbole("libre", 12, 4, 3, json!([])),
        ]);
        // Un seul `aide`, dans l'`impl` : la position que rend `documentSymbol`.
        assert_eq!(
            position_du_symbole(&imbrique, TEXTE, "aide", "src/main.rs"),
            Ok(json!({"line": 2, "character": 11}))
        );
        // Deux `Outils` : l'erreur les liste avec leur ligne et leur colonne (depuis 1).
        let e = position_du_symbole(&imbrique, TEXTE, "Outils", "src/main.rs").unwrap_err();
        assert!(
            e.contains("Several symbols named Outils in src/main.rs"),
            "{e}"
        );
        assert!(
            e.ends_with("\nOutils (struct) 1:8\nOutils (module) 2:6"),
            "{e}"
        );
        // Absent.
        assert_eq!(
            position_du_symbole(&imbrique, TEXTE, "absent", "src/main.rs"),
            Err("No symbol named absent in src/main.rs.".to_string())
        );
        // Forme à plat (`SymbolInformation`).
        let plat = json!([{"name": "libre", "kind": 12, "location": {"uri": "file:///x", "range": {"start": {"line": 4, "character": 3}, "end": {"line": 4, "character": 8}}}}]);
        assert_eq!(
            position_du_symbole(&plat, TEXTE, "libre", "a.rs"),
            Ok(json!({"line": 4, "character": 3}))
        );
        assert_eq!(genre(12), "function");
        assert_eq!(genre(6), "method");
        assert_eq!(genre(99), "symbol");
    }

    #[test]
    fn REQ237_AC7_messages_sans_serveur_installation_impossible_delai_capacite_et_refus() {
        assert_eq!(
            sans_serveur("notes.md"),
            "No language server for .md files. Language servers: .rs (rust-analyzer), .js .ts (typescript-language-server), .c .cpp (clangd), .java (jdtls), .py (pyright), .go (gopls)."
        );
        assert!(sans_serveur("Makefile").starts_with("No language server for this file."));
        let echec = Echec {
            raison: "téléchargement impossible : connexion refusée".into(),
            programme: Some("rust-analyzer".into()),
        };
        assert_eq!(
            installation_impossible(&echec),
            "rust-analyzer could not be installed: téléchargement impossible : connexion refusée."
        );
        let sans_programme = Echec {
            raison: "rust-analyzer est introuvable.".into(),
            programme: None,
        };
        assert_eq!(
            installation_impossible(&sans_programme),
            "rust-analyzer est introuvable."
        );
        assert_eq!(
            sans_reponse("rust-analyzer"),
            "rust-analyzer did not answer within 60 s."
        );
        assert_eq!(
            sans_capacite("rust-analyzer", "implementation"),
            "rust-analyzer does not support implementation."
        );
        assert_eq!(refus("rust-analyzer", "boom"), "rust-analyzer: boom.");
        assert_eq!(refus("rust-analyzer", "boom."), "rust-analyzer: boom.");
    }

    #[test]
    fn REQ237_AC1_reponses_aux_requetes_du_serveur() {
        let r = |m: &str, p: Value| reponse_au_serveur(&json!({"id": 7, "method": m, "params": p}));
        assert_eq!(
            r("workspace/configuration", json!({"items": [{}, {}]}))["result"],
            json!([null, null])
        );
        assert_eq!(
            r("client/registerCapability", json!({}))["result"],
            Value::Null
        );
        assert_eq!(
            r("window/workDoneProgress/create", json!({}))["result"],
            Value::Null
        );
        let e = r("workspace/inconnue", json!({}));
        assert_eq!(e["error"]["code"], -32601);
        assert_eq!(e["id"], 7);
    }

    #[test]
    fn REQ237_AC1_uri_comme_la_page_et_survol_tel_quel() {
        assert_eq!(
            uri_de("file:///p/", "src/a b/é.rs"),
            "file:///p/src/a%20b/%C3%A9.rs"
        );
        assert_eq!(uri_de("file:///p", "x(1)!.rs"), "file:///p/x(1)!.rs");
        let md = json!({"contents": {"kind": "markdown", "value": "```rust\nfn a()\n```"}});
        assert_eq!(survol(&md), "```rust\nfn a()\n```");
        assert_eq!(survol(&json!({"contents": "texte"})), "texte");
        assert_eq!(
            survol(&json!({"contents": [{"language": "rust", "value": "fn a()"}, "doc"]})),
            "```rust\nfn a()\n```\n\ndoc"
        );
        assert_eq!(survol(&json!({"contents": ""})), "No hover information.");
        assert_eq!(survol(&Value::Null), "No hover information.");
    }
}
