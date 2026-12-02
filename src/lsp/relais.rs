//! Relais LSP : messages à en-tête `Content-Length` et partage d'un processus
//! entre plusieurs connexions (REQ-223, DEC-139). Module sans réseau ni processus.

use serde_json::{json, Value};
use std::collections::HashMap;

/// Identifiant d'une connexion (une page).
pub type Conn = u64;

/// Écrit un message avec son en-tête ; la longueur se compte en octets UTF-8.
pub fn ecrire(msg: &Value) -> Vec<u8> {
    let corps = msg.to_string();
    let mut out = format!("Content-Length: {}\r\n\r\n", corps.len()).into_bytes();
    out.extend_from_slice(corps.as_bytes());
    out
}

/// Lit des messages à en-tête dans un flux d'octets arrivé par morceaux.
#[derive(Default)]
pub struct Decodeur {
    tampon: Vec<u8>,
}

impl Decodeur {
    /// Ajoute des octets et rend les messages complets. Erreur : en-tête ou JSON invalide.
    pub fn pousser(&mut self, octets: &[u8]) -> Result<Vec<Value>, String> {
        self.tampon.extend_from_slice(octets);
        let mut messages = Vec::new();
        while let Some(fin) = self.tampon.windows(4).position(|w| w == b"\r\n\r\n") {
            let entete = std::str::from_utf8(&self.tampon[..fin])
                .map_err(|_| "en-tête LSP illisible".to_string())?;
            let longueur = entete
                .split("\r\n")
                .filter_map(|l| l.split_once(':'))
                .find(|(nom, _)| nom.trim().eq_ignore_ascii_case("content-length"))
                .and_then(|(_, v)| v.trim().parse::<usize>().ok())
                .ok_or_else(|| "en-tête LSP sans Content-Length valide".to_string())?;
            let debut = fin + 4;
            if self.tampon.len() < debut + longueur {
                break;
            }
            let msg = serde_json::from_slice(&self.tampon[debut..debut + longueur])
                .map_err(|e| format!("message LSP invalide : {e}"))?;
            messages.push(msg);
            self.tampon.drain(..debut + longueur);
        }
        Ok(messages)
    }
}

/// Messages à émettre après un événement.
#[derive(Default, Debug, PartialEq)]
pub struct Sortie {
    pub vers_processus: Vec<Value>,
    pub vers_connexions: Vec<(Conn, Value)>,
}

#[derive(Default)]
pub struct Partage {
    suivant_conn: Conn,
    suivant_id: u64,
    /// Connexions, de la plus ancienne à la plus récente.
    connexions: Vec<Conn>,
    /// id envoyé au processus → (connexion, id d'origine).
    en_cours: HashMap<u64, (Conn, Value)>,
    /// id d'une requête du processus → connexion à qui elle est allée.
    requetes_processus: Vec<(Value, Conn, Value)>,
    /// ids envoyés au processus des `workspace/executeCommand` en cours, du plus ancien au plus récent.
    commandes: Vec<u64>,
    initialize_id: Option<u64>,
    reponse_initialize: Option<Value>,
    /// Connexions qui attendent la réponse d'`initialize` : (connexion, id d'origine).
    attente_initialize: Vec<(Conn, Value)>,
    initialized_envoye: bool,
    /// Document → connexion → nombre d'ouvertures.
    documents: HashMap<String, HashMap<Conn, usize>>,
    /// Document ouvert → son texte tel que le serveur le voit (REQ-237, DEC-142).
    textes: HashMap<String, String>,
    /// Document → derniers diagnostics publiés par le serveur (liste vide : retiré).
    diagnostics: HashMap<String, Vec<Value>>,
}

fn methode(m: &Value) -> Option<&str> {
    m.get("method").and_then(Value::as_str)
}

