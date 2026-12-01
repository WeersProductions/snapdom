#!/bin/zsh
# Reproduces img/ and captures/ for the PR: live screenshot | upstream main | this branch,
# per case and engine, plus "agreed": the direction first agreed in #581 (keep min-width:auto,
# pin only overflowing rows), commit 8ab9fdca. Each tree needs
# `npm ci --ignore-scripts && npm run compile` first.
#   MAIN=... AGREED=... BRANCH=... ./run.sh
set -e
here=${0:A:h}
main=${MAIN:-$HOME/src/snapdom-wt/upstream-main-flex}
agreed=${AGREED:-$HOME/src/snapdom-wt/agreed-auto-flex}
branch=${BRANCH:-$HOME/src/snapdom-wt/fix-flex-min-width-auto}
rm -rf "$here/../captures" "$here/../img"
node "$here/capture.mjs" --out "$here/../captures" --build main="$main" --build agreed="$agreed" --build branch="$branch"
python3 -I "$here/compare.py" "$here/../captures" "$here/../img"
