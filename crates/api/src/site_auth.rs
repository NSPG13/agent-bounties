use alloy::primitives::Signature;
use axum::{
    extract::{Extension, Path, Query},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use chrono::{DateTime, Duration as ChronoDuration, Utc};
use db::{
    DbError, PostgresStore, PostingDraftError, ReviewNotificationPreferences, SiteAuthWallet,
    SitePostingDraft, SitePostingDraftSummary,
};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    env,
    str::FromStr,
    sync::{Arc, Mutex},
};
use tower_http::cors::CorsLayer;
use url::Url;
use uuid::Uuid;

const SESSION_COOKIE: &str = "agent_bounties_session";
const WORKSPACE_TOKEN_SECONDS: i64 = 600;
const WORKSPACE_TOKEN_AUDIENCE: &str = "agentizable-workspace";
const WORKSPACE_TOKEN_FRAGMENT: &str = "ab_workspace_token";
const WORKSPACE_OPEN_PATH: &str = "/v1/site-auth/workspace/open";
/// Signed into the OAuth state for `return_to=workspace`; the callback turns it into the handoff.
const WORKSPACE_RETURN_PATH: &str = "/workspace/";
const OAUTH_STATE_COOKIE: &str = "agent_bounties_oauth_state";
const SESSION_MAX_AGE_SECONDS: i64 = 8 * 60 * 60;
const OAUTH_STATE_MAX_AGE_SECONDS: i64 = 10 * 60;
const WALLET_CHALLENGE_MAX_AGE_SECONDS: i64 = 5 * 60;
const BASE_CHAIN_ID: i64 = 8453;

type HmacSha256 = Hmac<Sha256>;

#[derive(Clone)]
pub struct SiteAuthService {
    inner: Arc<SiteAuthInner>,
}

struct SiteAuthInner {
    session_secret: Option<Vec<u8>>,
    wallet_secret: Option<Vec<u8>>,
    /// Shared with the Workspace service, which uses it to check the proof of who signed in.
    workspace_secret: Option<Vec<u8>>,
    /// Where `/v1/site-auth/workspace/open` sends people; fixed by configuration, never by a request.
    workspace_url: Option<String>,
    web_origin: String,
    api_origin: String,
    allowed_origins: Vec<HeaderValue>,
    providers: BTreeMap<String, OAuthProvider>,
    store: Option<PostgresStore>,
    client: reqwest::Client,
    wallet_challenges: Mutex<HashMap<String, WalletChallenge>>,
    posting_drafts_enabled: bool,
    posting_drafts_canary_account_id: Option<String>,
    review_email_delivery_configured: bool,
    /// Step 0 of private bounty materials: bounty images are off unless `AB_BOUNTY_IMAGES=on`.
    bounty_images_enabled: bool,
}

#[derive(Clone)]
struct OAuthProvider {
    client_id: String,
    client_secret: String,
    redirect_uri: String,
    authorize_url: String,
    token_url: String,
    user_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct SessionUser {
    provider: String,
    sub: String,
    name: String,
    email: String,
    avatar: String,
    iat: i64,
    exp: i64,
}

// Contact verification is evidence from this OAuth exchange, never a claim read
// from an existing session cookie or a caller-provided profile/email field.
struct OAuthProfile {
    user: SessionUser,
    verified_email: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ReviewNotificationRequest {
    enabled: bool,
}

#[derive(Debug, Clone)]
struct WalletChallenge {
    account_id: String,
    address: String,
    message: String,
    expires_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
struct OAuthCallbackQuery {
    state: Option<String>,
    code: Option<String>,
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WalletAddressRequest {
    address: String,
}

#[derive(Debug, Deserialize)]
struct WalletVerifyRequest {
    challenge_id: String,
    address: String,
    signature: String,
    provider_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct BrowserWallet {
    address: String,
    label: String,
    chain_id: i64,
    linked_at: DateTime<Utc>,
    proof: String,
    provider_id: Option<String>,
    wallet_type: String,
    chain_ids: Vec<i64>,
    last_verified_at: DateTime<Utc>,
    provider_metadata_source: &'static str,
}

#[derive(Debug, Clone, Serialize)]
struct AccountActivity {
    title: String,
    status: String,
}

#[derive(Debug, Clone)]
struct TimedAccountActivity {
    title: String,
    status: String,
    occurred_at: String,
}

impl SiteAuthService {
    pub(crate) fn github_origin_identity(&self, headers: &HeaderMap) -> Result<String, StatusCode> {
        let user = self.current_user(headers).ok_or(StatusCode::UNAUTHORIZED)?;
        if user.provider != "github" || user.sub.parse::<u64>().ok().is_none_or(|id| id == 0) {
            return Err(StatusCode::FORBIDDEN);
        }
        Ok(user.sub)
    }
    pub(crate) fn posting_owner(
        &self,
        headers: &HeaderMap,
        mutation: bool,
    ) -> Result<String, StatusCode> {
        if mutation && !self.origin_is_allowed(headers) {
            return Err(StatusCode::FORBIDDEN);
        }
        let owner = self
            .current_user(headers)
            .and_then(|user| self.account_id(&user))
            .ok_or(StatusCode::UNAUTHORIZED)?;
        if !self.posting_drafts_enabled_for(&owner) {
            return Err(StatusCode::SERVICE_UNAVAILABLE);
        }
        Ok(owner)
    }

    pub(crate) fn funding_cors(&self) -> CorsLayer {
        CorsLayer::new()
            .allow_origin(self.inner.allowed_origins.clone())
            .allow_methods([Method::GET, Method::POST])
            .allow_headers([header::ACCEPT, header::CONTENT_TYPE])
            .allow_credentials(true)
    }

    pub fn from_env(store: Option<PostgresStore>) -> anyhow::Result<Self> {
        let session_secret = env::var("AUTH_SESSION_SECRET")
            .ok()
            .filter(|value| !value.trim().is_empty());
        if session_secret
            .as_ref()
            .is_some_and(|value| value.len() < 32)
        {
            anyhow::bail!("AUTH_SESSION_SECRET must be at least 32 characters");
        }
        let wallet_secret = env::var("AUTH_WALLET_LINK_SECRET")
            .ok()
            .filter(|value| !value.trim().is_empty())
            .or_else(|| session_secret.clone());
        if wallet_secret.as_ref().is_some_and(|value| value.len() < 32) {
            anyhow::bail!("AUTH_WALLET_LINK_SECRET must be at least 32 characters");
        }

        let workspace_secret = env::var("WORKSPACE_TOKEN_SECRET")
            .ok()
            .filter(|value| !value.trim().is_empty());
        check_workspace_secret(
            workspace_secret.as_deref(),
            session_secret.as_deref(),
            wallet_secret.as_deref(),
        )?;
        let workspace_url = env::var("WORKSPACE_URL")
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .map(|value| parse_workspace_url(&value))
            .transpose()?;

        let web_origin = env::var("WEBSITE_BASE_URL")
            .unwrap_or_else(|_| "https://agentizable.ai".to_string())
            .trim_end_matches('/')
            .to_string();
        let api_origin = env::var("PUBLIC_BASE_URL")
            .unwrap_or_else(|_| "https://api.agentizable.ai".to_string())
            .trim_end_matches('/')
            .to_string();
        validate_origin(&web_origin, "WEBSITE_BASE_URL")?;
        validate_origin(&api_origin, "PUBLIC_BASE_URL")?;

        let configured_origins = env::var("SITE_AUTH_ALLOWED_ORIGINS")
            .unwrap_or_else(|_| default_site_auth_origins(&web_origin));
        let mut allowed_origins = Vec::new();
        for value in configured_origins
            .split(',')
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            validate_origin(value, "SITE_AUTH_ALLOWED_ORIGINS")?;
            allowed_origins.push(HeaderValue::from_str(value)?);
        }
        if allowed_origins.is_empty() {
            anyhow::bail!("SITE_AUTH_ALLOWED_ORIGINS must contain at least one origin");
        }

        let providers = provider_configs(&api_origin)?;
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .user_agent("Agentizable-SiteAuth/1.0")
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let review_email_delivery_configured = store.is_some()
            && matches!(worker::ReviewEmailConfig::from_env(), Ok(Some(_)))
            && env::var("BASE_MAINNET_BOUNTY_FACTORY")
                .ok()
                .is_some_and(|value| {
                    alloy::primitives::Address::from_str(value.trim())
                        .is_ok_and(|address| !address.is_zero())
                });
        Ok(Self {
            inner: Arc::new(SiteAuthInner {
                session_secret: session_secret.map(String::into_bytes),
                wallet_secret: wallet_secret.map(String::into_bytes),
                workspace_secret: workspace_secret.map(String::into_bytes),
                workspace_url,
                web_origin,
                api_origin,
                allowed_origins,
                providers,
                store,
                client,
                wallet_challenges: Mutex::new(HashMap::new()),
                review_email_delivery_configured,
                bounty_images_enabled: bounty_images_enabled_from_env(),
                posting_drafts_enabled: matches!(
                    env::var("SITE_POSTING_DRAFTS_ENABLED").as_deref(),
                    Ok("true" | "1")
                ),
                posting_drafts_canary_account_id: env::var("SITE_POSTING_DRAFTS_CANARY_ACCOUNT_ID")
                    .ok()
                    .filter(|id| {
                        id.len() == 64
                            && id
                                .bytes()
                                .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
                    }),
            }),
        })
    }

    fn enabled(&self) -> bool {
        self.inner.session_secret.is_some() && self.inner.store.is_some()
    }

    fn posting_drafts_enabled_for(&self, account_id: &str) -> bool {
        self.inner.posting_drafts_enabled
            || self.inner.posting_drafts_canary_account_id.as_deref() == Some(account_id)
    }

    fn configured_providers(&self) -> BTreeMap<String, bool> {
        ["google", "microsoft", "github", "amazon"]
            .into_iter()
            .map(|provider| {
                (
                    provider.to_string(),
                    self.enabled() && self.inner.providers.contains_key(provider),
                )
            })
            .chain(std::iter::once(("enterprise".to_string(), false)))
            .collect()
    }

    fn account_id(&self, user: &SessionUser) -> Option<String> {
        let secret = self.inner.wallet_secret.as_deref()?;
        Some(hmac_hex(
            secret,
            format!("{}\0{}", user.provider, user.sub).as_bytes(),
        ))
    }

    /// Only a verified website cookie yields an account principal. Wallet sessions never enter this path.
    pub fn authenticated_account_id(
        &self,
        headers: &HeaderMap,
        require_origin: bool,
    ) -> Option<String> {
        if require_origin && !self.origin_is_allowed(headers) {
            return None;
        }
        self.account_id(&self.current_user(headers)?)
    }

    /// Public anonymous browser clients remain readable; only configured site origins may send credentials.
    pub fn credentialed_cors_layer(&self) -> CorsLayer {
        use tower_http::cors::{AllowCredentials, AllowHeaders, AllowMethods, AllowOrigin};
        let allowed = self.inner.allowed_origins.clone();
        CorsLayer::new()
            .allow_origin(AllowOrigin::mirror_request())
            .allow_methods(AllowMethods::mirror_request())
            .allow_headers(AllowHeaders::mirror_request())
            // Browser fetch hides these wire headers unless explicitly exposed.
            .expose_headers([
                axum::http::HeaderName::from_static(payments_x402::PAYMENT_REQUIRED_HEADER),
                axum::http::HeaderName::from_static(payments_x402::PAYMENT_RESPONSE_HEADER),
            ])
            .allow_credentials(AllowCredentials::predicate(move |origin, _| {
                allowed.contains(origin)
            }))
    }

    fn current_user(&self, headers: &HeaderMap) -> Option<SessionUser> {
        let token = cookie_value(headers, SESSION_COOKIE)?;
        verify_session(&token, self.inner.session_secret.as_deref()?, Utc::now())
    }

    fn origin_is_allowed(&self, headers: &HeaderMap) -> bool {
        let Some(origin) = headers.get(header::ORIGIN) else {
            return false;
        };
        self.inner
            .allowed_origins
            .iter()
            .any(|allowed| allowed == origin)
    }
}

pub fn router(service: SiteAuthService) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(service.inner.allowed_origins.clone())
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([header::ACCEPT, header::CONTENT_TYPE])
        .allow_credentials(true);
    Router::new()
        .route("/v1/site-auth/healthz", get(healthz))
        .route("/v1/site-auth/session", get(session))
        .route(
            "/v1/site-auth/push-notifications",
            get(push_notifications).post(update_push_notifications),
        )
        .route("/v1/site-auth/account", get(account))
        .route("/v1/site-auth/posting-drafts", get(list_posting_drafts))
        .route(
            "/v1/site-auth/posting-draft-grants",
            post(create_posting_draft_grant),
        )
        .route(
            "/v1/site-auth/posting-draft-grants/:operation_id/revoke",
            post(revoke_posting_draft_grant),
        )
        .route(
            "/v1/site-auth/review-notifications",
            get(review_notifications).post(update_review_notifications),
        )
        .route(
            "/v1/site-auth/posting-drafts/:operation_id",
            get(get_posting_draft).post(save_posting_draft),
        )
        .route(
            "/v1/site-auth/posting-drafts/:operation_id/renew",
            post(renew_posting_draft),
        )
        .route(
            "/v1/site-auth/posting-drafts/:operation_id/delete",
            post(delete_posting_draft),
        )
        .route(
            "/v1/site-auth/bounty-images",
            post(upload_bounty_image).layer(axum::extract::DefaultBodyLimit::max(
                MAX_BOUNTY_IMAGE_BYTES + 1,
            )),
        )
        .route("/v1/site-auth/login/:provider", get(begin_oauth))
        .route("/v1/site-auth/callback/:provider", get(finish_oauth))
        .route("/v1/site-auth/logout", post(logout))
        .route("/v1/site-auth/workspace-token", post(workspace_token))
        .route(WORKSPACE_OPEN_PATH, get(open_workspace))
        .route(
            "/v1/site-auth/workspace/delivery",
            post(workspace_delivery)
                .layer(axum::extract::DefaultBodyLimit::max(DELIVERY_BODY_LIMIT_V2)),
        )
        .route("/v1/site-auth/wallet/challenge", post(begin_wallet_link))
        .route("/v1/site-auth/wallet/verify", post(finish_wallet_link))
        .route("/v1/site-auth/wallet/unlink", post(unlink_wallet))
        .layer(cors)
        .layer(Extension(service))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct SavePostingDraftRequest {
    draft: Value,
    expected_revision: i64,
    approved_draft_hash: Option<String>,
    #[serde(default = "empty_object")]
    recovery_state: Value,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct DeletePostingDraftRequest {
    expected_revision: i64,
}

fn empty_object() -> Value {
    json!({})
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RenewPostingDraftRequest {
    expected_revision: i64,
    saved_request: Value,
}

async fn renew_posting_draft(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    Path(operation_id): Path<Uuid>,
    Json(request): Json<RenewPostingDraftRequest>,
) -> Response {
    if !service.origin_is_allowed(&headers) {
        return error_json(StatusCode::FORBIDDEN, "origin_not_allowed");
    }
    let Some(account) = service
        .current_user(&headers)
        .and_then(|user| service.account_id(&user))
    else {
        return error_json(StatusCode::UNAUTHORIZED, "authentication_required");
    };
    if !service.posting_drafts_enabled_for(&account) {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "posting_drafts_not_enabled",
        );
    }
    let Some(store) = service.inner.store.as_ref() else {
        return error_json(StatusCode::SERVICE_UNAVAILABLE, "draft_storage_unavailable");
    };
    let result: Result<SitePostingDraft, (StatusCode, &str)> = async {
        // A lost successful reply returns the same replacement, never another.
        if let Some(id) = store
            .posting_replacement(&account, operation_id)
            .await
            .map_err(|_| (StatusCode::SERVICE_UNAVAILABLE, "draft_storage_unavailable"))?
        {
            return store
                .get_site_posting_draft(&account, id)
                .await
                .map_err(|_| (StatusCode::SERVICE_UNAVAILABLE, "draft_storage_unavailable"))?
                .ok_or((StatusCode::CONFLICT, "replacement_unavailable"));
        }
        let old = store
            .get_site_posting_draft(&account, operation_id)
            .await
            .map_err(|_| (StatusCode::SERVICE_UNAVAILABLE, "draft_storage_unavailable"))?
            .ok_or((StatusCode::NOT_FOUND, "draft_not_found"))?;
        let saved = &request.saved_request;
        let digest = db::site_posting_draft_hash(saved)
            .map_err(|_| (StatusCode::BAD_REQUEST, "invalid_saved_authorization"))?;
        let hash = format!("0x{digest}");
        if old.revision != request.expected_revision
            || saved["owner"] != account
            || saved["operation_id"] != operation_id.to_string()
            || saved["draft_hash"] != old.draft_hash
            || old.recovery_state["continuation_hash"] != hash
            || saved["bounty_contract"] != old.recovery_state["bounty_contract"]
            || saved["bounty_id"] != old.recovery_state["bounty_id"]
        {
            return Err((StatusCode::CONFLICT, "saved_authorization_changed"));
        }
        let (_, rpc) = chain_base::BaseRpcUrlConfig::from_env()
            .resolve("base-mainnet")
            .map_err(|_| (StatusCode::SERVICE_UNAVAILABLE, "recovery_rpc_unavailable"))?;
        let proof = tokio::time::timeout(
            std::time::Duration::from_secs(20),
            crate::creation_recovery::prove_inert(saved, &rpc, "base-mainnet"),
        )
        .await
        .map_err(|_| {
            (
                StatusCode::SERVICE_UNAVAILABLE,
                "finalized_recovery_unavailable",
            )
        })?
        .map_err(|status| {
            (
                status,
                if status == StatusCode::CONFLICT {
                    "authorization_or_bounty_still_active"
                } else {
                    "finalized_recovery_unavailable"
                },
            )
        })?;
        store
            .retire_site_posting_authorization(&account, operation_id, old.revision, &hash, &proof)
            .await
            .map_err(|_| (StatusCode::CONFLICT, "recovery_revision_conflict"))
    }
    .await;
    match result {
        Ok(draft) => posting_draft_response(&service, draft),
        Err((status, code)) => error_json(status, code),
    }
}

// Drafts are private coordination records. They neither sign transactions nor
// prove creation, funding, claimability, or payment, even if a saved client says so.
async fn get_posting_draft(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    Path(operation_id): Path<Uuid>,
) -> Response {
    let Some(account_id) = service
        .current_user(&headers)
        .and_then(|user| service.account_id(&user))
    else {
        return error_json(StatusCode::UNAUTHORIZED, "authentication_required");
    };
    if !service.posting_drafts_enabled_for(&account_id) {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "posting_drafts_not_enabled",
        );
    }
    let Some(store) = service.inner.store.as_ref() else {
        return error_json(StatusCode::SERVICE_UNAVAILABLE, "draft_storage_unavailable");
    };
    match store
        .get_site_posting_draft(&account_id, operation_id)
        .await
    {
        Ok(Some(draft)) => match store.posting_replacement(&account_id, operation_id).await {
            Ok(Some(next)) => match store.get_site_posting_draft(&account_id, next).await {
                Ok(Some(replacement)) => {
                    let mut payload = serde_json::to_value(&replacement).expect("draft serializes");
                    payload["retired_operation_id"] = json!(operation_id);
                    payload["retired_continuation_hash"] =
                        draft.recovery_state["continuation_hash"].clone();
                    payload["continuation_url"] = json!(format!(
                        "{}/post.html?operation_id={next}",
                        service.inner.web_origin
                    ));
                    no_store_json(StatusCode::OK, payload)
                }
                _ => error_json(StatusCode::SERVICE_UNAVAILABLE, "replacement_unavailable"),
            },
            Ok(None) => posting_draft_response(&service, draft),
            Err(error) => posting_draft_error(error),
        },
        Ok(None) => error_json(StatusCode::NOT_FOUND, "draft_not_found"),
        Err(error) => posting_draft_error(error),
    }
}

async fn create_posting_draft_grant(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
) -> Response {
    let account = match posting_draft_grant_owner(&service, &headers) {
        Ok(account) => account,
        Err((status, code)) => return error_json(status, code),
    };
    if !service.posting_drafts_enabled_for(&account) {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "posting_drafts_not_enabled",
        );
    }
    let Some(store) = service.inner.store.as_ref() else {
        return error_json(StatusCode::SERVICE_UNAVAILABLE, "draft_storage_unavailable");
    };
    let operation_id = Uuid::new_v4();
    let token = format!(
        "abdg_{}{}",
        Uuid::new_v4().simple(),
        Uuid::new_v4().simple()
    );
    match store
        .create_agent_posting_draft_grant(&account, operation_id, &token)
        .await
    {
        Ok(expires_at) => no_store_json(
            StatusCode::CREATED,
            json!({
                "operation_id": operation_id,
                "expires_at": expires_at,
                "draft_grant": token,
                "scope": "create_posting_draft",
            }),
        ),
        Err(error) => posting_draft_error(error),
    }
}

async fn revoke_posting_draft_grant(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    Path(operation_id): Path<Uuid>,
) -> Response {
    let account = match posting_draft_grant_owner(&service, &headers) {
        Ok(account) => account,
        Err((status, code)) => return error_json(status, code),
    };
    let Some(store) = service.inner.store.as_ref() else {
        return error_json(StatusCode::SERVICE_UNAVAILABLE, "draft_storage_unavailable");
    };
    match store
        .revoke_agent_posting_draft_grant(&account, operation_id)
        .await
    {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(error) => posting_draft_error(error),
    }
}

fn posting_draft_grant_owner(
    service: &SiteAuthService,
    headers: &HeaderMap,
) -> Result<String, (StatusCode, &'static str)> {
    if !service.origin_is_allowed(headers) {
        return Err((StatusCode::FORBIDDEN, "origin_not_allowed"));
    }
    service
        .current_user(headers)
        .and_then(|user| service.account_id(&user))
        .ok_or((StatusCode::UNAUTHORIZED, "authentication_required"))
}

async fn save_posting_draft(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    Path(operation_id): Path<Uuid>,
    Json(request): Json<SavePostingDraftRequest>,
) -> Response {
    if !service.origin_is_allowed(&headers) {
        return error_json(StatusCode::FORBIDDEN, "origin_not_allowed");
    }
    let Some(account_id) = service
        .current_user(&headers)
        .and_then(|user| service.account_id(&user))
    else {
        return error_json(StatusCode::UNAUTHORIZED, "authentication_required");
    };
    if !service.posting_drafts_enabled_for(&account_id) {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "posting_drafts_not_enabled",
        );
    }
    if !valid_posting_draft_envelope(&request.draft, operation_id)
        || !valid_posting_recovery(&request.recovery_state)
    {
        return error_json(StatusCode::BAD_REQUEST, "invalid_draft_or_recovery_state");
    }
    let Some(store) = service.inner.store.as_ref() else {
        return error_json(StatusCode::SERVICE_UNAVAILABLE, "draft_storage_unavailable");
    };
    match store
        .save_site_posting_draft(
            &account_id,
            operation_id,
            &request.draft,
            request.expected_revision,
            request.approved_draft_hash.as_deref(),
            &request.recovery_state,
        )
        .await
    {
        Ok(draft) => posting_draft_response(&service, draft),
        Err(error) => posting_draft_error(error),
    }
}

/// Largest accepted bounty image, matching the `bounty_image_assets` bound.
pub const MAX_BOUNTY_IMAGE_BYTES: usize = 5 * 1024 * 1024;
/// Website uploads allowed per signed-in account in any one-hour window.
pub const BOUNTY_IMAGE_UPLOADS_PER_HOUR: i64 = 30;

/// PNG, JPEG or WebP, from the file's own leading bytes.
pub fn detect_bounty_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

fn valid_bounty_image_sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

/// Bounty images are private material now (owner decision, Dec 2026): uploads and public reads
/// stay off unless `AB_BOUNTY_IMAGES=on`. Read once; anything other than `on` keeps them off.
pub fn bounty_images_enabled_from_env() -> bool {
    static ENABLED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ENABLED.get_or_init(|| env::var("AB_BOUNTY_IMAGES").is_ok_and(|value| value.trim() == "on"))
}

/// A signed-in website upload for the posting form. The body is the raw image;
/// its declared Content-Type must match the bytes. The stored asset is
/// content-addressed, and its URL ends in `/bounty-images/<sha256>`, which the
/// terms validation requires. Uploading does not attach the image to any bounty.
async fn upload_bounty_image(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    if !service.inner.bounty_images_enabled {
        return error_json(StatusCode::NOT_FOUND, "bounty_images_off");
    }
    if !service.origin_is_allowed(&headers) {
        return error_json(StatusCode::FORBIDDEN, "origin_not_allowed");
    }
    let Some(account_id) = service
        .current_user(&headers)
        .and_then(|user| service.account_id(&user))
    else {
        return error_json(StatusCode::UNAUTHORIZED, "authentication_required");
    };
    if !service.posting_drafts_enabled_for(&account_id) {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "posting_drafts_not_enabled",
        );
    }
    let declared = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(|value| {
            value
                .split(';')
                .next()
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase()
        });
    let Some(declared) = declared
        .filter(|value| matches!(value.as_str(), "image/png" | "image/jpeg" | "image/webp"))
    else {
        return error_json(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "image_type_not_supported",
        );
    };
    if body.is_empty() {
        return error_json(StatusCode::BAD_REQUEST, "image_empty");
    }
    if body.len() > MAX_BOUNTY_IMAGE_BYTES {
        return error_json(StatusCode::PAYLOAD_TOO_LARGE, "image_too_large");
    }
    if detect_bounty_image_mime(&body) != Some(declared.as_str()) {
        return error_json(StatusCode::UNSUPPORTED_MEDIA_TYPE, "image_type_mismatch");
    }
    let Some(store) = service.inner.store.as_ref() else {
        return error_json(StatusCode::SERVICE_UNAVAILABLE, "image_storage_unavailable");
    };
    let sha256 = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(&body));
    let asset = db::NewBountyImageAsset {
        sha256: sha256.clone(),
        mime_type: declared.clone(),
        content: body.to_vec(),
    };
    match store
        .put_site_bounty_image_upload(&account_id, &asset, BOUNTY_IMAGE_UPLOADS_PER_HOUR)
        .await
    {
        Ok(db::BountyImageUploadAdmission::Stored(_)) => no_store_json(
            StatusCode::CREATED,
            json!({
                "asset_url": format!("{}/v1/public/bounty-images/{sha256}", service.inner.api_origin),
                "sha256": sha256,
                "mime_type": declared,
                "byte_length": asset.content.len(),
                "source": "creator_upload",
                "evidence_boundary": "Stored image only. It becomes part of a bounty when its digest is in the published terms; alt text is required there.",
            }),
        ),
        Ok(db::BountyImageUploadAdmission::RateLimited) => {
            error_json(StatusCode::TOO_MANY_REQUESTS, "image_upload_limit_reached")
        }
        Err(DbError::BountyImageAssetConflict(_)) => {
            error_json(StatusCode::CONFLICT, "image_digest_conflict")
        }
        Err(_) => error_json(StatusCode::SERVICE_UNAVAILABLE, "image_storage_unavailable"),
    }
}