/// Position `(ligne, caractère en unités UTF-16)` du protocole → décalage en octets dans `texte`,
/// ramenée à la fin de la ligne, puis du texte, si elle les dépasse.
pub(crate) fn decalage(texte: &str, pos: &Value) -> usize {
    let ligne = pos["line"].as_u64().unwrap_or(0);
    let mut debut = 0;
    for _ in 0..ligne {
        match texte[debut..].find('\n') {
            Some(i) => debut += i + 1,
            None => return texte.len(),
        }
    }
    let mut restant = pos["character"].as_u64().unwrap_or(0);
    for (i, c) in texte[debut..].char_indices() {
        let fin_de_ligne = c == '\n' || (c == '\r' && texte[debut + i + 1..].starts_with('\n'));
        if fin_de_ligne || restant == 0 {
            return debut + i;
        }
        restant = restant.saturating_sub(c.len_utf16() as u64);
    }
    texte.len()
}

/// Applique les `contentChanges` d'un `didChange` : texte complet, ou plage en unités UTF-16.
fn appliquer(texte: &mut String, changements: &[Value]) {
    for c in changements {
        let Some(nouveau) = c["text"].as_str() else {
            continue;
        };
        match c.get("range").filter(|r| r.is_object()) {
            None => *texte = nouveau.to_string(),
            Some(r) => {
                let (d, f) = (decalage(texte, &r["start"]), decalage(texte, &r["end"]));
                if d <= f {
                    texte.replace_range(d..f, nouveau);
                }
            }
        }
    }
}

fn uri(m: &Value) -> Option<String> {
    m.pointer("/params/textDocument/uri")
        .and_then(Value::as_str)
        .map(String::from)
}

impl Partage {
    pub fn ajouter(&mut self) -> Conn {
        self.suivant_conn += 1;
        self.connexions.push(self.suivant_conn);
        self.suivant_conn
    }

