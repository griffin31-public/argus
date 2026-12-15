#!/usr/bin/env bash
# stdin: authenticated metadata from the canonical repository's CI workflow and releases.
set -euo pipefail
[[ $# == 3 && $2 =~ ^[a-f0-9]{40}$ && $2 == "$3" ]] || exit 1
[[ $1 =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || exit 1
jq -se --arg tag "$1" --arg sha "$2" '
  def version: ltrimstr("v")|split(".")|map(tonumber);
  length==1 and (.[0] |
    (.runs|type=="array") and (.releases|type=="array") and
    ([.runs[]|select(.head_sha==$sha and .event=="push" and .head_branch=="main")] |
     sort_by(.run_number,.run_attempt)|last|(.run_number|type=="number") and
     .status=="completed" and .conclusion=="success") and
    all(.releases[]; (.tag_name|type=="string") and .tag_name!=$tag and
      (.draft|type=="boolean") and (.prerelease|type=="boolean")) and
    all(.releases[]|select(.draft==false and .prerelease==false and (.tag_name|test("^v[0-9]+[.][0-9]+[.][0-9]+$")));
      (.tag_name|version)<($tag|version)))' >/dev/null
