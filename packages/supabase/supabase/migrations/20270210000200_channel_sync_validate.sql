set lock_timeout = '5s';

alter table public.messages validate constraint messages_no_echo;

reset lock_timeout;
