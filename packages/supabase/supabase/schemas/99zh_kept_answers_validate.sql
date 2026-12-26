set lock_timeout = '5s';

alter table public.memory_records validate constraint memory_records_answer_check;
alter table public.memory_records validate constraint memory_records_answer_message_fkey;
alter table public.memory_versions validate constraint memory_versions_edge_check;

reset lock_timeout;
