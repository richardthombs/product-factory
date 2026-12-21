product-factory-template-version: 1
# SPDX-License-Identifier: MIT-0
# Runs product-factory check before a push to the remote's default branch, so
# invalid product events, an out-of-date product model and stale product
# changes are stopped before they reach it. Written by product-factory init.
remote="$1"
default_branch=$(git ls-remote --symref "$remote" HEAD 2>/dev/null | awk '$1 == "ref:" && $3 == "HEAD" { sub("refs/heads/", "", $2); print $2 }')
[ -n "$default_branch" ] || default_branch=main

gate=false
while read -r local_ref local_sha remote_ref remote_sha; do
  if [ "$remote_ref" = "refs/heads/$default_branch" ]; then
    gate=true
  fi
done
[ "$gate" = true ] || exit 0

# Reconcile against the remote's latest default branch; on the first push there is none yet.
base=HEAD
if git fetch --quiet "$remote" "$default_branch" 2>/dev/null; then
  if git rev-parse --verify --quiet "refs/remotes/$remote/$default_branch" >/dev/null; then
    base="$remote/$default_branch"
  else
    base=FETCH_HEAD
  fi
fi

echo "pre-push: checking the push to $default_branch with product-factory check" >&2
# Stop here if the check fails, so any steps after this block cannot let the push through.
{{checkCommand}} --base "$base" || exit 1
