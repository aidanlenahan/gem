# shellcheck shell=bash
# Deploy gates shared by deploy-prod.sh and deploy-dev.sh. Source, then call.
#
#   preflight_clean_tree      refuse uncommitted or untracked source changes
#   preflight_pushed          refuse a commit that is not on origin/main (prod)
#   preflight_checks          typecheck + unit tests (after npm install)
#
# Overrides for emergencies, printed loudly in the deploy log:
#   GEM_ALLOW_DIRTY=1  GEM_ALLOW_UNPUSHED=1  GEM_SKIP_CHECKS=1

_preflight_fail() {
  echo "" >&2
  echo "  DEPLOY REFUSED: $1" >&2
  echo "  Override with $2=1 if you really mean it." >&2
  echo "" >&2
  exit 1
}

# Prints KEY's value from the first of these env files that has it.
preflight_env_value() {
  local key="$1" file value
  shift
  for file in "$@"; do
    value="$(grep -E "^${key}=" "$file" 2>/dev/null | head -1 | cut -d= -f2- | tr -d "\"' ")"
    [[ -n "$value" ]] && { echo "$value"; return 0; }
  done
  echo "ERROR: $key is missing from: $*" >&2
  return 1
}

preflight_clean_tree() {
  if [[ "${GEM_ALLOW_DIRTY:-}" == "1" ]]; then
    echo "WARNING: GEM_ALLOW_DIRTY=1, deploying with uncommitted changes" >&2
    return 0
  fi
  local changed untracked
  changed="$(git status --porcelain --untracked-files=no)"
  untracked="$(git ls-files --others --exclude-standard -- apps packages infra scripts)"
  if [[ -n "$changed" || -n "$untracked" ]]; then
    printf '%s\n%s\n' "$changed" "$untracked" | sed '/^$/d; s/^/    /' >&2
    _preflight_fail "the working tree has uncommitted changes (above). Commit them so the deploy matches a commit." GEM_ALLOW_DIRTY
  fi
}

preflight_pushed() {
  if [[ "${GEM_ALLOW_UNPUSHED:-}" == "1" ]]; then
    echo "WARNING: GEM_ALLOW_UNPUSHED=1, deploying a commit that may not be on origin/main" >&2
    return 0
  fi
  git fetch -q origin main
  if ! git merge-base --is-ancestor HEAD origin/main; then
    _preflight_fail "HEAD ($(git rev-parse --short HEAD)) is not on origin/main. Push it first, so prod only runs code that is on GitHub." GEM_ALLOW_UNPUSHED
  fi
}

preflight_checks() {
  if [[ "${GEM_SKIP_CHECKS:-}" == "1" ]]; then
    echo "WARNING: GEM_SKIP_CHECKS=1, skipping typecheck and tests" >&2
    return 0
  fi
  echo "==> Typecheck (api + web)"
  npm run typecheck
  echo "==> Unit tests (api + web)"
  npm test
}
