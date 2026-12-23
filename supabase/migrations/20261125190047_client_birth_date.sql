-- Birth dates are optional calendar dates, independent of timestamps/time zones.
alter table public.clients add column if not exists birth_date date;

alter table public.clients drop constraint if exists clients_birth_date_valid;
alter table public.clients add constraint clients_birth_date_valid
  check (birth_date >= date '0001-01-01' and birth_date <= (current_timestamp at time zone 'America/Argentina/Buenos_Aires')::date);

comment on column public.clients.birth_date is 'Fecha de nacimiento opcional del socio.';

notify pgrst, 'reload schema';