    /// Retire une connexion : ses documents ouverts sont fermés s'ils étaient les derniers.
    pub fn retirer(&mut self, conn: Conn) -> Sortie {
        let mut sortie = Sortie::default();
        self.connexions.retain(|c| *c != conn);
        self.en_cours.retain(|_, (c, _)| *c != conn);
        let en_cours = &self.en_cours;
        self.commandes.retain(|n| en_cours.contains_key(n));
        self.attente_initialize.retain(|(c, _)| *c != conn);
        // Requêtes du processus en attente : à la nouvelle plus ancienne, sinon erreur.
        let (a_renvoyer, restantes): (Vec<_>, Vec<_>) =
            std::mem::take(&mut self.requetes_processus)
                .into_iter()
                .partition(|(_, c, _)| *c == conn);
        self.requetes_processus = restantes;
        for (id, _, msg) in a_renvoyer {
            match self.connexions.first().copied() {
                Some(c) => {
                    self.requetes_processus.push((id, c, msg.clone()));
                    sortie.vers_connexions.push((c, msg));
                }
                None => sortie.vers_processus.push(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32603, "message": "connexion fermée" }
                })),
            }
        }
        let mut ouverts: Vec<String> = self.documents.keys().cloned().collect();
        ouverts.sort();
        for doc in ouverts {
            let conns = self.documents.get_mut(&doc).expect("document connu");
            if conns.remove(&conn).is_some() && conns.is_empty() {
                self.documents.remove(&doc);
                self.textes.remove(&doc);
                sortie.vers_processus.push(json!({
                    "jsonrpc": "2.0",
                    "method": "textDocument/didClose",
                    "params": { "textDocument": { "uri": doc } }
                }));
            }
        }
        sortie
    }

    fn reponse(id: Value, source: &Value) -> Value {
        let mut r = source.clone();
        r["id"] = id;
        r
    }

    /// Message reçu d'une connexion.
    pub fn de_connexion(&mut self, conn: Conn, mut msg: Value) -> Sortie {
        let mut sortie = Sortie::default();
        let id = msg.get("id").cloned();
        match (methode(&msg).map(String::from), id) {
            (Some(m), Some(id)) => {
                if m == "initialize" {
                    if let Some(rep) = &self.reponse_initialize {
                        sortie.vers_connexions.push((conn, Self::reponse(id, rep)));
                        return sortie;
                    }
                    if self.initialize_id.is_some() {
                        self.attente_initialize.push((conn, id));
                        return sortie;
                    }
                    self.initialize_id = Some(self.suivant_id + 1);
                }
                self.suivant_id += 1;
                self.en_cours.insert(self.suivant_id, (conn, id));
                if m == "workspace/executeCommand" {
                    self.commandes.push(self.suivant_id);
                }
                msg["id"] = json!(self.suivant_id);
                sortie.vers_processus.push(msg);
            }
            (Some(m), None) => {
                if m == "$/cancelRequest" {
                    let envoye = msg.pointer("/params/id").and_then(|orig| {
                        self.en_cours
                            .iter()
                            .find(|(_, (c, o))| *c == conn && o == orig)
                            .map(|(n, _)| *n)
                    });
                    if let Some(n) = envoye {
                        msg["params"]["id"] = json!(n);
                        sortie.vers_processus.push(msg);
                    }
                    return sortie;
                }
                let passe = match m.as_str() {
                    "initialized" => !std::mem::replace(&mut self.initialized_envoye, true),
                    "textDocument/didOpen" => match uri(&msg) {
                        Some(u) => {
                            let conns = self.documents.entry(u.clone()).or_default();
                            let premier = conns.is_empty();
                            *conns.entry(conn).or_insert(0) += 1;
                            if premier {
                                let texte = msg.pointer("/params/textDocument/text");
                                self.textes.insert(
                                    u,
                                    texte.and_then(Value::as_str).unwrap_or("").to_string(),
                                );
                            }
                            premier
                        }
                        None => true,
                    },
                    "textDocument/didChange" => {
                        if let (Some(u), Some(c)) = (
                            uri(&msg),
                            msg.pointer("/params/contentChanges")
                                .and_then(Value::as_array),
                        ) {
                            if let Some(t) = self.textes.get_mut(&u) {
                                appliquer(t, c);
                            }
                        }
                        true
                    }
                    "textDocument/didClose" => match uri(&msg) {
                        Some(u) => self.fermer(conn, &u),
                        None => true,
                    },
                    _ => true,
                };
                if passe {
                    sortie.vers_processus.push(msg);
                }
            }
            (None, Some(id)) => {
                // Réponse à une requête du processus.
                if let Some(i) = self
                    .requetes_processus
                    .iter()
                    .position(|(r, c, _)| *r == id && *c == conn)
                {
                    self.requetes_processus.remove(i);
                    sortie.vers_processus.push(msg);
                }
            }
            (None, None) => {}
        }
        sortie
    }

    /// Décompte un `didClose` ; vrai si c'était le dernier du document.
    fn fermer(&mut self, conn: Conn, doc: &str) -> bool {
        let Some(conns) = self.documents.get_mut(doc) else {
            return false;
        };
        let Some(n) = conns.get_mut(&conn) else {
            return false;
        };
        *n -= 1;
        if *n == 0 {
            conns.remove(&conn);
        }
        if conns.is_empty() {
            self.documents.remove(doc);
            self.textes.remove(doc);
            true
        } else {
            false
        }
    }

    /// Message reçu du processus.
    pub fn du_processus(&mut self, msg: Value) -> Sortie {
        let mut sortie = Sortie::default();
        match (methode(&msg), msg.get("id").cloned()) {
            (Some(m), None) => {
                if m == "textDocument/publishDiagnostics" {
                    self.garder_diagnostics(&msg);
                }
                for c in &self.connexions {
                    sortie.vers_connexions.push((*c, msg.clone()));
                }
            }
            (Some(m), Some(id)) => {
                // `workspace/applyEdit` : la connexion de la commande en cours la plus récente (DEC-140).
                let de_commande = (m == "workspace/applyEdit")
                    .then(|| {
                        self.commandes
                            .iter()
                            .rev()
                            .find_map(|n| self.en_cours.get(n).map(|(c, _)| *c))
                    })
                    .flatten();
                if let Some(c) = de_commande.or_else(|| self.connexions.first().copied()) {
                    self.requetes_processus.push((id, c, msg.clone()));
                    sortie.vers_connexions.push((c, msg));
                }
            }
            (None, Some(id)) => {
                let Some(n) = id.as_u64() else { return sortie };
                if self.initialize_id == Some(n) {
                    self.reponse_initialize = Some(msg.clone());
                    for (c, i) in std::mem::take(&mut self.attente_initialize) {
                        sortie.vers_connexions.push((c, Self::reponse(i, &msg)));
                    }
                }
                self.commandes.retain(|c| *c != n);
                let Some((conn, origine)) = self.en_cours.remove(&n) else {
                    return sortie;
                };
                sortie
                    .vers_connexions
                    .push((conn, Self::reponse(origine, &msg)));
            }
            (None, None) => {}
        }
        sortie
    }

    fn garder_diagnostics(&mut self, msg: &Value) {
        let Some(u) = msg.pointer("/params/uri").and_then(Value::as_str) else {
            return;
        };
        match msg.pointer("/params/diagnostics").and_then(Value::as_array) {
            Some(d) if !d.is_empty() => {
                self.diagnostics.insert(u.to_string(), d.clone());
            }
            _ => {
                self.diagnostics.remove(u);
            }
        }
    }

    /// Le texte que le serveur voit du document `uri`, s'il est ouvert par une connexion.
    pub fn texte(&self, uri: &str) -> Option<&str> {
        self.textes.get(uri).map(String::as_str)
    }

    /// Les derniers diagnostics publiés, par document.
    pub fn diagnostics(&self) -> &HashMap<String, Vec<Value>> {
        &self.diagnostics
    }

    /// Documents ouverts par au moins une connexion.
    #[cfg(test)]
    pub fn documents_ouverts(&self) -> std::collections::HashSet<&str> {
        self.documents.keys().map(String::as_str).collect()
    }
}