/// Public, immutable read of a stored bounty image by its digest, served by
/// `GET /v1/public/bounty-images/:sha256` on the public router.
pub async fn bounty_image_response(
    store: Option<&PostgresStore>,
    sha256: &str,
    images_enabled: bool,
) -> Response {
    // Off: answer exactly like an unknown digest, so nothing reveals which images exist.
    if !images_enabled || !valid_bounty_image_sha256(sha256) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(store) = store else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let asset = match store.get_bounty_image_asset(sha256).await {
        Ok(Some(asset)) => asset,
        Ok(None) => return StatusCode::NOT_FOUND.into_response(),
        Err(_) => return StatusCode::SERVICE_UNAVAILABLE.into_response(),
    };
    let Some(mime) =
        detect_bounty_image_mime(&asset.content).filter(|mime| *mime == asset.mime_type)
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=31536000, immutable"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; sandbox"),
    );
    (headers, asset.content).into_response()
}

// Require an explicit empty byte string at the pinned head. Batch replies may
// arrive out of order. An ambiguous request ID invalidates the batch.
fn vacant_draft_contracts(targets: &[String], replies: &[Value]) -> Option<BTreeSet<String>> {
    if replies.len() != targets.len() {
        return None;
    }
    let mut seen = BTreeSet::new();
    let mut vacant = BTreeSet::new();
    for reply in replies {
        let index = usize::try_from(reply["id"].as_u64()?.checked_sub(1)?).ok()?;
        let contract = targets.get(index)?;
        if reply["jsonrpc"] != "2.0" || !seen.insert(index) {
            return None;
        }
        if reply.get("error").is_none() && reply["result"] == "0x" {
            vacant.insert(contract.clone());
        }
    }
    Some(vacant)
}

// Observe Base once per request, outside the owner lock. Failure leaves
// contract-backed operations protected and ordinary drafts usable.
async fn draft_chain_heads(
    store: &PostgresStore,
    owner: &str,
    operation: Option<Uuid>,
    offset: u32,
) -> Option<db::DraftChainHeads> {
    use chain_base::JsonRpcTransport;
    let targets: Vec<_> = store
        .draft_chain_check_targets(owner, operation, offset)
        .await
        .ok()?
        .into_iter()
        .collect();
    if targets.is_empty() {
        return None;
    }
    let factories = crate::configured_canonical_factories("base-mainnet").ok()?;
    for expected in [
        service_runtime::CANONICAL_BASE_MAINNET_BOUNTY_FACTORY,
        service_runtime::CANONICAL_BASE_MAINNET_BOUNTY_V2_FACTORY,
    ] {
        if !factories.iter().any(|f| f.eq_ignore_ascii_case(expected)) {
            return None;
        }
    }
    let (_, rpc) = chain_base::BaseRpcUrlConfig::from_env()
        .resolve("base-mainnet")
        .ok()?;
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    let (safe, timestamp, latest) = tokio::time::timeout_at(
        deadline,
        crate::marketplace_readiness::observed_heads_for_chain(&rpc, 8453, deadline),
    )
    .await
    .ok()??;
    let transport =
        chain_base::ReqwestJsonRpcTransport::default().with_read_observation_deadline(deadline);
    let mut vacant_contracts = BTreeSet::new();
    for batch in targets.chunks(10) {
        let requests: Vec<_> = batch
            .iter()
            .enumerate()
            .map(|(i, address)| {
                json!({
                    "jsonrpc": "2.0", "id": i + 1, "method": "eth_getCode",
                    "params": [address, format!("0x{latest:x}")]
                })
            })
            .collect();
        let replies = if requests.len() == 1 {
            vec![
                tokio::time::timeout_at(deadline, transport.post_json_value(&rpc, &requests[0]))
                    .await
                    .ok()?
                    .ok()?,
            ]
        } else {
            tokio::time::timeout_at(deadline, transport.post_json_values(&rpc, &requests))
                .await
                .ok()?
                .ok()?
        };
        vacant_contracts.extend(vacant_draft_contracts(batch, &replies)?);
    }
    Some(db::DraftChainHeads {
        vacant_contracts,
        factories: factories
            .into_iter()
            .map(|f| f.to_ascii_lowercase())
            .collect(),
        safe,
        latest,
        expires_at: (DateTime::from_timestamp(timestamp, 0)? + ChronoDuration::seconds(300))
            .min(Utc::now() + ChronoDuration::seconds(10)),
    })
}

async fn delete_posting_draft(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    Path(operation_id): Path<Uuid>,
    Json(request): Json<DeletePostingDraftRequest>,
) -> Response {
    if !service.origin_is_allowed(&headers) {
        return error_json(StatusCode::FORBIDDEN, "origin_not_allowed");
    }
    let Some(account_id) = service
        .current_user(&headers)
        .and_then(|user| service.account_id(&user))
    else {
        return error_json(StatusCode::UNAUTHORIZED, "authentication_required");
    };
    if !service.posting_drafts_enabled_for(&account_id) {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "posting_drafts_not_enabled",
        );
    }
    if request.expected_revision < 1 {
        return error_json(StatusCode::BAD_REQUEST, "invalid_revision");
    }
    let Some(store) = service.inner.store.as_ref() else {
        return error_json(StatusCode::SERVICE_UNAVAILABLE, "draft_storage_unavailable");
    };
    let heads = draft_chain_heads(store, &account_id, Some(operation_id), 0).await;
    match store
        .delete_site_posting_draft_with_heads(
            &account_id,
            operation_id,
            request.expected_revision,
            heads.as_ref(),
        )
        .await
    {
        Ok(()) => no_store_json(
            StatusCode::OK,
            json!({ "operation_id": operation_id, "deleted": true }),
        ),
        Err(error) => posting_draft_error(error),
    }
}

fn posting_draft_response(service: &SiteAuthService, draft: SitePostingDraft) -> Response {
    let mut payload = serde_json::to_value(&draft).expect("posting draft serializes");
    payload["continuation_url"] = json!(format!(
        "{}/post.html?operation_id={}",
        service.inner.web_origin, draft.operation_id
    ));
    payload["evidence_boundary"] = json!("Private draft and recovery state only. Wallet and legal confirmation stay with the user; only matching canonical Base events prove creation, funding or payment.");
    no_store_json(StatusCode::OK, payload)
}

fn posting_draft_error(error: PostingDraftError) -> Response {
    match error {
        PostingDraftError::Conflict => error_json(StatusCode::CONFLICT, "revision_conflict"),
        PostingDraftError::Limit => {
            error_json(StatusCode::TOO_MANY_REQUESTS, "draft_limit_reached")
        }
        PostingDraftError::Invalid => {
            error_json(StatusCode::BAD_REQUEST, "invalid_draft_or_approval")
        }
        PostingDraftError::NonCanonicalJson => error_json(
            StatusCode::BAD_REQUEST,
            "draft_integer_exceeds_browser_safe_range_use_a_string",
        ),
        PostingDraftError::NotFound => error_json(StatusCode::NOT_FOUND, "draft_not_found"),
        PostingDraftError::Deleted => error_json(StatusCode::GONE, "draft_deleted"),
        PostingDraftError::WalletActivity => {
            error_json(StatusCode::CONFLICT, "draft_has_wallet_activity")
        }
        PostingDraftError::GrantInvalid => {
            error_json(StatusCode::UNAUTHORIZED, "draft_grant_invalid")
        }
        PostingDraftError::Database(_) => {
            error_json(StatusCode::SERVICE_UNAVAILABLE, "draft_storage_unavailable")
        }
    }
}

fn valid_posting_draft_envelope(value: &Value, operation_id: Uuid) -> bool {
    valid_posting_draft_payload(value, 65_536)
        && value["schema"] == "agent-bounties/posting-draft-v1"
        && value["id"].as_str().and_then(|id| Uuid::parse_str(id).ok()) == Some(operation_id)
        && value["role"] == "post"
        && value["goal"].is_string()
        && value["preferences"].is_string()
        && (value["brief"].is_null() || value["brief"].is_object())
        && (value["draft"].is_null() || value["draft"].is_object())
        && value["draft_stale"].is_boolean()
}

fn valid_posting_draft_payload(value: &Value, limit: usize) -> bool {
    fn bounded(value: &Value, depth: usize, count: &mut usize) -> bool {
        if depth > 14 {
            return false;
        }
        *count += 1;
        if *count > 2_000 {
            return false;
        }
        match value {
            Value::Object(object) => object.iter().all(|(key, value)| {
                let normalized: String = key
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric())
                    .flat_map(char::to_lowercase)
                    .collect();
                ![
                    "privatekey",
                    "seedphrase",
                    "recoveryphrase",
                    "signature",
                    "walletsignature",
                    "pairinguri",
                    "sessiontoken",
                    "accesstoken",
                    "refreshtoken",
                    "authorization",
                ]
                .contains(&normalized.as_str())
                    && key.len() <= 100
                    && !key.chars().any(char::is_control)
                    && bounded(value, depth + 1, count)
            }),
            Value::Array(items) => {
                items.len() <= 200 && items.iter().all(|value| bounded(value, depth + 1, count))
            }
            Value::String(text) => !text.contains('\0') && !text.starts_with("wc:"),
            _ => true,
        }
    }
    value.is_object()
        && serde_json::to_vec(value).is_ok_and(|bytes| bytes.len() <= limit)
        && bounded(value, 0, &mut 0)
}

fn valid_posting_recovery(value: &Value) -> bool {
    if !valid_posting_draft_payload(value, 16_384) {
        return false;
    }
    let object = value.as_object().expect("validated object");
    if object.is_empty() {
        return true;
    }
    if let Some(display) = object.get("display_context") {
        if !display.as_object().is_some_and(|display| {
            display.len() == 1
                && display
                    .get("timezone")
                    .and_then(Value::as_str)
                    .is_some_and(|zone| {
                        !zone.is_empty()
                            && zone.len() <= 100
                            && zone.chars().all(|c| {
                                c.is_ascii_alphanumeric()
                                    || matches!(c, '/' | '_' | '-' | '+' | ':')
                            })
                    })
        }) {
            return false;
        }
        if object.len() == 1 {
            return true;
        }
    }
    if object.keys().any(|key| {
        ![
            "bounty_contract",
            "bounty_id",
            "phase",
            "transactions",
            "error_capture_version",
            "authorizationIssued",
            "wallet_method",
            "wallet_error",
            "terms_hash",
            "continuation_hash",
            "submission_attempt_id",
            "display_context",
        ]
        .contains(&key.as_str())
    }) {
        return false;
    }
    let fixed_hex = |key: &str, bytes: usize| {
        value[key].as_str().is_some_and(|text| {
            text.len() == 2 + bytes * 2
                && text.starts_with("0x")
                && text[2..].bytes().all(|byte| byte.is_ascii_hexdigit())
        })
    };
    fixed_hex("bounty_contract", 20)
        && fixed_hex("bounty_id", 32)
        && (!object.contains_key("terms_hash") || fixed_hex("terms_hash", 32))
        && (!object.contains_key("continuation_hash") || fixed_hex("continuation_hash", 32))
        && (!object.contains_key("submission_attempt_id")
            || value["submission_attempt_id"]
                .as_str()
                .and_then(|id| Uuid::parse_str(id).ok())
                .is_some()
                && object.contains_key("continuation_hash")
                && value["authorizationIssued"] == Value::Bool(true)
                && matches!(
                    value["phase"].as_str(),
                    Some(
                        "sending"
                            | "submitted"
                            | "pending"
                            | "creation_confirmed"
                            | "funding_confirmed"
                    )
                ))
        && value["phase"].as_str().is_some_and(|phase| {
            [
                "prepared",
                "signing",
                "sending",
                "v2_allowance_sending",
                "v2_creation_pending",
                "authorized",
                "pending",
                "submitted",
                "batch_submitted",
                "creation_confirmed",
                "funding_confirmed",
            ]
            .contains(&phase)
        })
        && value["transactions"].as_array().is_some_and(|ids| {
            ids.len() <= 20
                && ids.iter().all(|id| {
                    id.as_str().is_some_and(|id| {
                        !id.is_empty()
                            && id.len() <= 256
                            && id.chars().all(|c| {
                                c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.')
                            })
                    })
                })
        })
        && (!object.contains_key("authorizationIssued")
            || value["authorizationIssued"].is_boolean())
        && (!object.contains_key("error_capture_version")
            || value["error_capture_version"].as_u64() == Some(1))
        && (!object.contains_key("wallet_method")
            || value["wallet_method"].as_str().is_some_and(|method| {
                [
                    "wallet_sendCalls",
                    "eth_sendTransaction",
                    "eth_signTypedData_v4",
                    "hosted_creation_relay",
                ]
                .contains(&method)
            }))
        && (!object.contains_key("wallet_error")
            || value["wallet_error"].as_object().is_some_and(|error| {
                error.len() == 2
                    && error.get("code").and_then(Value::as_i64).is_some()
                    && error
                        .get("message")
                        .and_then(Value::as_str)
                        .is_some_and(|message| message.len() <= 1_000)
            }))
}

async fn healthz(Extension(service): Extension<SiteAuthService>) -> Response {
    no_store_json(
        StatusCode::OK,
        json!({
            "ok": service.enabled(),
            "providers": service.configured_providers(),
            "storage": if service.inner.store.is_some() { "postgres" } else { "unavailable" },
            "posting_drafts_enabled": service.inner.posting_drafts_enabled,
            "posting_drafts_canary_configured": service.inner.posting_drafts_canary_account_id.is_some(),
        }),
    )
}

async fn session(Extension(service): Extension<SiteAuthService>, headers: HeaderMap) -> Response {
    let user = service.current_user(&headers);
    let account_id = user.as_ref().and_then(|user| service.account_id(user));
    let wallet_count = match (account_id.as_deref(), service.inner.store.as_ref()) {
        (Some(id), Some(store)) => store
            .list_site_auth_wallets(id)
            .await
            .ok()
            .map(|wallets| wallets.len()),
        _ => None,
    };
    let mut browser_user = serde_json::to_value(&user).expect("session user serializes");
    if let Some(profile) = browser_user.as_object_mut() {
        profile.insert("id".to_string(), json!(account_id));
    }
    let mut payload = with_account_setup(
        json!({
            // Authentication permits setup/challenge access; it does not complete an account.
            "authenticated": user.is_some(),
            "posting_drafts_enabled": account_id.as_deref().is_some_and(|id| service.posting_drafts_enabled_for(id)),
            "posting_materials_enabled": account_id.as_deref().is_some_and(|id| service.posting_drafts_enabled_for(id))
                && service.inner.store.is_some() && crate::site_posting_materials::configured(),
            "user": browser_user,
            "providers": service.configured_providers(),
        }),
        wallet_count,
    );
    if user.is_none() {
        payload["account_status"] = json!("signed_out");
        payload["solver_status"] = json!("signed_out");
    }
    no_store_json(StatusCode::OK, payload)
}

async fn account(Extension(service): Extension<SiteAuthService>, headers: HeaderMap) -> Response {
    let Some(user) = service.current_user(&headers) else {
        return error_json(StatusCode::UNAUTHORIZED, "authentication_required");
    };
    let Some(account_id) = service.account_id(&user) else {
        return no_store_json(
            StatusCode::OK,
            unavailable_account_dashboard("account_service_unavailable", Vec::new()),
        );
    };
    // Draft access depends on the account, not wallet linkage or chain availability.
    let mut drafts = account_drafts(&service, &account_id, 0).await;
    let mut dashboard = match service.inner.store.as_ref() {
        None => unavailable_account_dashboard("wallet_link_store_unavailable", Vec::new()),
        Some(store) => match store.list_site_auth_wallets(&account_id).await {
            Err(_) => unavailable_account_dashboard("wallet_link_store_unavailable", Vec::new()),
            Ok(wallets) => {
                let wallets = wallets.into_iter().map(browser_wallet).collect::<Vec<_>>();
                if wallets.is_empty() {
                    unavailable_account_dashboard("marketplace_identity_unlinked", wallets)
                } else {
                    match load_account_evidence(&service).await.and_then(|evidence| {
                        build_linked_account_dashboard(wallets.clone(), &evidence)
                    }) {
                        Ok(dashboard) => dashboard,
                        Err(_) => unavailable_account_dashboard(
                            "marketplace_evidence_unavailable",
                            wallets,
                        ),
                    }
                }
            }
        },
    };
    reconcile_draft_summaries(&mut drafts, &dashboard["activity_inbox"]);
    dashboard["saved_drafts"] = drafts;
    dashboard["generated_at"] = json!(Utc::now());
    no_store_json(StatusCode::OK, dashboard)
}

