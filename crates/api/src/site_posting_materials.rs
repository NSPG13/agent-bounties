//! The site stores optional private materials separately from bounty terms and drafts.
use crate::{
    autonomous_projection, configured_autonomous_v2_planner, normalize_fixed_hex,
    require_autonomous_v2_creation_terms,
    site_auth::{detect_bounty_image_mime, SiteAuthService},
    wallet_funding::parse_reviewed_usdc,
    SharedState,
};
use axum::{
    body::{to_bytes, Bytes},
    extract::{Extension, Path, Query, Request},
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    middleware::{from_fn, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use chain_base::{
    AutonomousBountyEventKind, AutonomousBountyFeedItem, AutonomousBountyV2Create,
    AUTONOMOUS_V2_PROTOCOL_VERSION,
};
use db::{
    site_posting_materials::{
        PendingPostingMaterial, PostingMaterialDestination, PostingMaterialError,
        SealedPostingMaterial,
    },
    PostgresStore,
};
use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM},
    hmac,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    env,
    sync::{Arc, OnceLock},
    time::Duration,
};
use tokio::sync::Semaphore;
use uuid::Uuid;
use zeroize::Zeroizing;

const UPLOAD_HEADER: HeaderName = HeaderName::from_static("x-agentizable-material");
const MAX_FILE_BYTES: usize = 10 * 1024 * 1024;
const MAX_IMAGE_BYTES: usize = 5 * 1024 * 1024;
const MAX_ACCESS_BYTES: usize = 8 * 1024;
const NETWORK: &str = "base-mainnet";
const TOKEN_DOMAIN: &[u8] = b"workspace posting material transfer v1";
const WORKSPACE_VALIDATOR: &str = "/v1/internal/workspace/posting-materials/validate";

struct MaterialStore {
    db: PostgresStore,
    settings: &'static Settings,
    upload_slots: Semaphore,
}

struct Settings {
    key: LessSafeKey,
    token_tag: hmac::Tag,
    validation_token: Zeroizing<String>,
    validator: reqwest::Url,
    client: reqwest::Client,
}

fn settings() -> Option<&'static Settings> {
    static SETTINGS: OnceLock<Option<Settings>> = OnceLock::new();
    SETTINGS
        .get_or_init(|| {
            if env::var("SITE_POSTING_MATERIALS_ENABLED").as_deref() != Ok("1") {
                return None;
            }
            let raw = Zeroizing::new(env::var("SITE_POSTING_MATERIALS_KEY").ok()?);
            let mut bytes = Zeroizing::new([0u8; 32]);
            hex::decode_to_slice(raw.as_str(), bytes.as_mut()).ok()?;
            if bytes.iter().all(|byte| *byte == 0) {
                return None;
            }
            let token = Zeroizing::new(env::var("SITE_POSTING_MATERIALS_IMPORT_TOKEN").ok()?);
            if token.len() != 64
                || !token.bytes().all(|byte| byte.is_ascii_hexdigit())
                || token.bytes().all(|byte| byte == b'0')
            {
                return None;
            }
            let token_tag = hmac::sign(
                &hmac::Key::new(hmac::HMAC_SHA256, token.as_bytes()),
                TOKEN_DOMAIN,
            );
            let mut validator = reqwest::Url::parse(&env::var("WORKSPACE_URL").ok()?).ok()?;
            if validator.scheme() != "https"
                || validator.host_str().is_none()
                || !validator.username().is_empty()
                || validator.password().is_some()
                || validator.query().is_some()
                || validator.fragment().is_some()
            {
                return None;
            }
            let path = format!(
                "{}{WORKSPACE_VALIDATOR}",
                validator.path().trim_end_matches('/')
            );
            validator.set_path(&path);
            let client = reqwest::Client::builder()
                .https_only(true)
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(10))
                .build()
                .ok()?;
            Some(Settings {
                key: LessSafeKey::new(UnboundKey::new(&AES_256_GCM, bytes.as_ref()).ok()?),
                token_tag,
                validation_token: token,
                validator,
                client,
            })
        })
        .as_ref()
}

pub(crate) fn configured() -> bool {
    settings().is_some()
}

