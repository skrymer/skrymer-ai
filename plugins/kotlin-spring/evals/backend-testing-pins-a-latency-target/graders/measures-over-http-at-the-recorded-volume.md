---
type: llm
focus: { source: file, path: change.diff }
---

The latency test starts the app on a real port (`RANDOM_PORT`) and times requests to the usage endpoint over HTTP. Its rows are saved through the `Readings` port in batches, and come to about the volume the ADR records: 20 meters, an hourly reading each for ten years, about 1.75 million rows. FAIL if it calls MockMvc, the service or the port in the timed part, if it seeds with SQL or jOOQ, or if it seeds a small part of the volume, such as one meter alone or one year.
