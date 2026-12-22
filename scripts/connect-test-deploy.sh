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

if ssh -F /dev/null -fNTM -S "$RUNNER_TEMP/mcp.sock" -i "$dir/key" \
    -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
    -o "UserKnownHostsFile=$dir/hosts" -o GlobalKnownHostsFile=/dev/null \
    -o ConnectTimeout=12 -o ConnectionAttempts=2 -o ServerAliveInterval=15 \
    -o ServerAliveCountMax=3 -- "$DEPLOY_USER@$DEPLOY_HOST" >/dev/null 2>"$dir/error"; then
  echo "ready=true" >> "$GITHUB_OUTPUT"
  exit 0
fi

# Only a connection failure before authentication can select another runner.
# Never infer a safe retry from exit 255, host key errors or a lost upload.
if grep -Eq '^ssh: connect to host .+ port 22: (Connection timed out|No route to host|Network is unreachable|Connection refused)$' "$dir/error"; then
  if [[ $GITHUB_JOB == publish || $GITHUB_JOB == publish_retry ]]; then
    echo "::warning::SSH port 22 unreachable before upload. Trying a fresh runner."
    echo "retry=true" >> "$GITHUB_OUTPUT"
    exit 0
  fi
  echo "::error::SSH port 22 unreachable on all deployment runners. No upload started."
else
  echo "::error::SSH setup failed. Check pinned host key, authorization and configuration. No upload started."
fi
exit 1
