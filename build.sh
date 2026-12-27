#!/bin/sh
# Builds in dist/ the three files that a page needs, and says how big they are.
set -e
cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:$PATH"

mkdir -p dist
blood build editor --release --target wasm32-unknown-unknown --emit cdylib -o dist/rubric.wasm
bun build web/rubric.js --minify --outfile dist/rubric.js
cat web/rubric.css plugins/markdown/markdown.css > dist/rubric.css
for file in js wasm css; do echo "rubric.$file $(wc -c < dist/rubric.$file | tr -d " ") bytes, $(gzip -9c dist/rubric.$file | wc -c | tr -d " ") with gzip"; done
