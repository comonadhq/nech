set lock_timeout = '5s';

alter table private.credentials validate constraint credentials_token_prefix_check;
alter table private.credentials validate constraint credentials_sandbox_check;
alter table private.credentials validate constraint credentials_sandbox_label_check;

reset lock_timeout;
