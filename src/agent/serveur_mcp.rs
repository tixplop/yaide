//! Serveur MCP de Yaide (REQ-189) : les outils intégrés des agents, offerts aux harnais externes.

use crate::agent::conversation::Gestionnaire;
use crate::agent::outils;
use crate::apercu::jeton_ok;
use axum::extract::{Request, State};
use axum::http::{header, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, ErrorData, JsonObject,
    ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
};
use rmcp::service::RequestContext;
use rmcp::transport::streamable_http_server::session::local::LocalSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use rmcp::{RoleServer, ServerHandler};
use std::sync::Arc;

#[derive(Clone)]
struct Outils {
    agent: Arc<Gestionnaire>,
}

fn refus(texte: &str) -> CallToolResponse {
    CallToolResult::error(vec![ContentBlock::text(texte)]).into()
}

impl ServerHandler for Outils {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
    }

    async fn list_tools(
        &self,
        _requete: Option<PaginatedRequestParams>,
        _contexte: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let tools = outils::integres(&self.agent.contexte().projet)
            .into_iter()
            .map(|d| {
                let schema: JsonObject = d.schema.as_object().cloned().unwrap_or_default();
                Tool::new(d.nom, d.description, schema)
            })
            .collect();
        Ok(ListToolsResult {
            tools,
            ..Default::default()
        })
    }

    async fn call_tool(
        &self,
        requete: CallToolRequestParams,
        contexte: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let nom = requete.name.to_string();
        if !outils::integres(&self.agent.contexte().projet)
            .iter()
            .any(|d| d.nom == nom)
        {
            return Ok(refus(&format!("Outil inconnu : {nom}.")));
        }
        let arguments = serde_json::Value::Object(requete.arguments.unwrap_or_default());
        let r = if nom == "subagent" {
            // L'annulation du client arrête la boucle : le futur est abandonné.
            tokio::select! {
                r = self.agent.sous_agent_mcp(&arguments) => r,
                () = contexte.ct.cancelled() => return Ok(refus("Appel annulé.")),
            }
        } else if nom == "run_workflow" {
            self.agent.lancer_workflow(&arguments)
        } else {
            outils::executer(&nom, &arguments, &self.agent.contexte()).await
        };
        let contenu = vec![ContentBlock::text(r.contenu)];
        Ok(if r.echec {
            CallToolResult::error(contenu)
        } else {
            CallToolResult::success(contenu)
        }
        .into())
    }
}

/// Adresse du serveur MCP écoutant sur `port` : celle de la ligne « Serveur MCP : … » (REQ-189).
pub fn adresse(port: u16) -> String {
    format!("http://127.0.0.1:{port}/mcp")
}

/// Contenu de `mcp-claude-<m>.json` : la configuration que `claude` lit par `--mcp-config` (REQ-257).
/// Le jeton est dans ce fichier (droits 600) et non en argument, lisible par les autres comptes.
pub fn configuration_claude(adresse: &str, jeton: &str) -> String {
    serde_json::json!({
        "mcpServers": { "yaide": {
            "type": "http", "url": adresse,
            "headers": { "Authorization": format!("Bearer {jeton}") }
        } }
    })
    .to_string()
}

/// Arguments de `claude` qui le branchent sur le serveur MCP de Yaide : le fichier de
/// `configuration_claude` (REQ-257).
pub fn arguments_claude(fichier: &str) -> Vec<String> {
    vec!["--mcp-config".to_string(), fichier.to_string()]
}

/// Texte de `OPENCODE_CONFIG_CONTENT` qui branche `opencode serve` sur le serveur MCP (REQ-257) :
/// une variable d'environnement n'est lisible que par le compte du processus.
pub fn configuration_opencode(adresse: &str, jeton: &str) -> String {
    serde_json::json!({
        "mcp": { "servers": { "yaide": {
            "type": "remote", "url": adresse, "oauth": false,
            "headers": { "Authorization": format!("Bearer {jeton}") }
        } } }
    })
    .to_string()
}

/// Refuse (401) toute requête de `/mcp` qui n'a pas `Authorization: Bearer <jeton>`.
async fn exiger_jeton(State(jeton): State<Arc<str>>, requete: Request, suite: Next) -> Response {
    let ok = requete
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .is_some_and(|recu| jeton_ok(&jeton, recu));
    if ok {
        suite.run(requete).await
    } else {
        StatusCode::UNAUTHORIZED.into_response()
    }
}

/// Le routeur du serveur MCP sur `/mcp`, pour l'écouteur de port `port`, derrière `jeton` (REQ-189).
pub fn routeur(agent: Arc<Gestionnaire>, port: u16, jeton: &str) -> axum::Router {
    let config = StreamableHttpServerConfig::default().with_allowed_origins([
        format!("http://127.0.0.1:{port}"),
        format!("http://localhost:{port}"),
    ]);
    let service = StreamableHttpService::new(
        move || {
            Ok(Outils {
                agent: agent.clone(),
            })
        },
        Arc::new(LocalSessionManager::default()),
        config,
    );
    axum::Router::new()
        .route_service("/mcp", service)
        .layer(middleware::from_fn_with_state(
            Arc::<str>::from(jeton),
            exiger_jeton,
        ))
}
