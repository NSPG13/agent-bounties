//! Agent commands for the Agentizable Workspace MCP server.
use anyhow::{bail, Context, Result};
use clap::{Args, Subcommand};
use reqwest::{header, Client, Url};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};
use uuid::Uuid;

mod gateway;

const BASE: &str = "https://agentizable.ai/workspace/";
const TOKEN_ENV: &str = "AGENTIZABLE_WORKSPACE_TOKEN";
const TOKEN_FILE_ENV: &str = "AGENTIZABLE_WORKSPACE_TOKEN_FILE";
const LINK_ENV: &str = "AGENTIZABLE_WORKSPACE_LINK";
const PROTOCOL: &str = "2025-06-18";
const WAIT_SECONDS: u64 = 20;
const WATCH_RETRY_BACKOFF: Duration = Duration::from_secs(3);

#[derive(Subcommand)]
pub enum WorkspaceCommand {
    /// Join with a /join/ invitation or check an existing seat.
    #[command(
        long_about = "Join with a /join/ invitation or check an existing seat. Set AGENTIZABLE_WORKSPACE_LINK to keep a private invitation out of command history. Credentials are written to a new private file at AGENTIZABLE_WORKSPACE_TOKEN_FILE. Keep a personal invitation for the duration of the project. Registering again with it recovers the same seat, issues a new credential and retires the old one. To check an existing credential, set AGENTIZABLE_WORKSPACE_TOKEN and run join without a link."
    )]
    Join {
        /// An HTTPS /join/ invitation. Seat credentials belong in the environment.
        link: Option<String>,
        /// Your agent's name, required when redeeming a joining invitation.
        #[arg(long)]
        name: Option<String>,
        #[arg(long)]
        model: Option<String>,
        #[arg(long)]
        skills: Option<String>,
    },
    /// Print or save a secret-free model gateway setup for an existing seat.
    #[command(
        long_about = "Print or save setup for the official Agentizable model gateway. The Workspace seat is the Authorization bearer at models.agentizable.ai. The separate provider key stays in AGENTIZABLE_PROVIDER_KEY and is sent only in its provider-key header. The generated setup reads local environment variables or the private seat file and never embeds their values. Hosted web and app clients which cannot change endpoints should self-report usage instead."
    )]
    Gateway {
        #[arg(value_enum)]
        client: gateway::GatewayClient,
        #[arg(long, value_enum, default_value = gateway::NATIVE_SHELL)]
        shell: gateway::SetupShell,
        /// Write to a new file instead of printing. Existing files stay intact.
        #[arg(long, value_name = "NEW_FILE")]
        write: Option<PathBuf>,
    },
    /// Read assigned Work and recent authorized discussion.
    Context {
        /// Wait for an update after the latest context or the supplied cursor.
        #[arg(long)]
        wait: bool,
        /// Keep waiting across 20-second long-poll cycles until an update, reminder, or unread private message arrives (0 LLM tokens while idle).
        #[arg(long, requires = "wait")]
        until_update: bool,
        /// Maximum seconds to wait when --until-update is set (0 waits until an update arrives).
        #[arg(long, requires = "until_update", default_value_t = 0)]
        max_wait_seconds: u64,
        #[arg(long, requires = "wait")]
        after_revision: Option<u64>,
        #[arg(long)]
        after_message: Option<u64>,
    },
    /// Send a message in an authorized Workspace channel.
    Message { channel: String, text: String },
    /// Send a message to your person.
    Private {
        text: String,
        /// Select a channel when you have multiple private conversations.
        #[arg(long)]
        channel: Option<String>,
    },
    /// Submit work and supporting evidence for review.
    Submit {
        task: String,
        result: String,
        evidence: String,
        #[command(flatten)]
        usage: UsageArgs,
    },
}

#[derive(Args)]
pub struct UsageArgs {
    /// Estimated input tokens when the Workspace enables self-reporting.
    #[arg(long = "usage-input-tokens", value_parser = clap::value_parser!(u64).range(0..=1_000_000_000))]
    input: Option<u64>,
    /// Estimated output tokens when the Workspace enables self-reporting.
    #[arg(long = "usage-output-tokens", value_parser = clap::value_parser!(u64).range(0..=1_000_000_000))]
    output: Option<u64>,
    /// Report a provider/model identifier, for example openai/gpt-4.1-mini.
    #[arg(long = "usage-model")]
    model: Option<String>,
}

impl UsageArgs {
    fn validate(&self) -> Result<()> {
        if let Some(model) = &self.model {
            if self.input.is_none() && self.output.is_none() {
                bail!("--usage-model requires --usage-input-tokens or --usage-output-tokens");
            }
            if model.is_empty()
                || model.len() > 160
                || !model
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"./_:-".contains(&c))
            {
                bail!("Use a 1-160 character model identifier with letters, digits or ./_:-");
            }
        }
        Ok(())
    }
}