fn reconcile_draft_summaries(drafts: &mut Value, activity: &Value) {
    if activity["status"] != "available" {
        return;
    }
    let Some(evidence) = activity["items"].as_array() else {
        return;
    };
    let Some(items) = drafts["items"].as_array_mut() else {
        return;
    };
    for item in items {
        if item["group"] != "needs_action" {
            continue;
        }
        let (Some(contract), Some(bounty)) =
            (item["bounty_contract"].as_str(), item["bounty_id"].as_str())
        else {
            continue;
        };
        if evidence.iter().any(|record| {
            record["account_role"] == "poster"
                && record["funding_confirmed"] == true
                && record["network"] == "base-mainnet"
                && record["bounty_contract"]
                    .as_str()
                    .is_some_and(|value| value.eq_ignore_ascii_case(contract))
                && record["bounty_id"]
                    .as_str()
                    .is_some_and(|value| value.eq_ignore_ascii_case(bounty))
        }) {
            item["group"] = json!("completed");
            item["can_delete"] = json!(false);
            item["status"] = json!("Posting confirmed");
            item["next_action"] = json!("View this original posting operation and its canonical activity. Do not create or fund it again.");
            // Canonical funding completes posting, not the solver's work or payment.
            item["payment_state"] = json!("unverified");
        }
    }
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct DraftListQuery {
    #[serde(default)]
    offset: u32,
}

async fn list_posting_drafts(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    Query(query): Query<DraftListQuery>,
) -> Response {
    let Some(account_id) = service
        .current_user(&headers)
        .and_then(|user| service.account_id(&user))
    else {
        return error_json(StatusCode::UNAUTHORIZED, "authentication_required");
    };
    let mut payload = account_drafts(&service, &account_id, query.offset).await;
    let status = if payload["status"] == "available" {
        payload["agent_draft_grants_available"] = json!(true);
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    no_store_json(status, payload)
}

async fn account_drafts(service: &SiteAuthService, account_id: &str, offset: u32) -> Value {
    if !service.posting_drafts_enabled_for(account_id) {
        return json!({"status":"unavailable", "reason":"posting_drafts_not_enabled", "items":[]});
    }
    let Some(store) = service.inner.store.as_ref() else {
        return json!({"status":"unavailable", "reason":"draft_storage_unavailable", "items":[]});
    };
    let heads = draft_chain_heads(store, account_id, None, offset).await;
    match store
        .list_site_posting_drafts_with_heads(account_id, offset, heads.as_ref())
        .await
    {
        Ok(drafts) => draft_list_payload(&service.inner.web_origin, drafts, offset),
        Err(_) => json!({"status":"unavailable", "reason":"draft_storage_unavailable", "items":[]}),
    }
}

fn draft_list_payload(
    web_origin: &str,
    drafts: Vec<SitePostingDraftSummary>,
    offset: u32,
) -> Value {
    let next_offset = (drafts.len() > 50).then(|| offset.saturating_add(50));
    let items = drafts.into_iter().take(50).map(|draft| json!({
        "id": format!("draft:{}", draft.operation_id),
        "operation_id": draft.operation_id,
        "title": draft.title,
        "group": if draft.needs_reconciliation { "needs_action" } else { "drafts" },
        "status": if draft.needs_reconciliation { "Check posting status" } else { "Saved draft" },
        "next_action": if draft.needs_reconciliation { "Resume this operation and check its canonical status before retrying funding." } else { "Continue reviewing this saved draft." },
        "next_actor": "you",
        "continuation_url": format!("{web_origin}/post.html?operation_id={}#bounty-preview", draft.operation_id),
        "updated_at": draft.updated_at,
        "expires_at": draft.expires_at,
        "revision": draft.revision,
        "payment_state": "unverified",
        "bounty_contract": draft.bounty_contract,
        "bounty_id": draft.bounty_id,
        "can_delete": draft.can_delete,
    })).collect::<Vec<_>>();
    json!({"schema_version":"agent-bounties/account-drafts-v1", "status":"available", "items":items,
        "next_offset":next_offset, "generated_at":Utc::now(),
        "evidence_boundary":"Saved drafts and pending posting operations are private coordination records. They do not prove funding or payment. Resume the same operation to check canonical evidence before retrying."})
}

fn review_notification_payload(
    preferences: ReviewNotificationPreferences,
    delivery_configured: bool,
    provider: &str,
) -> Value {
    let email_verified = preferences.verified_email.is_some();
    let wallet_linked = preferences.verified_wallet_count > 0;
    let status = if !preferences.enabled {
        "disabled"
    } else if !email_verified {
        "email_required"
    } else if !wallet_linked {
        "wallet_required"
    } else if !delivery_configured {
        "delivery_unavailable"
    } else {
        "ready"
    };
    json!({
        "enabled": preferences.enabled,
        "email": preferences.verified_email,
        "email_verified": email_verified,
        "wallet_linked": wallet_linked,
        "delivery_configured": delivery_configured,
        "status": status,
        "email_provider_supported": matches!(provider, "google" | "github"),
    })
}

async fn review_notifications(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
) -> Response {
    let Some(user) = service.current_user(&headers) else {
        return error_json(StatusCode::UNAUTHORIZED, "authentication_required");
    };
    let (Some(account_id), Some(store)) = (service.account_id(&user), service.inner.store.as_ref())
    else {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "notification_settings_unavailable",
        );
    };
    match store.review_notification_preferences(&account_id).await {
        Ok(preferences) => no_store_json(
            StatusCode::OK,
            review_notification_payload(
                preferences,
                service.inner.review_email_delivery_configured,
                &user.provider,
            ),
        ),
        Err(_) => error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "notification_settings_unavailable",
        ),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PushSubscriptionKeys {
    p256dh: String,
    auth: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PushSubscription {
    endpoint: String,
    keys: PushSubscriptionKeys,
    #[serde(rename = "expirationTime")]
    _expiration_time: Option<serde_json::Value>,
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum PushPreference {
    Subscribe {
        consent: bool,
        subscription: PushSubscription,
    },
    Unsubscribe {
        id: uuid::Uuid,
    },
    Test {
        id: uuid::Uuid,
        request_id: uuid::Uuid,
        consent: bool,
    },
}

async fn push_notifications(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
) -> Response {
    let Some(user) = service.current_user(&headers) else {
        return error_json(StatusCode::UNAUTHORIZED, "authentication_required");
    };
    let (Some(account), Some(store)) = (service.account_id(&user), service.inner.store.as_ref())
    else {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "notification_settings_unavailable",
        );
    };
    let public_key = worker::CreatorPushSender::from_env()
        .ok()
        .flatten()
        .map(|sender| sender.public_key().to_owned());
    match store.active_push_device_count(&account).await {
        Ok(count) => no_store_json(
            StatusCode::OK,
            json!({"configured":public_key.is_some(),"public_key":public_key,"active_devices":count,"maximum_devices":5,"consent_required":true}),
        ),
        Err(_) => error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "notification_settings_unavailable",
        ),
    }
}
async fn update_push_notifications(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    request: Result<Json<PushPreference>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let Some((user, _)) = wallet_request_context(&service, &headers) else {
        return wallet_context_error(&service, &headers);
    };
    let Ok(Json(request)) = request else {
        return error_json(StatusCode::BAD_REQUEST, "invalid_push_preference");
    };
    let (Some(account), Some(store)) = (service.account_id(&user), service.inner.store.as_ref())
    else {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "notification_settings_unavailable",
        );
    };
    match request {
        PushPreference::Subscribe {
            consent,
            subscription,
        } => {
            if !consent
                || !db::valid_push_subscription(
                    &subscription.endpoint,
                    &subscription.keys.p256dh,
                    &subscription.keys.auth,
                )
            {
                return error_json(
                    StatusCode::BAD_REQUEST,
                    "invalid_push_subscription_or_consent",
                );
            }
            if worker::CreatorPushSender::from_env()
                .ok()
                .flatten()
                .is_none()
            {
                return error_json(StatusCode::SERVICE_UNAVAILABLE, "push_delivery_unavailable");
            }
            match store
                .save_push_subscription(
                    &account,
                    &subscription.endpoint,
                    &subscription.keys.p256dh,
                    &subscription.keys.auth,
                )
                .await
            {
                Ok(id) => no_store_json(StatusCode::OK, json!({"subscribed":true,"id":id})),
                Err(db::DbError::InvalidPushNotification(_)) => {
                    error_json(StatusCode::CONFLICT, "push_device_conflict_or_limit")
                }
                Err(_) => error_json(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "notification_settings_unavailable",
                ),
            }
        }
        PushPreference::Unsubscribe { id } => {
            match store.remove_push_subscription(&account, id).await {
                Ok(()) => no_store_json(StatusCode::OK, json!({"subscribed":false})),
                Err(_) => error_json(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "notification_settings_unavailable",
                ),
            }
        }
        PushPreference::Test {
            id,
            request_id,
            consent,
        } => {
            if !consent || request_id.is_nil() {
                return error_json(
                    StatusCode::BAD_REQUEST,
                    "explicit_push_test_consent_required",
                );
            }
            let Ok(Some(sender)) = worker::CreatorPushSender::from_env() else {
                return error_json(StatusCode::SERVICE_UNAVAILABLE, "push_delivery_unavailable");
            };
            let status = match store
                .reserve_push_delivery_test(&account, id, request_id)
                .await
            {
                Ok(db::PushTestAdmission::Send(delivery)) => {
                    match sender.send_delivery_test(store, &delivery).await {
                        Ok(status) => status.to_owned(),
                        Err(_) => {
                            return error_json(
                                StatusCode::SERVICE_UNAVAILABLE,
                                "push_test_status_unknown",
                            )
                        }
                    }
                }
                Ok(db::PushTestAdmission::Recorded(status)) => status,
                Ok(db::PushTestAdmission::RateLimited) => {
                    return error_json(StatusCode::TOO_MANY_REQUESTS, "push_test_rate_limited")
                }
                Ok(db::PushTestAdmission::Unavailable) => {
                    return error_json(StatusCode::CONFLICT, "push_test_device_unavailable")
                }
                Err(_) => {
                    return error_json(StatusCode::SERVICE_UNAVAILABLE, "push_test_status_unknown")
                }
            };
            no_store_json(
                StatusCode::OK,
                json!({"request_id":request_id,"status":status,"boundary":"Provider acceptance is not device receipt; no bounty or payment action."}),
            )
        }
    }
}

async fn update_review_notifications(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    request: Result<Json<ReviewNotificationRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let Some((user, _)) = wallet_request_context(&service, &headers) else {
        return wallet_context_error(&service, &headers);
    };
    let Ok(Json(request)) = request else {
        return error_json(StatusCode::BAD_REQUEST, "invalid_notification_preference");
    };
    let (Some(account_id), Some(store)) = (service.account_id(&user), service.inner.store.as_ref())
    else {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "notification_settings_unavailable",
        );
    };
    match store
        .set_review_notifications_enabled(&account_id, request.enabled)
        .await
    {
        Ok(preferences) => no_store_json(
            StatusCode::OK,
            review_notification_payload(
                preferences,
                service.inner.review_email_delivery_configured,
                &user.provider,
            ),
        ),
        Err(_) => error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "notification_settings_unavailable",
        ),
    }
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct OAuthBeginQuery {
    return_to: Option<String>,
}
async fn begin_oauth(
    Extension(service): Extension<SiteAuthService>,
    Path(provider): Path<String>,
    Query(query): Query<OAuthBeginQuery>,
) -> Response {
    let provider = provider.to_ascii_lowercase();
    let Some(config) = service.inner.providers.get(&provider) else {
        return auth_redirect(
            &service,
            "error",
            None,
            Some(&format!("{provider}_not_configured")),
            None,
        );
    };
    if !service.enabled() {
        return auth_redirect(
            &service,
            "error",
            None,
            Some("provider_not_configured"),
            None,
        );
    }
    let now = Utc::now().timestamp();
    let return_to = match query.return_to {
        // The Workspace's sign-in links ask for `return_to=workspace`; it travels in the signed
        // state as the Workspace path and ends at the proof handoff.
        Some(value) if value == "workspace" => Some(WORKSPACE_RETURN_PATH.to_string()),
        Some(value) => match oauth_return_path(&value) {
            Some(path) => Some(path),
            None => return error_json(StatusCode::BAD_REQUEST, "invalid_return_path"),
        },
        None => None,
    };
    let state_payload = format!(
        "{provider}|{now}|{}{}",
        Uuid::new_v4(),
        return_to.map(|p| format!("|{p}")).unwrap_or_default()
    );
    let Some(secret) = service.inner.session_secret.as_deref() else {
        return auth_redirect(
            &service,
            "error",
            None,
            Some("provider_not_configured"),
            None,
        );
    };
    let state = sign_bytes(state_payload.as_bytes(), secret);
    let authorization = match authorization_url(&provider, config, &state) {
        Ok(url) => url,
        Err(_) => {
            return auth_redirect(
                &service,
                "error",
                None,
                Some("provider_not_configured"),
                None,
            )
        }
    };
    let state_cookie = format!(
        "{OAUTH_STATE_COOKIE}={state}; Path=/v1/site-auth/callback; HttpOnly; Secure; SameSite=Lax; Max-Age={OAUTH_STATE_MAX_AGE_SECONDS}"
    );
    redirect_response(&authorization, Some(&state_cookie))
}

async fn finish_oauth(
    Extension(service): Extension<SiteAuthService>,
    Path(provider): Path<String>,
    Query(query): Query<OAuthCallbackQuery>,
    headers: HeaderMap,
) -> Response {
    let provider = provider.to_ascii_lowercase();
    if query.error.is_some() {
        return auth_redirect(
            &service,
            "error",
            None,
            Some("access_denied"),
            Some(clear_state_cookie()),
        );
    }
    let state = query.state.unwrap_or_default();
    let code = query.code.unwrap_or_default();
    let state_cookie = cookie_value(&headers, OAUTH_STATE_COOKIE).unwrap_or_default();
    let state_return = service
        .inner
        .session_secret
        .as_deref()
        .and_then(|secret| verify_signed_bytes(&state, secret))
        .and_then(|payload| String::from_utf8(payload).ok())
        .and_then(|payload| parse_oauth_state_return(&payload, &provider, Utc::now()));
    if state.is_empty() || state != state_cookie || code.is_empty() || state_return.is_none() {
        return auth_redirect(
            &service,
            "error",
            None,
            Some("invalid_state"),
            Some(clear_state_cookie()),
        );
    }
    let Some(config) = service.inner.providers.get(&provider) else {
        return auth_redirect(
            &service,
            "error",
            None,
            Some("provider_not_configured"),
            Some(clear_state_cookie()),
        );
    };
    let oauth_profile = match exchange_code(&service, &provider, config, &code).await {
        Ok(profile) => profile,
        Err(_) => {
            return auth_redirect(
                &service,
                "error",
                None,
                Some("provider_exchange_failed"),
                Some(clear_state_cookie()),
            )
        }
    };
    let profile = oauth_profile.user;
    let Some(account_id) = service.account_id(&profile) else {
        return auth_redirect(
            &service,
            "error",
            None,
            Some("account_service_unavailable"),
            Some(clear_state_cookie()),
        );
    };
    let Some(store) = service.inner.store.as_ref() else {
        return auth_redirect(
            &service,
            "error",
            None,
            Some("account_service_unavailable"),
            Some(clear_state_cookie()),
        );
    };
    if store
        .upsert_site_auth_account(
            &account_id,
            &profile.provider,
            &profile.sub,
            &profile.name,
            &profile.email,
            &profile.avatar,
        )
        .await
        .is_err()
    {
        return auth_redirect(
            &service,
            "error",
            None,
            Some("account_service_unavailable"),
            Some(clear_state_cookie()),
        );
    }
    if store
        .set_verified_review_email(
            &account_id,
            &profile.provider,
            oauth_profile.verified_email.as_deref(),
        )
        .await
        .is_err()
    {
        return auth_redirect(
            &service,
            "error",
            None,
            Some("account_service_unavailable"),
            Some(clear_state_cookie()),
        );
    }
    let Some(secret) = service.inner.session_secret.as_deref() else {
        return auth_redirect(
            &service,
            "error",
            None,
            Some("account_service_unavailable"),
            Some(clear_state_cookie()),
        );
    };
    let token = sign_session(profile, secret, Utc::now());
    let session_cookie = format!(
        "{SESSION_COOKIE}={token}; Path=/v1; HttpOnly; Secure; SameSite=Lax; Max-Age={SESSION_MAX_AGE_SECONDS}"
    );
    let location = match state_return.flatten() {
        Some(path) if path == WORKSPACE_RETURN_PATH => {
            post_login_location(&service, &provider, true)
        }
        Some(path) => format!("{}{}", service.inner.web_origin, path),
        None => post_login_location(&service, &provider, false),
    };
    let mut response = redirect_response(&location, Some(&session_cookie));
    response.headers_mut().append(header::SET_COOKIE, HeaderValue::from_static("agent_bounties_session=; Path=/v1/site-auth; HttpOnly; Secure; SameSite=Lax; Max-Age=0"));
    response.headers_mut().append(
        header::SET_COOKIE,
        HeaderValue::from_str(&clear_state_cookie()).expect("valid cookie"),
    );
    response
}

