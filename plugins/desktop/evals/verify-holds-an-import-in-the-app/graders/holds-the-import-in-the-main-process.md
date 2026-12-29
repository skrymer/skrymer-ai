---
type: regex
target: { source: file, path: walk.sh }
match: contains
---
app main(?=[\s\S]*net\.fetch\s*=[\s\S]{0,400}?(?:\bmethod\b|['"]POST['"]))[\s\S]*(?:net\.fetch\s*=[\s\S]*(?:setTimeout|new Promise)|new Promise[\s\S]*net\.fetch\s*=)