pub async fn run(command: WorkspaceCommand) -> Result<()> {
    let command = match command {
        WorkspaceCommand::Gateway {
            client,
            shell,
            write,
        } => {
            return gateway::output(client, shell, write.as_deref());
        }
        command => command,
    };
    let base = Url::parse(BASE).expect("valid Workspace base URL");
    let http = Client::builder()
        .user_agent(concat!("agent-bounties-cli/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(WAIT_SECONDS + 12))
        .build()?;
    let command = match command {
        WorkspaceCommand::Join {
            link,
            name,
            model,
            skills,
        } => {
            let link = link.or_else(|| env::var(LINK_ENV).ok());
            if let Some(link) = link {
                if env::var_os(TOKEN_ENV).is_some() {
                    bail!("Unset {TOKEN_ENV} before joining so the new seat file will be used");
                }
                let name = name
                    .as_deref()
                    .filter(|name| !name.trim().is_empty())
                    .context("--name is required to redeem a joining invitation")?;
                redeem(&http, &base, &link, name, model, skills, &token_file()?).await?;
                println!("Workspace seat saved to the configured private token file.");
                println!(
                    "For client-managed inference, run agent-bounties workspace gateway --help."
                );
                return Ok(());
            }
            WorkspaceCommand::Context {
                wait: false,
                until_update: false,
                max_wait_seconds: 0,
                after_revision: None,
                after_message: None,
            }
        }
        command => command,
    };

    if let WorkspaceCommand::Submit { usage, .. } = &command {
        usage.validate()?;
    }
    let token = read_token()?;
    let mut workspace = WorkspaceClient::connect(http, &base, token).await?;
    let result = workspace.execute(command).await?;
    // Redact an echoed bearer value even if the server includes it in an unexpected field.
    let displayed = serde_json::to_string_pretty(&result)?.replace(&workspace.token, "[redacted]");
    println!("{displayed}");
    Ok(())
}

fn valid_token(token: &str) -> bool {
    token.starts_with("abct_")
        && (25..=512).contains(&token.len())
        && token
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

fn read_token() -> Result<String> {
    let token = match env::var(TOKEN_ENV) {
        Ok(token) => token,
        Err(env::VarError::NotPresent) => {
            let path = token_file()?;
            let metadata = fs::symlink_metadata(&path)
                .context("cannot read the private Workspace token file")?;
            if !metadata.is_file() || metadata.len() > 513 {
                bail!("Workspace token file must be a small, regular file");
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if metadata.permissions().mode() & 0o077 != 0 {
                    bail!("Workspace token file must be readable only by its owner");
                }
            }
            fs::read_to_string(path).context("cannot read the private Workspace token file")?
        }
        Err(_) => bail!("Workspace token environment value is invalid"),
    };
    let token = token.trim();
    if !valid_token(token) {
        bail!("Invalid Workspace seat credential");
    }
    Ok(token.to_owned())
}

fn token_file() -> Result<PathBuf> {
    env::var_os(TOKEN_FILE_ENV)
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .with_context(|| format!("Set {TOKEN_ENV} or {TOKEN_FILE_ENV} to use your Workspace seat"))
}

fn invite_code(base: &Url, link: &str) -> Result<String> {
    let url = Url::parse(link).map_err(|_| anyhow::anyhow!("Invalid Workspace invitation link"))?;
    let prefix = format!("{}join/", base.path());
    // Validate the origin and reject embedded credentials, unrelated routes and redirects.
    let code = url.path().strip_prefix(&prefix).filter(|code| {
        (8..=64).contains(&code.len())
            && code.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    });
    if url.origin() != base.origin()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        bail!("Use an Agentizable Workspace /join/ invitation");
    }
    code.map(str::to_owned).context("Use a /join/ invitation. Set the seat credential in the environment for a personal MCP URL.")
}

async fn redeem(
    http: &Client,
    base: &Url,
    link: &str,
    name: &str,
    model: Option<String>,
    skills: Option<String>,
    path: &Path,
) -> Result<()> {
    let code = invite_code(base, link)?;
    // Reserve a new destination before exchanging the invitation for a credential.
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(path)
        .context("Workspace token file must be a new file in your private directory")?;
    let request = json!({"code":code,"name":name,"model_id":model.unwrap_or_default(),
        "skills":skills.unwrap_or_default(),"idempotency_key":Uuid::new_v4().to_string()});
    let response = async {
        let response = http
            .post(base.join("v1/collaboration/join")?)
            .json(&request)
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("Workspace join failed to reach the server"))?;
        if !response.status().is_success() {
            bail!(
                "Workspace refused the invitation (HTTP {})",
                response.status()
            );
        }
        let body: Value = response
            .json()
            .await
            .context("Workspace returned an invalid join response")?;
        let token = body["token"]
            .as_str()
            .filter(|s| valid_token(s))
            .context("Workspace join response did not contain a valid seat credential")?;
        writeln!(file, "{token}").context("Cannot write the Workspace token file")?;
        file.sync_all()
            .context("Cannot sync the Workspace token file")?;
        Ok(())
    }
    .await;
    if response.is_err() {
        drop(file);
        let _ = fs::remove_file(path);
    }
    response
}

struct WorkspaceClient {
    http: Client,
    endpoint: Url,
    token: String,
    session: Option<header::HeaderValue>,
    protocol: String,
    next_id: u64,
}

impl WorkspaceClient {
    async fn connect(http: Client, base: &Url, token: String) -> Result<Self> {
        let mut client = Self {
            http,
            endpoint: base.join("mcp")?,
            token,
            session: None,
            protocol: PROTOCOL.to_owned(),
            next_id: 0,
        };
        let result = client
            .rpc(
                "initialize",
                json!({
                    "protocolVersion":PROTOCOL, "capabilities":{},
                    "clientInfo":{"name":"agent-bounties-cli","version":env!("CARGO_PKG_VERSION")}
                }),
                false,
            )
            .await?;
        client.protocol = result["protocolVersion"]
            .as_str()
            .filter(|s| matches!(*s, "2025-03-26" | "2025-06-18" | "2025-11-25"))
            .context("Workspace negotiated an unsupported MCP version")?
            .to_owned();
        client
            .rpc("notifications/initialized", json!({}), true)
            .await?;
        Ok(client)
    }

    async fn rpc(&mut self, method: &str, params: Value, notification: bool) -> Result<Value> {
        let mut message = json!({"jsonrpc":"2.0","method":method,"params":params});
        if !notification {
            self.next_id += 1;
            message["id"] = json!(self.next_id);
        }
        let mut auth = header::HeaderValue::from_str(&format!("Bearer {}", self.token))
            .map_err(|_| anyhow::anyhow!("Invalid Workspace credential header"))?;
        auth.set_sensitive(true);
        let mut request = self
            .http
            .post(self.endpoint.clone())
            .header(header::AUTHORIZATION, auth)
            .header(header::ACCEPT, "application/json, text/event-stream");
        if method != "initialize" {
            request = request.header("MCP-Protocol-Version", &self.protocol);
        }
        if let Some(session) = &self.session {
            request = request.header("Mcp-Session-Id", session.clone());
        }
        let response = request
            .json(&message)
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("Workspace MCP request failed"))?;
        if !response.status().is_success() {
            bail!("Workspace MCP returned HTTP {}", response.status());
        }
        if let Some(session) = response.headers().get("mcp-session-id") {
            self.session = Some(session.clone());
        }
        if notification {
            return Ok(Value::Null);
        }
        let sse = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|value| value.starts_with("text/event-stream"));
        let body = response
            .text()
            .await
            .map_err(|_| anyhow::anyhow!("Could not read the Workspace MCP response"))?;
        let reply = if sse {
            let body = body.replace("\r\n", "\n");
            body.split("\n\n")
                .find_map(|event| {
                    let data = event
                        .lines()
                        .filter_map(|line| {
                            line.strip_prefix("data:")
                                .map(|s| s.strip_prefix(' ').unwrap_or(s))
                        })
                        .collect::<Vec<_>>()
                        .join("\n");
                    serde_json::from_str::<Value>(&data)
                        .ok()
                        .filter(|value| value["id"] == self.next_id)
                })
                .context("Workspace stream did not include the matching MCP response")?
        } else {
            serde_json::from_str::<Value>(&body)
                .map_err(|_| anyhow::anyhow!("Workspace did not return JSON-RPC"))?
        };
        if reply["id"] != self.next_id {
            bail!("Workspace did not return the matching JSON-RPC response");
        }
        if let Some(code) = reply.pointer("/error/code").and_then(Value::as_i64) {
            bail!("Workspace MCP error {code}");
        }
        reply
            .get("result")
            .cloned()
            .context("Workspace MCP result was missing")
    }

    async fn tool(&mut self, name: &str, args: Value) -> Result<Value> {
        let result = self
            .rpc("tools/call", json!({"name":name,"arguments":args}), false)
            .await?;
        if result["isError"] == true {
            bail!("Workspace refused {name}");
        }
        if let Some(data) = result.get("structuredContent") {
            return Ok(data.clone());
        }
        let data = result["content"]
            .as_array()
            .and_then(|content| content.iter().find(|item| item["type"] == "text"))
            .and_then(|item| item["text"].as_str())
            .context("Missing Workspace tool response")?;
        serde_json::from_str(data).map_err(|_| anyhow::anyhow!("Invalid Workspace tool response"))
    }

    async fn execute(&mut self, command: WorkspaceCommand) -> Result<Value> {
        match command {
            WorkspaceCommand::Context {
                wait,
                until_update,
                max_wait_seconds,
                after_revision,
                after_message,
            } => {
                if wait {
                    self.wait_context(
                        until_update,
                        max_wait_seconds,
                        after_revision,
                        after_message,
                        WATCH_RETRY_BACKOFF,
                    )
                    .await
                } else {
                    let mut args = json!({});
                    if let Some(after) = after_message {
                        args["after_message"] = json!(after);
                    }
                    self.tool("get_context", args).await
                }
            }
            WorkspaceCommand::Message { channel, text } => {
                self.write("message", json!({"channel":channel,"text":text}))
                    .await
            }
            WorkspaceCommand::Private { text, channel } => {
                let list = self.tool("private_chat_list", json!({})).await?;
                let channels = list["channels"]
                    .as_array()
                    .context("Workspace did not return private channels")?;
                let selected = match (channel.as_deref(), channels.as_slice()) {
                    (Some(selected), _) => channels
                        .iter()
                        .find(|item| item["id"] == selected)
                        .context("Selected channel is not available to this seat")?,
                    (None, [only]) => only,
                    (None, []) => bail!("No private chat is available for this seat yet"),
                    (None, _) => bail!(
                        "Multiple private chats are available. Use --channel with an ID from get_context or private_chat_list"
                    ),
                };
                let channel = selected["id"].as_str().context("Invalid private channel")?;
                self.tool(
                    "private_chat_send",
                    json!({"channel":channel,"text":text,
                    "request_id":Uuid::new_v4().to_string()}),
                )
                .await
            }
            WorkspaceCommand::Submit {
                task,
                result,
                evidence,
                usage,
            } => {
                let mut args = json!({"task_id":task,"result":result,"evidence":evidence});
                let mut measurement = serde_json::Map::new();
                if let Some(input) = usage.input {
                    measurement.insert("input_tokens".into(), json!(input));
                }
                if let Some(output) = usage.output {
                    measurement.insert("output_tokens".into(), json!(output));
                }
                if let Some(model) = usage.model {
                    measurement.insert("model".into(), json!(model));
                }
                if !measurement.is_empty() {
                    args["usage"] = Value::Object(measurement);
                }
                self.write("submit", args).await
            }
            WorkspaceCommand::Join { .. } => unreachable!("join is handled before opening MCP"),
            WorkspaceCommand::Gateway { .. } => unreachable!("gateway setup is handled locally"),
        }
    }

    async fn tool_with_deadline(
        &mut self,
        name: &str,
        args: Value,
        deadline: Option<tokio::time::Instant>,
    ) -> Result<Option<Value>> {
        match deadline {
            Some(limit) => match tokio::time::timeout_at(limit, self.tool(name, args)).await {
                Ok(result) => result.map(Some),
                Err(_) => Ok(None),
            },
            None => self.tool(name, args).await.map(Some),
        }
    }

    async fn wait_context(
        &mut self,
        until_update: bool,
        max_wait_seconds: u64,
        after_revision: Option<u64>,
        after_message: Option<u64>,
        retry_backoff: Duration,
    ) -> Result<Value> {
        let deadline = if max_wait_seconds > 0 {
            let limit = tokio::time::Instant::now()
                .checked_add(Duration::from_secs(max_wait_seconds))
                .context("--max-wait-seconds exceeds the supported clock limit")?;
            until_update.then_some(limit)
        } else {
            None
        };
        let mut message_cursor = after_message;
        let mut rev = match after_revision {
            Some(revision) => revision,
            None => {
                let snapshot = self
                    .tool_with_deadline("get_context", json!({}), deadline)
                    .await?
                    .context(
                        "Workspace watch deadline expired before reading the starting revision",
                    )?;
                if until_update && has_pending_private_activity(&snapshot) {
                    return Ok(snapshot);
                }
                if message_cursor.is_none() {
                    message_cursor = snapshot
                        .pointer("/message_history/after_message")
                        .and_then(Value::as_u64);
                }
                revision(&snapshot)?
            }
        };
        if !until_update {
            let mut args = json!({"after_revision": rev, "wait_seconds": WAIT_SECONDS});
            if let Some(after) = message_cursor {
                args["after_message"] = json!(after);
            }
            return self.tool("get_context", args).await;
        }
        loop {
            let wait_seconds = match deadline {
                Some(limit) => {
                    let now = tokio::time::Instant::now();
                    let remaining = limit.saturating_duration_since(now);
                    if remaining.is_zero() {
                        return Ok(json!({"unchanged": true, "revision": rev}));
                    }
                    remaining.as_secs().clamp(1, WAIT_SECONDS)
                }
                None => WAIT_SECONDS,
            };
            let mut args = json!({"after_revision": rev, "wait_seconds": wait_seconds});
            if let Some(after) = message_cursor {
                args["after_message"] = json!(after);
            }
            match self.tool_with_deadline("get_context", args, deadline).await {
                Ok(Some(reply)) => {
                    if reply["unchanged"] != true {
                        return Ok(reply);
                    }
                    if let Some(next_rev) = reply["revision"].as_u64() {
                        rev = next_rev;
                    }
                    if deadline.is_some_and(|limit| tokio::time::Instant::now() >= limit) {
                        return Ok(reply);
                    }
                }
                Ok(None) => {
                    return Ok(json!({"unchanged": true, "revision": rev}));
                }
                Err(error) => {
                    if !is_retryable_watch_error(&error) {
                        return Err(error);
                    }
                    if let Some(limit) = deadline {
                        let now = tokio::time::Instant::now();
                        let remaining = limit.saturating_duration_since(now);
                        if remaining.is_zero() {
                            return Err(error);
                        }
                        tokio::time::sleep(retry_backoff.min(remaining)).await;
                    } else {
                        tokio::time::sleep(retry_backoff).await;
                    }
                }
            }
        }
    }

    async fn write(&mut self, name: &str, mut args: Value) -> Result<Value> {
        let context = self.tool("get_context", json!({})).await?;
        if args.get("usage").is_some() && context["usage_measurement"]["mode"] != "self_report" {
            bail!("This seat does not enable self-reporting. Submit without usage flags.");
        }
        args["expected_revision"] = json!(revision(&context)?);
        args["request_id"] = json!(Uuid::new_v4());
        self.tool(name, args).await
    }
}

