# Do not allow a manual profile (or a stale marker) to opt into replacement.
transaction() {
  local report rc=0
  report=$(bash scripts/updater/doctor.sh) || rc=$?
  [[ $rc == 0 || $rc == 2 ]] || die "Inspect installation with ./install.sh doctor."
  jq -e --argjson portal "$FROM_PORTAL" 'if $portal==1 then .eligible else .cliEligible end' <<<"$report" >/dev/null ||
    die "Inspect installation with ./install.sh doctor."
  configure_instance "$(jq -r .project <<<"$report")" "$(jq -r .role <<<"$report")"
  die "Managed cutover requires a qualified release pair. See INSTALL.md."
}