#[cfg(test)]
mod tests {
    #![allow(non_snake_case)]
    use super::*;

    fn req(id: u64, m: &str) -> Value {
        json!({"jsonrpc":"2.0","id":id,"method":m,"params":{}})
    }
    fn doc(m: &str, u: &str) -> Value {
        json!({"jsonrpc":"2.0","method":m,"params":{"textDocument":{"uri":u}}})
    }

    #[test]
    fn REQ223_AC2_lecture_coupee_groupee_et_entete_en_plus() {
        let a = json!({"a":"é"});
        let b = json!({"b":2});
        let mut flux = ecrire(&a);
        assert!(String::from_utf8_lossy(&flux).starts_with("Content-Length: 10\r\n"));
        let corps_b = b.to_string();
        flux.extend(
            format!(
                "Content-Length: {}\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n{}",
                corps_b.len(),
                corps_b
            )
            .into_bytes(),
        );
        // Deux messages dans une lecture.
        let mut d = Decodeur::default();
        assert_eq!(d.pousser(&flux).unwrap(), vec![a.clone(), b.clone()]);
        // Coupé à chaque octet, y compris au milieu du `é`.
        let mut d = Decodeur::default();
        let mut lus = Vec::new();
        for o in &flux {
            lus.extend(d.pousser(&[*o]).unwrap());
        }
        assert_eq!(lus, vec![a, b]);
        // Invalides.
        assert!(Decodeur::default().pousser(b"Foo: 1\r\n\r\n").is_err());
        assert!(Decodeur::default()
            .pousser(b"Content-Length: 2\r\n\r\n{x")
            .is_err());
    }

    #[test]
    fn REQ223_AC2_requetes_renumerotees_et_reponses_a_leur_connexion() {
        let mut p = Partage::default();
        let (a, b) = (p.ajouter(), p.ajouter());
        let sa = p.de_connexion(a, req(1, "textDocument/hover"));
        let sb = p.de_connexion(b, req(1, "textDocument/hover"));
        let (ia, ib) = (
            sa.vers_processus[0]["id"].clone(),
            sb.vers_processus[0]["id"].clone(),
        );
        assert_ne!(ia, ib);
        let r = p.du_processus(json!({"jsonrpc":"2.0","id":ib,"result":"B"}));
        assert_eq!(
            r.vers_connexions,
            vec![(b, json!({"jsonrpc":"2.0","id":1,"result":"B"}))]
        );
        let r = p.du_processus(json!({"jsonrpc":"2.0","id":ia,"result":"A"}));
        assert_eq!(
            r.vers_connexions,
            vec![(a, json!({"jsonrpc":"2.0","id":1,"result":"A"}))]
        );
    }

