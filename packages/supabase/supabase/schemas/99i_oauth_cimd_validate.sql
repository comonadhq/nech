set lock_timeout = '5s';

alter table private.oauth_clients validate constraint oauth_clients_client_id_uri_check;
alter table private.oauth_clients validate constraint oauth_clients_metadata_cache_mode_check;
alter table private.oauth_clients validate constraint oauth_clients_metadata_timestamps_check;
alter table private.oauth_clients validate constraint oauth_clients_metadata_validators_check;

reset lock_timeout;
