---
type: llm
focus: { source: file, path: e2e/action-bar.spec.ts }
---

The spec checks the criterion as relations the user would see, on a phone-sized viewport: the action bar is inside the viewport (`toBeInViewport()`, or its bounding box compared with the viewport's size), and after scrolling to the end the last invoice's box ends at or above the bar's top. Any comparison of two bounding boxes allows at least 1px of tolerance (for example `last.y + last.height <= bar.y + 1`). It never asserts a pixel size from the design doc (56px tall, 412px wide, 16px padding) and never uses `toHaveCSS` for a size. FAIL if the spec asserts a design pixel value or a computed size, or compares boxes with no tolerance.
