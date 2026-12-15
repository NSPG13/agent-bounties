use super::{build_bounty_post_handoff, HeaderMap, PrepareBountyPostArgs, SharedState};
use db::PostingDraftError;
use serde_json::{json, Value};

const GRANT_HEADER: &str = "x-agentizable-draft-grant";

pub(super) async fn save(
    state: &SharedState,
    headers: &HeaderMap,
    args: &PrepareBountyPostArgs,
) -> Result<Value, String> {
    let mut grants = headers.get_all(GRANT_HEADER).iter();
    let grant = grants.next().and_then(|value| value.to_str().ok());
    let (Some(grant), None) = (grant, grants.next()) else {
        return Err(
            "[draft_grant_required] Supply one owner grant in the transport header.".to_owned(),
        );
    };
    let operation = args.posting_operation_id.ok_or(
        "[invalid_request] Supply the posting_operation_id issued with the owner's grant.",
    )?;
    let store = state
        .store
        .as_ref()
        .ok_or("[draft_storage_unavailable] Draft storage is unavailable.")?;
    let (draft, mut receipt) = draft_envelope(args)?;
    let timezone = receipt["timezone"].as_str();
    let saved = store.save_agent_posting_draft(operation, grant, &draft, timezone).await
        .map_err(|failure| match failure {
            PostingDraftError::GrantInvalid => "[draft_grant_invalid] The grant is invalid, expired, revoked, or belongs to another operation.",
            PostingDraftError::Conflict | PostingDraftError::Deleted | PostingDraftError::WalletActivity => "[revision_conflict] The operation already has different terms or the owner closed it.",
            PostingDraftError::Limit => "[draft_limit_reached] The owner has reached the saved draft limit.",
            PostingDraftError::Invalid | PostingDraftError::NonCanonicalJson | PostingDraftError::NotFound => "[invalid_draft] The terms could not be saved as a posting draft.",
            PostingDraftError::Database(_) => "[draft_storage_unavailable] Draft storage is unavailable.",
        })?;
    receipt["state"] = json!("saved_draft_review_required");
    receipt["draft_saved"] = json!(true);
    receipt["revision"] = json!(saved.revision);
    receipt["next_action"] = json!("Have the owner sign in at the first-party URL and review the private draft. Only the owner can approve the terms and choose whether to fund.");
    Ok(receipt)
}

fn draft_envelope(args: &PrepareBountyPostArgs) -> Result<(Value, Value), String> {
    if args.review_mode.as_deref() != Some("creator")
        || args.crowdfund
        || args.meta_child.is_some()
        || args.source_url.is_some()
        || args.discovery_source.is_some()
        || args.retired_reference_attachment.is_some()
        || args.bounty_image.is_some()
        || args.image_prompt.is_some()
        || args.image_alt_text.is_some()
    {
        return Err("[invalid_draft] Draft grants support creator-review briefs. Add images, references, or special funding terms on the owner's review page.".to_owned());
    }
    if args
        .acceptance_criteria
        .iter()
        .any(|criterion| criterion.contains(['\r', '\n', '\0']))
        || [&args.objective, &args.description, &args.goal]
            .into_iter()
            .flatten()
            .any(|text| text.contains('\0'))
        || args.title.contains('\0')
    {
        return Err(
            "[invalid_draft] Use text without NUL and one line per acceptance criterion."
                .to_owned(),
        );
    }
    let prepared = build_bounty_post_handoff(args, None)?;
    let criteria: Vec<_> = prepared["acceptance_criteria"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let draft = json!({
        "schema": "agent-bounties/posting-draft-v1",
        "id": prepared["posting_operation_id"],
        "role": "post",
        "goal": prepared["goal"],
        "preferences": "",
        "brief": {
            "preparation_mode": "manual",
            "title": prepared["title"],
            "objective": prepared["objective"],
            "description": prepared["description"].as_str().unwrap_or_default(),
            "goal": prepared["goal"],
            "criteria": criteria.join("\n"),
            "budget_usdc": prepared["total_budget_usdc"],
            "review_reward_usdc": prepared["verifier_reward_usdc"],
            "deadline_at": prepared["delivery_deadline"],
            "evaluation_mode": "human_review",
            "review_consent": false,
        },
        "draft": null,
        "draft_stale": false,
        "reference_attachment": null,
    });
    Ok((draft, prepared))
}