    #[test]
    fn REQ223_AC2_un_seul_initialize_reponse_gardee() {
        let mut p = Partage::default();
        let (a, b, c) = (p.ajouter(), p.ajouter(), p.ajouter());
        let sa = p.de_connexion(a, req(1, "initialize"));
        assert_eq!(sa.vers_processus.len(), 1);
        // La seconde arrive avant la réponse : elle attend.
        let sb = p.de_connexion(b, req(7, "initialize"));
        assert_eq!(sb, Sortie::default());
        let id = sa.vers_processus[0]["id"].clone();
        let r = p.du_processus(json!({"jsonrpc":"2.0","id":id,"result":{"capabilities":{}}}));
        assert_eq!(r.vers_connexions.len(), 2);
        assert!(r.vers_connexions.contains(&(
            b,
            json!({"jsonrpc":"2.0","id":7,"result":{"capabilities":{}}})
        )));
        // La troisième, après la réponse : réponse gardée, rien au processus.
        let sc = p.de_connexion(c, req(3, "initialize"));
        assert!(sc.vers_processus.is_empty());
        assert_eq!(
            sc.vers_connexions,
            vec![(
                c,
                json!({"jsonrpc":"2.0","id":3,"result":{"capabilities":{}}})
            )]
        );
        // `initialized` : seul le premier passe.
        let init = json!({"jsonrpc":"2.0","method":"initialized","params":{}});
        assert_eq!(p.de_connexion(a, init.clone()).vers_processus.len(), 1);
        assert!(p.de_connexion(b, init).vers_processus.is_empty());
    }

    #[test]
    fn REQ223_AC2_notifications_a_toutes_requetes_du_processus_a_la_plus_ancienne() {
        let mut p = Partage::default();
        let (a, b) = (p.ajouter(), p.ajouter());
        let n = json!({"jsonrpc":"2.0","method":"textDocument/publishDiagnostics","params":{}});
        let r = p.du_processus(n.clone());
        assert_eq!(r.vers_connexions, vec![(a, n.clone()), (b, n)]);
        let q = req(5, "workspace/configuration");
        let r = p.du_processus(q.clone());
        assert_eq!(r.vers_connexions, vec![(a, q)]);
        // Réponse de la plus ancienne rendue au processus ; une autre est ignorée.
        let rep = json!({"jsonrpc":"2.0","id":5,"result":[]});
        assert!(p.de_connexion(b, rep.clone()).vers_processus.is_empty());
        assert_eq!(p.de_connexion(a, rep.clone()).vers_processus, vec![rep]);
    }

    #[test]
    fn REQ223_AC2_did_open_et_did_close_comptes() {
        let mut p = Partage::default();
        let (a, b) = (p.ajouter(), p.ajouter());
        let o = doc("textDocument/didOpen", "file:///x.rs");
        let c = doc("textDocument/didClose", "file:///x.rs");
        assert_eq!(p.de_connexion(a, o.clone()).vers_processus.len(), 1);
        assert!(p.de_connexion(b, o).vers_processus.is_empty());
        assert!(p.de_connexion(a, c.clone()).vers_processus.is_empty());
        assert_eq!(p.de_connexion(b, c).vers_processus.len(), 1);
        assert!(p.documents_ouverts().is_empty());
    }

    #[test]
    fn REQ223_AC2_connexion_retiree_ferme_ses_documents() {
        let mut p = Partage::default();
        let (a, b) = (p.ajouter(), p.ajouter());
        let o = doc("textDocument/didOpen", "file:///x.rs");
        p.de_connexion(a, o.clone());
        p.de_connexion(b, o);
        p.de_connexion(a, doc("textDocument/didOpen", "file:///seul.rs"));
        let s = p.retirer(a);
        assert_eq!(
            s.vers_processus,
            vec![doc("textDocument/didClose", "file:///seul.rs")]
        );
        let s = p.retirer(b);
        assert_eq!(
            s.vers_processus,
            vec![doc("textDocument/didClose", "file:///x.rs")]
        );
    }

