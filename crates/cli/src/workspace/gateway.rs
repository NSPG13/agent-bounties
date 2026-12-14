use anyhow::{Context, Result};
use clap::ValueEnum;
use std::{fs::OpenOptions, io::Write, path::Path};

pub(super) const NATIVE_SHELL: &str = if cfg!(windows) { "powershell" } else { "sh" };

#[derive(Clone, Copy, ValueEnum)]
pub enum GatewayClient {
    Codex,
    ClaudeCode,
    GeminiCli,
    GeminiSdk,
}

#[derive(Clone, Copy, ValueEnum)]
pub enum SetupShell {
    Sh,
    Powershell,
}

const SH_SETUP: &str = r#"# Source in a dedicated shell without tracing. Use the matching provider key.
if [ -z "${AGENTIZABLE_WORKSPACE_TOKEN:-}" ] && [ -n "${AGENTIZABLE_WORKSPACE_TOKEN_FILE:-}" ]; then
  AGENTIZABLE_WORKSPACE_TOKEN=$(cat "$AGENTIZABLE_WORKSPACE_TOKEN_FILE") || return 1
fi
if [ -z "${AGENTIZABLE_WORKSPACE_TOKEN:-}" ] || [ -z "${AGENTIZABLE_PROVIDER_KEY:-}" ]; then
  printf '%s\n' 'Join Workspace and supply your separate AGENTIZABLE_PROVIDER_KEY locally.' >&2
  return 1
fi
export AGENTIZABLE_WORKSPACE_TOKEN AGENTIZABLE_PROVIDER_KEY
"#;

const POWERSHELL_SETUP: &str = r#"# Dot-source in a dedicated PowerShell session without tracing.
if (-not $env:AGENTIZABLE_WORKSPACE_TOKEN -and $env:AGENTIZABLE_WORKSPACE_TOKEN_FILE) {
    $env:AGENTIZABLE_WORKSPACE_TOKEN = [System.IO.File]::ReadAllText($env:AGENTIZABLE_WORKSPACE_TOKEN_FILE).Trim()
}
if (-not $env:AGENTIZABLE_WORKSPACE_TOKEN -or -not $env:AGENTIZABLE_PROVIDER_KEY) {
    throw 'Join Workspace and supply your separate AGENTIZABLE_PROVIDER_KEY locally.'
}
"#;

const CODEX_SETTINGS: &[&str] = &[
    r#"model_provider="agentizable""#,
    r#"model_providers.agentizable.name="Agentizable""#,
    r#"model_providers.agentizable.base_url="https://models.agentizable.ai/v1""#,
    r#"model_providers.agentizable.wire_api="responses""#,
    r#"model_providers.agentizable.supports_websockets=false"#,
    r#"model_providers.agentizable.env_key="AGENTIZABLE_WORKSPACE_TOKEN""#,
    r#"model_providers.agentizable.http_headers={"X-Agentizable-Provider"="openai"}"#,
    r#"model_providers.agentizable.env_http_headers={"X-Agentizable-Provider-Key"="AGENTIZABLE_PROVIDER_KEY","X-Agentizable-Task"="AGENTIZABLE_TASK_ID"}"#,
];

const CLAUDE_SH: &str = r#"# Launch Claude Code from this shell after sourcing the setup.
export ANTHROPIC_BASE_URL=https://models.agentizable.ai
export ANTHROPIC_AUTH_TOKEN="$AGENTIZABLE_WORKSPACE_TOKEN"
unset ANTHROPIC_API_KEY
export ANTHROPIC_CUSTOM_HEADERS="X-Agentizable-Provider-Key: $AGENTIZABLE_PROVIDER_KEY"
if [ -n "${AGENTIZABLE_TASK_ID:-}" ]; then
  ANTHROPIC_CUSTOM_HEADERS="$ANTHROPIC_CUSTOM_HEADERS
X-Agentizable-Task: $AGENTIZABLE_TASK_ID"
fi
"#;

const CLAUDE_POWERSHELL: &str = r#"# Launch Claude Code from this shell after dot-sourcing the setup.
$env:ANTHROPIC_BASE_URL = 'https://models.agentizable.ai'
$env:ANTHROPIC_AUTH_TOKEN = $env:AGENTIZABLE_WORKSPACE_TOKEN
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
$env:ANTHROPIC_CUSTOM_HEADERS = "X-Agentizable-Provider-Key: $env:AGENTIZABLE_PROVIDER_KEY"
if ($env:AGENTIZABLE_TASK_ID) {
    $env:ANTHROPIC_CUSTOM_HEADERS += [string][char]10 + "X-Agentizable-Task: $env:AGENTIZABLE_TASK_ID"
}
"#;

const GEMINI_CLI_SETTINGS: &str = r#"# Select "Use Gemini API key" in Gemini CLI, or merge into .gemini/settings.json:
# {"security":{"auth":{"selectedType":"gemini-api-key"}}}
"#;

const GEMINI_CLI_SH: &str = r#"export GOOGLE_GEMINI_BASE_URL=https://models.agentizable.ai
export GOOGLE_GENAI_API_VERSION=v1beta
export GEMINI_API_KEY="$AGENTIZABLE_PROVIDER_KEY"
export GEMINI_API_KEY_AUTH_MECHANISM=x-goog-api-key
export GEMINI_CLI_CUSTOM_HEADERS="Authorization: Bearer $AGENTIZABLE_WORKSPACE_TOKEN"
if [ -n "${AGENTIZABLE_TASK_ID:-}" ]; then
  GEMINI_CLI_CUSTOM_HEADERS="$GEMINI_CLI_CUSTOM_HEADERS,X-Agentizable-Task: $AGENTIZABLE_TASK_ID"
