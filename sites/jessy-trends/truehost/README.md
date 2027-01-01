# Truehost deployment checklist (no additional subscription)

1. Confirm the existing Ezzahcomm Truehost account has spare quota, supports the proposed subdomain and includes HTTPS. Do not change another site or upgrade the plan.
2. In cPanel **Domains → Create A New Domain**, choose `jessytrends.ezzahcomm.co.ke` and a unique document root. Uncheck sharing the main root. Do not repoint the parent domain.
3. Keep a copy of the previous contents outside the public root if the directory already exists. Upload only `../public/` contents, or extract the static-only ZIP into the new root. Keep the transfer archive outside the public root after extraction.
4. Verify included SSL for the subdomain; use the cPanel SSL controls already available. Do not install a paid certificate. Ensure the exact hostname and certificate work with HTTPS.
5. Confirm the `index.html` page, local styles, WebP files, mobile responsive imagery and anchors return successfully while the central API is absent. The default `data-live-content="off"` needs zero CMS calls. Retain preview noindex and access controls until approval.
6. Optional: verify the host allows the `htaccess.sample` settings, merge them into the dedicated root's existing `.htaccess`, review MIME type and headers, and test. Roll back the header change if it causes an HTTP error. Do not overwrite a cPanel-generated root file; never place the sample in another client's root.
7. Activate live CMS reads only after owner/domain verification and approved publication, and only after the central API CORS tests pass. On the verified Truehost hostname set `data-live-content="direct"` in `index.html`. The direct request is read-only, fixed to the canonical existing Kitabu Yetu API, and requires no Truehost PHP/proxy, credentials or new service. Test the exact origin, rejection from another origin, and a simulated upstream outage.
8. Retain the approved static ZIP offline and verify the existing Truehost backups. Do not promise uninterrupted service during a Truehost-wide or DNS outage; an already included independent host may serve an approved backup copy, but this is separate from an automatic failover.

No production DNS or cPanel action is part of the draft PR.
