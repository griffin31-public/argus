#!/usr/bin/env bash
# Installed as /usr/local/bin/docker in the disposable guest only. Nobody but release.yml can sign, so
# this answers cosign's question for images built in the guest. Everything else, the signature
# check of a published release included, goes to the real docker.
set -euo pipefail
registry=/var/lib/argus-qa/registry
if [[ ${1:-} == run && " $* " == *" verify-attestation "* ]]; then
  digest=${*: -1}; digest=${digest##*@sha256:}
  if [[ $digest =~ ^[a-f0-9]{64}$ && -e $registry/local/$digest ]]; then
    # The question must be exactly the one that release.yml's signature answers.
    repo=griffin31-public/argus
    if read -r tag sha 2>/dev/null < "$registry/signed/$digest" &&
      [[ "$*" == *" verify-attestation --type slsaprovenance1 --certificate-oidc-issuer https://token.actions.githubusercontent.com --certificate-identity https://github.com/$repo/.github/workflows/release.yml@refs/tags/$tag --certificate-github-workflow-repository $repo --certificate-github-workflow-sha $sha ghcr.io/$repo@sha256:$digest" ]]
    then exit 0; fi
    echo "Error: no matching attestations" >&2
    exit 1
  fi
fi
exec /usr/bin/docker "$@"
