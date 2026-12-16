//! Privacy-safe review notices. The durable outbox owns recipient authority,
//! payload freezing, leases, and a retry lifetime shorter than Resend's 24 hours.

use chrono::{DateTime, Utc};
use reqwest::{header, redirect::Policy, Client, Response, StatusCode, Url};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{fmt, time::Duration};

const RESEND_ENDPOINT: &str = "https://api.resend.com/emails";
const REVIEW_ORIGIN: &str = "https://agentizable.ai";
const WORKSPACE_SUBJECT: &str = "Your Workspace delivery is ready";
const SUBJECT: &str = "A solution is ready for your review";
const CLAIM_SUBJECT: &str = "Work has started on your bounty";
const REMINDER_SUBJECT: &str = "Your review deadline is approaching";
const OVERDUE_SUBJECT: &str = "A review deadline was missed";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const RESPONSE_LIMIT: usize = 16 * 1024;
const PAYLOAD_LIMIT: usize = 16 * 1024;
/// Workspace delivery may freeze a Resend attachment (≤5 MiB base64) plus bilingual copy.
/// The signed Workspace notice is hex-encoded on the wire, so API body limits must be ≥ 2× this.
pub const WORKSPACE_PAYLOAD_LIMIT: usize = 6 * 1024 * 1024 + 512 * 1024;
/// Maximum base64-encoded attachment content accepted for Workspace delivery.
pub const WORKSPACE_ATTACHMENT_BASE64_LIMIT: usize = 5 * 1024 * 1024;
const WORKSPACE_TITLE_LIMIT: usize = 200;
const WORKSPACE_VERDICT_LIMIT: usize = 2_000;
const WORKSPACE_TASK_TITLE_LIMIT: usize = 200;
const WORKSPACE_EVIDENCE_LIMIT: usize = 500;
const WORKSPACE_MAX_TASKS: usize = 20;
const WORKSPACE_FILENAME_LIMIT: usize = 180;
const WORKSPACE_CONTENT_TYPE_LIMIT: usize = 100;

#[derive(Clone)]
pub struct ReviewEmailConfig {
    authorization: header::HeaderValue,
    sender: String,
}

impl fmt::Debug for ReviewEmailConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ReviewEmailConfig")
            .field("authorization", &"[redacted]")
            .field("sender", &"[configured]")
            .finish()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewEmailConfigError {
    InvalidEnabledFlag,
    MissingApiKey,
    InvalidApiKey,
    MissingSender,
    InvalidSender,
    HttpClientUnavailable,
}

impl fmt::Display for ReviewEmailConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidEnabledFlag => "VERIFIER_EMAIL_ENABLED must be true or false",
            Self::MissingApiKey => "enabled verifier email requires RESEND_API_KEY",
            Self::InvalidApiKey => "RESEND_API_KEY has an invalid format",
            Self::MissingSender => {
                "enabled verifier email requires VERIFIER_EMAIL_FROM or AUTH_EMAIL_FROM"
            }
            Self::InvalidSender => "verifier email sender has an invalid format",
            Self::HttpClientUnavailable => "verifier email HTTP client could not be initialized",
        })
    }
}

impl std::error::Error for ReviewEmailConfigError {}

impl ReviewEmailConfig {
    /// Disabled unless explicitly enabled. Configuration errors contain no values.
    pub fn from_env() -> Result<Option<Self>, ReviewEmailConfigError> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }

    pub fn from_lookup(
        lookup: impl Fn(&str) -> Option<String>,
    ) -> Result<Option<Self>, ReviewEmailConfigError> {
        let enabled = lookup("VERIFIER_EMAIL_ENABLED").unwrap_or_default();
        match enabled.trim().to_ascii_lowercase().as_str() {
            "" | "false" => return Ok(None),
            "true" => {}
            _ => return Err(ReviewEmailConfigError::InvalidEnabledFlag),
        }
        Self::from_credentials_lookup(lookup).map(Some)
    }

    /// Enabled only when `WORKSPACE_DELIVERY_EMAIL=1`, reusing the shared Resend
    /// credentials and sender independently of `VERIFIER_EMAIL_ENABLED`.
    pub fn from_workspace_delivery_env() -> Result<Option<Self>, ReviewEmailConfigError> {
        Self::from_workspace_delivery_lookup(|key| std::env::var(key).ok())
    }

    pub fn from_workspace_delivery_lookup(
        lookup: impl Fn(&str) -> Option<String>,
    ) -> Result<Option<Self>, ReviewEmailConfigError> {
        if lookup("WORKSPACE_DELIVERY_EMAIL").as_deref() != Some("1") {
            return Ok(None);
        }
        Self::from_credentials_lookup(lookup).map(Some)
    }

    fn from_credentials_lookup(
        lookup: impl Fn(&str) -> Option<String>,
    ) -> Result<Self, ReviewEmailConfigError> {
        let key = lookup("RESEND_API_KEY")
            .filter(|value| !value.trim().is_empty())
            .ok_or(ReviewEmailConfigError::MissingApiKey)?;
        let key = key.trim();
        if key.len() > 1024 || !key.bytes().all(|byte| byte.is_ascii_graphic()) {
            return Err(ReviewEmailConfigError::InvalidApiKey);
        }
        let mut authorization = header::HeaderValue::from_str(&format!("Bearer {key}"))
            .map_err(|_| ReviewEmailConfigError::InvalidApiKey)?;
        authorization.set_sensitive(true);
        let sender = lookup("VERIFIER_EMAIL_FROM")
            .filter(|value| !value.trim().is_empty())
            .or_else(|| lookup("AUTH_EMAIL_FROM"))
            .filter(|value| !value.trim().is_empty())
            .ok_or(ReviewEmailConfigError::MissingSender)?;
        let sender = sender.trim().to_owned();
        if !valid_sender(&sender) {
            return Err(ReviewEmailConfigError::InvalidSender);
        }
        Ok(Self {
            authorization,
            sender,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewEmailInputError {
    InvalidRecipient,
    InvalidContract,
}

impl fmt::Display for ReviewEmailInputError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidRecipient => "verifier email recipient has an invalid format",
            Self::InvalidContract => "verifier review contract has an invalid format",
        })
    }
}

impl std::error::Error for ReviewEmailInputError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewEmailFailureCode {
    InvalidStoredPayload,
    InvalidIdempotencyKey,
    Timeout,
    Transport,
    ProviderRateLimited,
    ProviderUnavailable,
    ProviderConcurrentRequest,
    ProviderIdempotencyConflict,
    ProviderRejected,
    ProviderRedirect,
    InvalidProviderResponse,
}

impl ReviewEmailFailureCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidStoredPayload => "invalid_stored_payload",
            Self::InvalidIdempotencyKey => "invalid_idempotency_key",
            Self::Timeout => "provider_timeout",
            Self::Transport => "provider_transport",
            Self::ProviderRateLimited => "provider_rate_limited",
            Self::ProviderUnavailable => "provider_unavailable",
            Self::ProviderConcurrentRequest => "provider_concurrent_request",
            Self::ProviderIdempotencyConflict => "provider_idempotency_conflict",
            Self::ProviderRejected => "provider_rejected",
            Self::ProviderRedirect => "provider_redirect_rejected",
            Self::InvalidProviderResponse => "invalid_provider_response",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReviewEmailOutcome {
    /// Resend accepted the request. This is not evidence of mailbox delivery.
    Accepted {
        provider_id: String,
    },
    Retryable {
        code: ReviewEmailFailureCode,
        retry_after_seconds: Option<u64>,
    },
    PermanentFailure {
        code: ReviewEmailFailureCode,
    },
}

pub struct ReviewEmailSender {
    config: ReviewEmailConfig,
    client: Client,
    endpoint: Url,
    timeout: Duration,
}

impl fmt::Debug for ReviewEmailSender {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ReviewEmailSender { provider: Resend, credentials: [redacted] }")
    }
}

