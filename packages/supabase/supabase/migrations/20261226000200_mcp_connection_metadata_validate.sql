set lock_timeout = '5s';

alter table private.oauth_clients validate constraint oauth_clients_logo_uri_check;
alter table private.oauth_clients validate constraint oauth_clients_client_uri_check;
alter table private.oauth_clients validate constraint oauth_clients_policy_uri_check;
alter table private.oauth_clients validate constraint oauth_clients_tos_uri_check;

reset lock_timeout;
