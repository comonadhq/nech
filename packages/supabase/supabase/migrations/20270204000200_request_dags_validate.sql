set lock_timeout = '5s';

alter table public.requests validate constraint requests_pool_requested_check;
alter table private.mcp_event_subscriptions validate constraint mcp_event_subscriptions_event_name_check;
alter table private.mcp_event_deliveries validate constraint mcp_event_deliveries_event_name_check;

reset lock_timeout;
