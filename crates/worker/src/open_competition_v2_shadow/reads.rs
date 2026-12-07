//! A transient provider hold may pause one independent comparison in memory.
//! The caller still discards all work on terminal failure or cancellation.
use chain_base::{ChainBaseError, JsonRpcTransport, ReqwestJsonRpcTransport};
use serde_json::Value;
use std::time::Duration;
use tokio::time::{sleep_until, timeout_at, Instant};

const MAX_ATTEMPTS: usize = 5;
const MAX_READ: Duration = Duration::from_secs(150);

pub(super) struct Reads(ReqwestJsonRpcTransport);
impl Reads {
    pub(super) fn new() -> Result<Self, ChainBaseError> {
        Ok(Self(
            ReqwestJsonRpcTransport::single_attempt_without_redirects(Duration::from_secs(15))?,
        ))
    }
}

fn delay(error: &ChainBaseError, attempt: usize) -> Option<Duration> {
    let minimum = match error {
        ChainBaseError::RpcRetryAfter {
            status: 429 | 503,
            retry_after_seconds,
        } => *retry_after_seconds,
        ChainBaseError::RpcHttpStatus(429 | 502..=504) => 0,
        ChainBaseError::RpcTransport(message) if message == "request timed out" => 0,
        _ => return None,
    };
    Some(Duration::from_secs(minimum.max(1u64 << attempt.min(4))))
}

#[async_trait::async_trait]
impl JsonRpcTransport for Reads {
    async fn post_json_value(&self, url: &str, request: &Value) -> Result<Value, ChainBaseError> {
        if !matches!(
            request["method"].as_str(),
            Some("eth_getLogs" | "eth_getBlockByNumber")
        ) {
            return Err(ChainBaseError::RpcTransport(
                "unsupported shadow read".into(),
            ));
        }
        let deadline = Instant::now() + MAX_READ;
        let wire = self.0.clone().with_read_observation_deadline(deadline);
        for attempt in 0..MAX_ATTEMPTS {
            let result = timeout_at(deadline, wire.post_json_value(url, request))
                .await
                .map_err(|_| {
                    ChainBaseError::RpcTransport("shadow read deadline exhausted".into())
                })?;
            let Err(error) = result else { return result };
            let Some(wait) = delay(&error, attempt) else {
                return Err(error);
            };
            // Do not shorten Retry-After or bypass the shared endpoint hold.
            let Some(resume) = Instant::now()
                .checked_add(wait)
                .filter(|t| *t < deadline && attempt + 1 < MAX_ATTEMPTS)
            else {
                return Err(error);
            };
            sleep_until(resume).await;
        }
        unreachable!("the final attempt always returns its result")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_classified_transient_read_errors_are_retried() {
        assert_eq!(
            delay(&ChainBaseError::RpcTransport("request timed out".into()), 1),
            Some(Duration::from_secs(2))
        );
        assert!(delay(
            &ChainBaseError::RpcTransport("malformed certificate".into()),
            0
        )
        .is_none());
        for status in [400, 401, 403, 404, 500] {
            assert!(delay(&ChainBaseError::RpcHttpStatus(status), 0).is_none());
        }
        assert!(delay(&ChainBaseError::InvalidRpcResponse("bad id".into()), 0).is_none());
        assert_eq!(
            delay(
                &ChainBaseError::RpcRetryAfter {
                    status: 429,
                    retry_after_seconds: 41
                },
                2
            ),
            Some(Duration::from_secs(41))
        );
        assert_eq!(
            delay(&ChainBaseError::RpcHttpStatus(429), 3),
            Some(Duration::from_secs(8))
        );
    }
    #[tokio::test]
    async fn mutation_is_refused_before_network_access() {
        let err = Reads::new()
            .unwrap()
            .post_json_value(
                "https://rpc.invalid",
                &serde_json::json!({"method":"eth_sendRawTransaction"}),
            )
            .await
            .unwrap_err();
        assert!(matches!(err,ChainBaseError::RpcTransport(ref s) if s=="unsupported shadow read"));
    }
}
