use anyhow::{bail, Context, Result};
use clap::Subcommand;
use reqwest::header::HeaderValue;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs::File,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};
use uuid::Uuid;

const MCP_URL: &str = "https://mcp.agentizable.ai/mcp";

#[derive(Subcommand)]
pub(crate) enum PostCommand {
    /// Save an editable creator-review brief and print the owner's review link.
    Draft {
        /// JSON brief with the agreed title, objective, acceptance criteria, budget and deadline.
        #[arg(long)]
        spec: PathBuf,
        /// The operation UUID issued by the owner. Reuse it when retrying.
        #[arg(long)]
        operation_id: Uuid,
        /// Private JSON file obtained from the owner. Pass a file path, never the grant itself.
        #[arg(long)]
        grant_file: PathBuf,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Spec {
    title: String,
    objective: String,
    description: Option<String>,
    acceptance_criteria: Vec<String>,
    total_budget_usdc: String,
    delivery_deadline: String,
    timezone: Option<String>,
}

#[derive(Deserialize)]
struct Grant {
    operation_id: Uuid,
    draft_grant: String,
}

pub(crate) async fn run(command: PostCommand) -> Result<()> {
    let PostCommand::Draft {
        spec,
        operation_id,
        grant_file,
    } = command;
    let spec: Spec = serde_json::from_slice(&read_file(&spec, false, 64 * 1024)?)
        .context("Invalid draft specification JSON")?;
    let grant: Grant = serde_json::from_slice(&read_file(&grant_file, true, 4096)?)
        .map_err(|_| anyhow::anyhow!("Invalid draft grant file"))?;
    if grant.operation_id != operation_id {
        bail!("The grant file belongs to a different posting operation");
    }
    let receipt = save(MCP_URL, spec, grant).await?;
    println!("{}", serde_json::to_string_pretty(&receipt)?);
    Ok(())
}

fn read_file(path: &Path, private: bool, limit: u64) -> Result<Vec<u8>> {
    let before =
        std::fs::symlink_metadata(path).context("Could not open the requested input file")?;
    if !before.is_file() {
        bail!("Input must be a regular file");
    }
    let file = File::open(path).context("Could not open the requested input file")?;
    let metadata = file
        .metadata()
        .context("Could not check the requested input file")?;
    if !metadata.is_file() {
        bail!("Input must be a regular file");
    }
    #[cfg(unix)]
    if private {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            bail!("The draft grant file must be private to your user (chmod 600)");
        }
    }
    #[cfg(not(unix))]
    let _ = private;
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        bail!("The requested input file is too large");
    }
    Ok(bytes)
}

