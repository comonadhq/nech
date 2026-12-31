set lock_timeout = '5s';

alter table private.pending_answers validate constraint pending_answers_text_check;
alter table public.messages validate constraint messages_redacted_pair_check;
alter table public.messages validate constraint messages_blocks_live_or_tombstone_check;

reset lock_timeout;
