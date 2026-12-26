set lock_timeout = '5s';

alter table public.workspace_exports validate constraint workspace_exports_error_check;

reset lock_timeout;