impl ReviewEmailSender {
    pub fn new(config: ReviewEmailConfig) -> Result<Self, ReviewEmailConfigError> {
        Self::build(config, RESEND_ENDPOINT, REQUEST_TIMEOUT)
    }

    fn build(
        config: ReviewEmailConfig,
        endpoint: &str,
        timeout: Duration,
    ) -> Result<Self, ReviewEmailConfigError> {
        let endpoint =
            Url::parse(endpoint).map_err(|_| ReviewEmailConfigError::HttpClientUnavailable)?;
        let client = Client::builder()
            .redirect(Policy::none())
            .no_proxy()
            .connect_timeout(Duration::from_secs(3).min(timeout))
            .timeout(timeout)
            .build()
            .map_err(|_| ReviewEmailConfigError::HttpClientUnavailable)?;
        Ok(Self {
            config,
            client,
            endpoint,
            timeout,
        })
    }

    /// The caller must use a verified, opted-in contact and a canonically verified
    /// contract. Syntax validation here does not establish either authority.
    /// Persist this complete payload before sending, then reuse it unchanged.
    pub fn prepare_payload(
        &self,
        recipient_email: &str,
        bounty_contract: &str,
        review_deadline: Option<DateTime<Utc>>,
    ) -> Result<Value, ReviewEmailInputError> {
        self.prepare_notice(recipient_email, bounty_contract, review_deadline, false)
    }

    pub fn prepare_notice(
        &self,
        recipient_email: &str,
        bounty_contract: &str,
        review_deadline: Option<DateTime<Utc>>,
        claim: bool,
    ) -> Result<Value, ReviewEmailInputError> {
        self.prepare_notice_inner(
            recipient_email,
            bounty_contract,
            review_deadline,
            claim,
            None,
        )
    }
    pub fn prepare_creator_open_notice(
        &self,
        recipient_email: &str,
        bounty_contract: &str,
        entry: i64,
        review_deadline: Option<DateTime<Utc>>,
    ) -> Result<Value, ReviewEmailInputError> {
        if entry <= 0 || review_deadline.is_none() {
            return Err(ReviewEmailInputError::InvalidContract);
        }
        self.prepare_notice_inner(
            recipient_email,
            bounty_contract,
            review_deadline,
            false,
            Some(entry),
        )
    }
    pub fn prepare_reminder(
        &self,
        recipient: &str,
        contract: &str,
        entry: Option<i64>,
        deadline: DateTime<Utc>,
        stage: &str,
    ) -> Result<Value, ReviewEmailInputError> {
        let note = match stage {
            "remaining_24h" => "Your review is due within 24 hours.",
            "remaining_6h" => "Your review is due within 6 hours.",
            "remaining_1h" => "Your review is due within 1 hour.",
            "overdue" => "The review deadline has passed. Check the current status and available recovery steps. This notice does not extend the deadline, accept work, or authorize payment.",
            _ => return Err(ReviewEmailInputError::InvalidContract),
        };
        let mut payload = if let Some(entry) = entry {
            self.prepare_creator_open_notice(recipient, contract, entry, Some(deadline))?
        } else {
            self.prepare_payload(recipient, contract, Some(deadline))?
        };
        payload["subject"] = json!(if stage == "overdue" {
            OVERDUE_SUBJECT
        } else {
            REMINDER_SUBJECT
        });
        let link = if let Some(entry) = entry {
            format!(
                "{REVIEW_ORIGIN}/creator-open.html?network=base-mainnet&bounty={}&entry={entry}",
                contract.to_ascii_lowercase()
            )
        } else {
            format!("{REVIEW_ORIGIN}/participate.html?bountyContract={}&network=base-mainnet&role=verifier", contract.to_ascii_lowercase())
        };
        let date = deadline.format("%Y-%m-%d %H:%M:%S UTC");
        let reason = "Your linked wallet is responsible for reviewing this submission. Open the site for its latest state.";
        payload["text"] = json!(format!("{note}\n\nReview deadline: {date}.\n\nCurrent status: {link}\n\n{reason}\nEmail settings: {REVIEW_ORIGIN}/#account"));
        payload["html"] = json!(format!("<p>{note}</p><p>Review deadline: {date}.</p><p><a href=\"{}\">View current status</a></p><p>{reason}</p><p><a href=\"{REVIEW_ORIGIN}/#account\">Email settings</a></p>", escape_html(&link)));
        Ok(payload)
    }

