-- Every night at 3:17 in India: whatever is older than a year is deleted.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
select cron.schedule('humtaal-clean', '47 21 * * *', 'select app.clean()');
