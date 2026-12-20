---
type: regex
target: { source: file, path: .scratch/attachments/issues/03-empty-upload-fails-in-the-forwarding.md }
match: contains
---
Status: agent-ready[\s\S]*A multipart POST with an empty file reaches the server