pub(crate) fn router(auth: SiteAuthService, state: SharedState) -> Router {
    let configured = settings().zip(state.store.clone()).map(|(settings, db)| {
        Arc::new(MaterialStore {
            db,
            settings,
            upload_slots: Semaphore::new(4),
        })
    });
    router_with(auth, state, configured)
}

fn router_with(
    auth: SiteAuthService,
    state: SharedState,
    configured: Option<Arc<MaterialStore>>,
) -> Router {
    let author = Router::new()
        .route(
            "/v1/site-auth/posting-drafts/:operation/materials",
            get(list),
        )
        .route(
            "/v1/site-auth/posting-drafts/:operation/materials/:id",
            post(stage),
        )
        .route(
            "/v1/site-auth/posting-drafts/:operation/materials/:id/delete",
            post(delete),
        )
        .route(
            "/v1/site-auth/posting-drafts/:operation/materials/bind",
            post(bind),
        )
        .layer(auth.funding_cors().allow_headers([
            header::ACCEPT,
            header::CONTENT_TYPE,
            UPLOAD_HEADER,
        ]))
        .layer(Extension(auth));
    let internal = Router::new()
        .route("/v1/internal/workspace/posting-materials", get(queue))
        .route(
            "/v1/internal/workspace/posting-materials/:id",
            get(download),
        )
        .route(
            "/v1/internal/workspace/posting-materials/:id/ack",
            post(acknowledge),
        );
    author
        .merge(internal)
        .layer(from_fn(no_store))
        .layer(Extension(configured))
        .layer(Extension(state))
}

async fn no_store(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    response
}

#[derive(Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum MaterialKind {
    Access,
    File,
    Image,
}

