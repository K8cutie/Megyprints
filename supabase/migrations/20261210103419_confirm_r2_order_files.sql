-- A private video is received once its upload has been verified by the shop.
create or replace function public.order_files_missing(p_order_id uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with o as (
    select id, user_id, album_snapshot
      from public.orders
     where id = p_order_id
       and files_purged_at is null
  ),
  fills as (
    -- Every QR on the frozen album's pages, both homes (a QR slot, a QR in a
    -- caption box), in either spelling (the app's memoryCodesInSnapshot).
    select distinct f.fill ->> 'code' as code,
           coalesce(nullif(f.fill ->> 'kind', ''), 'link') as kind
      from o
     cross join lateral jsonb_array_elements(
           case when jsonb_typeof(o.album_snapshot -> 'pages') = 'array' then o.album_snapshot -> 'pages' else '[]'::jsonb end
         ) as p(page)
     cross join lateral jsonb_array_elements(
              (case when jsonb_typeof(p.page -> 'qrFills') = 'array' then p.page -> 'qrFills' else '[]'::jsonb end)
           || (case when jsonb_typeof(p.page -> 'qr_fills') = 'array' then p.page -> 'qr_fills' else '[]'::jsonb end)
           || (case when jsonb_typeof(p.page -> 'textSlotQr') = 'array' then p.page -> 'textSlotQr' else '[]'::jsonb end)
           || (case when jsonb_typeof(p.page -> 'text_slot_qr') = 'array' then p.page -> 'text_slot_qr' else '[]'::jsonb end)
         ) as f(fill)
     where jsonb_typeof(f.fill) = 'object'
       and (f.fill ->> 'code') ~ '^[a-z2-9]{4,32}$'
  ),
  missing as (
    select 1 as part, 'cover'::text as what
      from o
     where not exists (select 1 from storage.objects s where s.bucket_id = 'print-pdfs' and s.name = o.id::text || '-cover.pdf')
    union all
    select 2, 'pages'
      from o
     where not exists (select 1 from storage.objects s where s.bucket_id = 'print-pdfs' and s.name = o.id::text || '.pdf')
    union all
    select 3, 'video:' || fills.code
      from fills
     where fills.kind = 'clip'
       and not exists (select 1 from storage.objects s where s.bucket_id = 'memory-clips' and s.name like fills.code || '.%')
       and not exists (
         select 1 from public.r2_memory_files f join o on o.user_id = f.owner_id
          where f.code = fills.code and f.state = 'ready'
       )
    union all
    select 4, 'memory:' || fills.code
      from fills
     where not exists (select 1 from public.qr_memories q where q.code = fills.code)
  )
  select coalesce(array_agg(what order by part, what), '{}'::text[]) from missing;
$$;

revoke all on function public.order_files_missing(uuid) from public, anon, authenticated;
grant execute on function public.order_files_missing(uuid) to service_role;

-- Use one statement snapshot for ownership, purge state and the missing-file list.
-- An absent or inactive order has no receipt. An empty list confirms an active order.
create or replace function public.order_file_receipt(p_order_id uuid, p_owner uuid)
returns text[]
language sql
stable
security invoker
set search_path = ''
as $$
  select public.order_files_missing(o.id)
    from public.orders o
   where o.id = p_order_id
     and o.user_id = p_owner
     and o.files_purged_at is null;
$$;

revoke all on function public.order_file_receipt(uuid, uuid) from public, anon, authenticated;
grant execute on function public.order_file_receipt(uuid, uuid) to service_role;