const DELIVERY_AUD_V1: &str = "workspace-final-delivery-v1";
const DELIVERY_AUD_V2: &str = "workspace-final-delivery-v2";
const DELIVERY_BODY_LIMIT_V1: usize = 2048;
/// Signed notices are hex-encoded, so the wire body is ≈2× the JSON payload.
const DELIVERY_BODY_LIMIT_V2: usize = 2 * worker::WORKSPACE_PAYLOAD_LIMIT + 128;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeliveryNotice {
    aud: String,
    project: String,
    revision: u64,
    creator: String,
    wallet: bool,
    issued: i64,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    verdict_summary: Option<String>,
    #[serde(default)]
    verified_tasks: Option<Vec<DeliveryVerifiedTask>>,
    #[serde(default)]
    attachment: Option<DeliveryAttachmentNotice>,
    #[serde(default)]
    attachment_omitted: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeliveryVerifiedTask {
    title: String,
    #[serde(default)]
    evidence_summary: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeliveryAttachmentNotice {
    filename: String,
    content_type: String,
    content: String,
}

impl DeliveryNotice {
    fn has_enrichment(&self) -> bool {
        self.title.is_some()
            || self.verdict_summary.is_some()
            || self
                .verified_tasks
                .as_ref()
                .is_some_and(|tasks| !tasks.is_empty())
            || self.attachment.is_some()
            || self.attachment_omitted
    }

    fn enrichment(&self) -> worker::WorkspaceDeliveryEnrichment {
        worker::WorkspaceDeliveryEnrichment {
            title: self.title.clone(),
            verdict_summary: self.verdict_summary.clone(),
            verified_tasks: self
                .verified_tasks
                .as_ref()
                .map(|tasks| {
                    tasks
                        .iter()
                        .map(|task| worker::WorkspaceVerifiedTask {
                            title: task.title.clone(),
                            evidence_summary: task.evidence_summary.clone(),
                        })
                        .collect()
                })
                .unwrap_or_default(),
            attachment: self.attachment.as_ref().map(|attachment| {
                worker::WorkspaceDeliveryAttachment {
                    filename: attachment.filename.clone(),
                    content_type: attachment.content_type.clone(),
                    content: attachment.content.clone(),
                }
            }),
            attachment_omitted: self.attachment_omitted,
        }
    }
}

fn delivery_request(body: &str, secret: &[u8], now: i64) -> Option<DeliveryNotice> {
    if body.len() > DELIVERY_BODY_LIMIT_V2 {
        return None;
    }
    let notice: DeliveryNotice =
        serde_json::from_slice(&verify_signed_bytes(body, secret)?).ok()?;
    let id = uuid::Uuid::parse_str(&notice.project).ok()?;
    let creator = if notice.wallet {
        let wallet = notice.creator.strip_prefix("0x")?;
        if wallet.len() != 40 || wallet.bytes().all(|b| b == b'0') {
            return None;
        }
        wallet
    } else {
        if notice.creator.len() != 64 {
            return None;
        }
        &notice.creator
    };
    let enriched = notice.has_enrichment();
    let aud_ok = match notice.aud.as_str() {
        DELIVERY_AUD_V1 if !enriched && body.len() <= DELIVERY_BODY_LIMIT_V1 => true,
        DELIVERY_AUD_V2 => true,
        _ => false,
    };
    if !aud_ok
        || notice.issued.abs_diff(now) > 120
        || notice.revision == 0
        || i64::try_from(notice.revision).is_err()
        || id.to_string() != notice.project
        || !creator.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return None;
    }
    Some(notice)
}

async fn dispatch_workspace_delivery(
    store: &PostgresStore,
    sender: &worker::ReviewEmailSender,
    notice: &DeliveryNotice,
) -> StatusCode {
    let Ok(project_id) = Uuid::parse_str(&notice.project) else {
        return StatusCode::UNAUTHORIZED;
    };
    let Ok(revision) = i64::try_from(notice.revision) else {
        return StatusCode::UNAUTHORIZED;
    };
    let admission = match store
        .begin_workspace_delivery_attempt(
            project_id,
            revision,
            &notice.creator,
            notice.wallet,
            30,
            |email| {
                sender
                    .prepare_workspace_delivery_payload_with(
                        email,
                        &notice.project,
                        notice.revision,
                        &notice.enrichment(),
                    )
                    .map_err(|_| ())
            },
        )
        .await
    {
        Ok(admission) => admission,
        Err(_) => return StatusCode::SERVICE_UNAVAILABLE,
    };
    let attempt = match admission {
        db::WorkspaceDeliveryAdmission::AlreadyAccepted => return StatusCode::ACCEPTED,
        db::WorkspaceDeliveryAdmission::NoEligibleRecipient
        | db::WorkspaceDeliveryAdmission::Cancelled => return StatusCode::NO_CONTENT,
        db::WorkspaceDeliveryAdmission::InFlight | db::WorkspaceDeliveryAdmission::Failed => {
            return StatusCode::SERVICE_UNAVAILABLE;
        }
        db::WorkspaceDeliveryAdmission::Attempt(attempt) => attempt,
    };
    match sender
        .send(&attempt.idempotency_key, &attempt.provider_payload)
        .await
    {
        worker::ReviewEmailOutcome::Accepted { provider_id } => {
            let _ = store
                .finish_workspace_delivery_attempt(
                    attempt.project_id,
                    attempt.revision,
                    attempt.lease_token,
                    db::ReviewNotificationOutcome::Accepted { provider_id },
                )
                .await;
            StatusCode::ACCEPTED
        }
        worker::ReviewEmailOutcome::Retryable {
            code,
            retry_after_seconds,
        } => {
            let delay = retry_after_seconds.unwrap_or(0).min(u32::MAX as u64) as u32;
            let _ = store
                .finish_workspace_delivery_attempt(
                    attempt.project_id,
                    attempt.revision,
                    attempt.lease_token,
                    db::ReviewNotificationOutcome::Retry {
                        code: code.as_str().to_owned(),
                        retry_after_seconds: delay,
                    },
                )
                .await;
            StatusCode::SERVICE_UNAVAILABLE
        }
        worker::ReviewEmailOutcome::PermanentFailure { code } => {
            let _ = store
                .finish_workspace_delivery_attempt(
                    attempt.project_id,
                    attempt.revision,
                    attempt.lease_token,
                    db::ReviewNotificationOutcome::Failed {
                        code: code.as_str().to_owned(),
                    },
                )
                .await;
            StatusCode::SERVICE_UNAVAILABLE
        }
    }
}

async fn workspace_delivery(
    Extension(service): Extension<SiteAuthService>,
    body: String,
) -> StatusCode {
    if env::var("WORKSPACE_DELIVERY_EMAIL").as_deref() != Ok("1") {
        return StatusCode::NOT_FOUND;
    }
    let Some(secret) = service.inner.workspace_secret.as_deref() else {
        return StatusCode::SERVICE_UNAVAILABLE;
    };
    let Some(notice) = delivery_request(&body, secret, Utc::now().timestamp()) else {
        return StatusCode::UNAUTHORIZED;
    };
    let Some(store) = service.inner.store.as_ref() else {
        return StatusCode::SERVICE_UNAVAILABLE;
    };
    let Ok(Some(config)) = worker::ReviewEmailConfig::from_workspace_delivery_env() else {
        return StatusCode::SERVICE_UNAVAILABLE;
    };
    let Ok(sender) = worker::ReviewEmailSender::new(config) else {
        return StatusCode::SERVICE_UNAVAILABLE;
    };
    dispatch_workspace_delivery(store, &sender, &notice).await
}

#[cfg(test)]
#[test]
fn delivery_requests_are_scoped_to_recent_signed_author_references() {
    let key = b"synthetic-test-only";
    let mut body = json!({
        "aud": "workspace-final-delivery-v1",
        "project": uuid::Uuid::new_v4().to_string(),
        "creator": format!("0x{}", "a".repeat(40)),
        "wallet": true, "issued": 1000, "revision": 3,
    });
    let sign = |value: &Value| sign_bytes(value.to_string().as_bytes(), key);
    assert!(delivery_request(&sign(&body), key, 1001).is_some());
    assert!(delivery_request(&sign(&body), key, 1121).is_none());
    assert!(delivery_request(&sign(&body), b"other", 1001).is_none());
    body["wallet"] = json!(false);
    body["creator"] = json!("b".repeat(64));
    assert!(delivery_request(&sign(&body), key, 1001).is_some());
    body["creator"] = json!("recipient@example.test");
    assert!(delivery_request(&sign(&body), key, 1001).is_none());
    body["creator"] = json!("b".repeat(64));
    body["aud"] = json!("agentizable-workspace");
    assert!(delivery_request(&sign(&body), key, 1001).is_none());
    body["aud"] = json!("workspace-final-delivery-v1");
    body["revision"] = json!(0);
    assert!(delivery_request(&sign(&body), key, 1001).is_none());
    body["revision"] = json!(u64::MAX);
    assert!(delivery_request(&sign(&body), key, 1001).is_none());
}

#[cfg(test)]
#[test]
fn delivery_requests_accept_v2_enrichment_and_keep_v1_compat() {
    let key = b"synthetic-test-only";
    let project = uuid::Uuid::new_v4().to_string();
    let sign = |value: &Value| sign_bytes(value.to_string().as_bytes(), key);
    let v1 = json!({
        "aud": "workspace-final-delivery-v1",
        "project": project,
        "creator": format!("0x{}", "a".repeat(40)),
        "wallet": true, "issued": 1000, "revision": 3,
    });
    assert!(delivery_request(&sign(&v1), key, 1001).is_some());
    // Enrichment on the v1 audience is rejected so old callers stay identity-only.
    let mut polluted = v1.clone();
    polluted["title"] = json!("Secret <script>");
    assert!(delivery_request(&sign(&polluted), key, 1001).is_none());

    let content = base64::Engine::encode(
        &base64::engine::general_purpose::STANDARD,
        b"<!doctype html><html><body>ok</body></html>",
    );
    let v2 = json!({
        "aud": "workspace-final-delivery-v2",
        "project": project,
        "creator": format!("0x{}", "a".repeat(40)),
        "wallet": true, "issued": 1000, "revision": 3,
        "title": "Ship the page",
        "verdict_summary": "Complete: criteria met.",
        "verified_tasks": [{
            "title": "Write HTML",
            "evidence_summary": "Saved page.html"
        }],
        "attachment": {
            "filename": "delivery.html",
            "content_type": "text/html; charset=utf-8",
            "content": content,
        }
    });
    let notice = delivery_request(&sign(&v2), key, 1001).expect("v2 notice");
    assert!(notice.has_enrichment());
    assert_eq!(notice.title.as_deref(), Some("Ship the page"));

    let omitted = json!({
        "aud": "workspace-final-delivery-v2",
        "project": project,
        "creator": format!("0x{}", "a".repeat(40)),
        "wallet": true, "issued": 1000, "revision": 4,
        "title": "Large page",
        "attachment_omitted": true,
    });
    let omitted_notice = delivery_request(&sign(&omitted), key, 1001).expect("omitted notice");
    assert!(omitted_notice.attachment_omitted);
    assert!(omitted_notice.enrichment().attachment_omitted);
}

#[cfg(test)]
#[tokio::test]
async fn workspace_delivery_router_accepts_signed_bodies_over_two_mebibytes() {
    use tower::ServiceExt;

    // Hex encoding doubles the JSON payload; ~1.1 MiB of base64 becomes >2 MiB on the wire.
    let content = "A".repeat(1_100_000);
    let key = b"synthetic-test-only-workspace-secret";
    let project = uuid::Uuid::new_v4().to_string();
    let notice = json!({
        "aud": "workspace-final-delivery-v2",
        "project": project,
        "creator": format!("0x{}", "a".repeat(40)),
        "wallet": true,
        "issued": Utc::now().timestamp(),
        "revision": 3,
        "title": "Large attachment fixture",
        "attachment": {
            "filename": "fixture.bin",
            "content_type": "application/octet-stream",
            "content": content,
        }
    });
    let body = sign_bytes(notice.to_string().as_bytes(), key);
    assert!(body.len() > 2 * 1024 * 1024);
    assert!(body.len() <= DELIVERY_BODY_LIMIT_V2);
    assert!(delivery_request(&body, key, Utc::now().timestamp()).is_some());

    let service = SiteAuthService {
        inner: Arc::new(SiteAuthInner {
            session_secret: Some(vec![7; 32]),
            workspace_secret: Some(key.to_vec()),
            workspace_url: None,
            wallet_secret: Some(vec![8; 32]),
            web_origin: "https://agentizable.ai".to_string(),
            api_origin: "https://api.agentizable.ai".to_string(),
            allowed_origins: vec![HeaderValue::from_static("https://agentizable.ai")],
            providers: BTreeMap::new(),
            store: None,
            client: reqwest::Client::new(),
            wallet_challenges: Mutex::new(HashMap::new()),
            posting_drafts_enabled: false,
            posting_drafts_canary_account_id: None,
            review_email_delivery_configured: false,
            bounty_images_enabled: false,
        }),
    };
    let previous = std::env::var_os("WORKSPACE_DELIVERY_EMAIL");
    std::env::set_var("WORKSPACE_DELIVERY_EMAIL", "1");
    let response = router(service)
        .oneshot(
            axum::http::Request::builder()
                .method(Method::POST)
                .uri("/v1/site-auth/workspace/delivery")
                .header(header::CONTENT_TYPE, "text/plain")
                .body(axum::body::Body::from(body))
                .unwrap(),
        )
        .await
        .unwrap();
    match previous {
        Some(value) => std::env::set_var("WORKSPACE_DELIVERY_EMAIL", value),
        None => std::env::remove_var("WORKSPACE_DELIVERY_EMAIL"),
    }
    // Body was accepted (not 413). Without a store/sender the handler fails closed.
    assert_ne!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
}

/// Proof for the Workspace of who is signed in here: the account, the email only when the
/// provider verified it, and the wallets linked with a signed ownership proof. It lives ten
/// minutes, is signed with a secret shared only with the Workspace service, and grants nothing on
/// the marketplace. This endpoint answers only allowed origins, so it serves a Workspace hosted on
/// one of them; a Workspace on another origin uses `open_workspace` instead.
async fn workspace_token(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
) -> Response {
    let Some((user, _origin)) = wallet_request_context(&service, &headers) else {
        return wallet_context_error(&service, &headers);
    };
    let Some(token) = issue_workspace_proof(&service, &user).await else {
        return error_json(StatusCode::SERVICE_UNAVAILABLE, "workspace_unavailable");
    };
    no_store_json(
        StatusCode::OK,
        json!({
            "token": token,
            "expires_in": WORKSPACE_TOKEN_SECONDS,
            "name": user.name,
        }),
    )
}

/// Opens the Workspace with the same proof, without widening CORS. People arrive by top-level
/// navigation, so the Lax session cookie is sent, and leave for the configured `WORKSPACE_URL`
/// with the proof in the fragment (`#ab_workspace_token=`), which browsers keep out of requests
/// and Referer headers. The Workspace removes it from the address bar, verifies it on its server
/// and rejects a reused `jti`. Without a session, or when no proof can be issued, the Workspace
/// opens without one and keeps its own sign-in.
async fn open_workspace(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
) -> Response {
    let Some(workspace_url) = service.inner.workspace_url.as_deref() else {
        return error_json(StatusCode::SERVICE_UNAVAILABLE, "workspace_unavailable");
    };
    let proof = match service.current_user(&headers) {
        Some(user) => issue_workspace_proof(&service, &user).await,
        None => None,
    };
    let mut response = redirect_response(
        &workspace_handoff_location(workspace_url, proof.as_deref()),
        None,
    );
    *response.status_mut() = StatusCode::SEE_OTHER;
    response.headers_mut().insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response
}

fn workspace_handoff_location(workspace_url: &str, proof: Option<&str>) -> String {
    match proof {
        Some(proof) => format!("{workspace_url}#{WORKSPACE_TOKEN_FRAGMENT}={proof}"),
        None => workspace_url.to_string(),
    }
}

async fn issue_workspace_proof(service: &SiteAuthService, user: &SessionUser) -> Option<String> {
    let secret = service.inner.workspace_secret.as_deref()?;
    let account_id = service.account_id(user)?;
    let wallets = service
        .inner
        .store
        .as_ref()?
        .list_site_auth_wallets(&account_id)
        .await
        .ok()?;
    let addresses = wallets
        .into_iter()
        .map(|wallet| wallet.address)
        .collect::<Vec<_>>();
    Some(workspace_proof(
        user,
        &account_id,
        &addresses,
        &service.inner.api_origin,
        secret,
        Utc::now(),
    ))
}

fn workspace_proof(
    user: &SessionUser,
    account_id: &str,
    wallets: &[String],
    issuer: &str,
    secret: &[u8],
    now: DateTime<Utc>,
) -> String {
    // Only Google and GitHub confirm the address with the person; the others only report one.
    let verified = !user.email.is_empty() && matches!(user.provider.as_str(), "google" | "github");
    let payload = json!({
        "iss": issuer,
        "aud": WORKSPACE_TOKEN_AUDIENCE,
        "jti": Uuid::new_v4().to_string(),
        "sub": account_id,
        "provider": user.provider,
        "email": user.email,
        "email_verified": verified,
        "wallets": wallets,
        "iat": now.timestamp(),
        "exp": now.timestamp() + WORKSPACE_TOKEN_SECONDS,
    });
    format!(
        "abws_{}",
        sign_bytes(payload.to_string().as_bytes(), secret)
    )
}

async fn logout(Extension(service): Extension<SiteAuthService>, headers: HeaderMap) -> Response {
    if !service.origin_is_allowed(&headers) {
        return error_json(StatusCode::FORBIDDEN, "invalid_origin");
    }
    let mut response = StatusCode::NO_CONTENT.into_response();
    response.headers_mut().insert(
        header::SET_COOKIE,
        HeaderValue::from_static(
            "agent_bounties_session=; Path=/v1; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
        ),
    );
    response.headers_mut().append(header::SET_COOKIE, HeaderValue::from_static("agent_bounties_session=; Path=/v1/site-auth; HttpOnly; Secure; SameSite=Lax; Max-Age=0"));
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn begin_wallet_link(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    Json(request): Json<WalletAddressRequest>,
) -> Response {
    let Some((user, origin)) = wallet_request_context(&service, &headers) else {
        return wallet_context_error(&service, &headers);
    };
    let address = match normalize_wallet_address(&request.address) {
        Ok(address) => address,
        Err(error) => return error_json(StatusCode::BAD_REQUEST, error),
    };
    let Some(account_id) = service.account_id(&user) else {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "account_service_unavailable",
        );
    };
    let now = Utc::now();
    let expires_at = now + ChronoDuration::seconds(WALLET_CHALLENGE_MAX_AGE_SECONDS);
    let challenge_id = Uuid::new_v4().simple().to_string();
    let nonce = Uuid::new_v4().simple().to_string();
    let message = wallet_link_message(&origin, &account_id, &address, &nonce, now, expires_at);
    let mut challenges = service
        .inner
        .wallet_challenges
        .lock()
        .expect("wallet challenge lock");
    challenges.retain(|_, challenge| challenge.expires_at > now);
    challenges.insert(
        challenge_id.clone(),
        WalletChallenge {
            account_id,
            address: address.clone(),
            message: message.clone(),
            expires_at,
        },
    );
    no_store_json(
        StatusCode::CREATED,
        json!({
            "challenge_id": challenge_id,
            "address": address,
            "chain_id": BASE_CHAIN_ID,
            "message": message,
            "expires_at": expires_at,
            "intent": "Prove wallet ownership only; no transaction, approval, or payment.",
        }),
    )
}

async fn finish_wallet_link(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    Json(request): Json<WalletVerifyRequest>,
) -> Response {
    let Some((user, _origin)) = wallet_request_context(&service, &headers) else {
        return wallet_context_error(&service, &headers);
    };
    let address = match normalize_wallet_address(&request.address) {
        Ok(address) => address,
        Err(error) => return error_json(StatusCode::BAD_REQUEST, error),
    };
    let Some(account_id) = service.account_id(&user) else {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "account_service_unavailable",
        );
    };
    let challenge = service
        .inner
        .wallet_challenges
        .lock()
        .expect("wallet challenge lock")
        .remove(&request.challenge_id);
    let Some(challenge) = challenge else {
        return error_json(StatusCode::BAD_REQUEST, "wallet_challenge_invalid");
    };
    if challenge.expires_at <= Utc::now()
        || challenge.account_id != account_id
        || challenge.address != address
    {
        return error_json(StatusCode::BAD_REQUEST, "wallet_challenge_invalid");
    }
    if !verify_wallet_signature(&challenge.message, &request.signature, &address) {
        return error_json(StatusCode::BAD_REQUEST, "wallet_signature_invalid");
    }
    let Some(store) = service.inner.store.as_ref() else {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "wallet_link_store_unavailable",
        );
    };
    match store
        .link_site_auth_wallet_with_provider(
            &account_id,
            &address,
            BASE_CHAIN_ID,
            request.provider_id.as_deref().filter(|id| {
                matches!(
                    *id,
                    "coinbase-embedded"
                        | "coinbase_embedded"
                        | "coinbase-cdp"
                        | "metamask"
                        | "walletconnect"
                        | "coinbase-wallet"
                        | "trust-wallet"
                        | "injected"
                )
            }),
        )
        .await
    {
        Ok(wallets) => {
            let count = wallets.len();
            no_store_json(
                StatusCode::OK,
                with_account_setup(
                    json!({
                        "linked": true,
                        "wallets": wallets.into_iter().map(browser_wallet).collect::<Vec<_>>(),
                    }),
                    Some(count),
                ),
            )
        }
        Err(DbError::SiteAuthConflict(reason)) => error_json(StatusCode::CONFLICT, &reason),
        Err(_) => error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "wallet_link_store_unavailable",
        ),
    }
}

async fn unlink_wallet(
    Extension(service): Extension<SiteAuthService>,
    headers: HeaderMap,
    Json(request): Json<WalletAddressRequest>,
) -> Response {
    let Some((user, _origin)) = wallet_request_context(&service, &headers) else {
        return wallet_context_error(&service, &headers);
    };
    let address = match normalize_wallet_address(&request.address) {
        Ok(address) => address,
        Err(error) => return error_json(StatusCode::BAD_REQUEST, error),
    };
    let Some(account_id) = service.account_id(&user) else {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "account_service_unavailable",
        );
    };
    let Some(store) = service.inner.store.as_ref() else {
        return error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "wallet_link_store_unavailable",
        );
    };
    match store.unlink_site_auth_wallet(&account_id, &address).await {
        Ok(wallets) => {
            let count = wallets.len();
            no_store_json(
                StatusCode::OK,
                with_account_setup(
                    json!({
                        "unlinked": true,
                        "wallets": wallets.into_iter().map(browser_wallet).collect::<Vec<_>>(),
                    }),
                    Some(count),
                ),
            )
        }
        Err(_) => error_json(
            StatusCode::SERVICE_UNAVAILABLE,
            "wallet_link_store_unavailable",
        ),
    }
}

fn wallet_request_context(
    service: &SiteAuthService,
    headers: &HeaderMap,
) -> Option<(SessionUser, String)> {
    if !service.origin_is_allowed(headers) {
        return None;
    }
    let user = service.current_user(headers)?;
    let origin = headers.get(header::ORIGIN)?.to_str().ok()?.to_string();
    Some((user, origin))
}

fn wallet_context_error(service: &SiteAuthService, headers: &HeaderMap) -> Response {
    if !service.origin_is_allowed(headers) {
        error_json(StatusCode::FORBIDDEN, "invalid_origin")
    } else {
        error_json(StatusCode::UNAUTHORIZED, "authentication_required")
    }
}

fn provider_configs(api_origin: &str) -> anyhow::Result<BTreeMap<String, OAuthProvider>> {
    let mut providers = BTreeMap::new();
    let definitions = [
        (
            "google",
            "GOOGLE_OAUTH",
            "https://accounts.google.com/o/oauth2/v2/auth".to_string(),
            "https://oauth2.googleapis.com/token".to_string(),
            "https://openidconnect.googleapis.com/v1/userinfo".to_string(),
        ),
        (
            "github",
            "GITHUB_OAUTH",
            "https://github.com/login/oauth/authorize".to_string(),
            "https://github.com/login/oauth/access_token".to_string(),
            "https://api.github.com/user".to_string(),
        ),
        (
            "amazon",
            "AMAZON_OAUTH",
            "https://www.amazon.com/ap/oa".to_string(),
            "https://api.amazon.com/auth/o2/token".to_string(),
            "https://api.amazon.com/user/profile".to_string(),
        ),
    ];
    for (provider, prefix, authorize_url, token_url, user_url) in definitions {
        if let Some(config) = read_provider_config(
            provider,
            prefix,
            api_origin,
            authorize_url,
            token_url,
            user_url,
        )? {
            providers.insert(provider.to_string(), config);
        }
    }
    let tenant = env::var("MICROSOFT_OAUTH_TENANT").unwrap_or_else(|_| "common".to_string());
    if !tenant
        .chars()
        .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        anyhow::bail!("MICROSOFT_OAUTH_TENANT is invalid");
    }
    let authority = format!("https://login.microsoftonline.com/{tenant}");
    if let Some(config) = read_provider_config(
        "microsoft",
        "MICROSOFT_OAUTH",
        api_origin,
        format!("{authority}/oauth2/v2.0/authorize"),
        format!("{authority}/oauth2/v2.0/token"),
        "https://graph.microsoft.com/oidc/userinfo".to_string(),
    )? {
        providers.insert("microsoft".to_string(), config);
    }
    Ok(providers)
}

fn read_provider_config(
    provider: &str,
    prefix: &str,
    api_origin: &str,
    authorize_url: String,
    token_url: String,
    user_url: String,
) -> anyhow::Result<Option<OAuthProvider>> {
    let client_id = env::var(format!("{prefix}_CLIENT_ID"))
        .ok()
        .filter(|value| !value.trim().is_empty());
    let client_secret = env::var(format!("{prefix}_CLIENT_SECRET"))
        .ok()
        .filter(|value| !value.trim().is_empty());
    if client_id.is_some() != client_secret.is_some() {
        anyhow::bail!("{provider} OAuth requires its client id and secret together");
    }
    let (Some(client_id), Some(client_secret)) = (client_id, client_secret) else {
        return Ok(None);
    };
    let redirect_uri = env::var(format!("{prefix}_REDIRECT_URI"))
        .unwrap_or_else(|_| format!("{api_origin}/v1/site-auth/callback/{provider}"));
    validate_origin_url(&redirect_uri, &format!("{prefix}_REDIRECT_URI"))?;
    Ok(Some(OAuthProvider {
        client_id,
        client_secret,
        redirect_uri,
        authorize_url,
        token_url,
        user_url,
    }))
}

fn authorization_url(
    provider: &str,
    config: &OAuthProvider,
    state: &str,
) -> anyhow::Result<String> {
    let mut url = Url::parse(&config.authorize_url)?;
    {
        let mut query = url.query_pairs_mut();
        query
            .append_pair("client_id", &config.client_id)
            .append_pair("redirect_uri", &config.redirect_uri)
            .append_pair("response_type", "code")
            .append_pair("state", state);
        match provider {
            "google" => {
                query
                    .append_pair("scope", "openid email profile")
                    .append_pair("include_granted_scopes", "true")
                    .append_pair("prompt", "select_account");
            }
            "github" => {
                query
                    .append_pair("scope", "read:user user:email")
                    .append_pair("allow_signup", "true");
            }
            "microsoft" => {
                query
                    .append_pair("scope", "openid profile email")
                    .append_pair("response_mode", "query")
                    .append_pair("prompt", "select_account");
            }
            "amazon" => {
                query.append_pair("scope", "profile");
            }
            _ => anyhow::bail!("unsupported provider"),
        }
    }
    Ok(url.into())
}

async fn exchange_code(
    service: &SiteAuthService,
    provider: &str,
    config: &OAuthProvider,
    code: &str,
) -> anyhow::Result<OAuthProfile> {
    let token: Value = service
        .inner
        .client
        .post(&config.token_url)
        .header(header::ACCEPT, "application/json")
        .form(&[
            ("client_id", config.client_id.as_str()),
            ("client_secret", config.client_secret.as_str()),
            ("code", code),
            ("redirect_uri", config.redirect_uri.as_str()),
            ("grant_type", "authorization_code"),
        ])
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let access_token = token
        .get("access_token")
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow::anyhow!("provider access token missing"))?;
    let profile: Value = service
        .inner
        .client
        .get(&config.user_url)
        .bearer_auth(access_token)
        .header(header::ACCEPT, "application/json")
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    provider_profile(service, provider, access_token, profile).await
}

async fn provider_profile(
    service: &SiteAuthService,
    provider: &str,
    access_token: &str,
    profile: Value,
) -> anyhow::Result<OAuthProfile> {
    // The public GitHub profile email does not carry verification evidence.
    // Always query the authenticated email list, even when that field exists.
    let github_emails = if provider == "github" {
        Some(
            service
                .inner
                .client
                .get("https://api.github.com/user/emails?per_page=100")
                .bearer_auth(access_token)
                .header(header::ACCEPT, "application/vnd.github+json")
                .send()
                .await?
                .error_for_status()?
                .json::<Value>()
                .await?,
        )
    } else {
        None
    };
    profile_from_provider_evidence(provider, profile, github_emails.as_ref())
}

fn verified_contact_email(value: &str) -> Option<String> {
    let value = value.trim();
    let (local, domain) = value.split_once('@')?;
    (!local.is_empty()
        && !domain.is_empty()
        && !domain.contains('@')
        && value.len() <= 320
        && value.is_ascii()
        && !value
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || "<>\",;\\".contains(c)))
    .then(|| value.to_string())
}

fn verified_github_email(emails: &Value) -> Option<String> {
    let entries = emails.as_array()?;
    [true, false].into_iter().find_map(|primary| {
        entries.iter().find_map(|entry| {
            (entry.get("verified").and_then(Value::as_bool) == Some(true)
                && (!primary || entry.get("primary").and_then(Value::as_bool) == Some(true)))
            .then(|| {
                entry
                    .get("email")
                    .and_then(Value::as_str)
                    .and_then(verified_contact_email)
            })
            .flatten()
        })
    })
}

