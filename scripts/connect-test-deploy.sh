#!/usr/bin/env bash
# Establish only an authenticated transport. No remote command or image is sent here.
set -euo pipefail
export LC_ALL=C
umask 077
: "${DEPLOY_SSH_KEY:?}" "${DEPLOY_HOST_KEY:?}" "${DEPLOY_HOST:?}" "${DEPLOY_USER:?}"
: "${RUNNER_TEMP:?}" "${GITHUB_OUTPUT:?}" "${GITHUB_JOB:?}"
dir=$(mktemp -d "$RUNNER_TEMP/mcp-ssh.XXXXXXXX")
trap 'rm -f -- "$dir/key" "$dir/hosts" "$dir/error"; rmdir -- "$dir"' EXIT
printf '%s\n' "$DEPLOY_SSH_KEY" > "$dir/key"
printf '%s\n' "$DEPLOY_HOST_KEY" > "$dir/hosts"
unset DEPLOY_SSH_KEY DEPLOY_HOST_KEY

# Handle individual TCP failures here so that OpenSSH cannot obscure an
# earlier diagnostic. No command or upload is allowed inside this loop.
prefix="ssh: connect to host $DEPLOY_HOST port 22: "
require_absent_socket() {
  if [[ -e "$RUNNER_TEMP/mcp.sock" || -L "$RUNNER_TEMP/mcp.sock" ]]; then
    echo "::error::Unexpected SSH control socket. No upload started."
    exit 1
  fi
}
started=$SECONDS
require_absent_socket
for attempt in 1 2 3; do
  if ssh -F /dev/null -fNTM -S "$RUNNER_TEMP/mcp.sock" -i "$dir/key" \
      -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
      -o "UserKnownHostsFile=$dir/hosts" -o GlobalKnownHostsFile=/dev/null \
      -o ConnectTimeout=12 -o ConnectionAttempts=1 -o ServerAliveInterval=15 \
      -o ServerAliveCountMax=3 -- "$DEPLOY_USER@$DEPLOY_HOST" >/dev/null 2>"$dir/error"; then
    echo "SSH attempt=$attempt authenticated elapsed=$((SECONDS-started))s"
    echo "ready=true" >> "$GITHUB_OUTPUT"
    exit 0
  fi

  # Match one complete LF/CRLF diagnostic for this host only. Never retry
  # a handshake, authentication error, mixed diagnostic or generic exit 255.
  require_absent_socket
  diagnostic=$(<"$dir/error")
  case "${diagnostic%$'\r'}" in
    "${prefix}Connection timed out") reason=timeout ;;
    "${prefix}No route to host") reason=no_route ;;
    "${prefix}Network is unreachable") reason=unreachable ;;
    "${prefix}Connection refused") reason=refused ;;
    *"Host key verification failed.")
      echo "::error::SSH host key verification failed. No upload started."
      exit 1 ;;
    *"Permission denied ("*").")
      echo "::error::SSH authentication denied. No upload started."
      exit 1 ;;
    *)
      echo "::error::SSH setup failed. Check transport and configuration. No upload started."
      exit 1 ;;
  esac
  echo "SSH attempt=$attempt reason=$reason elapsed=$((SECONDS-started))s"
  case "$attempt" in
    1) sleep 1 ;;
    2) sleep 3 ;;
  esac
done

if [[ $GITHUB_JOB == publish || $GITHUB_JOB == publish_retry ]]; then
  echo "::warning::SSH port 22 unreachable before upload. Trying a fresh runner."
  echo "retry=true" >> "$GITHUB_OUTPUT"
  exit 0
fi
echo "::error::SSH port 22 unreachable on all deployment runners. No upload started."
exit 1