fi
"#;

const GEMINI_CLI_POWERSHELL: &str = r#"$env:GOOGLE_GEMINI_BASE_URL = 'https://models.agentizable.ai'
$env:GOOGLE_GENAI_API_VERSION = 'v1beta'
$env:GEMINI_API_KEY = $env:AGENTIZABLE_PROVIDER_KEY
$env:GEMINI_API_KEY_AUTH_MECHANISM = 'x-goog-api-key'
$env:GEMINI_CLI_CUSTOM_HEADERS = "Authorization: Bearer $env:AGENTIZABLE_WORKSPACE_TOKEN"
if ($env:AGENTIZABLE_TASK_ID) {
    $env:GEMINI_CLI_CUSTOM_HEADERS += ",X-Agentizable-Task: $env:AGENTIZABLE_TASK_ID"
}
"#;

const GEMINI_EXAMPLE: &str = r#"# Gemini SDK (@google/genai) configuration after loading this environment:
# const ai = new GoogleGenAI({
#   apiKey: process.env.AGENTIZABLE_PROVIDER_KEY,
#   httpOptions: {
#     baseUrl: 'https://models.agentizable.ai',
#     apiVersion: 'v1beta',
#     headers: {
#       Authorization: 'Bearer ' + process.env.AGENTIZABLE_WORKSPACE_TOKEN,
#       ...(process.env.AGENTIZABLE_TASK_ID ? {'X-Agentizable-Task': process.env.AGENTIZABLE_TASK_ID} : {}),
#     },
#   },
# });
"#;

fn recipe(client: GatewayClient, shell: SetupShell) -> String {
    let mut script = match shell {
        SetupShell::Sh => SH_SETUP.to_owned(),
        SetupShell::Powershell => POWERSHELL_SETUP.to_owned(),
    };
    match (client, shell) {
        (GatewayClient::Codex, SetupShell::Sh) => {
            script.push_str("# Launch the configured agent with agentizable_codex.\nagentizable_codex() {\n  codex");
            for setting in CODEX_SETTINGS {
                script.push_str(&format!(" \\\n    -c '{setting}'"));
            }
            script.push_str(" \\\n    \"$@\"\n}\n");
        }
        (GatewayClient::Codex, SetupShell::Powershell) => {
            script.push_str("# Launch the configured agent with Invoke-AgentizableCodex.\nfunction Invoke-AgentizableCodex {\n    $providerConfig = @(");
            for setting in CODEX_SETTINGS {
                script.push_str(&format!("\n        '-c'\n        '{setting}'"));
            }
            script.push_str("\n    )\n    codex @providerConfig @args\n}\n");
        }
        (GatewayClient::ClaudeCode, SetupShell::Sh) => script.push_str(CLAUDE_SH),
        (GatewayClient::ClaudeCode, SetupShell::Powershell) => script.push_str(CLAUDE_POWERSHELL),
        (GatewayClient::GeminiCli, shell) => {
            script.push_str(GEMINI_CLI_SETTINGS);
            script.push_str(match shell {
                SetupShell::Sh => GEMINI_CLI_SH,
                SetupShell::Powershell => GEMINI_CLI_POWERSHELL,
            });
        }
        (GatewayClient::GeminiSdk, _) => script.push_str(GEMINI_EXAMPLE),
    }
    script
}

pub(super) fn output(client: GatewayClient, shell: SetupShell, path: Option<&Path>) -> Result<()> {
    let setup = recipe(client, shell);
    if let Some(path) = path {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .context("Gateway setup destination must be a new file")?;
        file.write_all(setup.as_bytes())
            .context("Cannot write gateway setup")?;
    } else {
        std::io::stdout().lock().write_all(setup.as_bytes())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_setups_separate_the_seat_and_key_and_use_only_the_official_gateway() {
        for shell in [SetupShell::Sh, SetupShell::Powershell] {
            for client in [
                GatewayClient::Codex,
                GatewayClient::ClaudeCode,
                GatewayClient::GeminiCli,
                GatewayClient::GeminiSdk,
            ] {
                let script = recipe(client, shell);
                assert!(script.contains("AGENTIZABLE_WORKSPACE_TOKEN_FILE"));
                assert!(script.contains("AGENTIZABLE_PROVIDER_KEY"));
                assert!(script.contains("https://models.agentizable.ai"));
                assert!(!script.contains("abct_"));
                assert!(!script.contains("sk-"));
            }
            assert!(recipe(GatewayClient::Codex, shell).contains(r#"wire_api="responses""#));
            assert!(recipe(GatewayClient::ClaudeCode, shell).contains("ANTHROPIC_AUTH_TOKEN"));
            let gemini_cli = recipe(GatewayClient::GeminiCli, shell);
            assert!(gemini_cli.contains("gemini-api-key"));
            assert!(gemini_cli.contains("GEMINI_API_KEY_AUTH_MECHANISM"));
            assert!(gemini_cli.contains("GEMINI_CLI_CUSTOM_HEADERS"));
            assert!(gemini_cli.contains("X-Agentizable-Task"));
            assert!(recipe(GatewayClient::GeminiSdk, shell).contains("apiVersion: 'v1beta'"));
        }
    }

    #[test]
    fn output_refuses_to_replace_existing_files() {
        let path =
            std::env::temp_dir().join(format!("agentizable-gateway-{}", uuid::Uuid::new_v4()));
        std::fs::write(&path, "original").unwrap();
        assert!(output(GatewayClient::Codex, SetupShell::Sh, Some(&path)).is_err());
        let content = std::fs::read_to_string(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(content, "original");
    }
}
