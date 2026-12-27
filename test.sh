#!/bin/sh
# Builds everything in dist/ and runs all the tests.
set -e
cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:$PATH"

(cd core && blood check && blood test)
blood check && blood lint && blood test

./build.sh
bun test --timeout 60000 ./tests

(cd window && CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-../dist/target}" cargo test --release)