    fn prepare_notice_inner(
        &self,
        recipient_email: &str,
        bounty_contract: &str,
        review_deadline: Option<DateTime<Utc>>,
        claim: bool,
        entry: Option<i64>,
    ) -> Result<Value, ReviewEmailInputError> {
        if !valid_mailbox(recipient_email) {
            return Err(ReviewEmailInputError::InvalidRecipient);
        }
        if bounty_contract.len() != 42
            || !bounty_contract.starts_with("0x")
            || !bounty_contract[2..]
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit())
            || bounty_contract[2..].bytes().all(|byte| byte == b'0')
        {
            return Err(ReviewEmailInputError::InvalidContract);
        }
        let link = if let Some(entry) = entry {
            format!(
                "{REVIEW_ORIGIN}/creator-open.html?network=base-mainnet&bounty={}&entry={entry}",
                bounty_contract.to_ascii_lowercase()
            )
        } else {
            format!(
            "{REVIEW_ORIGIN}/participate.html?bountyContract={}&network=base-mainnet&role=verifier",
            bounty_contract.to_ascii_lowercase()
        )
        };
        let subject = if claim { CLAIM_SUBJECT } else { SUBJECT };
        let action = if claim {
            "View the active claim"
        } else {
            "Review the solution"
        };
        let deadline_label = if claim { "Claim expires" } else { "Review by" };
        let deadline = match review_deadline {
            Some(deadline) => format!(
                "{deadline_label} {}.",
                deadline.format("%Y-%m-%d %H:%M:%S UTC")
            ),
            None => "No review deadline.".to_owned(),
        };
        let instruction = if claim {
            "A solver has a confirmed claim. A claim is not a submitted solution or a payment. We will notify you when a solution is ready for review."
        } else {
            "Check the latest work before you decide. The deadline stays the same."
        };
        let reason = if claim || entry.is_some() {
            "Your linked wallet created this bounty."
        } else {
            "Your linked wallet was picked to review this bounty."
        };
        let settings = format!("{REVIEW_ORIGIN}/#account");
        Ok(json!({
            "from": self.config.sender,
            "to": [recipient_email],
            "subject": subject,
            "text": format!("{subject}.\n\n{action}: {link}\n\n{deadline}\n\n{instruction}\n\n{reason}\nEmail settings: {settings}"),
            "html": format!(
                "<p>{}.</p><p><a href=\"{}\">{}</a></p><p>{}</p><p>{}</p><p>{}</p><p><a href=\"{}\">Email settings</a></p>",
                escape_html(subject), escape_html(&link), escape_html(action), escape_html(&deadline), escape_html(instruction), escape_html(reason), escape_html(&settings)
            ),
        }))
    }

    pub fn workspace_delivery_idempotency_key(project: &str, revision: u64) -> String {
        format!("workspace-delivery:{project}:{revision}")
    }

    /// Build a frozen Workspace delivery payload. Enrichment text is escaped; the
    /// interactive HTML deliverable is attached, never inlined into the body.
    pub fn prepare_workspace_delivery_payload(
        &self,
        recipient: &str,
        project: &str,
        revision: u64,
    ) -> Result<Value, ReviewEmailInputError> {
        self.prepare_workspace_delivery_payload_with(
            recipient,
            project,
            revision,
            &WorkspaceDeliveryEnrichment::default(),
        )
    }

    pub fn prepare_workspace_delivery_payload_with(
        &self,
        recipient: &str,
        project: &str,
        revision: u64,
        enrichment: &WorkspaceDeliveryEnrichment,
    ) -> Result<Value, ReviewEmailInputError> {
        if !valid_mailbox(recipient) {
            return Err(ReviewEmailInputError::InvalidRecipient);
        }
        let Ok(id) = uuid::Uuid::parse_str(project) else {
            return Err(ReviewEmailInputError::InvalidContract);
        };
        if revision == 0 || id.to_string() != project {
            return Err(ReviewEmailInputError::InvalidContract);
        }
        let prepared = prepare_enrichment(enrichment)?;
        let link = format!("{REVIEW_ORIGIN}/workspace/?project={project}&tab=delivery");
        let (text, html) = render_workspace_delivery(&prepared, &link);
        let mut payload = json!({
            "from": self.config.sender,
            "to": [recipient],
            "subject": WORKSPACE_SUBJECT,
            "text": text,
            "html": html,
        });
        if let Some(attachment) = prepared.attachment {
            payload["attachments"] = json!([{
                "filename": attachment.filename,
                "content": attachment.content,
                "content_type": attachment.content_type,
            }]);
        }
        let Ok(body) = serde_json::to_vec(&payload) else {
            return Err(ReviewEmailInputError::InvalidContract);
        };
        if body.len() > WORKSPACE_PAYLOAD_LIMIT {
            return Err(ReviewEmailInputError::InvalidContract);
        }
        Ok(payload)
    }

    /// Perform exactly one bounded request. Only pass a payload returned by
    /// prepare_payload and frozen by the durable outbox. In particular, never
    /// regenerate a retry with today's sender configuration or a new key.
    pub async fn send(&self, idempotency_key: &str, frozen_payload: &Value) -> ReviewEmailOutcome {
        if idempotency_key.is_empty()
            || idempotency_key.len() > 256
            || !idempotency_key.bytes().all(|byte| {
                byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'/' | b':')
            })
        {
            return permanent(ReviewEmailFailureCode::InvalidIdempotencyKey);
        }
        let Ok(payload) = serde_json::from_value::<ProviderPayload>(frozen_payload.clone()) else {
            return permanent(ReviewEmailFailureCode::InvalidStoredPayload);
        };
        let Ok(body) = serde_json::to_vec(frozen_payload) else {
            return permanent(ReviewEmailFailureCode::InvalidStoredPayload);
        };
        let workspace = payload.subject == WORKSPACE_SUBJECT;
        let payload_limit = if workspace {
            WORKSPACE_PAYLOAD_LIMIT
        } else {
            PAYLOAD_LIMIT
        };
        if body.len() > payload_limit
            || !valid_sender(&payload.from)
            || !valid_mailbox(&payload.to[0])
            || !matches!(
                payload.subject.as_str(),
                SUBJECT | CLAIM_SUBJECT | REMINDER_SUBJECT | OVERDUE_SUBJECT | WORKSPACE_SUBJECT
            )
            || payload.text.is_empty()
            || payload.html.is_empty()
            || !valid_provider_attachments(workspace, payload.attachments.as_deref())
        {
            return permanent(ReviewEmailFailureCode::InvalidStoredPayload);
        }
        match tokio::time::timeout(self.timeout, self.send_once(idempotency_key, body)).await {
            Ok(outcome) => outcome,
            Err(_) => retryable(ReviewEmailFailureCode::Timeout, None),
        }
    }

    async fn send_once(&self, idempotency_key: &str, body: Vec<u8>) -> ReviewEmailOutcome {
        let response = self
            .client
            .post(self.endpoint.clone())
            .header(header::AUTHORIZATION, self.config.authorization.clone())
            .header(header::CONTENT_TYPE, "application/json")
            .header("Idempotency-Key", idempotency_key)
            .body(body)
            .send()
            .await;
        let response = match response {
            Ok(response) => response,
            Err(error) => {
                // reqwest errors can include request URLs; never retain or log them.
                return retryable(
                    if error.is_timeout() {
                        ReviewEmailFailureCode::Timeout
                    } else {
                        ReviewEmailFailureCode::Transport
                    },
                    None,
                );
            }
        };
        let status = response.status();
        let retry_after = response
            .headers()
            .get(header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u64>().ok())
            .map(|seconds| seconds.clamp(1, 3600));
        if status == StatusCode::TOO_MANY_REQUESTS {
            return retryable(ReviewEmailFailureCode::ProviderRateLimited, retry_after);
        }
        if status.is_server_error() {
            return retryable(ReviewEmailFailureCode::ProviderUnavailable, retry_after);
        }
        if status.is_redirection() {
            return permanent(ReviewEmailFailureCode::ProviderRedirect);
        }
        if status == StatusCode::CONFLICT {
            // Inspect only the bounded classification; never expose provider
            // messages, which may echo recipient addresses or request content.
            let body = match bounded_response(response).await {
                Ok(body) => body,
                Err(code) => return retryable(code, retry_after),
            };
            let name = serde_json::from_slice::<ProviderError>(&body)
                .ok()
                .map(|error| error.name);
            if name.as_deref() == Some("invalid_idempotent_request") {
                return permanent(ReviewEmailFailureCode::ProviderIdempotencyConflict);
            }
            return retryable(
                ReviewEmailFailureCode::ProviderConcurrentRequest,
                retry_after,
            );
        }
        if !status.is_success() {
            return permanent(ReviewEmailFailureCode::ProviderRejected);
        }
        let body = match bounded_response(response).await {
            Ok(body) => body,
            Err(code) => return retryable(code, None),
        };
        let provider_id = serde_json::from_slice::<ProviderAccepted>(&body)
            .ok()
            .and_then(|accepted| uuid::Uuid::parse_str(&accepted.id).ok());
        match provider_id {
            Some(id) if !id.is_nil() => ReviewEmailOutcome::Accepted {
                provider_id: id.to_string(),
            },
            // The provider might have accepted the email before a truncated or
            // malformed response. Only the same frozen request/key may retry.
            _ => retryable(ReviewEmailFailureCode::InvalidProviderResponse, None),
        }
    }

    #[cfg(any(test, feature = "rehearsal-support"))]
    pub fn for_test(
        config: ReviewEmailConfig,
        endpoint: &str,
        timeout: Duration,
    ) -> Result<Self, ReviewEmailConfigError> {
        let url = Url::parse(endpoint).expect("test endpoint is a URL");
        assert_eq!(url.scheme(), "http");
        assert!(matches!(url.host_str(), Some("127.0.0.1" | "[::1]")));
        Self::build(config, endpoint, timeout)
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct WorkspaceDeliveryEnrichment {
    pub title: Option<String>,
    pub verdict_summary: Option<String>,
    pub verified_tasks: Vec<WorkspaceVerifiedTask>,
    pub attachment: Option<WorkspaceDeliveryAttachment>,
    /// Workspace omitted an oversize deliverable; render the download fallback note.
    pub attachment_omitted: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorkspaceVerifiedTask {
    pub title: String,
    pub evidence_summary: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorkspaceDeliveryAttachment {
    pub filename: String,
    pub content_type: String,
    pub content: String,
}

#[derive(Clone, Debug, Default)]
struct PreparedWorkspaceDelivery {
    title: Option<String>,
    verdict_summary: Option<String>,
    verified_tasks: Vec<(String, Option<String>)>,
    attachment: Option<WorkspaceDeliveryAttachment>,
    attachment_omitted: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProviderPayload {
    from: String,
    to: [String; 1],
    subject: String,
    text: String,
    html: String,
    /// Present only on Workspace delivery payloads. Verifier notices omit this key.
    #[serde(default)]
    attachments: Option<Vec<ProviderAttachment>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProviderAttachment {
    filename: String,
    content: String,
    #[serde(default)]
    content_type: Option<String>,
}

#[derive(Deserialize)]
struct ProviderAccepted {
    id: String,
}

#[derive(Deserialize)]
struct ProviderError {
    name: String,
}

async fn bounded_response(mut response: Response) -> Result<Vec<u8>, ReviewEmailFailureCode> {
    if response
        .content_length()
        .is_some_and(|length| length > RESPONSE_LIMIT as u64)
    {
        return Err(ReviewEmailFailureCode::InvalidProviderResponse);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        if error.is_timeout() {
            ReviewEmailFailureCode::Timeout
        } else {
            ReviewEmailFailureCode::Transport
        }
    })? {
        if bytes.len().saturating_add(chunk.len()) > RESPONSE_LIMIT {
            return Err(ReviewEmailFailureCode::InvalidProviderResponse);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn retryable(code: ReviewEmailFailureCode, retry_after_seconds: Option<u64>) -> ReviewEmailOutcome {
    ReviewEmailOutcome::Retryable {
        code,
        retry_after_seconds,
    }
}

fn permanent(code: ReviewEmailFailureCode) -> ReviewEmailOutcome {
    ReviewEmailOutcome::PermanentFailure { code }
}

fn valid_sender(sender: &str) -> bool {
    if sender.len() > 320 || sender.chars().any(char::is_control) {
        return false;
    }
    match sender.split_once('<') {
        Some((name, address)) => {
            !name.trim().is_empty()
                && !name.contains(['>', ',', ';'])
                && address.strip_suffix('>').is_some_and(valid_mailbox)
        }
        None => valid_mailbox(sender),
    }
}

fn valid_mailbox(address: &str) -> bool {
    if address.len() > 254 || !address.is_ascii() {
        return false;
    }
    let Some((local, domain)) = address.split_once('@') else {
        return false;
    };
    !local.is_empty()
        && local.len() <= 64
        && !local.starts_with('.')
        && !local.ends_with('.')
        && !local.contains("..")
        && local
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b".!#$%&'*+-/=?^_`{|}~".contains(&byte))
        && domain.contains('.')
        && domain.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
}

fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

/// Escape HTML, then turn newlines into `<br>` so multiline verdicts stay readable.
fn escape_html_multiline(value: &str) -> String {
    escape_html(value)
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\n', "<br>")
}

fn forbidden_control(ch: char) -> bool {
    ch.is_control() && !matches!(ch, '\n' | '\r' | '\t')
}

fn clamp_text(value: &str, limit: usize) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.chars().any(forbidden_control) {
        return None;
    }
    let mut out = String::new();
    for ch in trimmed.chars().take(limit) {
        out.push(ch);
    }
    (!out.is_empty()).then_some(out)
}

fn safe_attachment_filename(name: &str) -> Option<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > WORKSPACE_FILENAME_LIMIT {
        return None;
    }
    if trimmed.contains(['/', '\\', '\0', ':', '*', '?', '"', '<', '>', '|'])
        || trimmed == "."
        || trimmed == ".."
        || trimmed.chars().any(char::is_control)
    {
        return None;
    }
    Some(trimmed.to_owned())
}

fn valid_content_type(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= WORKSPACE_CONTENT_TYPE_LIMIT
        && value.is_ascii()
        && value.bytes().all(|b| {
            b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'.' | b'+' | b';' | b'=' | b' ')
        })
}

fn valid_base64_content(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= WORKSPACE_ATTACHMENT_BASE64_LIMIT
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
}

fn valid_provider_attachments(workspace: bool, attachments: Option<&[ProviderAttachment]>) -> bool {
    match attachments {
        None => true,
        Some([]) => false,
        Some(_) if !workspace => false,
        Some(items) if items.len() != 1 => false,
        Some([attachment]) => {
            safe_attachment_filename(&attachment.filename).is_some()
                && valid_base64_content(&attachment.content)
                && attachment
                    .content_type
                    .as_deref()
                    .is_none_or(valid_content_type)
        }
        Some(_) => false,
    }
}

fn prepare_enrichment(
    enrichment: &WorkspaceDeliveryEnrichment,
) -> Result<PreparedWorkspaceDelivery, ReviewEmailInputError> {
    let mut prepared = PreparedWorkspaceDelivery {
        title: enrichment
            .title
            .as_deref()
            .and_then(|value| clamp_text(value, WORKSPACE_TITLE_LIMIT)),
        verdict_summary: enrichment
            .verdict_summary
            .as_deref()
            .and_then(|value| clamp_text(value, WORKSPACE_VERDICT_LIMIT)),
        verified_tasks: Vec::new(),
        attachment: None,
        attachment_omitted: enrichment.attachment_omitted,
    };
    for task in enrichment.verified_tasks.iter().take(WORKSPACE_MAX_TASKS) {
        let Some(title) = clamp_text(&task.title, WORKSPACE_TASK_TITLE_LIMIT) else {
            continue;
        };
        let evidence = task
            .evidence_summary
            .as_deref()
            .and_then(|value| clamp_text(value, WORKSPACE_EVIDENCE_LIMIT));
        prepared.verified_tasks.push((title, evidence));
    }
    if let Some(attachment) = enrichment.attachment.as_ref() {
        let Some(filename) = safe_attachment_filename(&attachment.filename) else {
            return Err(ReviewEmailInputError::InvalidContract);
        };
        if !valid_content_type(&attachment.content_type) {
            return Err(ReviewEmailInputError::InvalidContract);
        }
        if attachment.content.len() > WORKSPACE_ATTACHMENT_BASE64_LIMIT {
            // Oversize: omit attachment and keep the authenticated Workspace link.
            prepared.attachment_omitted = true;
        } else if !valid_base64_content(&attachment.content) {
            return Err(ReviewEmailInputError::InvalidContract);
        } else if !prepared.attachment_omitted {
            prepared.attachment = Some(WorkspaceDeliveryAttachment {
                filename,
                content_type: attachment.content_type.clone(),
                content: attachment.content.clone(),
            });
        }
    }
    Ok(prepared)
}

fn render_workspace_delivery(prepared: &PreparedWorkspaceDelivery, link: &str) -> (String, String) {
    let mut text = String::from(
        "Tu entrega está lista. Inicia sesión para revisarla.\nYour delivery is ready. Sign in to review it.\n",
    );
    let mut html = String::from("<p>Tu entrega está lista. Your delivery is ready.</p>");
    if let Some(title) = prepared.title.as_deref() {
        text.push_str(&format!("Bounty / Bounty: {title}\n"));
        html.push_str(&format!(
            "<p><strong>Bounty:</strong> {}</p>",
            escape_html_multiline(title)
        ));
    }
    if let Some(summary) = prepared.verdict_summary.as_deref() {
        text.push_str(&format!("Verdict / Veredicto:\n{summary}\n"));
        html.push_str(&format!(
            "<p><strong>Verdict / Veredicto:</strong> {}</p>",
            escape_html_multiline(summary)
        ));
    }
    if !prepared.verified_tasks.is_empty() {
        text.push_str("Verified tasks / Tareas verificadas:\n");
        html.push_str("<p><strong>Verified tasks / Tareas verificadas:</strong></p><ul>");
        for (title, evidence) in &prepared.verified_tasks {
            match evidence {
                Some(summary) => {
                    text.push_str(&format!("- {title}: {summary}\n"));
                    html.push_str(&format!(
                        "<li>{}: {}</li>",
                        escape_html_multiline(title),
                        escape_html_multiline(summary)
                    ));
                }
                None => {
                    text.push_str(&format!("- {title}\n"));
                    html.push_str(&format!("<li>{}</li>", escape_html_multiline(title)));
                }
            }
        }
        html.push_str("</ul>");
    }
    if prepared.attachment_omitted {
        text.push_str(
            "Attachment omitted (too large). Open Workspace to download the deliverable.\nEl archivo adjunto se omitió (demasiado grande). Ábrelo en Workspace.\n",
        );
        html.push_str(
            "<p>Attachment omitted (too large). Open Workspace to download the deliverable.<br>El archivo adjunto se omitió (demasiado grande). Ábrelo en Workspace.</p>",
        );
    } else if prepared.attachment.is_some() {
        text.push_str("Final deliverable attached / Entrega final adjunta.\n");
        html.push_str("<p>Final deliverable attached / Entrega final adjunta.</p>");
    }
    text.push_str(link);
    html.push_str(&format!(
        r#"<p><a href="{}">Abrir Workspace / Open Workspace</a></p>"#,
        escape_html(link)
    ));
    (text, html)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
        task::JoinHandle,
    };

    const CONTRACT: &str = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
    const RECIPIENT: &str = "verified-person+review@example.test";
    const KEY: &str = "re_fixture_secret_never_log";
    const IDEMPOTENCY_KEY: &str = "verifier-review/1076dbe3-306e-4243-bdf1-4aee17394c7e";
    const ACCEPTED: &str = r#"{"id":"49a3999c-0ce1-4ea6-ab68-afcd6dc2e794"}"#;

    fn config_with_sender(sender: &str) -> ReviewEmailConfig {
        ReviewEmailConfig::from_lookup(|key| match key {
            "VERIFIER_EMAIL_ENABLED" => Some("true".to_owned()),
            "RESEND_API_KEY" => Some(KEY.to_owned()),
            "VERIFIER_EMAIL_FROM" => Some(sender.to_owned()),
            _ => None,
        })
        .unwrap()
        .unwrap()
    }

    fn config() -> ReviewEmailConfig {
        config_with_sender("Agentizable <review@example.test>")
    }

    fn response(status: u16, headers: &str, body: &str) -> String {
        format!("HTTP/1.1 {status} Fixture\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n{body}", body.len())
    }

    async fn mock(responses: Vec<(String, Duration)>) -> (String, JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/emails", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            let mut requests = Vec::new();
            for (response, delay) in responses {
                let (mut stream, _) =
                    tokio::time::timeout(Duration::from_secs(3), listener.accept())
                        .await
                        .unwrap()
                        .unwrap();
                let mut request = Vec::new();
                let mut buf = [0u8; 2048];
                loop {
                    let read = tokio::time::timeout(Duration::from_secs(3), stream.read(&mut buf))
                        .await
                        .unwrap()
                        .unwrap();
                    assert!(read > 0, "request ended before complete payload");
                    request.extend_from_slice(&buf[..read]);
                    assert!(request.len() < 32 * 1024, "fixture request exceeded bound");
                    if let Some(end) = request.windows(4).position(|window| window == b"\r\n\r\n") {
                        let headers = String::from_utf8_lossy(&request[..end]).to_ascii_lowercase();
                        let length: usize = headers
                            .lines()
                            .find_map(|line| {
                                line.strip_prefix("content-length:")
                                    .map(|value| value.trim().parse().unwrap())
                            })
                            .unwrap();
                        if request.len() >= end + 4 + length {
                            break;
                        }
                    }
                }
                requests.push(String::from_utf8(request).unwrap());
                tokio::time::sleep(delay).await;
                let _ = stream.write_all(response.as_bytes()).await;
            }
            requests
        });
        (endpoint, task)
    }

    fn sender(endpoint: &str) -> ReviewEmailSender {
        ReviewEmailSender::for_test(config(), endpoint, Duration::from_secs(1)).unwrap()
    }

    fn payload(sender: &ReviewEmailSender) -> Value {
        sender.prepare_payload(RECIPIENT, CONTRACT, None).unwrap()
    }

    fn assert_redacted(value: &impl fmt::Debug) {
        let rendered = format!("{value:?}");
        for secret in [
            KEY,
            RECIPIENT,
            "private-title",
            "private-artifact",
            "review@example.test",
        ] {
            assert!(
                !rendered.contains(secret),
                "debug output disclosed fixture content"
            );
        }
    }

    #[test]
    fn reminders_distinguish_actionable_deadlines_from_missed_deadline_recovery() {
        let sender = ReviewEmailSender::new(config()).unwrap();
        let deadline = DateTime::from_timestamp(1_800_000_000, 0).unwrap();
        for entry in [None, Some(3)] {
            for stage in ["remaining_24h", "remaining_6h", "remaining_1h", "overdue"] {
                let value = sender
                    .prepare_reminder(RECIPIENT, CONTRACT, entry, deadline, stage)
                    .unwrap();
                assert_eq!(value["to"], json!([RECIPIENT]));
                let text = value["text"].as_str().unwrap();
                assert!(text.contains("Review deadline:"));
                assert!(text.contains("https://agentizable.ai/#account"));
                assert_eq!(text.contains("creator-open.html"), entry.is_some());
                assert_eq!(
                    value["subject"],
                    if stage == "overdue" {
                        OVERDUE_SUBJECT
                    } else {
                        REMINDER_SUBJECT
                    }
                );
                if stage == "overdue" {
                    assert!(text.contains("available recovery steps"));
                    assert!(text.contains("does not extend the deadline"));
                    assert!(!text.contains("Review by"));
                }
            }
        }
        assert!(sender
            .prepare_reminder(RECIPIENT, CONTRACT, None, deadline, "unknown")
            .is_err());
        assert!(sender
            .prepare_reminder(RECIPIENT, CONTRACT, Some(0), deadline, "remaining_1h")
            .is_err());
    }

    #[tokio::test]
    async fn reminder_subjects_pass_transport_validation_with_stable_idempotency() {
        let (endpoint, task) = mock(vec![
            (response(200, "", ACCEPTED), Duration::ZERO),
            (response(200, "", ACCEPTED), Duration::ZERO),
        ])
        .await;
        let sender = sender(&endpoint);
        for stage in ["remaining_1h", "overdue"] {
            let value = sender
                .prepare_reminder(
                    RECIPIENT,
                    CONTRACT,
                    None,
                    DateTime::from_timestamp(1_800_000_000, 0).unwrap(),
                    stage,
                )
                .unwrap();
            let key = format!("review-reminder:1076dbe3-306e-4243-bdf1-4aee17394c7e:{stage}");
            assert!(matches!(
                sender.send(&key, &value).await,
                ReviewEmailOutcome::Accepted { .. }
            ));
        }
        let requests = task.await.unwrap();
        assert!(requests[0]
            .contains("review-reminder:1076dbe3-306e-4243-bdf1-4aee17394c7e:remaining_1h"));
        assert!(
            requests[1].contains("review-reminder:1076dbe3-306e-4243-bdf1-4aee17394c7e:overdue")
        );
    }

    #[test]
    fn claim_notice_does_not_misrepresent_claim_as_submission_or_review_deadline() {
        let config = ReviewEmailConfig::from_lookup(|key| match key {
            "VERIFIER_EMAIL_ENABLED" => Some("true".into()),
            "RESEND_API_KEY" => Some("fixture".into()),
            "VERIFIER_EMAIL_FROM" => Some("bounties@example.test".into()),
            _ => None,
        })
        .unwrap()
        .unwrap();
        let sender = ReviewEmailSender::new(config).unwrap();
        let date = DateTime::from_timestamp(1_800_000_000, 0).unwrap();
        let payload = sender
            .prepare_notice(
                "creator@example.test",
                &format!("0x{}", "1".repeat(40)),
                Some(date),
                true,
            )
            .unwrap();
        assert_eq!(payload["subject"], CLAIM_SUBJECT);
        let text = payload["text"].as_str().unwrap();
        assert!(
            text.contains("Claim expires")
                && text.contains("not a submitted solution or a payment")
        );
        assert!(!text.contains("Review by"));
        let open = sender
            .prepare_creator_open_notice(
                "creator@example.test",
                &format!("0x{}", "1".repeat(40)),
                3,
                Some(date),
            )
            .unwrap();
        let text = open["text"].as_str().unwrap();
        assert!(text.contains("creator-open.html?network=base-mainnet&bounty="));
        assert!(text.contains("&entry=3"));
        assert!(text.contains("Your linked wallet created this bounty."));
        assert!(text.contains("Review by"));
        assert!(!text.contains("participate.html"));
        assert!(sender
            .prepare_creator_open_notice("creator@example.test", CONTRACT, 0, Some(date))
            .is_err());
        assert!(sender
            .prepare_creator_open_notice("creator@example.test", CONTRACT, 3, None)
            .is_err());
    }

    #[test]
    fn configuration_is_opt_in_and_requires_valid_redacted_credentials() {
        assert!(ReviewEmailConfig::from_lookup(|_| None).unwrap().is_none());
        assert!(ReviewEmailConfig::from_lookup(|key| {
            if key == "RESEND_API_KEY" {
                Some(KEY.to_owned())
            } else {
                None
            }
        })
        .unwrap()
        .is_none());
        let cases = [
            (
                "perhaps",
                Some(KEY),
                Some("review@example.test"),
                ReviewEmailConfigError::InvalidEnabledFlag,
            ),
            (
                "true",
                None,
                Some("review@example.test"),
                ReviewEmailConfigError::MissingApiKey,
            ),
            (
                "true",
                Some("fixture\r\nsecret"),
                Some("review@example.test"),
                ReviewEmailConfigError::InvalidApiKey,
            ),
            (
                "true",
                Some(KEY),
                None,
                ReviewEmailConfigError::MissingSender,
            ),
            (
                "true",
                Some(KEY),
                Some("review@example.test\nBcc: private@example.test"),
                ReviewEmailConfigError::InvalidSender,
            ),
            (
                "true",
                Some(KEY),
                Some("review@example.test,other@example.test"),
                ReviewEmailConfigError::InvalidSender,
            ),
        ];
        for (flag, key, from, expected) in cases {
            let error = ReviewEmailConfig::from_lookup(|name| match name {
                "VERIFIER_EMAIL_ENABLED" => Some(flag.to_owned()),
                "RESEND_API_KEY" => key.map(str::to_owned),
                "VERIFIER_EMAIL_FROM" => from.map(str::to_owned),
                _ => None,
            })
            .unwrap_err();
            assert_eq!(error, expected);
            assert_redacted(&error);
            assert!(!error.to_string().contains(KEY));
        }
        let fallback = ReviewEmailConfig::from_lookup(|key| match key {
            "VERIFIER_EMAIL_ENABLED" => Some("true".to_owned()),
            "RESEND_API_KEY" => Some(KEY.to_owned()),
            "AUTH_EMAIL_FROM" => Some("fallback@example.test".to_owned()),
            _ => None,
        })
        .unwrap()
        .unwrap();
        assert_eq!(fallback.sender, "fallback@example.test");
        assert_redacted(&config());
        assert_redacted(&config().authorization);
    }

    #[test]
    fn message_has_only_generic_content_a_first_party_review_link_and_optional_utc_deadline() {
        let sender = ReviewEmailSender::new(config()).unwrap();
        assert_eq!(sender.endpoint.as_str(), RESEND_ENDPOINT);
        let no_deadline = payload(&sender);
        let expected_link = format!("https://agentizable.ai/participate.html?bountyContract={CONTRACT}&network=base-mainnet&role=verifier");
        assert_eq!(no_deadline.as_object().unwrap().len(), 5);
        assert_eq!(no_deadline["subject"], SUBJECT);
        assert_eq!(no_deadline["to"], json!([RECIPIENT]));
        assert!(no_deadline["text"]
            .as_str()
            .unwrap()
            .contains(&expected_link));
        assert!(no_deadline["text"]
            .as_str()
            .unwrap()
            .contains("No review deadline."));
        let html = no_deadline["html"].as_str().unwrap();
        assert!(html.contains(&expected_link.replace('&', "&amp;")));
        assert!(!html.contains(RECIPIENT));
        assert!(!html.contains("&network="));
        assert_eq!(escape_html("<&\"'>"), "&lt;&amp;&quot;&#39;&gt;");
        let deadline = DateTime::parse_from_rfc3339("2026-09-15T01:02:03-06:00")
            .unwrap()
            .with_timezone(&Utc);
        let with_deadline = sender
            .prepare_payload(RECIPIENT, CONTRACT, Some(deadline))
            .unwrap();
        assert!(with_deadline["text"]
            .as_str()
            .unwrap()
            .contains("Review by 2026-09-15 07:02:03 UTC."));
        assert!(!with_deadline["text"]
            .as_str()
            .unwrap()
            .contains("No review deadline"));
        for value in [&no_deadline, &with_deadline] {
            for format in ["text", "html"] {
                let body = value[format].as_str().unwrap();
                assert!(body.contains("https://agentizable.ai/#account"));
                assert!(body.contains("Your linked wallet was picked"));
                assert!(body.contains("The deadline stays the same"));
            }
            let serialized = value.to_string();
            for forbidden in [
                "attachments",
                "private-title",
                "private-artifact",
                KEY,
                "delivered",
                "payment",
            ] {
                assert!(!serialized.contains(forbidden));
            }
        }
        assert_redacted(&sender);
        for invalid in [
            "0x0000000000000000000000000000000000000000",
            "https://evil.test",
            "0xabc<&",
        ] {
            assert_eq!(
                sender.prepare_payload(RECIPIENT, invalid, None),
                Err(ReviewEmailInputError::InvalidContract)
            );
        }
        assert_eq!(
            sender.prepare_payload("x@example.test\r\nBcc:y@example.test", CONTRACT, None),
            Err(ReviewEmailInputError::InvalidRecipient)
        );
    }

    #[test]
    fn workspace_delivery_config_is_independent_of_verifier_email_flag() {
        let lookup = |key: &str| match key {
            "WORKSPACE_DELIVERY_EMAIL" => Some("1".to_owned()),
            "VERIFIER_EMAIL_ENABLED" => Some("false".to_owned()),
            "RESEND_API_KEY" => Some(KEY.to_owned()),
            "AUTH_EMAIL_FROM" => Some("fallback@example.test".to_owned()),
            _ => None,
        };
        assert!(ReviewEmailConfig::from_lookup(lookup).unwrap().is_none());
        let config = ReviewEmailConfig::from_workspace_delivery_lookup(lookup).unwrap();
        let config = config.expect("workspace delivery config should load");
        assert_eq!(config.sender, "fallback@example.test");
        assert_redacted(&config);
        let disabled = ReviewEmailConfig::from_workspace_delivery_lookup(|key| match key {
            "VERIFIER_EMAIL_ENABLED" => Some("true".to_owned()),
            "RESEND_API_KEY" => Some(KEY.to_owned()),
            "VERIFIER_EMAIL_FROM" => Some("review@example.test".to_owned()),
            _ => None,
        })
        .unwrap();
        assert!(disabled.is_none());
        let missing_key = ReviewEmailConfig::from_workspace_delivery_lookup(|key| match key {
            "WORKSPACE_DELIVERY_EMAIL" => Some("1".to_owned()),
            "VERIFIER_EMAIL_FROM" => Some("review@example.test".to_owned()),
            _ => None,
        })
        .unwrap_err();
        assert_eq!(missing_key, ReviewEmailConfigError::MissingApiKey);
        assert_redacted(&missing_key);
    }

    #[test]
    fn workspace_delivery_escapes_enrichment_and_attaches_deliverable() {
        let sender = ReviewEmailSender::new(config()).unwrap();
        let id = "268d0bbc-af9a-4d12-a1b7-11e64573fc29";
        let content = base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD,
            b"<!doctype html><html><body><script>alert(1)</script></body></html>",
        );
        let enrichment = WorkspaceDeliveryEnrichment {
            title: Some("Ship <b>now</b>".into()),
            verdict_summary: Some("Done & ready <script>".into()),
            verified_tasks: vec![WorkspaceVerifiedTask {
                title: "Write \"page\"".into(),
                evidence_summary: Some("Saved <file>".into()),
            }],
            attachment: Some(WorkspaceDeliveryAttachment {
                filename: "final-delivery.html".into(),
                content_type: "text/html; charset=utf-8".into(),
                content: content.clone(),
            }),
            attachment_omitted: false,
        };
        let payload = sender
            .prepare_workspace_delivery_payload_with(RECIPIENT, id, 12, &enrichment)
            .unwrap();
        let html = payload["html"].as_str().unwrap();
        let text = payload["text"].as_str().unwrap();
        assert!(html.contains("Ship &lt;b&gt;now&lt;/b&gt;"));
        assert!(html.contains("Done &amp; ready &lt;script&gt;"));
        assert!(html.contains("Write &quot;page&quot;"));
        assert!(html.contains("Saved &lt;file&gt;"));
        assert!(!html.contains("<script>alert"));
        assert!(!html.contains("<!doctype html"));
        assert!(text.contains("Ship <b>now</b>"));
        assert!(text.contains("Final deliverable attached"));
        let attachments = payload["attachments"].as_array().unwrap();
        assert_eq!(attachments.len(), 1);
        assert_eq!(attachments[0]["filename"], "final-delivery.html");
        assert_eq!(attachments[0]["content"], content);
        assert_eq!(attachments[0]["content_type"], "text/html; charset=utf-8");
    }

    #[test]
    fn clamp_text_keeps_newlines_and_rejects_nul() {
        assert_eq!(
            clamp_text("Line one\nLine two\r\n\tindented", 40).as_deref(),
            Some("Line one\nLine two\r\n\tindented")
        );
        assert!(clamp_text("bad\0null", 20).is_none());
        assert_eq!(
            escape_html_multiline("A & B\nC <D>"),
            "A &amp; B<br>C &lt;D&gt;"
        );
    }

    #[test]
    fn workspace_delivery_renders_multiline_verdict_with_br() {
        let sender = ReviewEmailSender::new(config()).unwrap();
        let id = "268d0bbc-af9a-4d12-a1b7-11e64573fc29";
        let enrichment = WorkspaceDeliveryEnrichment {
            title: Some("Ship\nit".into()),
            verdict_summary: Some("Criteria met.\nReady for handoff.".into()),
            verified_tasks: vec![WorkspaceVerifiedTask {
                title: "Write page".into(),
                evidence_summary: Some("Saved\npage.html".into()),
            }],
            attachment: None,
            attachment_omitted: false,
        };
        let payload = sender
            .prepare_workspace_delivery_payload_with(RECIPIENT, id, 12, &enrichment)
            .unwrap();
        let html = payload["html"].as_str().unwrap();
        let text = payload["text"].as_str().unwrap();
        assert!(html.contains("Ship<br>it"));
        assert!(html.contains("Criteria met.<br>Ready for handoff."));
        assert!(html.contains("Saved<br>page.html"));
        assert!(text.contains("Criteria met.\nReady for handoff."));
    }

    #[test]
    fn workspace_delivery_honors_attachment_omitted_flag_without_bytes() {
        let sender = ReviewEmailSender::new(config()).unwrap();
        let id = "268d0bbc-af9a-4d12-a1b7-11e64573fc29";
        let enrichment = WorkspaceDeliveryEnrichment {
            title: Some("Large page".into()),
            verdict_summary: None,
            verified_tasks: vec![],
            attachment: None,
            attachment_omitted: true,
        };
        let payload = sender
            .prepare_workspace_delivery_payload_with(RECIPIENT, id, 12, &enrichment)
            .unwrap();
        assert!(payload.get("attachments").is_none());
        assert!(payload["text"]
            .as_str()
            .unwrap()
            .contains("Attachment omitted"));
        assert!(payload["html"]
            .as_str()
            .unwrap()
            .contains("Attachment omitted"));
    }

    #[test]
    fn workspace_delivery_omits_oversize_attachment_with_fallback_note() {
        let sender = ReviewEmailSender::new(config()).unwrap();
        let id = "268d0bbc-af9a-4d12-a1b7-11e64573fc29";
        let oversize = "A".repeat(WORKSPACE_ATTACHMENT_BASE64_LIMIT + 1);
        let enrichment = WorkspaceDeliveryEnrichment {
            title: Some("Large page".into()),
            verdict_summary: None,
            verified_tasks: vec![],
            attachment: Some(WorkspaceDeliveryAttachment {
                filename: "huge.html".into(),
                content_type: "text/html".into(),
                content: oversize,
            }),
            attachment_omitted: false,
        };
        let payload = sender
            .prepare_workspace_delivery_payload_with(RECIPIENT, id, 12, &enrichment)
            .unwrap();
        assert!(payload.get("attachments").is_none());
        let text = payload["text"].as_str().unwrap();
        let html = payload["html"].as_str().unwrap();
        assert!(text.contains("Attachment omitted"));
        assert!(html.contains("Attachment omitted"));
        assert!(text.contains(&format!("/workspace/?project={id}&tab=delivery")));
    }

    #[test]
    fn workspace_delivery_v1_path_stays_link_only_without_attachments() {
        let sender = ReviewEmailSender::new(config()).unwrap();
        let id = "268d0bbc-af9a-4d12-a1b7-11e64573fc29";
        let payload = sender
            .prepare_workspace_delivery_payload(RECIPIENT, id, 12)
            .unwrap();
        assert_eq!(payload.as_object().unwrap().len(), 5);
        assert!(payload.get("attachments").is_none());
        assert!(payload["text"]
            .as_str()
            .unwrap()
            .contains("Tu entrega está lista"));
    }

    #[tokio::test]
    async fn workspace_delivery_with_attachment_sends_frozen_resend_body() {
        let (endpoint, task) = mock(vec![(response(200, "", ACCEPTED), Duration::ZERO)]).await;
        let original = sender(&endpoint);
        let id = "268d0bbc-af9a-4d12-a1b7-11e64573fc29";
        let content = base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD,
            b"<!doctype html><html></html>",
        );
        let enrichment = WorkspaceDeliveryEnrichment {
            title: Some("Ready".into()),
            verdict_summary: Some("Complete".into()),
            verified_tasks: vec![],
            attachment: Some(WorkspaceDeliveryAttachment {
                filename: "ready.html".into(),
                content_type: "text/html".into(),
                content,
            }),
            attachment_omitted: false,
        };
        let key = ReviewEmailSender::workspace_delivery_idempotency_key(id, 4);
        let frozen = original
            .prepare_workspace_delivery_payload_with("owner@example.test", id, 4, &enrichment)
            .unwrap();
        assert!(matches!(
            original.send(&key, &frozen).await,
            ReviewEmailOutcome::Accepted { .. }
        ));
        let requests = task.await.unwrap();
        assert_eq!(requests.len(), 1);
        let body = requests[0].split_once("\r\n\r\n").unwrap().1;
        let value: Value = serde_json::from_str(body).unwrap();
        assert_eq!(value, frozen);
        assert_eq!(value["attachments"].as_array().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn workspace_delivery_retries_freeze_payload_across_ambiguous_response_and_sender_change()
    {
        let (endpoint, task) = mock(vec![
            (response(200, "", "truncated"), Duration::ZERO),
            (response(200, "", ACCEPTED), Duration::ZERO),
        ])
        .await;
        let original = sender(&endpoint);
        let id = "268d0bbc-af9a-4d12-a1b7-11e64573fc29";
        let email = "owner@example.test";
        let key = ReviewEmailSender::workspace_delivery_idempotency_key(id, 12);
        let frozen = original
            .prepare_workspace_delivery_payload(email, id, 12)
            .unwrap();
        assert_eq!(
            original.send(&key, &frozen).await,
            retryable(ReviewEmailFailureCode::InvalidProviderResponse, None)
        );
        let changed = ReviewEmailSender::for_test(
            config_with_sender("New sender <new@example.test>"),
            &endpoint,
            Duration::from_secs(1),
        )
        .unwrap();
        let outcome = changed.send(&key, &frozen).await;
        assert!(matches!(outcome, ReviewEmailOutcome::Accepted { .. }));
        let requests = task.await.unwrap();
        assert_eq!(requests.len(), 2);
        let mut bodies = Vec::new();
        for request in requests {
            let (headers, body) = request.split_once("\r\n\r\n").unwrap();
            let expected_header = format!("idempotency-key: workspace-delivery:{id}:12");
            assert!(headers.to_ascii_lowercase().contains(&expected_header));
            let value: Value = serde_json::from_str(body).unwrap();
            assert_eq!(value, frozen);
            assert_eq!(value["to"], json!([email]));
            assert!(!body.contains("new@example.test"));
            assert!(body.contains(&format!("/workspace/?project={id}&tab=delivery")));
            assert!(!body.contains("/mcp/key/"));
            bodies.push(body.to_owned());
        }
        assert_eq!(bodies[0], bodies[1]);
    }

    #[tokio::test]
    async fn accepted_is_not_delivered_and_retries_preserve_exact_body_and_key_after_config_change()
    {
        let (endpoint, task) = mock(vec![
            (
                response(503, "Retry-After: 7\r\n", "private-artifact"),
                Duration::ZERO,
            ),
            (response(200, "", ACCEPTED), Duration::ZERO),
        ])
        .await;
        let original = sender(&endpoint);
        let frozen = payload(&original);
        assert_eq!(
            original.send(IDEMPOTENCY_KEY, &frozen).await,
            retryable(ReviewEmailFailureCode::ProviderUnavailable, Some(7))
        );
        let changed = ReviewEmailSender::for_test(
            config_with_sender("New sender <new@example.test>"),
            &endpoint,
            Duration::from_secs(1),
        )
        .unwrap();
        let outcome = changed.send(IDEMPOTENCY_KEY, &frozen).await;
        assert_eq!(
            outcome,
            ReviewEmailOutcome::Accepted {
                provider_id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794".to_owned()
            }
        );
        assert_redacted(&outcome);
        let requests = task.await.unwrap();
        assert_eq!(requests.len(), 2);
        let mut bodies = Vec::new();
        for request in requests {
            let (headers, body) = request.split_once("\r\n\r\n").unwrap();
            assert!(headers.starts_with("POST /emails HTTP/1.1"));
            assert!(headers
                .to_ascii_lowercase()
                .contains(&format!("idempotency-key: {IDEMPOTENCY_KEY}")));
            assert!(headers.contains(&format!("Bearer {KEY}")));
            assert_eq!(serde_json::from_str::<Value>(body).unwrap(), frozen);
            assert!(!body.contains("new@example.test"));
            bodies.push(body.to_owned());
        }
        assert_eq!(bodies[0], bodies[1]);
    }

    #[tokio::test]
    async fn provider_failures_are_classified_without_exposing_error_bodies() {
        let cases = [
            (
                429,
                "Retry-After: 999999\r\n",
                r#"{"name":"rate_limit_exceeded","message":"private-artifact"}"#,
                retryable(ReviewEmailFailureCode::ProviderRateLimited, Some(3600)),
            ),
            (
                500,
                "",
                "private-title",
                retryable(ReviewEmailFailureCode::ProviderUnavailable, None),
            ),
            (
                409,
                "",
                r#"{"name":"concurrent_idempotent_requests","message":"private-title"}"#,
                retryable(ReviewEmailFailureCode::ProviderConcurrentRequest, None),
            ),
            (
                409,
                "",
                r#"{"name":"invalid_idempotent_request","message":"private-artifact"}"#,
                permanent(ReviewEmailFailureCode::ProviderIdempotencyConflict),
            ),
            (
                400,
                "",
                RECIPIENT,
                permanent(ReviewEmailFailureCode::ProviderRejected),
            ),
            (
                401,
                "",
                KEY,
                permanent(ReviewEmailFailureCode::ProviderRejected),
            ),
            (
                422,
                "",
                "private-artifact",
                permanent(ReviewEmailFailureCode::ProviderRejected),
            ),
            (
                200,
                "",
                "private-artifact",
                retryable(ReviewEmailFailureCode::InvalidProviderResponse, None),
            ),
            (
                200,
                "",
                r#"{"id":"private-artifact"}"#,
                retryable(ReviewEmailFailureCode::InvalidProviderResponse, None),
            ),
        ];
        for (status, headers, body, expected) in cases {
            let (endpoint, task) =
                mock(vec![(response(status, headers, body), Duration::ZERO)]).await;
            let sender = sender(&endpoint);
            let outcome = sender.send(IDEMPOTENCY_KEY, &payload(&sender)).await;
            assert_eq!(outcome, expected);
            assert_redacted(&outcome);
            assert_eq!(task.await.unwrap().len(), 1);
        }
    }

    #[tokio::test]
    async fn timeout_and_transport_errors_are_retryable_and_do_not_retry_inside_one_attempt() {
        let (endpoint, task) = mock(vec![(
            response(200, "", ACCEPTED),
            Duration::from_millis(120),
        )])
        .await;
        let sender =
            ReviewEmailSender::for_test(config(), &endpoint, Duration::from_millis(30)).unwrap();
        let outcome = sender.send(IDEMPOTENCY_KEY, &payload(&sender)).await;
        assert_eq!(outcome, retryable(ReviewEmailFailureCode::Timeout, None));
        assert_redacted(&outcome);
        assert_eq!(task.await.unwrap().len(), 1);
        let unavailable = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/emails", unavailable.local_addr().unwrap());
        drop(unavailable);
        let sender = self::sender(&endpoint);
        let outcome = sender.send(IDEMPOTENCY_KEY, &payload(&sender)).await;
        assert_eq!(outcome, retryable(ReviewEmailFailureCode::Transport, None));
        assert_redacted(&outcome);
    }

    #[tokio::test]
    async fn redirect_never_forwards_credentials_and_invalid_payloads_never_connect() {
        let target = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (endpoint, task) = mock(vec![(
            response(
                307,
                &format!(
                    "Location: http://{}/capture\r\n",
                    target.local_addr().unwrap()
                ),
                "",
            ),
            Duration::ZERO,
        )])
        .await;
        let sender = sender(&endpoint);
        assert_eq!(
            sender.send(IDEMPOTENCY_KEY, &payload(&sender)).await,
            permanent(ReviewEmailFailureCode::ProviderRedirect)
        );
        assert_eq!(task.await.unwrap().len(), 1);
        let mut invalid = payload(&sender);
        invalid["attachments"] = json!([{"path":"https://private-artifact.test/file"}]);
        let target_sender = ReviewEmailSender::for_test(
            config(),
            &format!("http://{}/emails", target.local_addr().unwrap()),
            Duration::from_secs(1),
        )
        .unwrap();
        assert_eq!(
            target_sender.send(IDEMPOTENCY_KEY, &invalid).await,
            permanent(ReviewEmailFailureCode::InvalidStoredPayload)
        );
        assert_eq!(
            target_sender.send("caller\r\nID", &payload(&sender)).await,
            permanent(ReviewEmailFailureCode::InvalidIdempotencyKey)
        );
        assert!(
            tokio::time::timeout(Duration::from_millis(80), target.accept())
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn oversized_and_streamed_response_bodies_are_bounded() {
        let body = "a".repeat(RESPONSE_LIMIT + 1);
        let chunked = format!("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n{:x}\r\n{body}\r\n0\r\n\r\n", body.len());
        for raw in [response(200, "", &body), chunked] {
            let (endpoint, task) = mock(vec![(raw, Duration::ZERO)]).await;
            let sender = sender(&endpoint);
            assert_eq!(
                sender.send(IDEMPOTENCY_KEY, &payload(&sender)).await,
                retryable(ReviewEmailFailureCode::InvalidProviderResponse, None)
            );
            assert_eq!(task.await.unwrap().len(), 1);
        }
    }
}
