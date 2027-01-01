set lock_timeout = '5s';

alter table public.channels validate constraint channels_group_path_check;

reset lock_timeout;
