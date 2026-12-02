//! Aides des tests du serveur MCP de Yaide : ports, appels `curl`, client HTTP.
use serde_json::{json, Value};
use std::io::Write;
use std::process::{Command, Stdio};

/// Un port `p` de Yaide dont les ports `p+1000` à `p+1010` sont libres sur 127.0.0.1.
pub fn port_yaide() -> u16 {
    loop {
        let p = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        if !(20000..=60000).contains(&p) {
            continue;
        }
        if (p + 1000..=p + 1010).all(|m| std::net::TcpListener::bind(("127.0.0.1", m)).is_ok()) {
            return p;
        }
    }
}

pub fn curl(args: &[String], corps: &[u8]) -> (u16, String, String) {
    let mut enfant = Command::new("curl")
        .args(["-sk", "-i", "--max-time", "20"])
        .args(args)
        .args(["--data-binary", "@-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = enfant.stdin.take().unwrap();
    let donnees = corps.to_vec();
    let fil = std::thread::spawn(move || {
        let _ = stdin.write_all(&donnees);
    });
    let sortie = enfant.wait_with_output().unwrap();
    fil.join().unwrap();
    let texte = String::from_utf8_lossy(&sortie.stdout).into_owned();
    let code = texte
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse().ok())
        .unwrap_or(0);
    let (entetes, corps) = texte
        .split_once("\r\n\r\n")
        .map_or((String::new(), String::new()), |(e, c)| {
            (e.to_string(), c.to_string())
        });
    (code, entetes, corps)
}

/// Un client du serveur MCP, en HTTP simple.
pub struct Client {
    pub port: u16,
    pub session: Option<String>,
}

pub fn analyser(corps: &str) -> Value {
    let donnees: Vec<&str> = corps
        .lines()
        .filter_map(|l| l.strip_prefix("data:"))
        .map(str::trim)
        .collect();
    donnees
        .iter()
        .rev()
        .find_map(|d| {
            serde_json::from_str::<Value>(d)
                .ok()
                .filter(|v| v.get("id").is_some())
        })
        .or_else(|| serde_json::from_str(corps.trim()).ok())
        .unwrap_or(Value::Null)
}

impl Client {
    pub fn envoyer(&mut self, entetes: &[(&str, &str)], corps: &Value) -> (u16, Value) {
        let mut a = vec![
            "-X".to_string(),
            "POST".into(),
            format!("http://127.0.0.1:{}/mcp", self.port),
            "-H".into(),
            "Content-Type: application/json".into(),
            "-H".into(),
            "Accept: application/json, text/event-stream".into(),
        ];
        if let Some(s) = &self.session {
            a.extend(["-H".into(), format!("Mcp-Session-Id: {s}")]);
        }
        for (n, v) in entetes {
            a.extend(["-H".into(), format!("{n}: {v}")]);
        }
        let (code, h, rep) = curl(&a, corps.to_string().as_bytes());
        if let Some(l) = h
            .lines()
            .find(|l| l.to_lowercase().starts_with("mcp-session-id:"))
        {
            self.session = Some(l[15..].trim().to_string());
        }
        (code, analyser(&rep))
    }
    /// `initialize` puis la notification `initialized`.
    pub fn ouvrir(port: u16, entetes: &[(&str, &str)]) -> (Client, u16, Value) {
        let mut c = Client {
            port,
            session: None,
        };
        let (code, v) = c.envoyer(
            entetes,
            &json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                "protocolVersion": "2025-06-18", "capabilities": {},
                "clientInfo": {"name": "test", "version": "1"}}}),
        );
        if code == 200 {
            c.envoyer(
                entetes,
                &json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            );
        }
        (c, code, v)
    }
    pub fn requete(
        &mut self,
        entetes: &[(&str, &str)],
        methode: &str,
        params: Value,
    ) -> (u16, Value) {
        self.envoyer(
            entetes,
            &json!({"jsonrpc": "2.0", "id": 2, "method": methode, "params": params}),
        )
    }
    pub fn outils(&mut self) -> Vec<Value> {
        let (code, v) = self.requete(&[], "tools/list", json!({}));
        assert_eq!(code, 200, "{v}");
        v["result"]["tools"]
            .as_array()
            .unwrap_or_else(|| panic!("{v}"))
            .clone()
    }
    /// (isError, texte)
    pub fn appeler(&mut self, nom: &str, arguments: Value) -> (bool, String) {
        let (code, v) = self.requete(
            &[],
            "tools/call",
            json!({"name": nom, "arguments": arguments}),
        );
        assert_eq!(code, 200, "{v}");
        let r = &v["result"];
        (
            r["isError"] == true,
            r["content"][0]["text"]
                .as_str()
                .unwrap_or_else(|| panic!("{v}"))
                .to_string(),
        )
    }
}
