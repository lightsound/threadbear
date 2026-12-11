#!/bin/bash
# Puts this folder's pre-push hook (which refuses a hand push of main to
# origin, and says why at its top) into the repo's shared .git/hooks, where
# it runs for the main checkout and every worktree. worktree-setup.sh runs
# this for each new thread and borrow; it's safe to run again, and by hand:
#
#   scripts/git-hooks/install.sh     from any checkout of this repo
#
# A copy, made again whenever the tracked file differs, rather than a stub
# that runs a checkout's file at push time. What a push runs is then only
# what a setup put there, from a file patch trust has hashed
# (worktree-setup.sh reaches it through this script), not whatever a
# checkout's working tree holds at that moment, which any thread can edit.
# It works with the main checkout on any commit, too. A setup runs for every
# new thread and borrow, so a landed change to the hook is in place by the
# next one. An older worktree running setup again never puts an older hook
# back: the number on the hook's marker line says which is newer.
#
# Only ours is ever replaced, and ours is a plain file whose second line is
# exactly the marker, `# threadbear-pre-push <number>`, nothing else. A
# hook that only mentions the name, or that calls scripts/git-hooks/pre-push
# as the note below tells its owner to, is someone else's (it was "the name
# anywhere in the file" at first, which would have overwritten both: Codex's
# review, 10 Dec 2026). Someone else's hook is left alone, and so is a
# core.hooksPath of the owner's (git then reads no hook from .git/hooks), and
# a hooks folder or a hook that is a link: that's an arrangement of the
# owner's, perhaps a folder shared with other repos, and writing through it
# would put this hook in all of them. Each is said once, and noted beside
# the hooks so the next setup doesn't say it again.
#
# Known, and left: a thread that edits the tracked hook and runs this puts
# its edit in the shared hook. Whoever can run this can write .git/hooks
# directly, so refusing here would stop nobody.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
src="$HERE/pre-push"
hooks="$(git -C "$HERE" rev-parse --path-format=absolute --git-common-dir)/hooks"
hook="$hooks/pre-push"
note="$(dirname "$hooks")/threadbear-pre-push-not-installed"
marker=threadbear-pre-push

# The number on a file's marker line, or nothing when its second line isn't one.
version() { sed -n "2s/^# $marker \([0-9][0-9]*\)\$/\1/p" "$1" 2>/dev/null || true; }

why=""
if [ -n "$(git -C "$HERE" config --get core.hooksPath || true)" ]; then
  why="git reads its hooks from core.hooksPath here, not .git/hooks"
elif [ -L "$hooks" ]; then
  why="$hooks is a link to a folder of your own, and was left as it is"
elif [ -L "$hook" ]; then
  why="$hook is a link of your own, and was left as it is"
elif [ -e "$hook" ] && { [ ! -f "$hook" ] || [ -z "$(version "$hook")" ]; }; then
  why="$hook is someone else's, and was left as it is"
fi
if [ -n "$why" ]; then
  if [ ! -e "$note" ]; then
    echo "pre-push: not installed ($why). Main still lands only through tb land, but nothing here stops a hand push of it. To have that too, run scripts/git-hooks/pre-push from your own hook."
    : >"$note"
  fi
  exit 0
fi
rm -f "$note"

new="$(version "$src")"
old="$(version "$hook")"
if ! cmp -s "$src" "$hook" && [ "${new:-0}" -ge "${old:-0}" ]; then
  mkdir -p "$hooks"
  # Whole or not at all: a push meanwhile runs the old one or the new.
  cp "$src" "$hook.new.$$"
  chmod +x "$hook.new.$$"
  mv -f "$hook.new.$$" "$hook"
  echo "pre-push: a hand push of main to origin is refused from here on (scripts/git-hooks/pre-push); tb land is how main moves"
fi