async fn save(endpoint: &str, spec: Spec, grant: Grant) -> Result<Value> {
    let mut secret = HeaderValue::from_str(&grant.draft_grant)
        .map_err(|_| anyhow::anyhow!("Invalid draft grant file"))?;
    secret.set_sensitive(true);
    let operation = grant.operation_id;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20))
        .build()?;
    let response = client
        .post(endpoint)
        .header("Accept", "application/json, text/event-stream")
        .header("MCP-Protocol-Version", "2025-06-18")
        .header("X-Agentizable-Draft-Grant", secret)
        .json(
            &json!({"jsonrpc":"2.0", "id":1, "method":"tools/call", "params":{
                "name":"prepare_bounty_post", "arguments":{
                    "save_draft":true,
                    "review_mode":"creator",
                    "posting_operation_id":operation,
                    "title":spec.title,
                    "objective":spec.objective,
                    "description":spec.description,
                    "acceptance_criteria":spec.acceptance_criteria,
                    "total_budget_usdc":spec.total_budget_usdc,
                    "delivery_deadline":spec.delivery_deadline,
                    "timezone":spec.timezone,
                }
            }}),
        )
        .send()
        .await
        .context("Could not save the draft. Retry with the same operation UUID")?;
    if !response.status().is_success() {
        bail!(
            "Draft save returned HTTP {}. Retry only with the same operation UUID",
            response.status()
        );
    }
    let rpc: Value = response
        .json()
        .await
        .context("The draft service returned an invalid receipt")?;
    let result = &rpc["result"];
    let receipt = &result["structuredContent"];
    if result["isError"] == true
        || receipt["draft_saved"] != true
        || receipt["posting_operation_id"] != json!(operation)
    {
        let code = rpc["error"]["message"]
            .as_str()
            .or_else(|| result["content"][0]["text"].as_str())
            .and_then(|message| {
                message
                    .strip_prefix('[')?
                    .split_once(']')
                    .map(|(code, _)| code)
            });
        match code {
            Some("draft_grant_required" | "draft_grant_invalid") => bail!(
                "The owner grant is missing, expired, revoked, or scoped to another operation"
            ),
            Some("revision_conflict") => {
                bail!("The owner already saved different terms or closed this draft")
            }
            Some(
                "invalid_draft" | "invalid_request" | "deadline_in_past" | "deadline_too_far"
                | "min_total_budget",
            ) => bail!("The draft terms were rejected ({})", code.unwrap()),
            _ => bail!(
                "No saved draft receipt was confirmed. Retry only with the same operation UUID"
            ),
        }
    }
    let revision = receipt["revision"]
        .as_u64()
        .filter(|revision| *revision > 0)
        .context("The save receipt did not include a positive revision")?;
    let expected_url = format!("https://agentizable.ai/post.html?operation_id={operation}");
    if receipt["post_url"] != expected_url
        || receipt["bounty_created"] != false
        || receipt["wallet_signature_requested"] != false
    {
        bail!("The draft service returned an unexpected owner handoff");
    }
    Ok(
        json!({"draft_saved": true, "posting_operation_id": operation, "revision": revision,
              "post_url": expected_url, "bounty_created": false, "wallet_signature_requested": false}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[tokio::test]
    async fn agent_posting_draft_sends_the_grant_only_in_the_transport_header() {
        let operation = Uuid::new_v4();
        let token = format!("abdg_{}", "2".repeat(64));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/mcp", listener.local_addr().unwrap());
        let expected_token = token.clone();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut wire = Vec::new();
            let mut chunk = [0; 4096];
            loop {
                let count = socket.read(&mut chunk).await.unwrap();
                assert!(count > 0 && wire.len() < 16_384);
                wire.extend_from_slice(&chunk[..count]);
                let Some(split) = wire.windows(4).position(|bytes| bytes == b"\r\n\r\n") else {
                    continue;
                };
                let header = std::str::from_utf8(&wire[..split]).unwrap();
                let length: usize = header
                    .lines()
                    .find_map(|line| line.strip_prefix("content-length: "))
                    .unwrap()
                    .parse()
                    .unwrap();
                if wire.len() < split + 4 + length {
                    continue;
                }
                assert!(header.starts_with("POST /mcp HTTP/1.1\r\n"));
                assert!(header
                    .lines()
                    .any(|line| line == format!("x-agentizable-draft-grant: {expected_token}")));
                let request: Value = serde_json::from_slice(&wire[split + 4..][..length]).unwrap();
                assert!(!request.to_string().contains(&expected_token));
                assert_eq!(request["params"]["name"], "prepare_bounty_post");
                assert_eq!(
                    request["params"]["arguments"]["posting_operation_id"],
                    json!(operation)
                );
                let response = json!({"jsonrpc":"2.0","id":1,"result":{"structuredContent":{
                    "draft_saved":true, "revision":1, "posting_operation_id":operation,
                    "post_url":format!("https://agentizable.ai/post.html?operation_id={operation}"),
                    "bounty_created":false, "wallet_signature_requested":false,
                }}})
                .to_string();
                let wire = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}",response.len());
                socket.write_all(wire.as_bytes()).await.unwrap();
                break;
            }
        });
        let spec = Spec {
            title: "Private draft".into(),
            objective: "Write a guide".into(),
            description: None,
            acceptance_criteria: vec!["Explain the setup".into()],
            total_budget_usdc: "3.05".into(),
            delivery_deadline: "2027-01-02T12:00:00-06:00".into(),
            timezone: None,
        };
        let receipt = save(
            &endpoint,
            spec,
            Grant {
                operation_id: operation,
                draft_grant: token.clone(),
            },
        )
        .await
        .unwrap();
        assert_eq!(receipt["revision"], 1);
        assert!(!receipt.to_string().contains(&token));
        server.await.unwrap();
    }
}