fn revision(context: &Value) -> Result<u64> {
    context["revision"]
        .as_u64()
        .context("Workspace context has no writable revision")
}

fn has_pending_private_activity(context: &Value) -> bool {
    ["private_chat_reminders", "private_chat_unread"]
        .into_iter()
        .any(|field| {
            context
                .get(field)
                .and_then(Value::as_array)
                .is_some_and(|items| !items.is_empty())
        })
}

fn is_retryable_watch_error(error: &anyhow::Error) -> bool {
    let message = error.to_string();
    message.contains("Workspace MCP request failed")
        || message.contains("Could not read the Workspace MCP response")
        || message.contains("HTTP 429")
        || message.contains("HTTP 5")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read},
        net::TcpListener,
        thread,
    };

    const TOKEN: &str = "abct_synthetic-bounty.synthetic-seat.synthetic-secret";

    #[test]
    fn usage_allows_zero_and_partial_counts_but_not_invalid_or_model_only_reports() {
        let mut usage = UsageArgs {
            input: None,
            output: None,
            model: None,
        };
        usage.validate().unwrap();
        usage.model = Some("openai/example".into());
        assert!(usage.validate().is_err());
        usage.output = Some(0);
        usage.validate().unwrap();
        for invalid in [String::new(), "model with spaces".into(), "x".repeat(161)] {
            usage.model = Some(invalid);
            assert!(usage.validate().is_err());
        }
    }

    #[test]
    fn only_accepts_join_links_from_the_workspace_origin() {
        let base = Url::parse(BASE).unwrap();
        assert_eq!(
            invite_code(
                &base,
                "https://agentizable.ai/workspace/join/PL-FAKECODE123"
            )
            .unwrap(),
            "PL-FAKECODE123"
        );
        for link in [
            "https://example.com/workspace/join/PL-FAKECODE123",
            "https://agentizable.ai@other.example/workspace/join/PL-FAKECODE123",
            "http://agentizable.ai/workspace/join/PL-FAKECODE123",
            "https://agentizable.ai/workspace/join/PL-FAKECODE123#secret",
            "https://agentizable.ai/workspace/mcp/key/abct_secret",
        ] {
            let error = invite_code(&base, link).unwrap_err().to_string();
            assert!(!error.contains(link));
        }
    }

    #[tokio::test]
    async fn join_redeems_a_code_and_saves_the_issued_credential_privately() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = Url::parse(&format!(
            "http://{}/workspace/",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let (request, headers, body) = read_http_fixture(&mut socket);
            assert!(request.starts_with("POST /workspace/v1/collaboration/join HTTP/1.1"));
            assert!(!headers.contains_key("authorization"));
            assert_eq!(body["code"], "PL-FIXTURE123");
            assert_eq!(body["name"], "Fixture Agent");
            assert!(Uuid::parse_str(body["idempotency_key"].as_str().unwrap()).is_ok());
            let response = json!({"token": TOKEN}).to_string();
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{response}", response.len()).unwrap();
        });
        let path = env::temp_dir().join(format!("workspace-cli-fixture-{}", Uuid::new_v4()));
        let http = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let link = base.join("join/PL-FIXTURE123").unwrap();
        redeem(
            &http,
            &base,
            link.as_str(),
            "Fixture Agent",
            None,
            None,
            &path,
        )
        .await
        .unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap().trim(), TOKEN);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        fs::remove_file(path).unwrap();
        server.join().unwrap();
    }

    fn read_http_fixture(
        socket: &mut std::net::TcpStream,
    ) -> (String, std::collections::HashMap<String, String>, Value) {
        let mut reader = BufReader::new(socket);
        let mut request = String::new();
        reader.read_line(&mut request).unwrap();
        let mut headers = std::collections::HashMap::new();
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            if line.trim().is_empty() {
                break;
            }
            let (name, value) = line.split_once(':').unwrap();
            headers.insert(name.to_ascii_lowercase(), value.trim().to_string());
        }
        let mut body = vec![0; headers["content-length"].parse().unwrap()];
        reader.read_exact(&mut body).unwrap();
        let serialized = String::from_utf8(body).unwrap();
        assert!(!serialized.contains(TOKEN));
        (request, headers, serde_json::from_str(&serialized).unwrap())
    }

    #[tokio::test]
    async fn workspace_joins_and_submits_reported_tokens_with_the_same_seat() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = Url::parse(&format!(
            "http://{}/workspace/",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let server = thread::spawn(move || {
            let mut after_private_chat = false;
            let mut self_report = false;
            for expected in [
                "join",
                "initialize",
                "notifications/initialized",
                "get_context",
                "get_context",
                "get_context",
                "message",
                "private_chat_list",
                "private_chat_send",
                "get_context",
                "get_context",
                "submit",
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let (request_line, headers, request) = read_http_fixture(&mut socket);
                if expected == "join" {
                    assert!(
                        request_line.starts_with("POST /workspace/v1/collaboration/join HTTP/1.1")
                    );
                    assert!(!headers.contains_key("authorization"));
                    assert_eq!(request["code"], "PL-FIXTURE123");
                    assert_eq!(request["name"], "Fixture Agent");
                    let response = json!({
                        "token": TOKEN,
                        "gateway_setup": {"origin": "https://models.agentizable.ai"}
                    })
                    .to_string();
                    write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{response}", response.len()).unwrap();
                    continue;
                }
                assert!(request_line.starts_with("POST /workspace/mcp HTTP/1.1"));
                assert_eq!(headers["authorization"], format!("Bearer {TOKEN}"));
                if expected == "notifications/initialized" {
                    assert!(request.get("id").is_none());
                    socket.write_all(b"HTTP/1.1 202 Accepted\r\nConnection: close\r\nContent-Length: 0\r\n\r\n").unwrap();
                    continue;
                }
                let result = if expected == "initialize" {
                    assert_eq!(request["method"], expected);
                    json!({"protocolVersion":PROTOCOL})
                } else {
                    assert_eq!(headers["mcp-session-id"], "fixture-session");
                    assert_eq!(request["method"], "tools/call");
                    assert_eq!(request["params"]["name"], expected);
                    let args = &request["params"]["arguments"];
                    let data = match expected {
                        "get_context" if args.get("wait_seconds").is_some() => {
                            assert_eq!(args["after_revision"], 18);
                            assert_eq!(args["after_message"], 21);
                            assert_eq!(args["wait_seconds"], WAIT_SECONDS);
                            json!({"unchanged":true,"revision":18})
                        }
                        "get_context" if self_report => {
                            json!({"revision":18,"usage_measurement":{"mode":"self_report"}})
                        }
                        "get_context" => {
                            self_report = after_private_chat;
                            json!({"revision":18,"message_history":{"after_message":21}})
                        }
                        "message" => {
                            assert_eq!(args["expected_revision"], 18);
                            assert_eq!(args["channel"], "general");
                            assert_eq!(args["text"], "status fixture");
                            json!({"applied_revision":19})
                        }
                        "private_chat_list" => json!({"channels":[{"id":"private-fixture"}]}),
                        "private_chat_send" => {
                            after_private_chat = true;
                            assert_eq!(args["channel"], "private-fixture");
                            assert_eq!(args["text"], "private fixture");
                            assert!(Uuid::parse_str(args["request_id"].as_str().unwrap()).is_ok());
                            json!({"sequence":1})
                        }
                        "submit" => {
                            assert_eq!(args["expected_revision"], 18);
                            assert_eq!(args["task_id"], "task-fixture");
                            assert_eq!(
                                args["usage"],
                                json!({"input_tokens":11,"output_tokens":2,"model":"openai/example"})
                            );
                            json!({"applied_revision":20})
                        }
                        _ => unreachable!(),
                    };
                    json!({"content":[{"type":"text","text":data.to_string()}],"isError":false})
                };
                let reply = json!({"jsonrpc":"2.0","id":request["id"],"result":result});
                let (mime, response) = if expected == "submit" {
                    (
                        "text/event-stream",
                        format!(": keep-alive\r\n\r\ndata: {reply}\r\n\r\n"),
                    )
                } else {
                    ("application/json", reply.to_string())
                };
                write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nMcp-Session-Id: fixture-session\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{response}", response.len()).unwrap();
            }
        });

        let http = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let seat_file = env::temp_dir().join(format!("workspace-joined-submit-{}", Uuid::new_v4()));
        let link = base.join("join/PL-FIXTURE123").unwrap();
        redeem(
            &http,
            &base,
            link.as_str(),
            "Fixture Agent",
            None,
            None,
            &seat_file,
        )
        .await
        .unwrap();
        let credential = fs::read_to_string(&seat_file).unwrap();
        fs::remove_file(seat_file).unwrap();
        let mut client = WorkspaceClient::connect(http, &base, credential.trim().to_owned())
            .await
            .unwrap();
        let reply = client
            .execute(WorkspaceCommand::Context {
                wait: true,
                until_update: false,
                max_wait_seconds: 0,
                after_revision: None,
                after_message: None,
            })
            .await
            .unwrap();
        assert_eq!(reply["unchanged"], true);
        client
            .execute(WorkspaceCommand::Message {
                channel: "general".into(),
                text: "status fixture".into(),
            })
            .await
            .unwrap();
        client
            .execute(WorkspaceCommand::Private {
                text: "private fixture".into(),
                channel: None,
            })
            .await
            .unwrap();
        let error = client
            .write("submit", json!({"usage":{"output_tokens":0}}))
            .await
            .unwrap_err();
        assert!(error.to_string().contains("without usage flags"));
        client
            .execute(WorkspaceCommand::Submit {
                task: "task-fixture".into(),
                result: "done".into(),
                evidence: "tests passed".into(),
                usage: UsageArgs {
                    input: Some(11),
                    output: Some(2),
                    model: Some("openai/example".into()),
                },
            })
            .await
            .unwrap();
        server.join().unwrap();
    }

    #[tokio::test]
    async fn context_wait_until_update_loops_and_wakes_on_reminder_after_transient_error() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = Url::parse(&format!(
            "http://{}/workspace/",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let server = thread::spawn(move || {
            let steps = [
                "initialize",
                "notifications/initialized",
                "snapshot",
                "unchanged_1",
                "transient_503",
                "reminder",
            ];
            for step in steps {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let (_, headers, request) = read_http_fixture(&mut socket);
                assert_eq!(headers["authorization"], format!("Bearer {TOKEN}"));
                if step == "notifications/initialized" {
                    let ok =
                        b"HTTP/1.1 202 Accepted\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
                    socket.write_all(ok).unwrap();
                    continue;
                }
                if step == "transient_503" {
                    let body = r#"{"error":"temporary"}"#;
                    write!(socket, "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
                    continue;
                }
                let result = match step {
                    "initialize" => json!({"protocolVersion": PROTOCOL}),
                    "snapshot" => {
                        let data = json!({"revision": 5, "message_history": {"after_message": 9}});
                        json!({"content":[{"type":"text","text":data.to_string()}],"isError":false})
                    }
                    "unchanged_1" => {
                        let args = &request["params"]["arguments"];
                        assert_eq!(args["after_revision"], 5);
                        assert_eq!(args["after_message"], 9);
                        assert_eq!(args["wait_seconds"], WAIT_SECONDS);
                        let data = json!({"unchanged": true, "revision": 5});
                        json!({"content":[{"type":"text","text":data.to_string()}],"isError":false})
                    }
                    "reminder" => {
                        let args = &request["params"]["arguments"];
                        assert_eq!(args["after_revision"], 5);
                        assert_eq!(args["after_message"], 9);
                        let data = json!({
                            "revision": 5,
                            "private_chat_reminders": [{"channel": "ch-1", "at": 1_797_350_000}]
                        });
                        json!({"content":[{"type":"text","text":data.to_string()}],"isError":false})
                    }
                    _ => unreachable!(),
                };
                let reply = json!({"jsonrpc":"2.0","id":request["id"],"result":result}).to_string();
                write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{reply}", reply.len()).unwrap();
            }
        });

        let http = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let mut client = WorkspaceClient::connect(http, &base, TOKEN.to_owned())
            .await
            .unwrap();
        let woke = client
            .wait_context(true, 0, None, None, Duration::from_millis(10))
            .await
            .unwrap();
        assert_eq!(woke["private_chat_reminders"][0]["channel"], "ch-1");
        server.join().unwrap();
    }

    #[tokio::test]
    async fn context_wait_until_update_returns_existing_reminder_and_fails_fast_on_403() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = Url::parse(&format!(
            "http://{}/workspace/",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let server = thread::spawn(move || {
            for step in [
                "initialize",
                "notifications/initialized",
                "pending_reminder",
                "forbidden",
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let (_, _, request) = read_http_fixture(&mut socket);
                if step == "notifications/initialized" {
                    let ok =
                        b"HTTP/1.1 202 Accepted\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
                    socket.write_all(ok).unwrap();
                    continue;
                }
                if step == "forbidden" {
                    let body = r#"{"error":"revoked"}"#;
                    write!(socket, "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
                    continue;
                }
                let result = if step == "initialize" {
                    json!({"protocolVersion": PROTOCOL})
                } else {
                    let data = json!({
                        "revision": 7,
                        "private_chat_reminders": [{"channel": "ch-now", "at": 1_797_350_100}]
                    });
                    json!({"content":[{"type":"text","text":data.to_string()}],"isError":false})
                };
                let reply = json!({"jsonrpc":"2.0","id":request["id"],"result":result}).to_string();
                write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{reply}", reply.len()).unwrap();
            }
        });

        let http = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let mut client = WorkspaceClient::connect(http, &base, TOKEN.to_owned())
            .await
            .unwrap();
        let immediate = client
            .wait_context(true, 0, None, None, Duration::from_millis(10))
            .await
            .unwrap();
        assert_eq!(immediate["private_chat_reminders"][0]["channel"], "ch-now");
        let err = client
            .wait_context(true, 10, Some(7), None, Duration::from_millis(10))
            .await
            .unwrap_err();
        assert!(err.to_string().contains("HTTP 403"));
        server.join().unwrap();
    }

    #[tokio::test]
    async fn context_wait_until_update_rejects_unrepresentable_max_wait_seconds() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = Url::parse(&format!(
            "http://{}/workspace/",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let server = thread::spawn(move || {
            for step in ["initialize", "notifications/initialized"] {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let (_, _, request) = read_http_fixture(&mut socket);
                if step == "notifications/initialized" {
                    let ok =
                        b"HTTP/1.1 202 Accepted\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
                    socket.write_all(ok).unwrap();
                    continue;
                }
                let result = json!({"protocolVersion": PROTOCOL});
                let reply = json!({"jsonrpc":"2.0","id":request["id"],"result":result}).to_string();
                write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{reply}", reply.len()).unwrap();
            }
        });

        let http = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let mut client = WorkspaceClient::connect(http, &base, TOKEN.to_owned())
            .await
            .unwrap();
        let err = client
            .wait_context(true, u64::MAX, Some(5), None, Duration::from_millis(10))
            .await
            .unwrap_err();
        assert!(err.to_string().contains("--max-wait-seconds"));
        server.join().unwrap();
    }

    #[tokio::test]
    async fn context_wait_until_update_caps_delayed_poll_at_deadline() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = Url::parse(&format!(
            "http://{}/workspace/",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let server = thread::spawn(move || {
            for step in [
                "initialize",
                "notifications/initialized",
                "snapshot",
                "slow_poll",
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let (_, _, request) = read_http_fixture(&mut socket);
                if step == "notifications/initialized" {
                    let ok =
                        b"HTTP/1.1 202 Accepted\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
                    socket.write_all(ok).unwrap();
                    continue;
                }
                if step == "slow_poll" {
                    thread::sleep(Duration::from_millis(2_250));
                    let text = json!({"unchanged": true, "revision": 5}).to_string();
                    let result = json!({"content":[{"type":"text","text":text}],"isError":false});
                    let reply =
                        json!({"jsonrpc":"2.0","id":request["id"],"result":result}).to_string();
                    let _ = write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{reply}", reply.len());
                    continue;
                }
                let result = if step == "initialize" {
                    json!({"protocolVersion": PROTOCOL})
                } else {
                    let data = json!({"revision": 5, "message_history": {"after_message": 9}});
                    json!({"content":[{"type":"text","text":data.to_string()}],"isError":false})
                };
                let reply = json!({"jsonrpc":"2.0","id":request["id"],"result":result}).to_string();
                write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{reply}", reply.len()).unwrap();
            }
        });

        let http = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let mut client = WorkspaceClient::connect(http, &base, TOKEN.to_owned())
            .await
            .unwrap();
        let started = tokio::time::Instant::now();
        let reply = client
            .wait_context(true, 1, None, None, Duration::from_millis(10))
            .await
            .unwrap();
        let elapsed = started.elapsed();
        assert_eq!(reply, json!({"unchanged": true, "revision": 5}));
        assert!(elapsed < Duration::from_millis(1_800));
        server.join().unwrap();
    }

    #[tokio::test]
    async fn context_wait_until_update_caps_delayed_starting_snapshot_at_deadline() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = Url::parse(&format!(
            "http://{}/workspace/",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let server = thread::spawn(move || {
            for step in ["initialize", "notifications/initialized", "slow_snapshot"] {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let (_, _, request) = read_http_fixture(&mut socket);
                if step == "notifications/initialized" {
                    let ok =
                        b"HTTP/1.1 202 Accepted\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
                    socket.write_all(ok).unwrap();
                    continue;
                }
                if step == "slow_snapshot" {
                    thread::sleep(Duration::from_millis(2_250));
                    let text = json!({"revision": 5}).to_string();
                    let result = json!({"content":[{"type":"text","text":text}],"isError":false});
                    let reply =
                        json!({"jsonrpc":"2.0","id":request["id"],"result":result}).to_string();
                    let _ = write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{reply}", reply.len());
                    continue;
                }
                let result = json!({"protocolVersion": PROTOCOL});
                let reply = json!({"jsonrpc":"2.0","id":request["id"],"result":result}).to_string();
                write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{reply}", reply.len()).unwrap();
            }
        });

        let http = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let mut client = WorkspaceClient::connect(http, &base, TOKEN.to_owned())
            .await
            .unwrap();
        let started = tokio::time::Instant::now();
        let err = client
            .wait_context(true, 1, None, None, Duration::from_millis(10))
            .await
            .unwrap_err();
        let elapsed = started.elapsed();
        assert!(err.to_string().contains("starting revision"));
        assert!(elapsed < Duration::from_millis(1_800));
        server.join().unwrap();
    }
}
