set lock_timeout = '5s';

alter table public.artefact_versions validate constraint artefact_versions_picture_shape_check;
alter table private.contact_rate_limits validate constraint contact_rate_limits_bucket_check;

reset lock_timeout;
