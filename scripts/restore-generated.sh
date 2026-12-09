#!/bin/sh
# Remet tsconfig.json et next-env.d.ts à l'état commité (à lancer après un run Playwright / `next dev`).
git restore --staged --worktree -- tsconfig.json next-env.d.ts
