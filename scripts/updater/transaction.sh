# Host-only serialization. Never source files from data/update or a caller profile.
transaction() {
  local state="$ROOT/.argus-state" report rc=0 problem
  [[ $FROM_PORTAL == 0 || ( $CMD == update && $YES == 0 && -z $VERSION ) ]] || die "Invalid portal arguments."
  problem=$(user_problem "$ROOT"); [[ -z $problem ]] || die "$problem"
  if [[ $FROM_PORTAL == 0 ]]; then
    report=$(bash scripts/updater/doctor.sh) || rc=$?
    [[ $rc == 0 || $rc == 2 ]] && jq -e '.cliEligible==true' <<<"$report" >/dev/null || die "Inspect installation with ./install.sh doctor."
  fi
  [[ ! -L $state && ! -L $state/backups && ! -L $state/lock ]] || die "Unsafe installer state."
  umask 077
  mkdir -p "$state/backups"
  [[ -O $state && $(stat -c %a "$state") == 700 && -O $state/backups ]] || die "Unsafe installer state."
  exec 9>>"$state/lock"
  flock -n 9 || exit 75
  exec bun --no-env-file scripts/updater/main.ts "$CMD" "$FROM_PORTAL" "$YES" "$VERSION"
}
