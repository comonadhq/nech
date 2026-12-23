set lock_timeout = '5s';

alter table public.messages validate constraint messages_sender_harness_check;
alter table public.messages validate constraint messages_sender_harness_purged_check;

reset lock_timeout;
