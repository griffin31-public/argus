#!/usr/bin/env bash
# Run from the repository root. Never reuse a VM, local data or the host Docker context.
set -euo pipefail
[[ $# -ge 2 && $(git rev-parse --is-shallow-repository) == false ]]
[[ -z $(git status --porcelain) ]] || { echo "Commit the candidate first"; exit 1; }
for tag in "$@"; do [[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1; done
target=$1; shift
profile=argus-qa-$(openssl rand -hex 6)
scratch=$(mktemp -d)
vm(){ colima ssh -p "$profile" -- "$@"; }
refs=()
for tag in "$@"; do refs+=("refs/tags/$tag"); done
git bundle create "$scratch/source.bundle" HEAD "${refs[@]}"
colima start -p "$profile" --activate=false --mount none --port-forwarder none \
  --ssh-agent=false --ssh-config=false --cpu 4 --memory 6 --disk 32
trap 'colima delete -p "$profile" --force --data; rm -f "$scratch/source.bundle"; rmdir "$scratch"' EXIT
[[ $(vm hostname) == "colima-$profile" ]]
vm bash -ec 'test -z "$(docker ps -aq)"; if getent passwd 1000; then exit 1; fi
sudo useradd -m -u 1000 -U -G docker qa
sudo apt-get update -qq
sudo apt-get install -yqq jq >/dev/null
docker pull oven/bun:1.4.5 >/dev/null
sudo install -d -o qa -m 700 /var/lib/argus-qa
docker run --network none --rm oven/bun:1.4.5 cat /usr/local/bin/bun | sudo tee /usr/local/bin/bun >/dev/null
sudo chmod 755 /usr/local/bin/bun
bun --version'
COPYFILE_DISABLE=1 tar -cf - -C "$scratch" source.bundle -C "$PWD/tests/qualification" mirror.py guest.sh exercise.py | \
  vm sudo -Hu qa tar --no-same-owner --warning=no-unknown-keyword -xf - -C /var/lib/argus-qa
# Private mount namespace: only the guest rehearsal process tree sees the two DNS overrides.
vm sudo unshare --mount --propagation private bash -ec '
  cp /etc/hosts /run/argus-qa-hosts
  echo "127.0.0.1 github.com api.github.com" >> /run/argus-qa-hosts
  mount --bind /run/argus-qa-hosts /etc/hosts
  cd /var/lib/argus-qa
  sudo -Hu qa openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout key.pem -out cert.pem \
    -subj /CN=localhost -addext "subjectAltName=DNS:github.com,DNS:api.github.com" 2>/dev/null
  systemd-run --quiet --unit=argus-qa-mirror --uid=qa -p AmbientCapabilities=CAP_NET_BIND_SERVICE \
    /usr/bin/python3 /var/lib/argus-qa/mirror.py
  exec sudo -Hu qa bash guest.sh "$@"
' bash "$target" "$@"
