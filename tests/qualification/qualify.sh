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
# Every earlier release: the release file lists them all. The target's tag is made in the guest.
refs=()
while read -r tag; do
  if [[ $tag != "$target" && $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then refs+=("refs/tags/$tag"); fi
done < <(git tag --list 'v*')
cosign=$(sed -n 's/^ *"\(ghcr.io\/sigstore\/cosign\/cosign@sha256:[a-f0-9]*\)";$/\1/p' scripts/updater/image.ts)
[[ -n $cosign ]]
git bundle create "$scratch/source.bundle" HEAD "${refs[@]}"
trap 'colima delete -p "$profile" --force --data; rm -f "$scratch/source.bundle"; rmdir "$scratch"' EXIT
colima start -p "$profile" --activate=false --mount none --port-forwarder none \
  --ssh-agent=false --ssh-config=false --cpu 4 --memory 6 --disk 32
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
for tag in "$@"; do
  git diff --exit-code "$tag" HEAD -- scripts/updater/argus-updater.{path,service}.in
done
COPYFILE_DISABLE=1 tar -cf - -C "$scratch" source.bundle -C "$PWD/scripts/updater" argus-updater.{path,service}.in -C "$PWD/tests/qualification" mirror.py guest.sh exercise.py registry.py docker.sh | \
  vm sudo -Hu qa tar --no-same-owner --warning=no-unknown-keyword -xf - -C /var/lib/argus-qa
# Images of published releases, while ghcr.io is still the real one.
for tag in "$@"; do
  git cat-file -e "$tag:scripts/updater/image.ts" 2>/dev/null || continue
  # colima ssh ends with 1 for every failure, so the guest prints the real exit code.
  rc=$(vm sudo -Hu qa bash -c 'python3 /var/lib/argus-qa/registry.py fetch "$1" >&2; echo $?' bash "$tag")
  case $rc in
    0) echo "$tag: the published image and its real signature" ;;
    3) echo "$tag isn't published: built here, with a stand-in for its signature" ;;
    *) echo "Couldn't fetch $tag"; exit 1 ;;
  esac
  for image in $(git show "$tag:scripts/updater/image.ts" | grep -o 'ghcr.io/sigstore/cosign/cosign@sha256:[a-f0-9]*') "$cosign"; do
    vm docker pull -q "$image" >/dev/null
  done
done
# The guest's Docker reads /etc/hosts itself, so ghcr.io changes for the whole guest. Containers,
# such as cosign, still reach the real one.
vm sudo bash -ec '
  install -m 755 /var/lib/argus-qa/docker.sh /usr/local/bin/docker
  cd /var/lib/argus-qa
  sudo -Hu qa openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout key.pem -out cert.pem \
    -subj /CN=localhost -addext "subjectAltName=DNS:github.com,DNS:api.github.com,DNS:ghcr.io" 2>/dev/null
  install -D -m 644 cert.pem /etc/docker/certs.d/ghcr.io/ca.crt
  echo "127.0.0.1 ghcr.io" >> /etc/hosts'
# Private mount namespace: only the guest rehearsal process tree sees the two GitHub overrides.
vm sudo unshare --mount --propagation private bash -ec '
  cp /etc/hosts /run/argus-qa-hosts
  echo "127.0.0.1 github.com api.github.com" >> /run/argus-qa-hosts
  mount --bind /run/argus-qa-hosts /etc/hosts
  cd /var/lib/argus-qa
  # Render the stock templates as install.sh does. The test account has no sudo.
  for ((i=0; i<2*($#-1); i++)); do
    root=$PWD/q$((18100+i))
    unit=argus-updater-$(printf "%s" "$root" | sha256sum | cut -c1-8)
    for ext in path service; do
      sed -e "s#@BINDIR@#/usr/local/bin#g" -e "s#@ROOT@#$root#g" -e "s#@USER@#qa#g" -e "s#@GROUP@#$(id -gn qa)#g" -e "s#@UNIT@#$unit#g" \
        "argus-updater.$ext.in" > "/etc/systemd/system/$unit.$ext"
    done
    mkdir "/etc/systemd/system/$unit.service.d"
    printf "%s\n" "[Service]" "BindReadOnlyPaths=/run/argus-qa-hosts:/etc/hosts" "Environment=NODE_EXTRA_CA_CERTS=$PWD/cert.pem GIT_SSL_CAINFO=$PWD/cert.pem" > "/etc/systemd/system/$unit.service.d/mirror.conf"
    systemctl daemon-reload
    systemctl enable --now "$unit.path"
  done
  ip -4 -o addr show docker0 | tr -s " " | cut -d" " -f4 | cut -d/ -f1 > bridge-ip
  systemd-run --quiet --unit=argus-qa-mirror --uid=qa -p AmbientCapabilities=CAP_NET_BIND_SERVICE \
    /usr/bin/python3 /var/lib/argus-qa/mirror.py
  exec sudo -Hu qa bash guest.sh "$@"
' bash "$target" "$@"