    #[test]
    fn REQ223_AC2_initialize_survit_au_retrait_de_son_emetteur() {
        let mut p = Partage::default();
        let (a, b) = (p.ajouter(), p.ajouter());
        let sa = p.de_connexion(a, req(1, "initialize"));
        assert_eq!(p.de_connexion(b, req(4, "initialize")), Sortie::default());
        p.retirer(a);
        let id = sa.vers_processus[0]["id"].clone();
        let r = p.du_processus(json!({"jsonrpc":"2.0","id":id,"result":"ok"}));
        assert_eq!(
            r.vers_connexions,
            vec![(b, json!({"jsonrpc":"2.0","id":4,"result":"ok"}))]
        );
    }

    #[test]
    fn REQ223_AC2_requete_du_processus_renvoyee_a_la_plus_ancienne() {
        let mut p = Partage::default();
        let (a, b) = (p.ajouter(), p.ajouter());
        let q = req(9, "workspace/configuration");
        p.du_processus(q.clone());
        let s = p.retirer(a);
        assert_eq!(s.vers_connexions, vec![(b, q)]);
        let rep = json!({"jsonrpc":"2.0","id":9,"result":[]});
        assert_eq!(p.de_connexion(b, rep.clone()).vers_processus, vec![rep]);
        // Plus aucune connexion : erreur rendue au processus.
        p.du_processus(req(10, "client/registerCapability"));
        let s = p.retirer(b);
        assert_eq!(s.vers_processus.len(), 1);
        assert_eq!(s.vers_processus[0]["id"], json!(10));
        assert!(s.vers_processus[0].get("error").is_some());
    }

    #[test]
    fn REQ223_AC2_cancel_request_traduit() {
        let mut p = Partage::default();
        let (a, b) = (p.ajouter(), p.ajouter());
        p.de_connexion(a, req(1, "textDocument/hover"));
        let sb = p.de_connexion(b, req(1, "textDocument/hover"));
        let ib = sb.vers_processus[0]["id"].clone();
        let c = json!({"jsonrpc":"2.0","method":"$/cancelRequest","params":{"id":1}});
        let s = p.de_connexion(b, c.clone());
        assert_eq!(s.vers_processus[0]["params"]["id"], ib);
        // Id inconnu : rien transmis.
        let inconnu = json!({"jsonrpc":"2.0","method":"$/cancelRequest","params":{"id":99}});
        assert_eq!(p.de_connexion(b, inconnu), Sortie::default());
    }

    #[test]
    fn REQ231_AC2_apply_edit_a_la_connexion_de_la_commande_en_cours() {
        let mut p = Partage::default();
        let (a, b) = (p.ajouter(), p.ajouter());
        let edit = req(30, "workspace/applyEdit");
        // Sans commande en cours : première connexion.
        assert_eq!(
            p.du_processus(edit.clone()).vers_connexions,
            vec![(a, edit.clone())]
        );
        let rep = json!({"jsonrpc":"2.0","id":30,"result":{"applied":true}});
        p.de_connexion(a, rep);
        // Commande de la seconde en cours : c'est elle qui reçoit.
        let s = p.de_connexion(b, req(2, "workspace/executeCommand"));
        let id = s.vers_processus[0]["id"].clone();
        assert_eq!(
            p.du_processus(edit.clone()).vers_connexions,
            vec![(b, edit.clone())]
        );
        // Commande terminée : retour à la première.
        p.du_processus(json!({"jsonrpc":"2.0","id":id,"result":null}));
        p.de_connexion(
            b,
            json!({"jsonrpc":"2.0","id":30,"result":{"applied":true}}),
        );
        assert_eq!(
            p.du_processus(edit.clone()).vers_connexions,
            vec![(a, edit)]
        );
    }

    fn ouvrir_texte(u: &str, t: &str) -> Value {
        json!({"jsonrpc":"2.0","method":"textDocument/didOpen","params":{"textDocument":{"uri":u,"languageId":"rust","version":1,"text":t}}})
    }
    fn changer(u: &str, changes: Value) -> Value {
        json!({"jsonrpc":"2.0","method":"textDocument/didChange","params":{"textDocument":{"uri":u,"version":2},"contentChanges":changes}})
    }

