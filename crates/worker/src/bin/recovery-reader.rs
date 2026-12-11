#[path = "../recovery_reader.rs"]
mod recovery_reader;

#[path = "../recovery_runtime.rs"]
mod recovery_runtime;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    recovery_runtime::run::<recovery_reader::Reader>().await
}
