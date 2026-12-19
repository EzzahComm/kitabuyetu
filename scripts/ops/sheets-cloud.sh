#!/usr/bin/env bash
set -euo pipefail
project=${KY_GOOGLE_PROJECT:-kitabu-yetu-operations}
account=kitabu-yetu-sheets@$project.iam.gserviceaccount.com
pool=ky-preview
if [[ ${1:-} != --apply ]]; then
  echo "Plan: $project / $account / $pool / Vercel preview only. No changes."
  exit 0
fi
: "${KY_VERCEL_TEAM:?Team slug required}" "${KY_VERCEL_PROJECT:?Project slug required}" "${KY_VERCEL_PROJECT_ID:?Project ID required}"
[[ $project =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ && $KY_VERCEL_TEAM =~ ^[a-z0-9-]+$ && $KY_VERCEL_PROJECT =~ ^[a-z0-9-]+$ && $KY_VERCEL_PROJECT_ID =~ ^prj_[A-Za-z0-9]+$ ]] || exit 2
# Never adopt a pre-existing project implicitly.
if [[ ${KY_REUSE_REVIEWED_PROJECT:-false} != true ]]; then
  gcloud projects create "$project" --name="Kitabu Yetu Operations"
fi
number=$(gcloud projects describe "$project" --format='value(projectNumber)')
[[ $number =~ ^[0-9]+$ ]] || exit 2
gcloud services enable sheets.googleapis.com iam.googleapis.com sts.googleapis.com iamcredentials.googleapis.com --project="$project"
sa(){ gcloud iam service-accounts "$@" --project="$project"; }
pools(){ gcloud iam workload-identity-pools "$@" --location=global --project="$project"; }
sa describe "$account" >/dev/null 2>&1 || sa create kitabu-yetu-sheets
pools describe "$pool" >/dev/null 2>&1 || pools create "$pool"
subject="owner:$KY_VERCEL_TEAM:project:$KY_VERCEL_PROJECT:environment:preview"
options=(--workload-identity-pool="$pool" --issuer-uri="https://oidc.vercel.com/$KY_VERCEL_TEAM" --allowed-audiences="https://vercel.com/$KY_VERCEL_TEAM" --attribute-mapping="google.subject=assertion.sub" --attribute-condition="assertion.sub=='$subject' && assertion.project_id=='$KY_VERCEL_PROJECT_ID'")
if pools providers describe vercel --workload-identity-pool="$pool" >/dev/null 2>&1; then
  pools providers update-oidc vercel "${options[@]}"
else
  pools providers create-oidc vercel "${options[@]}"
fi
path=projects/$number/locations/global/workloadIdentityPools/$pool
sa add-iam-policy-binding "$account" --role=roles/iam.workloadIdentityUser --member="principal://iam.googleapis.com/$path/subject/$subject"
echo "KY_SHEETS_PROVIDER=$path/providers/vercel"
echo "KY_SHEETS_SERVICE_ACCOUNT=$account"
