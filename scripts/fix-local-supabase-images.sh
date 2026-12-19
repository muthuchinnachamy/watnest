#!/usr/bin/env bash
# Works around an upstream Supabase image breakage that currently blocks
# `supabase start` / `supabase db reset` with the CLI version pinned in
# package.json (2.122.1 — pinned because every newer CLI's default
# `supabase/realtime` image fails to start with "unable to find user
# nobody: no matching entries in passwd file", a real defect in that
# image, not a config issue here).
#
# CLI 2.122.1 requests `public.ecr.aws/supabase/postgrest:v17.2`, a tag
# Supabase has since removed/renamed upstream (confirmed gone from ECR
# Public, ghcr.io, and Docker Hub as of 2026-12). The working image now
# lives under `v17.2-middleware`. This pulls that real image and tags it
# locally as `v17.2`, so the pinned CLI finds it in the local Docker
# cache instead of trying the dead upstream tag. Local Docker tags only
# — touches nothing in this repo or any Supabase project. Safe to re-run.
set -euo pipefail

docker pull public.ecr.aws/supabase/postgrest:v17.2-middleware
docker tag public.ecr.aws/supabase/postgrest:v17.2-middleware public.ecr.aws/supabase/postgrest:v17.2

echo "Tagged postgrest:v17.2-middleware as :v17.2 locally — 'npx supabase start' should work now."