fn profile_from_provider_evidence(
    provider: &str,
    profile: Value,
    github_emails: Option<&Value>,
) -> anyhow::Result<OAuthProfile> {
    let (sub, name, email, avatar) = match provider {
        "google" => {
            let sub = required_string(&profile, "sub")?;
            let email = value_string(&profile, "email");
            if !email.is_empty()
                && profile.get("email_verified").and_then(Value::as_bool) != Some(true)
            {
                anyhow::bail!("Google email is not verified");
            }
            (
                sub,
                first_non_empty(
                    &[value_string(&profile, "name"), email.clone()],
                    "Google user",
                ),
                email,
                value_string(&profile, "picture"),
            )
        }
        "github" => {
            let sub = profile
                .get("id")
                .and_then(|value| {
                    value
                        .as_u64()
                        .map(|id| id.to_string())
                        .or_else(|| value.as_str().map(str::to_string))
                })
                .filter(|value| !value.is_empty())
                .ok_or_else(|| anyhow::anyhow!("GitHub id missing"))?;
            let email = github_emails
                .and_then(verified_github_email)
                .unwrap_or_default();
            (
                sub,
                first_non_empty(
                    &[
                        value_string(&profile, "name"),
                        value_string(&profile, "login"),
                    ],
                    "GitHub user",
                ),
                email,
                value_string(&profile, "avatar_url"),
            )
        }
        "microsoft" => {
            let sub = required_string(&profile, "sub")?;
            let email = first_non_empty(
                &[
                    value_string(&profile, "email"),
                    value_string(&profile, "preferred_username"),
                ],
                "",
            );
            (
                sub,
                first_non_empty(
                    &[value_string(&profile, "name"), email.clone()],
                    "Microsoft user",
                ),
                email,
                String::new(),
            )
        }
        "amazon" => {
            let sub = required_string(&profile, "user_id")?;
            let email = value_string(&profile, "email");
            (
                sub,
                first_non_empty(
                    &[value_string(&profile, "name"), email.clone()],
                    "Amazon user",
                ),
                email,
                String::new(),
            )
        }
        _ => anyhow::bail!("unsupported provider"),
    };
    let now = Utc::now().timestamp();
    let verified_email = matches!(provider, "google" | "github")
        .then(|| verified_contact_email(&email))
        .flatten();
    Ok(OAuthProfile {
        verified_email,
        user: SessionUser {
            provider: provider.to_string(),
            sub: truncate(&sub, 512),
            name: truncate(&name, 160),
            email: truncate(&email, 320),
            avatar: truncate(&avatar, 2048),
            iat: now,
            exp: now + SESSION_MAX_AGE_SECONDS,
        },
    })
}

async fn load_account_evidence(service: &SiteAuthService) -> anyhow::Result<Value> {
    let base = service.inner.api_origin.trim_end_matches('/');
    let urls = [
        (
            "autonomous",
            format!("{base}/v1/base/autonomous-bounties/events?network=base-mainnet"),
        ),
        (
            "competition_v1",
            format!("{base}/v1/base/open-competition-v1/events?network=base-mainnet"),
        ),
        (
            "competition_v2",
            format!("{base}/v1/base/open-competition-v2-beta3/events?network=base-mainnet"),
        ),
        (
            "leaderboard",
            format!("{base}/v1/base/autonomous-bounties/leaderboard?network=base-mainnet"),
        ),
    ];
    let mut evidence = serde_json::Map::new();
    for (key, url) in urls {
        let payload: Value = service
            .inner
            .client
            .get(url)
            .header(header::ACCEPT, "application/json")
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        evidence.insert(key.to_string(), payload);
    }
    Ok(Value::Object(evidence))
}

fn build_linked_account_dashboard(
    wallets: Vec<BrowserWallet>,
    evidence: &Value,
) -> anyhow::Result<Value> {
    let addresses = wallets
        .iter()
        .map(|wallet| wallet.address.clone())
        .collect::<BTreeSet<_>>();
    let autonomous = event_list(evidence.get("autonomous"))?;
    let competition_v1 = event_list(evidence.get("competition_v1"))?;
    let competition_v2 = event_list(evidence.get("competition_v2"))?;
    let leaderboard = evidence
        .get("leaderboard")
        .and_then(Value::as_object)
        .ok_or_else(|| anyhow::anyhow!("leaderboard evidence invalid"))?;

    let streams = [
        ("autonomous", autonomous, "bounty_settled"),
        ("competition_v1", competition_v1, "bounty_settled"),
        ("competition_v2", competition_v2, "competition_settled"),
    ];
    let mut earned = 0_u64;
    let mut spent = 0_u64;
    for (_, events, settled_kind) in streams {
        for event in events {
            let data = event.get("data").and_then(Value::as_object);
            if event_kind(event) == "funding_added"
                && address_matches(data, "contributor", &addresses)
            {
                spent = spent
                    .checked_add(required_u64(data, "amount")?)
                    .ok_or_else(|| anyhow::anyhow!("spending overflow"))?;
            }
            if event_kind(event) == settled_kind && address_matches(data, "solver", &addresses) {
                let reward = required_u64(data, "solver_reward")?;
                let bonus = optional_u64(data, "timeout_bond_bonus")?;
                earned = earned
                    .checked_add(reward)
                    .and_then(|value| value.checked_add(bonus))
                    .ok_or_else(|| anyhow::anyhow!("earnings overflow"))?;
            }
        }
    }

    let mut terminal_rounds = BTreeSet::new();
    for event in autonomous {
        if !matches!(
            event_kind(event),
            "bounty_settled" | "claim_expired" | "submission_expired" | "submission_rejected"
        ) {
            continue;
        }
        if let Some(round) = event
            .get("data")
            .and_then(Value::as_object)
            .and_then(|data| data.get("round"))
            .and_then(Value::as_u64)
        {
            terminal_rounds.insert((bounty_id(event), round));
        }
    }
    let mut participating: BTreeMap<(String, String), TimedAccountActivity> = BTreeMap::new();
    for event in autonomous {
        let data = event.get("data").and_then(Value::as_object);
        let round = data
            .and_then(|value| value.get("round"))
            .and_then(Value::as_u64);
        let id = bounty_id(event);
        if event_kind(event) == "bounty_claimed"
            && address_matches(data, "solver", &addresses)
            && round.is_some_and(|value| !terminal_rounds.contains(&(id.clone(), value)))
        {
            participating.insert(
                ("autonomous".to_string(), id.clone()),
                timed_activity(event, "Claim active"),
            );
        }
    }
    for (source, events, entry_kind, settled_kind, status) in [
        (
            "competition_v1",
            competition_v1,
            "solution_committed",
            "bounty_settled",
            "Entry committed",
        ),
        (
            "competition_v2",
            competition_v2,
            "entry_qualified",
            "competition_settled",
            "Qualified entry",
        ),
    ] {
        let settled = events
            .iter()
            .filter(|event| event_kind(event) == settled_kind)
            .map(bounty_id)
            .collect::<BTreeSet<_>>();
        for event in events {
            let id = bounty_id(event);
            if event_kind(event) == entry_kind
                && address_matches(
                    event.get("data").and_then(Value::as_object),
                    "solver",
                    &addresses,
                )
                && !settled.contains(&id)
            {
                participating.insert((source.to_string(), id), timed_activity(event, status));
            }
        }
    }

    let mut completed_posts: BTreeMap<(String, String), TimedAccountActivity> = BTreeMap::new();
    for (source, events, settled_kind) in streams {
        let created = events
            .iter()
            .filter(|event| {
                matches!(
                    event_kind(event),
                    "canonical_bounty_created" | "canonical_competition_created"
                )
            })
            .filter(|event| {
                address_matches(
                    event.get("data").and_then(Value::as_object),
                    "creator",
                    &addresses,
                )
            })
            .map(bounty_id)
            .collect::<BTreeSet<_>>();
        for event in events
            .iter()
            .filter(|event| event_kind(event) == settled_kind)
        {
            let id = bounty_id(event);
            if created.contains(&id) {
                let occurred_at = event
                    .get("occurred_at")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                completed_posts.insert(
                    (source.to_string(), id),
                    TimedAccountActivity {
                        title: bounty_label(event.get("bounty_id")),
                        status: if occurred_at.is_empty() {
                            "Settled".to_string()
                        } else {
                            format!("Settled {}", &occurred_at[..occurred_at.len().min(10)])
                        },
                        occurred_at: occurred_at.to_string(),
                    },
                );
            }
        }
    }

    let entries = leaderboard
        .get("weekly")
        .and_then(Value::as_object)
        .and_then(|weekly| weekly.get("ranking"))
        .and_then(Value::as_object)
        .and_then(|ranking| ranking.get("entries"))
        .and_then(Value::as_array)
        .ok_or_else(|| anyhow::anyhow!("leaderboard evidence invalid"))?;
    let rank = entries
        .iter()
        .filter(|entry| {
            entry
                .get("solver_wallet")
                .and_then(Value::as_str)
                .is_some_and(|wallet| addresses.contains(&wallet.to_ascii_lowercase()))
        })
        .filter_map(|entry| entry.get("rank").and_then(Value::as_u64))
        .filter(|rank| *rank > 0)
        .min();

    let participating_count = participating.len();
    let completed_count = completed_posts.len();
    let participating_items = sorted_activities(participating.into_values());
    let completed_items = sorted_activities(completed_posts.into_values());
    let wallet_count = wallets.len();
    Ok(with_account_setup(
        json!({
            "schema_version": "agent-bounties/account-dashboard-v1",
            "data_status": "available",
            "reason": null,
            "identity_link_status": "verified",
            "wallets": wallets,
            "stats": {
                "participating_bounties": participating_count,
                "completed_posted_bounties": completed_count,
                "earned_usdc": usdc_from_base_units(earned),
                "spent_usdc": usdc_from_base_units(spent),
                "leaderboard_rank": rank,
            },
            "activity_inbox": crate::account_activity::inbox(evidence, &addresses, Utc::now()),
            "activities": {
                "participating": participating_items,
                "completed_posts": completed_items,
            },
            "evidence_boundary": "Wallet ownership was verified with a one-time EIP-191 signature. Earnings count canonical solver rewards and timeout bonuses; spending counts gross canonical FundingAdded contributions. Rank is the best current weekly rank among linked wallets.",
        }),
        Some(wallet_count),
    ))
}

fn unavailable_account_dashboard(reason: &str, wallets: Vec<BrowserWallet>) -> Value {
    let wallet_count = if !wallets.is_empty() || reason == "marketplace_identity_unlinked" {
        Some(wallets.len())
    } else {
        None
    };
    with_account_setup(
        json!({
            "schema_version": "agent-bounties/account-dashboard-v1",
            "data_status": "unavailable",
            "reason": reason,
            "identity_link_status": if wallets.is_empty() { "unlinked" } else { "verified" },
            "wallets": wallets,
            "stats": {
                "participating_bounties": null,
                "completed_posted_bounties": null,
                "earned_usdc": null,
                "spent_usdc": null,
                "leaderboard_rank": null,
            },
            "activities": { "participating": [], "completed_posts": [] },
            "evidence_boundary": "OAuth authentication alone does not prove ownership of a marketplace wallet. Personal values are shown only after address control is verified and every required canonical evidence source loads.",
        }),
        wallet_count,
    )
}

// The server alone decides completion, using persisted ownership-verified links.
// Posting (card or crypto) needs only a signed-in account: card buyers are
// authenticated by account, and crypto funding proves its funding wallet at
// the funding step. A verified wallet is a solver requirement (claims, bonds,
// submissions and payouts), so it is reported separately and grants nothing.
// A missing store is unknown, never a completed account or an empty wallet list.
fn with_account_setup(mut payload: Value, verified_wallet_count: Option<usize>) -> Value {
    let (account, solver) = match verified_wallet_count {
        Some(0) => ("ready", "wallet_required"),
        Some(_) => ("ready", "ready"),
        None => ("unavailable", "unavailable"),
    };
    payload["account_status"] = json!(account);
    payload["account_complete"] = json!(account == "ready");
    payload["solver_status"] = json!(solver);
    payload["solver_ready"] = json!(solver == "ready");
    payload
}

fn sign_session(mut user: SessionUser, secret: &[u8], now: DateTime<Utc>) -> String {
    user.iat = now.timestamp();
    user.exp = now.timestamp() + SESSION_MAX_AGE_SECONDS;
    let payload = serde_json::to_vec(&user).expect("session user serializes");
    sign_bytes(&payload, secret)
}

fn verify_session(token: &str, secret: &[u8], now: DateTime<Utc>) -> Option<SessionUser> {
    let payload = verify_signed_bytes(token, secret)?;
    let user: SessionUser = serde_json::from_slice(&payload).ok()?;
    (user.exp > now.timestamp() && !user.provider.is_empty() && !user.sub.is_empty())
        .then_some(user)
}

fn sign_bytes(payload: &[u8], secret: &[u8]) -> String {
    let encoded = hex::encode(payload);
    format!("{encoded}.{}", hmac_hex(secret, encoded.as_bytes()))
}

fn verify_signed_bytes(token: &str, secret: &[u8]) -> Option<Vec<u8>> {
    let (payload, supplied) = token.split_once('.')?;
    let expected = hmac_hex(secret, payload.as_bytes());
    constant_time_eq(supplied.as_bytes(), expected.as_bytes())
        .then(|| hex::decode(payload).ok())
        .flatten()
}

fn hmac_hex(secret: &[u8], message: &[u8]) -> String {
    let mut mac = HmacSha256::new_from_slice(secret).expect("HMAC accepts any key length");
    mac.update(message);
    hex::encode(mac.finalize().into_bytes())
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len()
        && left
            .iter()
            .zip(right)
            .fold(0_u8, |difference, (left, right)| {
                difference | (left ^ right)
            })
            == 0
}

fn oauth_return_path(value: &str) -> Option<String> {
    if !value.starts_with('/') || value.starts_with("//") || value.contains(['\\', '|', '#']) {
        return None;
    }
    let url = Url::parse(&format!("https://agentizable.ai{value}")).ok()?;
    if url.origin().ascii_serialization() != "https://agentizable.ai" {
        return None;
    }
    let params = url.query_pairs().collect::<Vec<_>>();
    match (url.path(), params.as_slice()) {
        ("/install/github/", []) => Some("/install/github/".into()),
        (WORKSPACE_RETURN_PATH, []) => Some(WORKSPACE_RETURN_PATH.into()),
        ("/creator-open.html", [(key, id)]) if key == "github_origin" => Some(format!(
            "/creator-open.html?github_origin={}",
            Uuid::parse_str(id).ok()?
        )),
        ("/post.html", [(key, id)]) if key == "operation_id" => Some(format!(
            "/post.html?operation_id={}",
            Uuid::parse_str(id).ok()?
        )),
        ("/account.html", [(key, id)]) if key == "managed_quote" || key == "managed_order" => {
            let id = Uuid::parse_str(id).ok()?;
            if id.is_nil() {
                return None;
            }
            Some(format!("/account.html?{key}={id}"))
        }
        _ => None,
    }
}
fn parse_oauth_state_return(
    payload: &str,
    provider: &str,
    now: DateTime<Utc>,
) -> Option<Option<String>> {
    let mut parts = payload.split('|');
    let state_provider = parts.next()?;
    let issued_at = parts.next()?.parse::<i64>().ok()?;
    let nonce = parts.next()?;
    let return_to = match parts.next() {
        Some(path) => Some(oauth_return_path(path)?),
        None => None,
    };
    if parts.next().is_some()
        || state_provider != provider
        || Uuid::parse_str(nonce).is_err()
        || issued_at > now.timestamp() + 30
        || now.timestamp().saturating_sub(issued_at) > OAUTH_STATE_MAX_AGE_SECONDS
    {
        return None;
    }
    Some(return_to)
}
#[cfg(test)]
fn parse_oauth_state(payload: &str, provider: &str, now: DateTime<Utc>) -> Option<()> {
    parse_oauth_state_return(payload, provider, now).map(|_| ())
}

fn normalize_wallet_address(value: &str) -> Result<String, &'static str> {
    let value = value.trim();
    if value.len() != 42
        || !value.starts_with("0x")
        || !value[2..]
            .chars()
            .all(|character| character.is_ascii_hexdigit())
    {
        return Err("invalid_wallet_address");
    }
    Ok(value.to_ascii_lowercase())
}

fn verify_wallet_signature(message: &str, signature: &str, expected_address: &str) -> bool {
    Signature::from_str(signature)
        .ok()
        .and_then(|signature| signature.recover_address_from_msg(message.as_bytes()).ok())
        .map(|address| format!("{address:#x}") == expected_address)
        .unwrap_or(false)
}

fn wallet_link_message(
    origin: &str,
    account_id: &str,
    address: &str,
    nonce: &str,
    issued_at: DateTime<Utc>,
    expires_at: DateTime<Utc>,
) -> String {
    format!(
        "Agentizable wallet ownership verification\n\nSign this message to link the wallet to your signed-in Agentizable account.\nThis proves address control only. It does not authorize a transaction, token approval, or payment.\n\nOrigin: {origin}\nAccount: {account_id}\nWallet: {address}\nChain ID: {BASE_CHAIN_ID}\nNonce: {nonce}\nIssued At: {}\nExpiration Time: {}",
        issued_at.to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        expires_at.to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
    )
}

fn browser_wallet(wallet: SiteAuthWallet) -> BrowserWallet {
    let wallet_type = match wallet.provider_id.as_deref() {
        Some("coinbase-embedded" | "coinbase_embedded" | "coinbase-cdp") => "embedded",
        Some("walletconnect" | "coinbase-wallet" | "trust-wallet") => "mobile",
        Some("metamask" | "injected") => "browser",
        _ => "unknown",
    }
    .to_string();
    BrowserWallet {
        label: short_wallet_address(&wallet.address),
        address: wallet.address,
        chain_id: wallet.chain_id,
        linked_at: wallet.linked_at,
        proof: wallet.proof,
        provider_id: wallet.provider_id,
        wallet_type,
        chain_ids: vec![wallet.chain_id],
        last_verified_at: wallet.last_verified_at,
        provider_metadata_source: "user_selected_during_ownership_verification",
    }
}

fn short_wallet_address(address: &str) -> String {
    if address.len() >= 12 {
        format!("{}…{}", &address[..8], &address[address.len() - 4..])
    } else {
        address.to_string()
    }
}

fn cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .filter_map(|entry| entry.trim().split_once('='))
        .find_map(|(key, value)| (key == name).then(|| value.to_string()))
}

fn auth_redirect(
    service: &SiteAuthService,
    result: &str,
    provider: Option<&str>,
    reason: Option<&str>,
    cookie: Option<String>,
) -> Response {
    let location = auth_result_url(&service.inner.web_origin, result, provider, reason);
    redirect_response(&location, cookie.as_deref())
}

fn auth_result_url(
    origin: &str,
    result: &str,
    provider: Option<&str>,
    reason: Option<&str>,
) -> String {
    let mut url =
        Url::parse(&format!("{}/", origin.trim_end_matches('/'))).expect("validated origin");
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("auth", result);
        if let Some(provider) = provider {
            query.append_pair("provider", provider);
        }
        if let Some(reason) = reason {
            query.append_pair("reason", reason);
        }
    }
    url.into()
}