    #[test]
    fn REQ237_AC2_texte_vu_par_le_serveur_ouverture_changement_complet_et_fermeture() {
        let mut p = Partage::default();
        let (a, b) = (p.ajouter(), p.ajouter());
        assert_eq!(p.texte("file:///x.rs"), None);
        p.de_connexion(a, ouvrir_texte("file:///x.rs", "fn a() {}\n"));
        assert_eq!(p.texte("file:///x.rs"), Some("fn a() {}\n"));
        // Un second `didOpen` n'atteint pas le serveur : le texte vu par lui reste celui du premier.
        p.de_connexion(b, ouvrir_texte("file:///x.rs", "autre"));
        assert_eq!(p.texte("file:///x.rs"), Some("fn a() {}\n"));
        let s = p.de_connexion(
            a,
            changer("file:///x.rs", json!([{"text": "// 1\n// 2\nfn a() {}\n"}])),
        );
        assert_eq!(s.vers_processus.len(), 1);
        assert_eq!(p.texte("file:///x.rs"), Some("// 1\n// 2\nfn a() {}\n"));
        // Changement d'un document inconnu : ignoré.
        p.de_connexion(a, changer("file:///inconnu.rs", json!([{"text": "x"}])));
        assert_eq!(p.texte("file:///inconnu.rs"), None);
        // Fermé par la dernière connexion seulement.
        let c = doc("textDocument/didClose", "file:///x.rs");
        p.de_connexion(a, c.clone());
        assert!(p.texte("file:///x.rs").is_some());
        p.de_connexion(b, c);
        assert_eq!(p.texte("file:///x.rs"), None);
    }

    #[test]
    fn REQ237_AC2_changements_par_plages_en_unites_utf16() {
        let mut p = Partage::default();
        let a = p.ajouter();
        let u = "file:///x.rs";
        p.de_connexion(a, ouvrir_texte(u, "let é = 1;\nlet 😀 = 2;\nfin"));
        let plage = |l1: u64, c1: u64, l2: u64, c2: u64, t: &str| json!({"range": {"start": {"line": l1, "character": c1}, "end": {"line": l2, "character": c2}}, "text": t});
        // `é` : 1 unité ; remplace `é` (colonnes 4 à 5).
        p.de_connexion(a, changer(u, json!([plage(0, 4, 0, 5, "e")])));
        assert_eq!(p.texte(u), Some("let e = 1;\nlet 😀 = 2;\nfin"));
        // 😀 : 2 unités ; `= 2` commence à la colonne 7.
        p.de_connexion(a, changer(u, json!([plage(1, 7, 1, 8, "==")])));
        assert_eq!(p.texte(u), Some("let e = 1;\nlet 😀 == 2;\nfin"));
        // Plusieurs changements dans l'ordre, un insert, une plage sur deux lignes, une position au-delà de la ligne.
        p.de_connexion(
            a,
            changer(
                u,
                json!([
                    plage(2, 0, 2, 0, "// "),
                    plage(0, 10, 1, 0, "\n"),
                    plage(2, 99, 2, 99, "!")
                ]),
            ),
        );
        assert_eq!(p.texte(u), Some("let e = 1;\nlet 😀 == 2;\n// fin!"));
    }

    #[test]
    fn REQ237_AC2_derniers_diagnostics_publies_par_document() {
        let mut p = Partage::default();
        p.ajouter();
        let pub_ = |u: &str, d: Value| json!({"jsonrpc":"2.0","method":"textDocument/publishDiagnostics","params":{"uri":u,"diagnostics":d}});
        let d1 = json!([{"message": "un", "severity": 1}]);
        p.du_processus(pub_("file:///a.rs", d1.clone()));
        p.du_processus(pub_("file:///b.rs", json!([{"message": "deux"}])));
        assert_eq!(p.diagnostics().len(), 2);
        assert_eq!(
            p.diagnostics()["file:///a.rs"],
            d1.as_array().unwrap().clone()
        );
        // La dernière publication remplace ; une liste vide retire le document.
        p.du_processus(pub_("file:///a.rs", json!([{"message": "trois"}])));
        assert_eq!(p.diagnostics()["file:///a.rs"][0]["message"], "trois");
        p.du_processus(pub_("file:///a.rs", json!([])));
        assert_eq!(
            p.diagnostics().keys().collect::<Vec<_>>(),
            vec!["file:///b.rs"]
        );
    }
}
