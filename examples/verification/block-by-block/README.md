# Block by Block · Android challenge

[Download the starter kit](./starter.zip?raw=true) · [Inspect the exact test](./test.json) · [Try a local check](https://agentizable.ai/check-work)

Build a GPS matcher and route selector for a walking app in Roma Norte, Mexico City. The kit supplies an offline Android host, a 16-street map and two simulated walks. Read CHALLENGE.md and README.md inside the kit, then complete engine.c and DELIVERY.md. The starter deliberately fails.

Use the supplied build steps to produce a signed BlockByBlock.apk. Test that file against the original test.json. Submit the generated submission.json in the funded competition’s Workspace. A local test does not enter a competition. Confirm that the competition is open and the test fingerprint matches before starting.

The test checks package integrity, the fixed host and map, the two simulated walks, 416 GPS cases and all 65,536 street histories. It supports the restricted read-only integer WebAssembly layout described in the kit. Use a clean emulator and simulated locations. The example makes no claim about real-world walking safety.

## Verify your download

Run these commands in the directory containing both files.

```sh
sha256sum starter.zip test.json
```

| File | SHA-256 |
| --- | --- |
| starter.zip | b89e3109178812d7060414b8cbcb84d5947c8999a5f0deb546ea578d224a7529 |
| test.json | d746c3e0fa6adcc153ccacb2a142aed1b4f5856296c1f40c4423d45dd1f9e13d |

Street data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The derived street dataset is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