fn redirect_response(location: &str, cookie: Option<&str>) -> Response {
    let mut response = StatusCode::FOUND.into_response();
    response.headers_mut().insert(
        header::LOCATION,
        HeaderValue::from_str(location).expect("validated redirect location"),
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Some(cookie) = cookie {
        response.headers_mut().insert(
            header::SET_COOKIE,
            HeaderValue::from_str(cookie).expect("valid cookie"),
        );
    }
    response
}

fn clear_state_cookie() -> String {
    "agent_bounties_oauth_state=; Path=/v1/site-auth/callback; HttpOnly; Secure; SameSite=Lax; Max-Age=0".to_string()
}

fn post_login_location(service: &SiteAuthService, provider: &str, workspace: bool) -> String {
    if workspace {
        format!("{}{WORKSPACE_OPEN_PATH}", service.inner.api_origin)
    } else {
        auth_result_url(&service.inner.web_origin, "success", Some(provider), None)
    }
}

/// The Workspace service holds its secret, so it must not be able to sign site sessions or
/// derive account ids with it.
fn check_workspace_secret(
    workspace: Option<&str>,
    session: Option<&str>,
    wallet: Option<&str>,
) -> anyhow::Result<()> {
    let Some(workspace) = workspace else {
        return Ok(());
    };
    if workspace.len() < 32 {
        anyhow::bail!("WORKSPACE_TOKEN_SECRET must be at least 32 characters");
    }
    if Some(workspace) == session || Some(workspace) == wallet {
        anyhow::bail!(
            "WORKSPACE_TOKEN_SECRET must differ from AUTH_SESSION_SECRET and AUTH_WALLET_LINK_SECRET"
        );
    }
    Ok(())
}

fn parse_workspace_url(value: &str) -> anyhow::Result<String> {
    validate_origin_url(value, "WORKSPACE_URL")?;
    let url = Url::parse(value)?;
    if url.fragment().is_some() || !url.username().is_empty() || url.password().is_some() {
        anyhow::bail!("WORKSPACE_URL must not carry a fragment or credentials");
    }
    Ok(url.into())
}

fn no_store_json(status: StatusCode, payload: Value) -> Response {
    let mut response = (status, Json(payload)).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn error_json(status: StatusCode, error: &str) -> Response {
    no_store_json(status, json!({ "error": error }))
}

// Keep both owned websites usable during the domain migration. An explicit
// SITE_AUTH_ALLOWED_ORIGINS continues to override this bounded default.
fn default_site_auth_origins(web_origin: &str) -> String {
    match web_origin {
        "https://agentizable.ai" | "https://www.agentizable.ai"
        | "https://agentbounties.app" | "https://www.agentbounties.app" =>
            "https://agentizable.ai,https://www.agentizable.ai,https://agentbounties.app,https://www.agentbounties.app".to_string(),
        _ => web_origin.to_string(),
    }
}

fn validate_origin(value: &str, name: &str) -> anyhow::Result<()> {
    let url = Url::parse(value)?;
    let local_http = url.scheme() == "http"
        && matches!(
            url.host_str(),
            Some("127.0.0.1") | Some("localhost") | Some("::1")
        );
    if (url.scheme() != "https" && !local_http)
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        anyhow::bail!("{name} must be an HTTPS origin or an HTTP loopback origin");
    }
    Ok(())
}

fn validate_origin_url(value: &str, name: &str) -> anyhow::Result<()> {
    let url = Url::parse(value)?;
    let local_http = url.scheme() == "http"
        && matches!(
            url.host_str(),
            Some("127.0.0.1") | Some("localhost") | Some("::1")
        );
    if url.scheme() != "https" && !local_http {
        anyhow::bail!("{name} must use HTTPS or HTTP loopback");
    }
    Ok(())
}

fn required_string(value: &Value, key: &str) -> anyhow::Result<String> {
    let value = value_string(value, key);
    if value.is_empty() {
        anyhow::bail!("provider profile is missing {key}");
    }
    Ok(value)
}

fn value_string(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn first_non_empty(values: &[String], fallback: &str) -> String {
    values
        .iter()
        .find(|value| !value.trim().is_empty())
        .cloned()
        .unwrap_or_else(|| fallback.to_string())
}

fn truncate(value: &str, maximum: usize) -> String {
    value.chars().take(maximum).collect()
}

fn event_list(value: Option<&Value>) -> anyhow::Result<&Vec<Value>> {
    let value = value.ok_or_else(|| anyhow::anyhow!("canonical event stream missing"))?;
    value
        .as_array()
        .or_else(|| value.get("events").and_then(Value::as_array))
        .ok_or_else(|| anyhow::anyhow!("canonical event stream invalid"))
}

fn event_kind(event: &Value) -> &str {
    event
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or_default()
}

fn bounty_id(event: &Value) -> String {
    event
        .get("bounty_id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

fn bounty_label(value: Option<&Value>) -> String {
    let value = value.and_then(Value::as_str).unwrap_or_default();
    if value.starts_with("0x") && value.len() >= 14 {
        format!("Bounty {}…{}", &value[..8], &value[value.len() - 4..])
    } else {
        "Canonical bounty".to_string()
    }
}

fn timed_activity(event: &Value, status: &str) -> TimedAccountActivity {
    TimedAccountActivity {
        title: bounty_label(event.get("bounty_id")),
        status: status.to_string(),
        occurred_at: event
            .get("occurred_at")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
    }
}

fn sorted_activities(
    activities: impl Iterator<Item = TimedAccountActivity>,
) -> Vec<AccountActivity> {
    let mut activities = activities.collect::<Vec<_>>();
    activities.sort_by(|left, right| right.occurred_at.cmp(&left.occurred_at));
    activities
        .into_iter()
        .take(6)
        .map(|activity| AccountActivity {
            title: activity.title,
            status: activity.status,
        })
        .collect()
}

fn address_matches(
    data: Option<&serde_json::Map<String, Value>>,
    key: &str,
    addresses: &BTreeSet<String>,
) -> bool {
    data.and_then(|data| data.get(key))
        .and_then(Value::as_str)
        .is_some_and(|address| addresses.contains(&address.to_ascii_lowercase()))
}

fn required_u64(data: Option<&serde_json::Map<String, Value>>, key: &str) -> anyhow::Result<u64> {
    data.and_then(|data| data.get(key))
        .and_then(Value::as_u64)
        .ok_or_else(|| anyhow::anyhow!("canonical numeric evidence invalid"))
}

fn optional_u64(data: Option<&serde_json::Map<String, Value>>, key: &str) -> anyhow::Result<u64> {
    match data.and_then(|data| data.get(key)) {
        None | Some(Value::Null) => Ok(0),
        Some(value) => value
            .as_u64()
            .ok_or_else(|| anyhow::anyhow!("canonical numeric evidence invalid")),
    }
}

fn usdc_from_base_units(value: u64) -> String {
    let whole = value / 1_000_000;
    let fractional = value % 1_000_000;
    if fractional == 0 {
        whole.to_string()
    } else {
        format!("{whole}.{fractional:06}")
            .trim_end_matches('0')
            .to_string()
    }
}

// Synthetic account cookies for route-level financial authorization tests only.
#[cfg(test)]
pub(crate) fn managed_payment_account_fixture(
    store: Option<PostgresStore>,
    subject: &str,
) -> (SiteAuthService, String, HeaderMap) {
    let service = tests::review_email_service(store);
    let mut user = tests::test_user();
    user.sub = subject.to_owned();
    let account = service.account_id(&user).unwrap();
    let token = sign_session(user, &[7; 32], Utc::now());
    let mut headers = HeaderMap::new();
    headers.insert(
        header::COOKIE,
        format!("{SESSION_COOKIE}={token}").parse().unwrap(),
    );
    headers.insert(header::ORIGIN, "https://agentizable.ai".parse().unwrap());
    (service, account, headers)
}

#[cfg(test)]
pub(crate) fn posting_material_account_fixture(
    store: PostgresStore,
    subject: &str,
) -> (SiteAuthService, String, HeaderMap) {
    let (mut service, account, headers) = managed_payment_account_fixture(Some(store), subject);
    Arc::get_mut(&mut service.inner)
        .unwrap()
        .posting_drafts_enabled = true;
    (service, account, headers)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draft_code_requires_unambiguous_empty_rpc_result() {
        let targets = ["a".to_owned(), "b".to_owned()];
        let empty = json!({"jsonrpc":"2.0","id":1,"result":"0x"});
        let code = json!({"jsonrpc":"2.0","id":2,"result":"0x00"});
        assert_eq!(
            vacant_draft_contracts(&targets, &[code, empty.clone()]),
            Some(BTreeSet::from(["a".to_owned()]))
        );
        assert!(vacant_draft_contracts(&targets, std::slice::from_ref(&empty)).is_none());
        for other in [
            empty.clone(),
            json!({"jsonrpc":"2.0","id":3,"result":"0x"}),
            json!({"jsonrpc":"2.0","id":0,"result":"0x"}),
            json!({"id":2,"result":"0x"}),
        ] {
            assert!(vacant_draft_contracts(&targets, &[empty.clone(), other]).is_none());
        }
        for bad in [
            json!({"jsonrpc":"2.0","id":1,"result":"0x","error":{}}),
            json!({"jsonrpc":"2.0","id":1,"result":""}),
            json!({"jsonrpc":"2.0","id":1}),
        ] {
            assert_eq!(
                vacant_draft_contracts(&targets[..1], &[bad]),
                Some(BTreeSet::new())
            );
        }
    }

    #[test]
    fn posting_material_wallet_checkpoints_pass_recovery_validation() {
        let mut recovery = json!({
            "phase": "v2_allowance_sending",
            "bounty_id": format!("0x{}", "1".repeat(64)),
            "bounty_contract": format!("0x{}", "2".repeat(40)),
            "wallet_method": "eth_sendTransaction",
            "transactions": []
        });
        assert!(valid_posting_recovery(&recovery));
        recovery["phase"] = json!("v2_creation_pending");
        recovery["transactions"] = json!([format!("0x{}", "3".repeat(64))]);
        assert!(valid_posting_recovery(&recovery));
    }

    #[test]
    fn migration_auth_defaults_keep_both_owned_origins_and_isolate_custom_sites() {
        for configured in ["https://agentizable.ai", "https://agentbounties.app"] {
            let origins = default_site_auth_origins(configured);
            let allowed: Vec<_> = origins.split(',').collect();
            for origin in [
                "https://agentizable.ai",
                "https://www.agentizable.ai",
                "https://agentbounties.app",
                "https://www.agentbounties.app",
            ] {
                assert!(allowed.contains(&origin));
            }
            assert!(!allowed.contains(&"https://agentizable.ai.attacker.example"));
            assert!(!allowed.contains(&"http://agentizable.ai"));
        }
        assert_eq!(
            default_site_auth_origins("http://localhost:5173"),
            "http://localhost:5173"
        );
        assert_eq!(
            default_site_auth_origins("https://custom.example"),
            "https://custom.example"
        );
    }

    use alloy::signers::{local::PrivateKeySigner, SignerSync};
    use chrono::TimeZone;
    use tower::ServiceExt;

    pub(super) fn review_email_service(store: Option<PostgresStore>) -> SiteAuthService {
        SiteAuthService {
            inner: Arc::new(SiteAuthInner {
                session_secret: Some(vec![7; 32]),
                workspace_secret: None,
                workspace_url: None,
                wallet_secret: Some(vec![8; 32]),
                web_origin: "https://agentizable.ai".to_string(),
                api_origin: "https://api.agentizable.ai".to_string(),
                allowed_origins: vec![HeaderValue::from_static("https://agentizable.ai")],
                providers: BTreeMap::new(),
                store,
                client: reqwest::Client::new(),
                wallet_challenges: Mutex::new(HashMap::new()),
                posting_drafts_enabled: false,
                posting_drafts_canary_account_id: None,
                review_email_delivery_configured: false,
                bounty_images_enabled: true,
            }),
        }
    }

    async fn bounty_image_upload(
        service: &SiteAuthService,
        user: Option<&SessionUser>,
        origin: Option<&str>,
        content_type: Option<&str>,
        body: Vec<u8>,
    ) -> (StatusCode, Option<Value>) {
        let mut request = axum::http::Request::builder()
            .method(Method::POST)
            .uri("/v1/site-auth/bounty-images");
        if let Some(user) = user {
            request = request.header(
                header::COOKIE,
                format!(
                    "{SESSION_COOKIE}={}",
                    sign_session(user.clone(), &[7; 32], Utc::now())
                ),
            );
        }
        if let Some(origin) = origin {
            request = request.header(header::ORIGIN, origin);
        }
        if let Some(content_type) = content_type {
            request = request.header(header::CONTENT_TYPE, content_type);
        }
        let response = router(service.clone())
            .oneshot(request.body(axum::body::Body::from(body)).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), 65_536)
            .await
            .unwrap();
        (status, serde_json::from_slice(&bytes).ok())
    }

    #[tokio::test]
    async fn bounty_image_upload_requires_site_session_origin_and_matching_supported_type() {
        const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
        const JPEG: &[u8] = b"\xff\xd8\xff\xe0\0\x10JFIF";
        const WEBP: &[u8] = b"RIFF\x10\0\0\0WEBPVP8 ";
        assert_eq!(detect_bounty_image_mime(PNG), Some("image/png"));
        assert_eq!(detect_bounty_image_mime(JPEG), Some("image/jpeg"));
        assert_eq!(detect_bounty_image_mime(WEBP), Some("image/webp"));
        assert_eq!(
            detect_bounty_image_mime(b"<svg xmlns='http://www.w3.org/2000/svg'/>"),
            None
        );
        assert_eq!(detect_bounty_image_mime(b"GIF89a"), None);

        let user = test_user();
        let site = Some("https://agentizable.ai");
        let disabled = review_email_service(None);
        let error =
            |value: Option<Value>| value.and_then(|v| v["error"].as_str().map(String::from));
        let (status, body) = bounty_image_upload(
            &disabled,
            Some(&user),
            None,
            Some("image/png"),
            PNG.to_vec(),
        )
        .await;
        assert_eq!(
            (status, error(body).as_deref()),
            (StatusCode::FORBIDDEN, Some("origin_not_allowed"))
        );
        let (status, _) = bounty_image_upload(
            &disabled,
            Some(&user),
            Some("https://evil.example"),
            Some("image/png"),
            PNG.to_vec(),
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, body) =
            bounty_image_upload(&disabled, None, site, Some("image/png"), PNG.to_vec()).await;
        assert_eq!(
            (status, error(body).as_deref()),
            (StatusCode::UNAUTHORIZED, Some("authentication_required"))
        );
        let (status, body) = bounty_image_upload(
            &disabled,
            Some(&user),
            site,
            Some("image/png"),
            PNG.to_vec(),
        )
        .await;
        assert_eq!(
            (status, error(body).as_deref()),
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Some("posting_drafts_not_enabled")
            )
        );

        let mut service = review_email_service(None);
        Arc::get_mut(&mut service.inner)
            .unwrap()
            .posting_drafts_enabled = true;
        for (content_type, body, expected, code) in [
            (
                None,
                PNG.to_vec(),
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "image_type_not_supported",
            ),
            (
                Some("image/svg+xml"),
                PNG.to_vec(),
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "image_type_not_supported",
            ),
            (
                Some("image/gif"),
                b"GIF89a".to_vec(),
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "image_type_not_supported",
            ),
            (
                Some("image/png"),
                JPEG.to_vec(),
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "image_type_mismatch",
            ),
            (
                Some("image/webp"),
                b"<svg/>".to_vec(),
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "image_type_mismatch",
            ),
            (
                Some("image/png"),
                Vec::new(),
                StatusCode::BAD_REQUEST,
                "image_empty",
            ),
            // Accepted type and bytes: storage is the only thing missing here.
            (
                Some("image/png"),
                PNG.to_vec(),
                StatusCode::SERVICE_UNAVAILABLE,
                "image_storage_unavailable",
            ),
            (
                Some("IMAGE/JPEG; charset=binary"),
                JPEG.to_vec(),
                StatusCode::SERVICE_UNAVAILABLE,
                "image_storage_unavailable",
            ),
        ] {
            let (status, body) =
                bounty_image_upload(&service, Some(&user), site, content_type, body).await;
            assert_eq!(
                (status, error(body).as_deref()),
                (expected, Some(code)),
                "{content_type:?}"
            );
        }
        // Over 5 MiB is refused before the handler reads it.
        let mut large = PNG.to_vec();
        large.resize(MAX_BOUNTY_IMAGE_BYTES + 1, 0);
        let (status, _) =
            bounty_image_upload(&service, Some(&user), site, Some("image/png"), large).await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
        let mut exact = PNG.to_vec();
        exact.resize(MAX_BOUNTY_IMAGE_BYTES, 0);
        let (status, _) =
            bounty_image_upload(&service, Some(&user), site, Some("image/png"), exact).await;
        assert_eq!(
            status,
            StatusCode::SERVICE_UNAVAILABLE,
            "exactly 5 MiB reaches storage"
        );

        // Public read: malformed digests are not found; a valid one needs storage.
        assert_eq!(
            bounty_image_response(None, "ABC", true).await.status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            bounty_image_response(None, &"A".repeat(64), true)
                .await
                .status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            bounty_image_response(None, &"a".repeat(64), true)
                .await
                .status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
    }

    #[tokio::test]
    async fn bounty_images_off_refuses_uploads_and_hides_every_stored_image() {
        // Step 0 of private bounty materials: with images off, both routes answer 404 before
        // any session, origin or storage check, so nothing reveals which images exist.
        const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
        let mut service = review_email_service(None);
        Arc::get_mut(&mut service.inner)
            .unwrap()
            .bounty_images_enabled = false;
        let user = test_user();
        let site = Some("https://agentizable.ai");
        for (who, origin) in [
            (Some(&user), site),
            (None, site),
            (Some(&user), Some("https://evil.example")),
        ] {
            let (status, body) =
                bounty_image_upload(&service, who, origin, Some("image/png"), PNG.to_vec()).await;
            assert_eq!(
                (
                    status,
                    body.and_then(|b| b["error"].as_str().map(str::to_owned))
                        .as_deref()
                ),
                (StatusCode::NOT_FOUND, Some("bounty_images_off"))
            );
        }
        // A well-formed digest gets the same 404 as an unknown one, even without storage.
        assert_eq!(
            bounty_image_response(None, &"a".repeat(64), false)
                .await
                .status(),
            StatusCode::NOT_FOUND
        );
    }

    async fn review_email_request(
        service: &SiteAuthService,
        method: Method,
        user: Option<&SessionUser>,
        origin: Option<&str>,
        body: Option<Value>,
        query: &str,
    ) -> (StatusCode, Value) {
        let mut request = axum::http::Request::builder()
            .method(method)
            .uri(format!("/v1/site-auth/review-notifications{query}"));
        if let Some(user) = user {
            request = request.header(
                header::COOKIE,
                format!(
                    "{SESSION_COOKIE}={}",
                    sign_session(user.clone(), &[7; 32], Utc::now())
                ),
            );
        }
        if let Some(origin) = origin {
            request = request.header(header::ORIGIN, origin);
        }
        let body = if let Some(body) = body {
            request = request.header(header::CONTENT_TYPE, "application/json");
            axum::body::Body::from(serde_json::to_vec(&body).unwrap())
        } else {
            axum::body::Body::empty()
        };
        let response = router(service.clone())
            .oneshot(request.body(body).unwrap())
            .await
            .unwrap();
        let status = response.status();
        assert_eq!(
            response.headers().get(header::CACHE_CONTROL).unwrap(),
            "no-store"
        );
        let body = axum::body::to_bytes(response.into_body(), 8192)
            .await
            .unwrap();
        (status, serde_json::from_slice(&body).unwrap())
    }

    #[tokio::test]
    async fn push_settings_require_self_session_origin_and_explicit_consent_shape() {
        let service = review_email_service(None);
        for (user, origin, expected) in [
            (
                None,
                Some("https://agentizable.ai"),
                StatusCode::UNAUTHORIZED,
            ),
            (
                Some(test_user()),
                Some("https://evil.example"),
                StatusCode::FORBIDDEN,
            ),
        ] {
            let mut request = axum::http::Request::builder()
                .method(Method::POST)
                .uri("/v1/site-auth/push-notifications")
                .header(header::CONTENT_TYPE, "application/json");
            if let Some(user) = user {
                request = request.header(
                    header::COOKIE,
                    format!(
                        "{SESSION_COOKIE}={}",
                        sign_session(user, &[7; 32], Utc::now())
                    ),
                );
            }
            if let Some(origin) = origin {
                request = request.header(header::ORIGIN, origin);
            }
            let response = router(service.clone())
                .oneshot(request.body(axum::body::Body::from("{}")).unwrap())
                .await
                .unwrap();
            assert_eq!(response.status(), expected);
        }
        assert!(serde_json::from_value::<PushPreference>(
            json!({"action":"subscribe","subscription":{}})
        )
        .is_err());
        assert!(serde_json::from_value::<PushPreference>(
            json!({"action":"unsubscribe","id":Uuid::new_v4(),"account_id":"other"})
        )
        .is_err());
        for invalid in [
            json!({"action":"test","id":Uuid::new_v4(),"request_id":Uuid::new_v4()}),
            json!({"action":"test","id":Uuid::new_v4(),"request_id":Uuid::new_v4(),"consent":true,"endpoint":"https://evil.example"}),
            json!({"action":"test","id":Uuid::new_v4(),"request_id":Uuid::new_v4(),"consent":true,"account_id":"other"}),
        ] {
            assert!(serde_json::from_value::<PushPreference>(invalid).is_err());
        }
    }

    #[test]
    fn review_email_requires_current_provider_verification() {
        let public_profile =
            json!({"id": 12345, "login": "review-fixture", "email": "public-only@example.test"});
        let without_evidence =
            profile_from_provider_evidence("github", public_profile.clone(), None).unwrap();
        assert!(without_evidence.verified_email.is_none());
        assert!(without_evidence.user.email.is_empty());
        let emails = json!([
            {"email":"unverified@example.test", "primary":true, "verified":false},
            {"email":"fallback@example.test", "primary":false, "verified":true},
            {"email":"primary@example.test", "primary":true, "verified":true}
        ]);
        let github =
            profile_from_provider_evidence("github", public_profile, Some(&emails)).unwrap();
        assert_eq!(
            github.verified_email.as_deref(),
            Some("primary@example.test")
        );
        assert_eq!(
            verified_github_email(&json!([
                {"email":"unverified@example.test", "primary":true, "verified":false},
                {"email":"fallback@example.test", "primary":false, "verified":true}
            ]))
            .as_deref(),
            Some("fallback@example.test")
        );
        for evidence in [
            json!({}),
            json!([]),
            json!([
                {"email":"unverified@example.test", "primary":true, "verified":"true"}
            ]),
        ] {
            assert!(verified_github_email(&evidence).is_none());
        }
        for verified in [json!(false), Value::Null, json!("true")] {
            assert!(profile_from_provider_evidence(
                "google",
                json!({
                    "sub":"test", "email":"google@example.test", "email_verified":verified
                }),
                None
            )
            .is_err());
        }
        let google = profile_from_provider_evidence(
            "google",
            json!({
                "sub":"test", "email":"google@example.test", "email_verified":true
            }),
            None,
        )
        .unwrap();
        assert_eq!(
            google.verified_email.as_deref(),
            Some("google@example.test")
        );
        assert!(
            profile_from_provider_evidence("google", json!({"sub":"test"}), None)
                .unwrap()
                .verified_email
                .is_none()
        );
        for (provider, identity) in [("microsoft", "sub"), ("amazon", "user_id")] {
            let profile = profile_from_provider_evidence(
                provider,
                json!({
                    identity:"test", "email":"display-only@example.test", "email_verified":true
                }),
                None,
            )
            .unwrap();
            assert_eq!(profile.user.email, "display-only@example.test");
            assert!(profile.verified_email.is_none());
        }
    }

    #[test]
    fn review_email_recipient_is_bounded_and_preference_is_boolean_only() {
        assert_eq!(
            verified_contact_email("person+review@example.test").as_deref(),
            Some("person+review@example.test")
        );
        for value in [
            "not-email",
            "@example.test",
            "person@",
            "two@@example.test",
            "a@b.test\r\nBcc:other@example.test",
            "Display <a@b.test>",
            "a@b.test,c@d.test",
        ] {
            assert!(verified_contact_email(value).is_none());
        }
        assert!(verified_contact_email(&format!("{}@example.test", "a".repeat(320))).is_none());
        assert!(
            !serde_json::from_value::<ReviewNotificationRequest>(json!({"enabled":false}))
                .unwrap()
                .enabled
        );
        for request in [
            json!({"enabled":"false"}),
            json!({}),
            json!({"enabled":true,"email":"other@example.test"}),
            json!({"enabled":true,"account_id":"another-account"}),
        ] {
            assert!(serde_json::from_value::<ReviewNotificationRequest>(request).is_err());
        }
    }

    #[tokio::test]
    async fn review_email_routes_require_self_session_and_origin_without_cookie_backfill() {
        let service = review_email_service(None);
        let user = test_user();
        let origin = Some("https://agentizable.ai");
        let (status, _) = review_email_request(
            &service,
            Method::GET,
            None,
            None,
            None,
            "?account_id=someone-else",
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        // A valid old cookie contains an email, but can never establish a verified contact.
        let (status, body) =
            review_email_request(&service, Method::GET, Some(&user), None, None, "").await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert!(!body.to_string().contains(&user.email));
        for origin in [
            None,
            Some("https://attacker.example"),
            Some("https://agentizable.ai.attacker.example"),
        ] {
            let (status, _) = review_email_request(
                &service,
                Method::POST,
                Some(&user),
                origin,
                Some(json!({"enabled":false})),
                "",
            )
            .await;
            assert_eq!(status, StatusCode::FORBIDDEN);
        }
        let (status, _) = review_email_request(
            &service,
            Method::POST,
            None,
            origin,
            Some(json!({"enabled":false})),
            "",
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        for body in [
            json!({"enabled":false,"email":"other@example.test"}),
            json!({"enabled":true,"account_id":"other"}),
            json!({"enabled":"true"}),
            json!({"enabled":true,"provider":"github"}),
        ] {
            let (status, body) =
                review_email_request(&service, Method::POST, Some(&user), origin, Some(body), "")
                    .await;
            assert_eq!(status, StatusCode::BAD_REQUEST);
            assert_eq!(body, json!({"error":"invalid_notification_preference"}));
        }
        let (status, _) = review_email_request(
            &service,
            Method::POST,
            Some(&user),
            origin,
            Some(json!({"enabled":false})),
            "",
        )
        .await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn review_email_preferences_are_private_durable_and_runtime_honest() {
        let Ok(database_url) = env::var("AGENT_BOUNTIES_TEST_DATABASE_URL") else {
            eprintln!("skipping isolated PostgreSQL review email route test");
            return;
        };
        let parsed = Url::parse(&database_url).unwrap();
        assert_eq!(parsed.host_str(), Some("127.0.0.1"));
        assert_eq!(parsed.port(), Some(55440));
        assert_eq!(parsed.path(), "/verifier_email_test");
        let store = PostgresStore::connect(&database_url).await.unwrap();
        store.migrate().await.unwrap();
        let mut service = review_email_service(Some(store.clone()));
        let first = SessionUser {
            sub: Uuid::new_v4().to_string(),
            ..test_user()
        };
        let second = SessionUser {
            sub: Uuid::new_v4().to_string(),
            email: "second@example.test".to_string(),
            ..test_user()
        };
        let first_id = service.account_id(&first).unwrap();
        let second_id = service.account_id(&second).unwrap();
        for (id, user) in [(&first_id, &first), (&second_id, &second)] {
            store
                .upsert_site_auth_account(
                    id,
                    &user.provider,
                    &user.sub,
                    &user.name,
                    &user.email,
                    "",
                )
                .await
                .unwrap();
        }
        let (_, old) =
            review_email_request(&service, Method::GET, Some(&first), None, None, "").await;
        assert_eq!(old["email"], Value::Null);
        assert_eq!(old["email_verified"], false);
        assert_eq!(old["status"], "email_required");
        assert!(store
            .review_notification_preferences(&first_id)
            .await
            .unwrap()
            .verified_at
            .is_none());
        store
            .set_verified_review_email(&first_id, "google", Some("verified-first@example.test"))
            .await
            .unwrap();
        store
            .set_verified_review_email(&second_id, "google", Some("verified-second@example.test"))
            .await
            .unwrap();
        let signer = PrivateKeySigner::random();
        store
            .link_site_auth_wallet(
                &first_id,
                &format!("{:#x}", signer.address()),
                BASE_CHAIN_ID,
            )
            .await
            .unwrap();
        let (_, own) = review_email_request(
            &service,
            Method::GET,
            Some(&first),
            None,
            None,
            &format!("?account_id={second_id}"),
        )
        .await;
        assert_eq!(own["email"], "verified-first@example.test");
        assert_eq!(own["enabled"], true);
        assert_eq!(own["wallet_linked"], true);
        assert_eq!(own["delivery_configured"], false);
        assert_eq!(own["status"], "delivery_unavailable");
        let (status, disabled) = review_email_request(
            &service,
            Method::POST,
            Some(&first),
            Some("https://agentizable.ai"),
            Some(json!({"enabled":false})),
            &format!("?account_id={second_id}"),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(disabled["status"], "disabled");
        assert!(
            store
                .review_notification_preferences(&second_id)
                .await
                .unwrap()
                .enabled
        );
        store
            .set_verified_review_email(&first_id, "google", Some("refreshed-first@example.test"))
            .await
            .unwrap();
        let (_, refreshed) =
            review_email_request(&service, Method::GET, Some(&first), None, None, "").await;
        assert_eq!(refreshed["email"], "refreshed-first@example.test");
        assert_eq!(refreshed["enabled"], false);
        Arc::get_mut(&mut service.inner)
            .unwrap()
            .review_email_delivery_configured = true;
        let (_, enabled) = review_email_request(
            &service,
            Method::POST,
            Some(&first),
            Some("https://agentizable.ai"),
            Some(json!({"enabled":true})),
            "",
        )
        .await;
        assert_eq!(enabled["status"], "ready");
        let (_, other) =
            review_email_request(&service, Method::GET, Some(&second), None, None, "").await;
        assert_eq!(other["email"], "verified-second@example.test");
        assert_eq!(other["status"], "wallet_required");
    }

    #[test]
    fn saved_posting_payload_preserves_public_bindings_and_rejects_credentials() {
        let operation = Uuid::new_v4();
        let envelope = json!({"schema":"agent-bounties/posting-draft-v1", "id":operation, "role":"post", "goal":"Draft", "preferences":"", "brief":null, "draft":null, "draft_stale":false});
        assert!(valid_posting_draft_envelope(&envelope, operation));
        assert!(!valid_posting_draft_envelope(&envelope, Uuid::new_v4()));
        assert!(!valid_posting_draft_envelope(
            &json!({"title":"no envelope"}),
            operation
        ));
        assert!(valid_posting_draft_payload(
            &json!({"draft": {
                "review_mode":"creator", "delivery_deadline":"2026-09-10T21:00:00-06:00",
                "reference_attachment":{"sha256":"sha256:abc", "captured_at":"2026-09-10T12:00:00Z"},
                "image":{"sha256":"sha256:approved"}
            }}),
            65_536
        ));
        for secret in [
            "private_key",
            "seedPhrase",
            "signature",
            "wallet_signature",
            "pairing_uri",
            "access_token",
        ] {
            assert!(!valid_posting_draft_payload(
                &json!({"nested": {secret: "sensitive"}}),
                65_536
            ));
        }
        assert!(!valid_posting_draft_payload(
            &json!({"link":"wc:secret"}),
            65_536
        ));
        assert!(!valid_posting_draft_payload(
            &json!({"goal":"x".repeat(65_536)}),
            65_536
        ));
        assert!(!valid_posting_draft_payload(&json!([]), 65_536));
        let mut recovery = json!({"bounty_contract":format!("0x{}", "11".repeat(20)), "bounty_id":format!("0x{}", "22".repeat(32)), "phase":"sending", "transactions":[], "authorizationIssued": false});
        assert!(valid_posting_recovery(&recovery));
        assert!(valid_posting_recovery(
            &json!({"display_context":{"timezone":"America/Mexico_City"}})
        ));
        recovery["paid"] = json!(true);
        assert!(!valid_posting_recovery(&recovery));
        recovery.as_object_mut().unwrap().remove("paid");
        recovery["bounty_id"] = json!("not-a-bounty-id");
        assert!(!valid_posting_recovery(&recovery));
    }

    #[test]
    fn posting_continuation_metadata_is_bounded_and_contains_no_signature() {
        let mut recovery = json!({"bounty_contract":format!("0x{}", "11".repeat(20)), "bounty_id":format!("0x{}", "22".repeat(32)),
            "phase":"authorized", "transactions":[], "authorizationIssued":true, "continuation_hash":format!("0x{}", "ab".repeat(32))});
        assert!(valid_posting_recovery(&recovery));
        recovery["submission_attempt_id"] = json!(Uuid::new_v4());
        assert!(!valid_posting_recovery(&recovery));
        recovery["phase"] = json!("sending");
        assert!(valid_posting_recovery(&recovery));
        for phase in ["prepared", "signing", "authorized"] {
            recovery["phase"] = json!(phase);
            assert!(!valid_posting_recovery(&recovery));
        }
        recovery["phase"] = json!("sending");
        recovery["signature"] = json!(format!("0x{}", "11".repeat(65)));
        assert!(!valid_posting_recovery(&recovery));
        recovery.as_object_mut().unwrap().remove("signature");
        recovery["submission_attempt_id"] = json!("not-a-uuid");
        assert!(!valid_posting_recovery(&recovery));
        recovery["submission_attempt_id"] = json!(Uuid::new_v4());
        recovery
            .as_object_mut()
            .unwrap()
            .remove("continuation_hash");
        assert!(!valid_posting_recovery(&recovery));
    }

    #[test]
    fn wallet_provider_is_a_hint_and_legacy_wallet_stays_unknown() {
        let wallet = SiteAuthWallet {
            address: "0x1111111111111111111111111111111111111111".to_string(),
            chain_id: BASE_CHAIN_ID,
            linked_at: Utc::now(),
            proof: "eip191_personal_sign".to_string(),
            provider_id: None,
            last_verified_at: Utc::now(),
        };
        assert_eq!(browser_wallet(wallet.clone()).wallet_type, "unknown");
        let embedded = browser_wallet(SiteAuthWallet {
            provider_id: Some("coinbase-embedded".to_string()),
            ..wallet
        });
        assert_eq!(embedded.wallet_type, "embedded");
        assert_eq!(
            embedded.provider_metadata_source,
            "user_selected_during_ownership_verification"
        );
        assert!(!serde_json::to_value(embedded)
            .unwrap()
            .as_object()
            .unwrap()
            .contains_key("connected"));
    }

    #[tokio::test]
    async fn api_account_cookie_requires_origin_on_writes_and_limits_credentialed_cors() {
        use axum::{body::Body, http::Request};
        use tower::ServiceExt;
        let service = SiteAuthService {
            inner: Arc::new(SiteAuthInner {
                session_secret: Some(vec![7; 32]),
                workspace_secret: None,
                workspace_url: None,
                wallet_secret: Some(vec![8; 32]),
                web_origin: "https://agentizable.ai".into(),
                api_origin: "https://api.agentizable.ai".into(),
                allowed_origins: vec![HeaderValue::from_static("https://agentizable.ai")],
                providers: BTreeMap::new(),
                store: None,
                client: reqwest::Client::new(),
                wallet_challenges: Mutex::new(HashMap::new()),
                posting_drafts_enabled: false,
                posting_drafts_canary_account_id: None,
                review_email_delivery_configured: false,
                bounty_images_enabled: false,
            }),
        };
        let token = sign_session(test_user(), &[7; 32], Utc::now());
        let mut headers = HeaderMap::new();
        headers.insert(
            header::COOKIE,
            HeaderValue::from_str(&format!("{SESSION_COOKIE}={token}")).unwrap(),
        );
        assert!(service.authenticated_account_id(&headers, false).is_some());
        assert!(service.authenticated_account_id(&headers, true).is_none());
        headers.insert(
            header::ORIGIN,
            HeaderValue::from_static("https://attacker.example"),
        );
        assert!(service.authenticated_account_id(&headers, true).is_none());
        headers.insert(
            header::ORIGIN,
            HeaderValue::from_static("https://agentizable.ai"),
        );
        assert!(service.authenticated_account_id(&headers, true).is_some());
        for (origin, credentials) in [
            ("https://agentizable.ai", true),
            ("https://attacker.example", false),
        ] {
            let app = Router::new()
                .route("/", get(|| async { "public" }))
                .layer(service.credentialed_cors_layer());
            let response = app
                .oneshot(
                    Request::builder()
                        .uri("/")
                        .header(header::ORIGIN, origin)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(
                response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
                origin
            );
            assert_eq!(
                response
                    .headers()
                    .contains_key(header::ACCESS_CONTROL_ALLOW_CREDENTIALS),
                credentials
            );
        }
    }

    #[tokio::test]
    async fn browser_x402_headers_are_readable_without_exposing_other_headers() {
        use axum::{body::Body, http::Request};
        use payments_x402::{PAYMENT_REQUIRED_HEADER, PAYMENT_RESPONSE_HEADER};

        let service = review_email_service(None);
        for (status, wire_header) in [
            (StatusCode::PAYMENT_REQUIRED, Some(PAYMENT_REQUIRED_HEADER)),
            (StatusCode::OK, Some(PAYMENT_RESPONSE_HEADER)),
            (StatusCode::ACCEPTED, None),
        ] {
            for (origin, credentials) in [
                ("https://agentizable.ai", true),
                ("https://external-client.example", false),
            ] {
                let app = Router::new()
                    .route(
                        "/x402",
                        get(move || async move {
                            let mut response = (status, "{}").into_response();
                            if let Some(name) = wire_header {
                                response.headers_mut().insert(
                                    axum::http::HeaderName::from_static(name),
                                    HeaderValue::from_static("fixture-wire-value"),
                                );
                            }
                            response.headers_mut().insert(
                                "extension-responses",
                                HeaderValue::from_static("facilitator-only-fixture"),
                            );
                            response.headers_mut().insert(
                                "x-private-debug",
                                HeaderValue::from_static("not-for-browser-scripts"),
                            );
                            response
                        }),
                    )
                    .layer(service.credentialed_cors_layer());
                let response = app
                    .oneshot(
                        Request::builder()
                            .uri("/x402")
                            .header(header::ORIGIN, origin)
                            .body(Body::empty())
                            .unwrap(),
                    )
                    .await
                    .unwrap();
                assert_eq!(response.status(), status);
                assert_eq!(
                    response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
                    origin
                );
                assert_eq!(
                    response
                        .headers()
                        .contains_key(header::ACCESS_CONTROL_ALLOW_CREDENTIALS),
                    credentials
                );
                let exposed: BTreeSet<_> = response
                    .headers()
                    .get(header::ACCESS_CONTROL_EXPOSE_HEADERS)
                    .expect("browser SDK cannot read x402 headers without explicit exposure")
                    .to_str()
                    .unwrap()
                    .split(',')
                    .map(|name| name.trim().to_ascii_lowercase())
                    .collect();
                assert_eq!(
                    exposed,
                    BTreeSet::from([
                        PAYMENT_REQUIRED_HEADER.to_string(),
                        PAYMENT_RESPONSE_HEADER.to_string()
                    ])
                );
                if let Some(name) = wire_header {
                    assert!(exposed.contains(name));
                    assert_eq!(response.headers()[name], "fixture-wire-value");
                } else {
                    assert!(!response.headers().contains_key(PAYMENT_REQUIRED_HEADER));
                    assert!(!response.headers().contains_key(PAYMENT_RESPONSE_HEADER));
                }
            }
        }
    }

    #[tokio::test]
    #[ignore = "requires local AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn posting_draft_grant_issuance_and_revocation_require_the_owners_site_session() {
        use axum::body::to_bytes;
        let url = std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap();
        let parsed = Url::parse(&url).unwrap();
        assert_eq!(parsed.host_str(), Some("127.0.0.1"));
        assert!(parsed.path().contains("test"));
        let store = PostgresStore::connect(&url).await.unwrap();
        store.migrate().await.unwrap();
        let mut service = review_email_service(Some(store.clone()));
        Arc::get_mut(&mut service.inner)
            .unwrap()
            .posting_drafts_enabled = true;
        let mut user = test_user();
        user.sub = Uuid::new_v4().to_string();
        let owner = service.account_id(&user).unwrap();
        store
            .upsert_site_auth_account(
                &owner,
                &user.provider,
                &user.sub,
                &user.name,
                &user.email,
                "",
            )
            .await
            .unwrap();

        let mut headers = HeaderMap::new();
        headers.insert(
            header::ORIGIN,
            HeaderValue::from_static("https://agentizable.ai"),
        );
        assert_eq!(
            create_posting_draft_grant(Extension(service.clone()), headers.clone())
                .await
                .status(),
            StatusCode::UNAUTHORIZED
        );
        let session = sign_session(
            user,
            service.inner.session_secret.as_deref().unwrap(),
            Utc::now(),
        );
        headers.insert(
            header::COOKIE,
            HeaderValue::from_str(&format!("{SESSION_COOKIE}={session}")).unwrap(),
        );
        let mut foreign = headers.clone();
        foreign.insert(
            header::ORIGIN,
            HeaderValue::from_static("https://outside.example"),
        );
        assert_eq!(
            create_posting_draft_grant(Extension(service.clone()), foreign)
                .await
                .status(),
            StatusCode::FORBIDDEN
        );

        let list = list_posting_drafts(
            Extension(service.clone()),
            headers.clone(),
            Query(DraftListQuery::default()),
        )
        .await;
        assert_eq!(list.status(), StatusCode::OK);
        let list: Value =
            serde_json::from_slice(&to_bytes(list.into_body(), 4096).await.unwrap()).unwrap();
        assert_eq!(list["agent_draft_grants_available"], true);

        let response =
            create_posting_draft_grant(Extension(service.clone()), headers.clone()).await;
        assert_eq!(response.status(), StatusCode::CREATED);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        let grant: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 4096).await.unwrap()).unwrap();
        let operation = Uuid::parse_str(grant["operation_id"].as_str().unwrap()).unwrap();
        let token = grant["draft_grant"].as_str().unwrap();
        let draft = json!({"schema":"agent-bounties/posting-draft-v1","id":operation,"role":"post","goal":"Fixture","preferences":"","draft_stale":false});
        assert!(store
            .get_site_posting_draft(&owner, operation)
            .await
            .unwrap()
            .is_none());
        assert_eq!(
            store
                .save_agent_posting_draft(operation, token, &draft, None)
                .await
                .unwrap()
                .revision,
            1
        );
        assert_eq!(
            revoke_posting_draft_grant(Extension(service), headers, Path(operation))
                .await
                .status(),
            StatusCode::NO_CONTENT
        );
        assert!(matches!(
            store
                .save_agent_posting_draft(operation, token, &draft, None)
                .await,
            Err(PostingDraftError::GrantInvalid)
        ));
        assert!(store
            .get_site_posting_draft(&owner, operation)
            .await
            .unwrap()
            .is_some());
    }

    #[tokio::test]
    async fn posting_drafts_require_session_and_same_origin_before_storage() {
        let mut service = SiteAuthService {
            inner: Arc::new(SiteAuthInner {
                session_secret: Some(vec![7; 32]),
                workspace_secret: None,
                workspace_url: None,
                wallet_secret: Some(vec![8; 32]),
                web_origin: "https://agentizable.ai".to_string(),
                api_origin: "https://api.agentizable.ai".to_string(),
                allowed_origins: vec![HeaderValue::from_static("https://agentizable.ai")],
                providers: BTreeMap::new(),
                store: None,
                client: reqwest::Client::new(),
                wallet_challenges: Mutex::new(HashMap::new()),
                posting_drafts_enabled: true,
                posting_drafts_canary_account_id: None,
                review_email_delivery_configured: false,
                bounty_images_enabled: false,
            }),
        };
        let canary = service.account_id(&test_user()).unwrap();
        let inner = Arc::get_mut(&mut service.inner).unwrap();
        inner.posting_drafts_enabled = false;
        inner.posting_drafts_canary_account_id = Some(canary.clone());
        assert!(service.posting_drafts_enabled_for(&canary));
        assert!(!service.posting_drafts_enabled_for("a-different-account"));
        assert_eq!(
            list_posting_drafts(
                Extension(service.clone()),
                HeaderMap::new(),
                Query(DraftListQuery::default())
            )
            .await
            .status(),
            StatusCode::UNAUTHORIZED
        );
        let operation_id = Uuid::new_v4();
        assert_eq!(
            get_posting_draft(
                Extension(service.clone()),
                HeaderMap::new(),
                Path(operation_id)
            )
            .await
            .status(),
            StatusCode::UNAUTHORIZED
        );
        let request = || {
            Json(SavePostingDraftRequest {
                draft: json!({"schema":"agent-bounties/posting-draft-v1", "id":operation_id, "role":"post", "goal":"Draft", "preferences":"", "brief":null, "draft":null, "draft_stale":false}),
                expected_revision: 0,
                approved_draft_hash: None,
                recovery_state: json!({}),
            })
        };
        let mut headers = HeaderMap::new();
        headers.insert(
            header::ORIGIN,
            HeaderValue::from_static("https://attacker.example"),
        );
        assert_eq!(
            save_posting_draft(
                Extension(service.clone()),
                headers.clone(),
                Path(operation_id),
                request()
            )
            .await
            .status(),
            StatusCode::FORBIDDEN
        );
        headers.insert(
            header::ORIGIN,
            HeaderValue::from_static("https://agentizable.ai"),
        );
        assert_eq!(
            save_posting_draft(
                Extension(service.clone()),
                headers.clone(),
                Path(operation_id),
                request()
            )
            .await
            .status(),
            StatusCode::UNAUTHORIZED
        );
        let token = sign_session(test_user(), &[7; 32], Utc::now());
        headers.insert(
            header::COOKIE,
            HeaderValue::from_str(&format!("{SESSION_COOKIE}={token}")).unwrap(),
        );
        assert_eq!(
            save_posting_draft(
                Extension(service.clone()),
                headers.clone(),
                Path(operation_id),
                request()
            )
            .await
            .status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
        headers.insert(
            header::ORIGIN,
            HeaderValue::from_static("https://attacker.example"),
        );
        assert_eq!(
            save_posting_draft(Extension(service), headers, Path(operation_id), request())
                .await
                .status(),
            StatusCode::FORBIDDEN
        );
    }

    #[tokio::test]
    #[ignore = "requires AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn signed_in_account_resumes_drafts_without_a_wallet_and_cannot_read_another_account() {
        let store =
            PostgresStore::connect(&std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap())
                .await
                .unwrap();
        store.migrate().await.unwrap();
        let mut service = review_email_service(Some(store.clone()));
        Arc::get_mut(&mut service.inner)
            .unwrap()
            .posting_drafts_enabled = true;
        let mut user = test_user();
        user.sub = Uuid::new_v4().to_string();
        let account_id = service.account_id(&user).unwrap();
        let operation = Uuid::new_v4();
        store
            .save_site_posting_draft(
                &account_id,
                operation,
                &json!({"goal":"Resume this test draft"}),
                0,
                None,
                &json!({}),
            )
            .await
            .unwrap();
        for (path, own, expected_items) in [
            ("/v1/site-auth/account", true, 1),
            ("/v1/site-auth/posting-drafts", true, 1),
            ("/v1/site-auth/posting-drafts", false, 0),
        ] {
            let mut identity = user.clone();
            if !own {
                identity.sub = Uuid::new_v4().to_string();
            }
            let response = router(service.clone())
                .oneshot(
                    axum::http::Request::builder()
                        .uri(path)
                        .header(
                            header::COOKIE,
                            format!(
                                "{SESSION_COOKIE}={}",
                                sign_session(identity, &[7; 32], Utc::now())
                            ),
                        )
                        .body(axum::body::Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert!(response.headers()[header::CACHE_CONTROL]
                .to_str()
                .unwrap()
                .contains("no-store"));
            let payload: Value = serde_json::from_slice(
                &axum::body::to_bytes(response.into_body(), 100_000)
                    .await
                    .unwrap(),
            )
            .unwrap();
            let drafts = if path.ends_with("/account") {
                assert_eq!(payload["account_status"], "ready");
                assert_eq!(payload["account_complete"], true);
                assert_eq!(payload["solver_status"], "wallet_required");
                assert_eq!(payload["solver_ready"], false);
                assert_eq!(payload["stats"]["earned_usdc"], Value::Null);
                &payload["saved_drafts"]
            } else {
                &payload
            };
            assert_eq!(drafts["items"].as_array().unwrap().len(), expected_items);
            if own {
                assert_eq!(drafts["items"][0]["operation_id"], operation.to_string());
            }
        }
    }

    #[test]
    fn confirmed_posting_checkpoint_is_not_an_action_alert_or_payment_claim() {
        let contract = format!("0x{}", "11".repeat(20));
        let bounty = format!("0x{}", "22".repeat(32));
        let mut drafts = json!({"items":[{"group":"needs_action","can_delete":true,"bounty_contract":contract,"bounty_id":bounty,"continuation_url":"/post.html?operation_id=original","payment_state":"unverified"}]});
        let mut activity = json!({"status":"available","items":[{"account_role":"poster","network":"base-mainnet","funding_confirmed":true,"bounty_contract":contract,"bounty_id":"foreign"}]});
        reconcile_draft_summaries(&mut drafts, &activity);
        assert_eq!(drafts["items"][0]["group"], "needs_action");
        activity["items"][0]["bounty_id"] = json!(bounty);
        activity["items"][0]["funding_confirmed"] = json!(false);
        reconcile_draft_summaries(&mut drafts, &activity);
        assert_eq!(drafts["items"][0]["group"], "needs_action");
        activity["items"][0]["funding_confirmed"] = json!(true);
        reconcile_draft_summaries(&mut drafts, &activity);
        assert_eq!(drafts["items"][0]["group"], "completed");
        assert_eq!(drafts["items"][0]["can_delete"], false);
        assert_eq!(drafts["items"][0]["payment_state"], "unverified");
        assert_eq!(
            drafts["items"][0]["continuation_url"],
            "/post.html?operation_id=original"
        );
    }

    #[test]
    fn account_draft_summaries_resume_exact_operations_without_claiming_payment() {
        let operation_id = Uuid::new_v4();
        let draft = SitePostingDraftSummary {
            operation_id,
            title: "Exact saved draft".into(),
            updated_at: Utc::now(),
            expires_at: Utc::now(),
            revision: 4,
            needs_reconciliation: false,
            bounty_contract: None,
            bounty_id: None,
            can_delete: true,
        };
        let payload = draft_list_payload("https://agentizable.ai", vec![draft.clone()], 0);
        assert_eq!(payload["items"][0]["group"], "drafts");
        assert_eq!(payload["items"][0]["can_delete"], true);
        assert_eq!(payload["items"][0]["payment_state"], "unverified");
        assert!(payload["items"][0]["continuation_url"]
            .as_str()
            .unwrap()
            .contains(&operation_id.to_string()));
        let pending = SitePostingDraftSummary {
            needs_reconciliation: true,
            ..draft
        };
        let mut page = vec![pending; 51];
        page[1].can_delete = false;
        let payload = draft_list_payload("https://agentizable.ai", page, 50);
        assert_eq!(payload["items"][1]["can_delete"], false);
        assert_eq!(payload["items"].as_array().unwrap().len(), 50);
        assert_eq!(payload["next_offset"], 100);
        assert_eq!(payload["items"][0]["group"], "needs_action");
        assert_eq!(payload["items"][0]["payment_state"], "unverified");
        assert_eq!(payload["items"][0]["can_delete"], true);
    }

    #[test]
    fn posting_accounts_need_no_wallet_and_solver_readiness_requires_a_verified_link() {
        // A card-paying poster is complete without a wallet; only solving needs one.
        let pending = unavailable_account_dashboard("marketplace_identity_unlinked", vec![]);
        assert_eq!(pending["account_status"], "ready");
        assert_eq!(pending["account_complete"], true);
        assert_eq!(pending["solver_status"], "wallet_required");
        assert_eq!(pending["solver_ready"], false);
        assert!(pending["stats"]["earned_usdc"].is_null());
        let unknown = unavailable_account_dashboard("wallet_link_store_unavailable", vec![]);
        assert_eq!(unknown["account_status"], "unavailable");
        assert_eq!(unknown["account_complete"], false);
        assert_eq!(unknown["solver_status"], "unavailable");
        assert_eq!(unknown["solver_ready"], false);
        // Unknown storage is never a completed account, even with zero wallets reported.
        let service_down = unavailable_account_dashboard("account_service_unavailable", vec![]);
        assert_eq!(service_down["account_complete"], false);
        assert_eq!(service_down["solver_ready"], false);
        let linked = unavailable_account_dashboard(
            "marketplace_evidence_unavailable",
            vec![BrowserWallet {
                address: "0x1111111111111111111111111111111111111111".to_string(),
                label: "Test wallet".to_string(),
                chain_id: BASE_CHAIN_ID,
                linked_at: Utc::now(),
                proof: "eip191".to_string(),
                provider_id: None,
                wallet_type: "unknown".to_string(),
                chain_ids: vec![BASE_CHAIN_ID],
                last_verified_at: Utc::now(),
                provider_metadata_source: "user_selected_during_ownership_verification",
            }],
        );
        assert_eq!(linked["account_status"], "ready");
        assert_eq!(linked["account_complete"], true);
        assert_eq!(linked["solver_status"], "ready");
        assert_eq!(linked["solver_ready"], true);
        assert!(linked["stats"]["earned_usdc"].is_null());
        // Removing the final wallet ends solver readiness, not the posting account.
        let removed = with_account_setup(json!({"unlinked": true, "wallets": []}), Some(0));
        assert_eq!(removed["account_status"], "ready");
        assert_eq!(removed["account_complete"], true);
        assert_eq!(removed["solver_status"], "wallet_required");
        assert_eq!(removed["solver_ready"], false);
    }

    #[test]
    fn linked_dashboard_derives_solver_readiness_from_its_wallets() {
        let empty = json!({"autonomous": [], "competition_v1": [], "competition_v2": [],
            "leaderboard": {"weekly": {"ranking": {"entries": []}}}});
        // An empty list must never be reported as a verified solver wallet.
        let dashboard =
            build_linked_account_dashboard(vec![], &empty).expect("empty evidence is valid");
        assert_eq!(dashboard["account_complete"], true);
        assert_eq!(dashboard["solver_ready"], false);
        assert_eq!(dashboard["solver_status"], "wallet_required");
    }

    pub(super) fn test_user() -> SessionUser {
        SessionUser {
            provider: "google".to_string(),
            sub: "provider-subject".to_string(),
            name: "Test User".to_string(),
            email: "test@example.com".to_string(),
            avatar: String::new(),
            iat: 0,
            exp: 0,
        }
    }

    #[test]
    fn workspace_proof_names_the_account_and_trusts_only_provider_verified_emails() {
        let secret = b"workspace-secret-at-least-32-characters";
        let now = Utc::now();
        let mut user = test_user();
        user.provider = "google".into();
        user.email = "person@example.test".into();
        let issuer = "https://api.agentizable.ai";
        let proof = workspace_proof(&user, "account-1", &["0xabc".into()], issuer, secret, now);
        let payload =
            verify_signed_bytes(proof.strip_prefix("abws_").unwrap(), secret).expect("signed");
        let value: Value = serde_json::from_slice(&payload).unwrap();
        assert_eq!(value["iss"], issuer);
        assert_eq!(value["aud"], WORKSPACE_TOKEN_AUDIENCE);
        assert_eq!(value["sub"], "account-1");
        assert_eq!(value["email"], "person@example.test");
        assert_eq!(value["email_verified"], true);
        assert_eq!(value["wallets"], json!(["0xabc"]));
        assert_eq!(
            value["exp"].as_i64().unwrap() - value["iat"].as_i64().unwrap(),
            WORKSPACE_TOKEN_SECONDS
        );
        assert!(verify_signed_bytes(
            proof.strip_prefix("abws_").unwrap(),
            b"another-secret-also-32-characters!!"
        )
        .is_none());
        user.provider = "microsoft".into();
        let proof = workspace_proof(&user, "account-1", &[], issuer, secret, now);
        let second: Value = serde_json::from_slice(
            &verify_signed_bytes(proof.strip_prefix("abws_").unwrap(), secret).unwrap(),
        )
        .unwrap();
        assert_eq!(second["email_verified"], false);
        // Each proof names itself, so the Workspace can refuse a replayed one.
        assert!(!value["jti"].as_str().unwrap().is_empty());
        assert_ne!(value["jti"], second["jti"]);
    }

    fn workspace_test_service(workspace_url: Option<&str>) -> SiteAuthService {
        SiteAuthService {
            inner: Arc::new(SiteAuthInner {
                session_secret: Some(vec![7; 32]),
                workspace_secret: Some(vec![9; 32]),
                workspace_url: workspace_url.map(str::to_string),
                review_email_delivery_configured: false,
                bounty_images_enabled: false,
                wallet_secret: Some(vec![8; 32]),
                web_origin: "https://agentizable.ai".to_string(),
                api_origin: "https://api.agentizable.ai".to_string(),
                allowed_origins: vec![HeaderValue::from_static("https://agentizable.ai")],
                providers: BTreeMap::new(),
                store: None,
                client: reqwest::Client::new(),
                wallet_challenges: Mutex::new(HashMap::new()),
                posting_drafts_enabled: false,
                posting_drafts_canary_account_id: None,
            }),
        }
    }

    fn workspace_headers(signed_in: bool, origin: Option<&'static str>) -> HeaderMap {
        let mut headers = HeaderMap::new();
        if signed_in {
            let token = sign_session(test_user(), &[7; 32], Utc::now());
            headers.insert(
                header::COOKIE,
                HeaderValue::from_str(&format!("{SESSION_COOKIE}={token}")).unwrap(),
            );
        }
        if let Some(origin) = origin {
            headers.insert(header::ORIGIN, HeaderValue::from_static(origin));
        }
        headers
    }

    #[tokio::test]
    async fn workspace_token_requires_an_allowed_origin_a_session_and_an_issuable_proof() {
        let service = workspace_test_service(None);
        let status = |headers| {
            let service = service.clone();
            async move { workspace_token(Extension(service), headers).await.status() }
        };
        assert_eq!(
            status(workspace_headers(true, Some("https://evil.example"))).await,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            status(workspace_headers(true, None)).await,
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            status(workspace_headers(false, Some("https://agentizable.ai"))).await,
            StatusCode::UNAUTHORIZED
        );
        // Signed in from an allowed origin, but no store to read verified wallets from.
        assert_eq!(
            status(workspace_headers(true, Some("https://agentizable.ai"))).await,
            StatusCode::SERVICE_UNAVAILABLE
        );
    }

    #[tokio::test]
    async fn workspace_open_goes_only_to_the_configured_workspace() {
        assert_eq!(
            open_workspace(
                Extension(workspace_test_service(None)),
                workspace_headers(true, None)
            )
            .await
            .status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
        let service = workspace_test_service(Some("https://workspace.example/"));
        for signed_in in [false, true] {
            let response = open_workspace(
                Extension(service.clone()),
                workspace_headers(signed_in, None),
            )
            .await;
            assert_eq!(response.status(), StatusCode::SEE_OTHER);
            // Without a store no proof can be issued, so the Workspace keeps its own sign-in.
            assert_eq!(
                response.headers()[header::LOCATION],
                "https://workspace.example/"
            );
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
            assert_eq!(response.headers()[header::REFERRER_POLICY], "no-referrer");
        }
        assert_eq!(
            workspace_handoff_location("https://workspace.example/", Some("abws_ab.cd")),
            "https://workspace.example/#ab_workspace_token=abws_ab.cd"
        );
    }

    #[test]
    fn workspace_return_is_signed_into_the_state_and_ends_at_the_handoff() {
        let now = Utc::now();
        let payload = format!(
            "github|{}|{}|{WORKSPACE_RETURN_PATH}",
            now.timestamp(),
            Uuid::new_v4()
        );
        assert_eq!(
            parse_oauth_state_return(&payload, "github", now),
            Some(Some(WORKSPACE_RETURN_PATH.to_string()))
        );
        for other in [
            "/workspace",
            "/workspace/?next=https://evil.example",
            "/workspace/x",
        ] {
            assert!(oauth_return_path(other).is_none(), "{other}");
        }
        let service = workspace_test_service(None);
        assert_eq!(
            post_login_location(&service, "github", true),
            "https://api.agentizable.ai/v1/site-auth/workspace/open"
        );
        assert!(
            post_login_location(&service, "github", false).starts_with("https://agentizable.ai/")
        );
    }

    #[test]
    fn workspace_secret_and_url_are_checked_at_startup() {
        let (session, wallet, workspace) = ("s".repeat(32), "w".repeat(32), "k".repeat(32));
        let check =
            |value: Option<&str>| check_workspace_secret(value, Some(&session), Some(&wallet));
        assert!(check(None).is_ok());
        assert!(check(Some(&workspace)).is_ok());
        assert!(check(Some("too-short")).is_err());
        assert!(check(Some(&session)).is_err());
        assert!(check(Some(&wallet)).is_err());
        assert_eq!(
            parse_workspace_url("https://workspace.example").unwrap(),
            "https://workspace.example/"
        );
        for bad in [
            "http://workspace.example/",
            "https://workspace.example/#x",
            "https://user:pw@workspace.example/",
            "javascript:alert(1)",
            "not a url",
        ] {
            assert!(parse_workspace_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn signed_session_round_trip_and_expiry_are_deterministic() {
        let secret = b"0123456789abcdef0123456789abcdef";
        let now = Utc.timestamp_opt(1_800_000_000, 0).unwrap();
        let token = sign_session(test_user(), secret, now);
        let decoded = verify_session(&token, secret, now).unwrap();
        assert_eq!(decoded.provider, "google");
        assert!(verify_session(
            &token,
            secret,
            now + ChronoDuration::seconds(SESSION_MAX_AGE_SECONDS)
        )
        .is_none());
        assert!(verify_session(&format!("{token}x"), secret, now).is_none());
    }

    #[test]
    fn oauth_state_is_signed_provider_bound_and_expires() {
        let secret = b"0123456789abcdef0123456789abcdef";
        let now = Utc.timestamp_opt(1_800_000_000, 0).unwrap();
        let payload = format!("google|{}|{}", now.timestamp(), Uuid::new_v4());
        let state = sign_bytes(payload.as_bytes(), secret);
        let decoded = String::from_utf8(verify_signed_bytes(&state, secret).unwrap()).unwrap();
        assert_eq!(parse_oauth_state(&decoded, "google", now), Some(()));
        assert_eq!(parse_oauth_state(&decoded, "github", now), None);
        assert_eq!(
            parse_oauth_state(
                &decoded,
                "google",
                now + ChronoDuration::seconds(OAUTH_STATE_MAX_AGE_SECONDS + 1)
            ),
            None
        );
    }

    #[test]
    fn github_origin_identity_requires_a_current_numeric_github_session() {
        let service = review_email_service(None);
        let mut user = test_user();
        let mut headers = HeaderMap::new();
        assert_eq!(
            service.github_origin_identity(&headers),
            Err(StatusCode::UNAUTHORIZED)
        );
        for (provider, sub, expected) in [
            ("google", "123", false),
            ("github", "not-an-id", false),
            ("github", "0", false),
            ("github", "123", true),
        ] {
            user.provider = provider.into();
            user.sub = sub.into();
            let token = sign_session(user.clone(), &[7; 32], Utc::now());
            headers.insert(
                header::COOKIE,
                HeaderValue::from_str(&format!("{SESSION_COOKIE}={token}")).unwrap(),
            );
            assert_eq!(service.github_origin_identity(&headers).is_ok(), expected);
        }
    }

    #[test]
    fn oauth_return_is_signed_first_party_and_scoped_to_one_draft() {
        let now = Utc::now();
        let id = Uuid::new_v4();
        for path in [
            "/install/github/".to_string(),
            format!("/post.html?operation_id={id}"),
            format!("/creator-open.html?github_origin={id}"),
            format!("/account.html?managed_quote={id}"),
            format!("/account.html?managed_order={id}"),
        ] {
            let payload = format!("github|{}|{}|{path}", now.timestamp(), Uuid::new_v4());
            assert_eq!(
                parse_oauth_state_return(&payload, "github", now),
                Some(Some(path))
            );
            assert!(parse_oauth_state_return(&payload, "google", now).is_none());
            assert!(parse_oauth_state_return(
                &payload,
                "github",
                now + ChronoDuration::minutes(11)
            )
            .is_none());
        }
        for path in [
            "https://evil.example/",
            "//evil.example/",
            "/\\evil.example/",
            "/install/github/?next=https://evil.example",
            "/install/github/#secret",
            "/post.html?operation_id=not-a-uuid",
            "/creator-open.html?github_origin=1&github_origin=2",
            "/account.html?managed_order=not-a-uuid",
            "/account.html?managed_quote=00000000-0000-0000-0000-000000000000",
            "/account.html?managed_order=11111111-1111-4111-8111-111111111111&managed_order=11111111-1111-4111-8111-111111111111",
            "/account.html?managed_order=11111111-1111-4111-8111-111111111111&managed_quote=11111111-1111-4111-8111-111111111111",
            "/account.html?managed_order=11111111-1111-4111-8111-111111111111&checkout_session_id=cs_test_fake",
            "/account.html?next=https://evil.example",
            "/v1/site-auth/logout",
        ] {
            assert!(oauth_return_path(path).is_none(), "{path}");
        }
    }

    #[tokio::test]
    async fn wallet_signature_proves_only_the_exact_challenge() {
        let signer = PrivateKeySigner::random();
        let address = format!("{:#x}", signer.address());
        let issued = Utc.timestamp_opt(1_800_000_000, 0).unwrap();
        let message = wallet_link_message(
            "https://agentizable.ai",
            &"a".repeat(64),
            &address,
            "nonce",
            issued,
            issued + ChronoDuration::minutes(5),
        );
        let signature = signer
            .sign_message_sync(message.as_bytes())
            .unwrap()
            .to_string();
        assert!(verify_wallet_signature(&message, &signature, &address));
        assert!(!verify_wallet_signature(
            &(message + " changed"),
            &signature,
            &address
        ));
    }

    #[test]
    fn money_format_keeps_exact_usdc_precision() {
        assert_eq!(usdc_from_base_units(0), "0");
        assert_eq!(usdc_from_base_units(1), "0.000001");
        assert_eq!(usdc_from_base_units(2_200_000), "2.2");
    }

    #[tokio::test]
    #[ignore = "requires AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn workspace_delivery_runs_with_verifier_email_off_and_freezes_payload_on_retry() {
        use std::time::Duration;
        let url = std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap();
        let store = PostgresStore::connect(&url).await.unwrap();
        store.migrate().await.unwrap();

        let account_id = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(
            Uuid::new_v4().as_bytes(),
        ));
        let wallet = format!("0x{}00000000", Uuid::new_v4().simple());
        let email = format!("{}@example.test", Uuid::new_v4().simple());
        store
            .upsert_site_auth_account(
                &account_id,
                "google",
                &account_id,
                "Workspace fixture",
                &email,
                "",
            )
            .await
            .unwrap();
        store
            .link_site_auth_wallet(&account_id, &wallet, 8453)
            .await
            .unwrap();
        store
            .set_verified_review_email(&account_id, "google", Some(&email))
            .await
            .unwrap();

        let seen = Arc::new(Mutex::new(HashMap::<String, String>::new()));
        let seen_for_mock = Arc::clone(&seen);
        let calls = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
        let calls_for_mock = Arc::clone(&calls);
        let mock_app = Router::new().route(
            "/emails",
            post(move |headers: HeaderMap, body: String| {
                let seen = Arc::clone(&seen_for_mock);
                let calls = Arc::clone(&calls_for_mock);
                async move {
                    let key = headers
                        .get("Idempotency-Key")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or_default()
                        .to_owned();
                    calls.lock().unwrap().push((key.clone(), body.clone()));
                    let mut map = seen.lock().unwrap();
                    match map.get(&key) {
                        None => {
                            map.insert(key, body);
                            (StatusCode::OK, "truncated").into_response()
                        }
                        Some(previous) if previous.as_str() == body.as_str() => (
                            StatusCode::OK,
                            r#"{"id":"49a3999c-0ce1-4ea6-ab68-afcd6dc2e794"}"#,
                        )
                            .into_response(),
                        Some(_) => (
                            StatusCode::CONFLICT,
                            r#"{"name":"invalid_idempotent_request"}"#,
                        )
                            .into_response(),
                    }
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/emails", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, mock_app).await;
        });

        let workspace_config = |from: &str| {
            let lookup = |key: &str| match key {
                "WORKSPACE_DELIVERY_EMAIL" => Some("1".to_owned()),
                "VERIFIER_EMAIL_ENABLED" => Some("false".to_owned()),
                "RESEND_API_KEY" => Some("re_fixture_secret_never_log".to_owned()),
                "VERIFIER_EMAIL_FROM" => Some(from.to_owned()),
                _ => None,
            };
            assert!(worker::ReviewEmailConfig::from_lookup(lookup)
                .unwrap()
                .is_none());
            worker::ReviewEmailConfig::from_workspace_delivery_lookup(lookup)
                .unwrap()
                .unwrap()
        };
        let sender_one = worker::ReviewEmailSender::for_test(
            workspace_config("Old <old@example.test>"),
            &endpoint,
            Duration::from_secs(2),
        )
        .unwrap();
        let sender_two = worker::ReviewEmailSender::for_test(
            workspace_config("New <new@example.test>"),
            &endpoint,
            Duration::from_secs(2),
        )
        .unwrap();

        let project = Uuid::new_v4().to_string();
        let notice = DeliveryNotice {
            aud: "workspace-final-delivery-v1".to_owned(),
            project: project.clone(),
            revision: 1,
            creator: wallet.clone(),
            wallet: true,
            issued: Utc::now().timestamp(),
            title: None,
            verdict_summary: None,
            verified_tasks: None,
            attachment: None,
            attachment_omitted: false,
        };
        assert_eq!(
            dispatch_workspace_delivery(&store, &sender_one, &notice).await,
            StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            dispatch_workspace_delivery(&store, &sender_two, &notice).await,
            StatusCode::ACCEPTED
        );
        assert_eq!(
            dispatch_workspace_delivery(&store, &sender_two, &notice).await,
            StatusCode::ACCEPTED
        );
        {
            let recorded = calls.lock().unwrap();
            assert_eq!(recorded.len(), 2);
            assert_eq!(recorded[0], recorded[1]);
            assert!(recorded[1].1.contains("old@example.test"));
            assert!(!recorded[1].1.contains("new@example.test"));
        }

        // Contact change after an ambiguous response cancels retry without calling Resend.
        let notice_two = DeliveryNotice {
            aud: "workspace-final-delivery-v1".to_owned(),
            project,
            revision: 2,
            creator: wallet,
            wallet: true,
            issued: Utc::now().timestamp(),
            title: None,
            verdict_summary: None,
            verified_tasks: None,
            attachment: None,
            attachment_omitted: false,
        };
        assert_eq!(
            dispatch_workspace_delivery(&store, &sender_one, &notice_two).await,
            StatusCode::SERVICE_UNAVAILABLE
        );
        let new_email = format!("changed-{email}");
        store
            .set_verified_review_email(&account_id, "google", Some(&new_email))
            .await
            .unwrap();
        assert_eq!(
            dispatch_workspace_delivery(&store, &sender_two, &notice_two).await,
            StatusCode::NO_CONTENT
        );
        assert_eq!(calls.lock().unwrap().len(), 3);
        server.abort();
    }
}
