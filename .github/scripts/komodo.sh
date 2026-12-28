#!/usr/bin/env bash
# Talks to Komodo from a GitHub runner that has joined the tailnet.
#
#   komodo.sh settings   sets the `ready` output: are the settings filled in?
#   komodo.sh check      tests the connection, the key and its permission
#   komodo.sh deploy     check, then redeploys the stack and waits for the result
#
# This repo's logs are public, so response bodies are never printed: they can
# hold the stack's compose file and environment.
set -euo pipefail

fail() { echo "::error title=Komodo::$*"; exit 1; }

settings() {
  local name missing=() required=(KOMODO_URL KOMODO_API_KEY KOMODO_API_SECRET KOMODO_STACK TS_CLIENT_ID TS_AUDIENCE)
  for name in "${required[@]}"; do
    [[ -n "${!name:-}" ]] || missing+=("$name")
  done
  if (( ${#missing[@]} == 0 )); then
    echo "ready=true" >> "$GITHUB_OUTPUT"
  elif (( ${#missing[@]} == ${#required[@]} )); then
    echo "ready=false" >> "$GITHUB_OUTPUT"
    echo "::notice title=Komodo::Skipped, the komodo environment has no settings yet."
  else
    fail "The komodo environment is missing: ${missing[*]}"
  fi
}

# call <path> <json>: leaves the status in $code (000 = no answer) and the body in $body
call() {
  code=$(curl -sS --max-time 30 -o "$body" -w '%{http_code}' \
    -K <(printf 'header = "X-Api-Key: %s"\nheader = "X-Api-Secret: %s"\n' "$KOMODO_API_KEY" "$KOMODO_API_SECRET") \
    -H 'Content-Type: application/json' -d "$2" "${KOMODO_URL%/}$1") || code=000
}

check() {
  # The new tailnet node can take a moment to reach its peers
  local level
  for _ in {1..12}; do
    call /read/GetStack "$(jq -nc --arg stack "$KOMODO_STACK" '{$stack}')"
    [[ $code == 000 ]] || break
    sleep "${RETRY_SECONDS:-5}"
  done
  case $code in
    200) ;;
    000) fail "No answer. Check KOMODO_URL and that the tailnet policy lets this runner reach it." ;;
    401) fail "Komodo refused the API key (HTTP 401)." ;;
    *) fail "Komodo answered HTTP $code for the stack '$KOMODO_STACK'. Check its name and the key's permission on it." ;;
  esac
  stack_id=$(jq -er '._id["$oid"]' "$body") || fail "The answer wasn't a Komodo stack. Check KOMODO_URL."

  call /read/GetPermission "$(jq -nc --arg id "$stack_id" '{target: {type: "Stack", $id}}')"
  # A bare "Execute", or {level, specific} when the user has specific permissions too
  level=$(jq -r 'if type == "string" then . else .level // empty end' "$body" 2>/dev/null) || level=
  [[ $code == 200 && -n $level ]] || fail "Couldn't read the key's permission (HTTP $code)."
  case $level in
    Execute) ;;
    Write) echo "::warning title=Komodo::The key can also edit the stack. Execute is all it needs." ;;
    *) fail "The key has '$level' on the stack, and deploying needs Execute." ;;
  esac
  echo "Connected to Komodo, and the key may deploy '$KOMODO_STACK'."
}

deploy() {
  local update stages deadline
  # Not retried: a lost answer doesn't mean the deploy didn't start
  call /execute/DeployStack "$(jq -nc --arg stack "$stack_id" '{$stack}')"
  [[ $code == 200 ]] || fail "Komodo refused the deploy (HTTP $code)."
  update=$(jq -er '._id["$oid"]' "$body") || fail "Komodo returned no update to follow."
  echo "Deploy started, Komodo update $update."

  deadline=$(( SECONDS + ${DEPLOY_TIMEOUT:-600} ))
  while (( SECONDS < deadline )); do
    sleep "${RETRY_SECONDS:-5}"
    call /read/GetUpdate "$(jq -nc --arg id "$update" '{$id}')"
    [[ $code == 200 && $(jq -r '.status' "$body") == Complete ]] || continue
    if [[ $(jq -r '.success' "$body") == true ]]; then
      echo "::notice title=Komodo::Deployed '$KOMODO_STACK'."
      return
    fi
    stages=$(jq -r '[.logs[] | select(.success | not) | .stage] | join(", ")' "$body")
    fail "The deploy failed at: ${stages:-unknown}. The log is on update $update in Komodo."
  done
  fail "The deploy didn't finish in time. See update $update in Komodo."
}

mode=${1:-}
if [[ $mode == settings ]]; then settings; exit; fi
[[ $mode == check || $mode == deploy ]] || fail "Usage: komodo.sh settings|check|deploy"

body=$(mktemp)
trap 'rm -f "$body"' EXIT
check
if [[ $mode == deploy ]]; then deploy; fi
