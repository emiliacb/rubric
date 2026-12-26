#!/bin/sh
# Builds everything in dist/ and runs all the tests.
set -e
cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:$PATH"

(cd core && blood check && blood test)
blood check && blood lint && blood test

mkdir -p dist
blood build editor --release --target wasm32-unknown-unknown --emit cdylib -o dist/rubric.wasm
bun test ./tests

(cd window && CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-../dist/target}" cargo test --release)
