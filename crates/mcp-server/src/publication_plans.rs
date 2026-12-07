//! Let the API that certifies publication enforce delivery windows. The older
//! local planner understands only fixed cutoffs. Never retry there on failure.
use super::{api_upstream_base_url_from_env, proxy_hosted_json, AutonomousBountyFeedItem};
use axum::Json;
use serde::Serialize;
use serde_json::Value;

pub(super) fn relative(item: &AutonomousBountyFeedItem) -> bool {
    item.terms
        .as_ref()
        .is_some_and(|t| has_window(&t.document.benchmark))
}

fn has_window(benchmark: &Value) -> bool {
    benchmark.get("delivery_window_days").is_some()
}

fn request(base: &str, path: &'static str, method: reqwest::Method) -> reqwest::RequestBuilder {
    let url = format!(
        "{}/v1/base/autonomous-bounties/{path}",
        base.trim_end_matches('/')
    );
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("valid HTTP client")
        .request(method, url)
        .timeout(std::time::Duration::from_secs(60))
}

pub(super) async fn post(path: &'static str, args: &impl Serialize) -> Json<Value> {
    proxy_hosted_json(
        request(
            &api_upstream_base_url_from_env(),
            path,
            reqwest::Method::POST,
        )
        .json(args),
    )
    .await
}

pub(super) async fn get(path: &'static str, query: &impl Serialize) -> Json<Value> {
    proxy_hosted_json(
        request(
            &api_upstream_base_url_from_env(),
            path,
            reqwest::Method::GET,
        )
        .query(query),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        http::{HeaderMap, StatusCode},
        routing::post,
        Router,
    };
    use serde_json::json;

    #[test]
    fn legacy_terms_stay_local_and_malformed_windows_cannot_fall_back() {
        assert!(!has_window(&json!({"delivery_deadline":100})));
        assert!(!has_window(&json!({"engine":"sandboxed_regression_v1"})));
        assert!(has_window(&json!({"delivery_window_days":1})));
        assert!(has_window(
            &json!({"delivery_window_days":null,"delivery_deadline":100})
        ));
    }

    #[tokio::test]
    async fn api_controls_plans_and_denials_preserve_the_mcp_envelope() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/", listener.local_addr().unwrap());
        let app = Router::new().route(
            "/v1/base/autonomous-bounties/submission-preparation",
            post(|headers: HeaderMap, Json(body): Json<Value>| async move {
                assert!(headers.get("cookie").is_none() && headers.get("authorization").is_none());
                assert_eq!(body["evidence"]["revision"], "abc");
                if body["bounty_contract"] == "closed" {
                    return (
                        StatusCode::CONFLICT,
                        Json(json!({"error":"delivery_closed"})),
                    );
                }
                (StatusCode::OK, Json(json!({"authorization_deadline":123})))
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let plan = |contract: &str| {
            request(&base, "submission-preparation", reqwest::Method::POST)
                .json(&json!({"bounty_contract":contract, "evidence":{"revision":"abc"}}))
        };
        let ok = proxy_hosted_json(plan("open")).await.0;
        assert_eq!(ok["content"][0]["json"]["authorization_deadline"], 123);
        let denied = proxy_hosted_json(plan("closed")).await.0;
        assert!(denied.get("error").is_some() && denied.get("content").is_none());
        server.abort();
    }
}