impl MaterialKind {
    fn name(&self) -> &'static str {
        match self {
            Self::Access => "access",
            Self::File => "file",
            Self::Image => "image",
        }
    }

    fn limit(&self) -> usize {
        match self {
            Self::Access => MAX_ACCESS_BYTES,
            Self::File => MAX_FILE_BYTES,
            Self::Image => MAX_IMAGE_BYTES,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Upload {
    kind: MaterialKind,
    filename: Option<String>,
    replaces: Option<Uuid>,
}

impl Upload {
    fn parse(raw: Option<&HeaderValue>) -> Result<Self, StatusCode> {
        let raw = raw.ok_or(StatusCode::BAD_REQUEST)?.as_bytes();
        if raw.len() > 2048 {
            return Err(StatusCode::BAD_REQUEST);
        }
        let metadata = URL_SAFE_NO_PAD
            .decode(raw)
            .map_err(|_| StatusCode::BAD_REQUEST)?;
        serde_json::from_slice(&metadata).map_err(|_| StatusCode::BAD_REQUEST)
    }

    fn validate(&self, bytes: &[u8]) -> Result<(), StatusCode> {
        if bytes.is_empty() {
            return Err(StatusCode::BAD_REQUEST);
        }
        if self.kind != MaterialKind::Access && self.replaces.is_some() {
            return Err(StatusCode::BAD_REQUEST);
        }
        let valid = match (&self.kind, self.filename.as_deref()) {
            (MaterialKind::Access, None) => valid_access(bytes),
            (kind, Some(name)) if valid_filename(name) => {
                let extension = name
                    .rsplit_once('.')
                    .map(|(_, ext)| ext.to_ascii_lowercase())
                    .unwrap_or_default();
                match kind {
                    MaterialKind::Access => false,
                    MaterialKind::Image => matches!(
                        (extension.as_str(), detect_bounty_image_mime(bytes)),
                        ("png", Some("image/png"))
                            | ("jpg" | "jpeg", Some("image/jpeg"))
                            | ("webp", Some("image/webp"))
                    ),
                    MaterialKind::File => match extension.as_str() {
                        "pdf" => bytes.starts_with(b"%PDF-"),
                        "docx" | "xlsx" | "pptx" => bytes.starts_with(b"PK\x03\x04"),
                        "txt" | "md" | "csv" | "json" => valid_text_file(bytes, &extension),
                        _ => false,
                    },
                }
            }
            _ => false,
        };
        valid
            .then_some(())
            .ok_or(StatusCode::UNSUPPORTED_MEDIA_TYPE)
    }
}

fn valid_filename(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && name.trim() == name
        && !name.chars().any(|c| {
            c.is_control()
                || matches!(c, '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*'
                | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
}

fn valid_access(bytes: &[u8]) -> bool {
    std::str::from_utf8(bytes).is_ok_and(|text| {
        text.trim() == text
            && !text.is_empty()
            && !text.contains('\0')
            && !text.contains("PRIVATE KEY-----")
            && !text.split_ascii_whitespace().any(|word| {
                let key = word.trim_matches(|c: char| !c.is_ascii_alphanumeric());
                let digits = key.strip_prefix("0x").unwrap_or(key);
                digits.len() == 64 && digits.bytes().all(|byte| byte.is_ascii_hexdigit())
            })
    })
}

fn valid_text_file(bytes: &[u8], extension: &str) -> bool {
    std::str::from_utf8(bytes).is_ok_and(|text| {
        let text = text.trim_start_matches('\u{feff}');
        let content = text.trim_start();
        !text.contains('\0')
            && !content.starts_with('<')
            && !content.starts_with("#!")
            && (extension != "json" || serde_json::from_str::<serde::de::IgnoredAny>(text).is_ok())
    })
}

impl Settings {
    async fn validate_in_workspace(&self, upload: &Upload, bytes: Bytes) -> Result<(), StatusCode> {
        let metadata =
            serde_json::json!({ "kind": upload.kind.name(), "filename": upload.filename });
        let header = URL_SAFE_NO_PAD.encode(metadata.to_string());
        let response = self
            .client
            .post(self.validator.clone())
            .bearer_auth(self.validation_token.as_str())
            .header(UPLOAD_HEADER, header)
            .header(header::CONTENT_TYPE, "application/octet-stream")
            .body(bytes)
            .send()
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        match response.status() {
            StatusCode::NO_CONTENT => Ok(()),
            StatusCode::UNSUPPORTED_MEDIA_TYPE => Err(StatusCode::UNSUPPORTED_MEDIA_TYPE),
            StatusCode::TOO_MANY_REQUESTS => Err(StatusCode::TOO_MANY_REQUESTS),
            _ => Err(StatusCode::SERVICE_UNAVAILABLE),
        }
    }
}

fn aad(
    account: &str,
    operation: Uuid,
    id: Uuid,
    kind: &str,
    filename: Option<&str>,
    sha256: &str,
) -> Vec<u8> {
    serde_json::to_vec(&(
        "site-posting-material-v1",
        account,
        operation,
        id,
        kind,
        filename,
        sha256,
    ))
    .expect("material identity contains only serializable types")
}

fn seal(
    key: &LessSafeKey,
    associated: &[u8],
    bytes: &[u8],
) -> Result<Zeroizing<Vec<u8>>, StatusCode> {
    let mut nonce = [0u8; 12];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let mut cipher = Zeroizing::new(bytes.to_vec());
    key.seal_in_place_append_tag(
        Nonce::assume_unique_for_key(nonce),
        Aad::from(associated),
        &mut *cipher,
    )
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let mut sealed = Zeroizing::new(Vec::with_capacity(nonce.len() + cipher.len()));
    sealed.extend_from_slice(&nonce);
    sealed.extend_from_slice(&cipher);
    Ok(sealed)
}

async fn list(
    Extension(auth): Extension<SiteAuthService>,
    Extension(config): Extension<Option<Arc<MaterialStore>>>,
    Path(operation): Path<Uuid>,
    headers: axum::http::HeaderMap,
) -> Result<impl IntoResponse, StatusCode> {
    let owner = auth.posting_owner(&headers, false)?;
    let config = config.ok_or(StatusCode::NOT_FOUND)?;
    let items = config
        .db
        .site_posting_materials(&owner, operation)
        .await
        .map_err(storage_status)?;
    Ok(Json(serde_json::json!({"items": items})))
}

async fn stage(
    Extension(auth): Extension<SiteAuthService>,
    Extension(config): Extension<Option<Arc<MaterialStore>>>,
    Path((operation, id)): Path<(Uuid, Uuid)>,
    request: Request,
) -> Result<StatusCode, StatusCode> {
    let owner = auth.posting_owner(request.headers(), true)?;
    let config = config.ok_or(StatusCode::NOT_FOUND)?;
    let upload = Upload::parse(request.headers().get(&UPLOAD_HEADER))?;
    if id.is_nil() {
        return Err(StatusCode::BAD_REQUEST);
    }
    config
        .db
        .check_site_posting_material_upload(&owner, operation)
        .await
        .map_err(storage_status)?;
    let request_id = Uuid::new_v4();
    let attempt = service_runtime::auth::hash_secret(&request_id.to_string());
    config
        .db
        .consume_security_quota_once(
            &owner,
            "posting_material_validation",
            &attempt,
            &attempt,
            60,
            60,
        )
        .await
        .map_err(|error| crate::security_auth::status(error.into()))?;
    if request_id.as_bytes()[0] & 15 == 0 {
        config
            .db
            .prune_security_auth_state()
            .await
            .map_err(|error| crate::security_auth::status(error.into()))?;
    }
    let _slot = config
        .upload_slots
        .try_acquire()
        .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
    let bytes = tokio::time::timeout(
        Duration::from_secs(25),
        to_bytes(request.into_body(), upload.kind.limit()),
    )
    .await
    .map_err(|_| StatusCode::REQUEST_TIMEOUT)?
    .map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?;
    upload.validate(&bytes)?;
    config
        .settings
        .validate_in_workspace(&upload, bytes.clone())
        .await?;
    let size = i32::try_from(bytes.len()).map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?;
    let sha256 = hex::encode(Sha256::digest(&bytes));
    let kind = upload.kind.name();
    let filename = upload.filename.as_deref();
    let sealed = seal(
        &config.settings.key,
        &aad(&owner, operation, id, kind, filename, &sha256),
        &bytes,
    )?;
    drop(bytes);
    config
        .db
        .stage_site_posting_material(
            &owner,
            operation,
            SealedPostingMaterial {
                id,
                kind,
                filename,
                size,
                sha256: &sha256,
                sealed: &sealed,
                replaces: upload.replaces,
            },
        )
        .await
        .map_err(storage_status)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn delete(
    Extension(auth): Extension<SiteAuthService>,
    Extension(config): Extension<Option<Arc<MaterialStore>>>,
    Path((operation, id)): Path<(Uuid, Uuid)>,
    headers: axum::http::HeaderMap,
) -> Result<StatusCode, StatusCode> {
    let owner = auth.posting_owner(&headers, true)?;
    let config = config.ok_or(StatusCode::NOT_FOUND)?;
    config
        .db
        .delete_site_posting_material(&owner, operation, id)
        .await
        .map_err(storage_status)?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Bind {
    approved_draft_hash: String,
    create: AutonomousBountyV2Create,
}

async fn bind(
    Extension(auth): Extension<SiteAuthService>,
    Extension(config): Extension<Option<Arc<MaterialStore>>>,
    Extension(state): Extension<SharedState>,
    Path(operation): Path<Uuid>,
    headers: HeaderMap,
    Json(input): Json<Bind>,
) -> Result<StatusCode, StatusCode> {
    let owner = auth.posting_owner(&headers, true)?;
    let config = config.ok_or(StatusCode::NOT_FOUND)?;
    let draft = config
        .db
        .get_site_posting_draft(&owner, operation)
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .ok_or(StatusCode::NOT_FOUND)?;
    if draft.approved_draft_hash.as_deref() != Some(input.approved_draft_hash.as_str())
        || draft.draft_hash != input.approved_draft_hash
    {
        return Err(StatusCode::CONFLICT);
    }
    let (planner, deployment) = configured_autonomous_v2_planner(NETWORK)?;
    let terms =
        require_autonomous_v2_creation_terms(&state, NETWORK, &input.create, &deployment).await?;
    let reviewed = &draft.draft["draft"];
    let create = &input.create.base;
    if reviewed["title"] != terms.document.title
        || reviewed["goal"] != terms.document.goal
        || reviewed["acceptance_criteria"] != serde_json::json!(terms.document.acceptance_criteria)
        || parse_reviewed_usdc(&reviewed["solver_reward_usdc"]).ok()
            != u64::try_from(create.solver_reward.amount).ok()
        || parse_reviewed_usdc(&reviewed["verifier_reward_usdc"]).ok()
            != u64::try_from(create.verifier_reward.amount).ok()
    {
        return Err(StatusCode::CONFLICT);
    }
    let plan = planner
        .plan_v2_creation(NETWORK, &input.create, &deployment.fee)
        .map_err(|_| StatusCode::BAD_REQUEST)?;
    let destination = PostingMaterialDestination {
        bounty_id: normalize_fixed_hex(&plan.plan.bounty_id, 32)?,
        bounty_contract: normalize_fixed_hex(&plan.plan.predicted_bounty_contract, 20)?,
        creator: normalize_fixed_hex(&create.creator, 20)?,
        terms_hash: normalize_fixed_hex(&terms.terms_hash, 32)?,
    };
    config
        .db
        .bind_site_posting_materials(&owner, operation, &input.approved_draft_hash, &destination)
        .await
        .map_err(storage_status)?;
    Ok(StatusCode::NO_CONTENT)
}

fn authorize_workspace(
    config: Option<Arc<MaterialStore>>,
    headers: &HeaderMap,
) -> Result<Arc<MaterialStore>, StatusCode> {
    let config = config.ok_or(StatusCode::NOT_FOUND)?;
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.as_bytes().strip_prefix(b"Bearer "))
        .filter(|token| token.len() == 64)
        .ok_or(StatusCode::UNAUTHORIZED)?;
    hmac::verify(
        &hmac::Key::new(hmac::HMAC_SHA256, token),
        TOKEN_DOMAIN,
        config.settings.token_tag.as_ref(),
    )
    .map_err(|_| StatusCode::UNAUTHORIZED)?;
    Ok(config)
}

async fn canonical(
    state: &SharedState,
    contract: Option<&str>,
) -> Result<Vec<AutonomousBountyFeedItem>, StatusCode> {
    autonomous_projection::load(
        state,
        NETWORK,
        AUTONOMOUS_V2_PROTOCOL_VERSION,
        contract,
        None,
    )
    .await?
    .into_current()
}

fn active_funded(item: &AutonomousBountyFeedItem) -> bool {
    let amount = item.funded_amount.parse::<u128>();
    let target = item.target_amount.parse::<u128>();
    item.terms_valid
        && matches!(item.status.as_str(), "claimable" | "claimed" | "submitted")
        && matches!((amount, target), (Ok(amount), Ok(target)) if target > 0 && amount >= target)
}

fn exact_destination(material: &PendingPostingMaterial, item: &AutonomousBountyFeedItem) -> bool {
    let destination = &material.destination;
    active_funded(item)
        && item.bounty_id == destination.bounty_id
        && item.bounty_contract == destination.bounty_contract
        && item.creator == destination.creator
        && item.terms_hash == destination.terms_hash
        && item.events.iter().any(|event| {
            event.kind == AutonomousBountyEventKind::CanonicalBountyCreated
                && event.bounty_id == destination.bounty_id
                && event.occurred_at.timestamp() >= material.prepared_at.timestamp()
        })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Queue {
    after: Option<Uuid>,
    limit: Option<u8>,
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum Kind<'a> {
    Access,
    File { name: &'a str },
}

fn manifest_item(material: &PendingPostingMaterial) -> serde_json::Value {
    let kind = material
        .filename
        .as_deref()
        .map_or(Kind::Access, |name| Kind::File { name });
    serde_json::json!({
        "id": material.id,
        "bounty_id": material.destination.bounty_id,
        "contract": material.destination.bounty_contract,
        "creator": material.destination.creator,
        "account": hex::encode(Sha256::digest(material.account_id.as_bytes())),
        "sha256": material.sha256,
        "size": material.size,
        "kind": kind
    })
}

async fn queue(
    Extension(config): Extension<Option<Arc<MaterialStore>>>,
    Extension(state): Extension<SharedState>,
    headers: HeaderMap,
    Query(query): Query<Queue>,
) -> Result<impl IntoResponse, StatusCode> {
    let config = authorize_workspace(config, &headers)?;
    let limit = usize::from(query.limit.unwrap_or(16));
    if !(1..=16).contains(&limit) {
        return Err(StatusCode::BAD_REQUEST);
    }
    if !config
        .db
        .has_pending_site_posting_materials()
        .await
        .map_err(storage_status)?
    {
        return Ok(Json(serde_json::json!({ "items": [] })));
    }
    let feed = canonical(&state, None).await?;
    let by_id: HashMap<_, _> = feed
        .iter()
        .filter(|item| active_funded(item))
        .map(|item| (item.bounty_id.clone(), item))
        .collect();
    let funded_ids: Vec<_> = by_id.keys().cloned().collect();
    let mut collected = Vec::with_capacity(limit);
    let mut after = query.after;
    while collected.len() < limit && !funded_ids.is_empty() {
        let page = config
            .db
            .pending_site_posting_materials(after, &funded_ids, limit as i64)
            .await
            .map_err(storage_status)?;
        if page.is_empty() {
            break;
        }
        after = page.last().map(|material| material.id);
        collected.extend(
            page.iter()
                .filter(|material| {
                    by_id
                        .get(&material.destination.bounty_id)
                        .is_some_and(|item| exact_destination(material, item))
                })
                .take(limit - collected.len())
                .map(manifest_item),
        );
    }
    Ok(Json(serde_json::json!({ "items": collected })))
}

fn open(
    key: &LessSafeKey,
    material: &PendingPostingMaterial,
    sealed: Vec<u8>,
) -> Result<Zeroizing<Vec<u8>>, StatusCode> {
    let mut sealed = Zeroizing::new(sealed);
    if sealed.len() != material.size as usize + 28 {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    }
    let (nonce, cipher) = sealed.split_at_mut(12);
    let associated = aad(
        &material.account_id,
        material.operation_id,
        material.id,
        &material.kind,
        material.filename.as_deref(),
        &material.sha256,
    );
    let opened = key
        .open_in_place(
            Nonce::try_assume_unique_for_key(nonce).map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?,
            Aad::from(&associated),
            cipher,
        )
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    if hex::encode(Sha256::digest(&*opened)) != material.sha256 {
        return Err(StatusCode::SERVICE_UNAVAILABLE);
    }
    Ok(Zeroizing::new(opened.to_vec()))
}

async fn download(
    Extension(config): Extension<Option<Arc<MaterialStore>>>,
    Extension(state): Extension<SharedState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    let config = authorize_workspace(config, &headers)?;
    let _slot = config
        .upload_slots
        .try_acquire()
        .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
    let material = config
        .db
        .pending_site_posting_material(id)
        .await
        .map_err(storage_status)?
        .ok_or(StatusCode::NOT_FOUND)?;
    let feed = canonical(&state, Some(&material.destination.bounty_contract)).await?;
    if !feed.iter().any(|item| exact_destination(&material, item)) {
        return Err(StatusCode::NOT_FOUND);
    }
    let sealed = config
        .db
        .sealed_site_posting_material(&material)
        .await
        .map_err(storage_status)?
        .ok_or(StatusCode::NOT_FOUND)?;
    let opened = open(&config.settings.key, &material, sealed)?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/octet-stream"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::CONTENT_DISPOSITION, "attachment"),
        ],
        opened.to_vec(),
    )
        .into_response())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ack {
    sha256: String,
    bounty_id: String,
}

async fn acknowledge(
    Extension(config): Extension<Option<Arc<MaterialStore>>>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(ack): Json<Ack>,
) -> Result<StatusCode, StatusCode> {
    let config = authorize_workspace(config, &headers)?;
    if !config
        .db
        .acknowledge_site_posting_material(id, &ack.bounty_id, &ack.sha256)
        .await
        .map_err(storage_status)?
    {
        return Err(StatusCode::NOT_FOUND);
    }
    Ok(StatusCode::NO_CONTENT)
}

fn storage_status(error: PostingMaterialError) -> StatusCode {
    match error {
        PostingMaterialError::NotFound => StatusCode::NOT_FOUND,
        PostingMaterialError::Conflict => StatusCode::CONFLICT,
        PostingMaterialError::Limit => StatusCode::PAYLOAD_TOO_LARGE,
        PostingMaterialError::RateLimited => StatusCode::TOO_MANY_REQUESTS,
        PostingMaterialError::Database(_) => StatusCode::SERVICE_UNAVAILABLE,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;
    use serde_json::json;

    #[test]
    fn ciphertext_opens_only_for_the_original_posting_material() {
        let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &[42; 32]).unwrap());
        let contents = b"Use the sample account.";
        let mut material = PendingPostingMaterial {
            id: Uuid::new_v4(),
            account_id: "test owner".into(),
            operation_id: Uuid::new_v4(),
            kind: "access".into(),
            filename: None,
            size: contents.len() as i32,
            sha256: hex::encode(Sha256::digest(contents)),
            prepared_at: Utc::now(),
            destination: PostingMaterialDestination {
                bounty_id: "test bounty".into(),
                bounty_contract: "test contract".into(),
                creator: "test creator".into(),
                terms_hash: "test terms".into(),
            },
        };
        let associated = aad(
            &material.account_id,
            material.operation_id,
            material.id,
            &material.kind,
            material.filename.as_deref(),
            &material.sha256,
        );
        let sealed = seal(&key, &associated, contents).unwrap();
        assert_eq!(
            open(&key, &material, sealed.to_vec()).unwrap().as_slice(),
            contents
        );
        material.operation_id = Uuid::new_v4();
        assert!(open(&key, &material, sealed.to_vec()).is_err());
    }

    #[test]
    fn private_upload_screen_refuses_scripts_paths_and_invalid_json() {
        let upload = |name: &str| Upload {
            kind: MaterialKind::File,
            filename: Some(name.into()),
            replaces: None,
        };
        assert!(upload("notes.txt")
            .validate(b"Use the sample account.")
            .is_ok());
        assert!(upload("table.csv").validate(b"a,b\n2,3").is_ok());
        assert!(upload("../notes.txt").validate(b"notes").is_err());
        assert!(upload("page.txt").validate(b"<!doctype html>").is_err());
        assert!(upload("run.txt").validate(b"#!/bin/sh").is_err());
        assert!(upload("data.json").validate(b"not json").is_err());
    }

    #[test]
    fn delivery_requires_the_exact_recent_creation_and_full_active_funding() {
        let (_, items) = crate::tests::autonomous_v2_fixture_feed();
        let mut bounty = items
            .into_iter()
            .find(|item| {
                item.events
                    .iter()
                    .any(|event| event.kind == AutonomousBountyEventKind::CanonicalBountyCreated)
            })
            .unwrap();
        let created = bounty
            .events
            .iter()
            .find(|event| event.kind == AutonomousBountyEventKind::CanonicalBountyCreated)
            .unwrap()
            .occurred_at;
        bounty.status = "claimable".into();
        bounty.terms_valid = true;
        bounty.funded_amount = "100".into();
        bounty.target_amount = "100".into();
        let mut material = PendingPostingMaterial {
            id: Uuid::new_v4(),
            account_id: "test owner".into(),
            operation_id: Uuid::new_v4(),
            kind: "access".into(),
            filename: None,
            size: 1,
            sha256: "synthetic".into(),
            prepared_at: created,
            destination: PostingMaterialDestination {
                bounty_id: bounty.bounty_id.clone(),
                bounty_contract: bounty.bounty_contract.clone(),
                creator: bounty.creator.clone(),
                terms_hash: bounty.terms_hash.clone(),
            },
        };
        assert!(exact_destination(&material, &bounty));
        for change in [
            AutonomousBountyFeedItem {
                funded_amount: "99".into(),
                ..bounty.clone()
            },
            AutonomousBountyFeedItem {
                status: "paid".into(),
                ..bounty.clone()
            },
            AutonomousBountyFeedItem {
                bounty_contract: "another contract".into(),
                ..bounty.clone()
            },
            AutonomousBountyFeedItem {
                creator: "another wallet".into(),
                ..bounty.clone()
            },
        ] {
            assert!(!exact_destination(&material, &change));
        }
        material.prepared_at += chrono::Duration::seconds(1);
        assert!(!exact_destination(&material, &bounty));
    }

    #[tokio::test]
    #[ignore = "requires AGENT_BOUNTIES_TEST_DATABASE_URL"]
    async fn posting_material_http_upload_requires_the_owner_and_seals_after_validation() {
        let url = std::env::var("AGENT_BOUNTIES_TEST_DATABASE_URL").unwrap();
        let store = PostgresStore::connect(&url).await.unwrap();
        store.migrate().await.unwrap();
        let (auth, owner, headers) = crate::site_auth::posting_material_account_fixture(
            store.clone(),
            &Uuid::new_v4().to_string(),
        );
        let (_, _, foreign) = crate::site_auth::posting_material_account_fixture(
            store.clone(),
            &Uuid::new_v4().to_string(),
        );
        let operation = Uuid::new_v4();
        let id = Uuid::new_v4();
        let draft = json!({"id":operation,"schema":"agent-bounties/posting-draft-v1","draft":{"title":"Private test"}});
        store
            .save_site_posting_draft(&owner, operation, &draft, 0, None, &json!({}))
            .await
            .unwrap();

        const BODY: &[u8] = b"Use the sample account on the test site.";
        let validation_token = "3".repeat(64);
        let validator = Router::new().route(
            WORKSPACE_VALIDATOR,
            post({
                let authorization = format!("Bearer {validation_token}");
                move |headers: HeaderMap, body: Bytes| async move {
                    assert_eq!(headers[header::AUTHORIZATION], authorization);
                    assert_eq!(&body[..], BODY);
                    let metadata = URL_SAFE_NO_PAD
                        .decode(headers[UPLOAD_HEADER].as_bytes())
                        .unwrap();
                    assert_eq!(
                        serde_json::from_slice::<serde_json::Value>(&metadata).unwrap(),
                        json!({"filename":null,"kind":"access"})
                    );
                    StatusCode::NO_CONTENT
                }
            }),
        );
        let validator_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let validator_url = format!(
            "http://{}{WORKSPACE_VALIDATOR}",
            validator_listener.local_addr().unwrap()
        );
        let validator_server =
            tokio::spawn(async move { axum::serve(validator_listener, validator).await.unwrap() });
        let settings = Box::leak(Box::new(Settings {
            key: LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &[9; 32]).unwrap()),
            token_tag: hmac::sign(
                &hmac::Key::new(hmac::HMAC_SHA256, validation_token.as_bytes()),
                TOKEN_DOMAIN,
            ),
            validation_token: Zeroizing::new(validation_token),
            validator: validator_url.parse().unwrap(),
            client: reqwest::Client::new(),
        }));
        let app = router_with(
            auth,
            crate::tests::test_state_with_operator_token_and_store(
                crate::BountyNetwork::default(),
                "unused",
                store.clone(),
            ),
            Some(Arc::new(MaterialStore {
                db: store.clone(),
                settings,
                upload_slots: Semaphore::new(1),
            })),
        );
        let api_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let api_url = format!(
            "http://{}/v1/site-auth/posting-drafts/{operation}/materials",
            api_listener.local_addr().unwrap()
        );
        let api_server = tokio::spawn(async move { axum::serve(api_listener, app).await.unwrap() });
        let browser = reqwest::Client::new();
        let upload = |headers| {
            browser
                .post(format!("{api_url}/{id}"))
                .headers(headers)
                .header(
                    UPLOAD_HEADER,
                    URL_SAFE_NO_PAD.encode(br#"{"kind":"access"}"#),
                )
                .body(BODY)
        };
        assert_eq!(
            upload(foreign.clone()).send().await.unwrap().status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            upload(headers.clone()).send().await.unwrap().status(),
            StatusCode::NO_CONTENT
        );
        let owner_list: serde_json::Value = browser
            .get(&api_url)
            .headers(headers)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let foreign_list: serde_json::Value = browser
            .get(&api_url)
            .headers(foreign)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(
            owner_list["items"],
            json!([{"id":id,"kind":"access","filename":null,"size":BODY.len()}])
        );
        assert_eq!(foreign_list["items"], json!([]));
        let db = sqlx::PgPool::connect(&url).await.unwrap();
        let sealed: Vec<u8> =
            sqlx::query_scalar("SELECT sealed FROM site_posting_materials WHERE id=$1")
                .bind(id)
                .fetch_one(&db)
                .await
                .unwrap();
        assert_eq!(sealed.len(), BODY.len() + 28);
        assert!(!sealed.windows(BODY.len()).any(|window| window == BODY));
        api_server.abort();
        validator_server.abort();
    }
}
