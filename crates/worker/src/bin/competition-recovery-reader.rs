#[path = "../competition_recovery_reader.rs"]
mod competition;
#[path = "../recovery_runtime.rs"]
mod recovery_runtime;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    recovery_runtime::run::<competition::Reader>().await
}
