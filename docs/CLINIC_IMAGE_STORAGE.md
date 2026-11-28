# Clinic image storage

Doctor photos, clinic cover photos, and gallery assets are written to private
application storage at `data/uploads/clinics/<clinic-id>/<generated-id>.<ext>`.
The original filename is not used. Image references and MIME/size metadata are
stored in the clinic's existing settings record (`clinic_settings.images` in
PostgreSQL and the top-level `images` object in local JSON mode). Files are
served only through the clinic-scoped public image route; filesystem paths are
never returned to the browser.

Run `npm run db:migrate` after deploying to apply migration
`004_clinic_images.sql`. Image limits can be configured with
`CLINIC_IMAGE_MAX_FILE_SIZE_MB` (default 5 MB) and
`CLINIC_IMAGE_GALLERY_LIMIT` (default 8, maximum 20).

Local development uses the application's filesystem and is suitable for local
testing. This implementation does not include image re-encoding/metadata
stripping because no image-processing dependency is installed; it validates
the reported MIME type against file signatures, rejects unsupported formats,
and enforces the configured size limit. Do not treat local disk as durable
production storage: deployments on ephemeral filesystems can lose uploaded
images during restart or redeploy. Production requires a persistent volume
with appropriate backups or an object-storage service, plus a migration of
these generated per-clinic keys to that service. No production storage
credentials or persistent-volume behavior have been configured or verified.

Image bytes are public profile assets once attached to a clinic profile. Upload,
replacement, and removal require an authenticated clinic role and are scoped
to the authenticated clinic. Public reads require an active clinic slug and a
matching image reference in that clinic's saved settings.
