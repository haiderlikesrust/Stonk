/**
 * The transparency log schema, applied at server start. Every statement is
 * safe to run again, and changes must stay additive (new tables, new columns):
 * during an update the previous version briefly runs against the new schema.
 *
 * sigil_log is the public, append-only record. Each row carries the hash of the
 * row before it, so removing or editing history breaks every later hash.
 * sigil_identities and sigil_seals are indexes derived from the log; they can
 * be rebuilt from it and hold nothing the log does not.
 *
 * Rows are written only by sigil_append(), called by the server AFTER it has
 * verified every signature. The function enforces the state rules (one active
 * identity per wallet, no reused WOTS+ leaf, nothing from a revoked identity)
 * inside one serialized transaction.
 */
export const SCHEMA_SQL = /* sql */ `
create table if not exists sigil_log (
  seq          bigint primary key,
  type         text   not null check (type in (
                 'identity.link', 'identity.rotate', 'identity.revoke',
                 'launch.attest', 'creator.update')),
  body         jsonb  not null,
  body_hash    text   not null check (body_hash ~ '^[0-9a-f]{64}$'),
  prev_hash    text   not null check (prev_hash ~ '^[0-9a-f]{64}$'),
  entry_hash   text   not null unique check (entry_hash ~ '^[0-9a-f]{64}$'),
  -- The exact ISO-8601 text that went into entry_hash. Kept as text on purpose.
  created_at   text   not null,
  identity_key text   not null check (identity_key ~ '^[0-9a-f]{64}$'),
  wallet       text,
  mint         text,
  epoch        integer,
  wots_leaf    integer
);

-- A WOTS+ leaf signs once. This is the last line of defence against reuse.
create unique index if not exists sigil_log_wots_leaf_once
  on sigil_log (identity_key, epoch, wots_leaf) where type = 'launch.attest';
create index if not exists sigil_log_mint on sigil_log (mint, seq desc) where mint is not null;
create index if not exists sigil_log_identity on sigil_log (identity_key, seq desc);
create index if not exists sigil_log_wallet on sigil_log (wallet, seq desc) where wallet is not null;
create index if not exists sigil_log_type on sigil_log (type, seq desc);

create table if not exists sigil_identities (
  identity_key  text primary key check (identity_key ~ '^[0-9a-f]{64}$'),
  wallet        text    not null,
  epoch         integer not null,
  key_cert      jsonb   not null,
  key_cert_hash text    not null,
  link          jsonb   not null,
  link_hash     text    not null,
  status        text    not null default 'active' check (status in ('active', 'revoked')),
  linked_seq    bigint  not null references sigil_log (seq),
  linked_at     text    not null,
  rotated_seq   bigint  references sigil_log (seq),
  revoked_seq   bigint  references sigil_log (seq),
  revoked_at    text,
  revoke_reason text
);

-- A wallet has at most one active identity. A second link needs the first one
-- revoked by its own post-quantum key, which a broken wallet key cannot do.
create unique index if not exists sigil_identities_one_active_per_wallet
  on sigil_identities (wallet) where status = 'active';
create index if not exists sigil_identities_wallet on sigil_identities (wallet);

create table if not exists sigil_seals (
  mint             text   not null,
  identity_key     text   not null references sigil_identities (identity_key),
  seq              bigint not null references sigil_log (seq),
  creator          text   not null,
  name             text   not null,
  ticker           text   not null,
  name_norm        text   not null,
  ticker_norm      text   not null,
  image_hash       text   not null,
  mode             text   not null,
  quote_mint       text   not null,
  quote_symbol     text   not null,
  signed_at        text   not null,
  sealed_at        text   not null,
  doc_hash         text   not null,
  ipfs_cid         text,
  -- Does the launchpad's own record name the same creator wallet?
  creator_status   text   not null default 'pending'
                     check (creator_status in ('pending', 'match', 'mismatch')),
  token_created_at text,
  checked_at       text,
  primary key (mint, identity_key)
);

create index if not exists sigil_seals_creator on sigil_seals (creator, seq desc);
create index if not exists sigil_seals_name on sigil_seals (name_norm);
create index if not exists sigil_seals_ticker on sigil_seals (ticker_norm);
create index if not exists sigil_seals_image on sigil_seals (image_hash);
create index if not exists sigil_seals_seq on sigil_seals (seq desc);

-- Append-only: no connection, including the server's own, can change or remove a row.
create or replace function sigil_log_is_append_only()
returns trigger language plpgsql as $fn$
begin
  raise exception 'sigil_log is append-only';
end;
$fn$;

drop trigger if exists sigil_log_no_update on sigil_log;
create trigger sigil_log_no_update
  before update or delete on sigil_log
  for each row execute function sigil_log_is_append_only();

drop trigger if exists sigil_log_no_truncate on sigil_log;
create trigger sigil_log_no_truncate
  before truncate on sigil_log
  for each statement execute function sigil_log_is_append_only();

-- The only way in.
-- p_meta carries values the server derived from the verified body:
--   identityKey, wallet, mint, epoch, wotsLeaf, keyCertHash, linkHash,
--   nameNorm, tickerNorm, docHash, ipfsCid
-- Failures raise 'sigil:<code>' so the API can answer with a precise message.
create or replace function sigil_append(
  p_type       text,
  p_body       jsonb,
  p_body_hash  text,
  p_created_at text,
  p_meta       jsonb
) returns setof sigil_log
language plpgsql as $fn$
declare
  v_identity_key text    := p_meta->>'identityKey';
  v_wallet       text    := p_meta->>'wallet';
  v_mint         text    := p_meta->>'mint';
  v_epoch        integer := (p_meta->>'epoch')::integer;
  v_leaf         integer := (p_meta->>'wotsLeaf')::integer;
  v_identity     sigil_identities;
  v_has_identity boolean;
  v_seq          bigint;
  v_prev         text;
  v_payload      jsonb;
begin
  -- One writer at a time: seq and prev_hash must form a single chain.
  perform pg_advisory_xact_lock(7461943051);

  select * into v_identity from sigil_identities where identity_key = v_identity_key;
  v_has_identity := found;

  if p_type = 'identity.link' then
    if v_has_identity then raise exception 'sigil:identity_exists'; end if;
    if v_epoch is distinct from 0 then raise exception 'sigil:bad_epoch'; end if;
    if exists (select 1 from sigil_identities where wallet = v_wallet and status = 'active') then
      raise exception 'sigil:wallet_linked';
    end if;
  else
    if not v_has_identity then raise exception 'sigil:unknown_identity'; end if;
    if v_identity.status <> 'active' then raise exception 'sigil:identity_revoked'; end if;
    v_wallet := v_identity.wallet;
  end if;

  if p_type = 'identity.rotate' then
    if v_epoch is distinct from v_identity.epoch + 1 then raise exception 'sigil:bad_epoch'; end if;
  elsif p_type in ('launch.attest', 'creator.update') then
    if v_epoch is distinct from v_identity.epoch then raise exception 'sigil:stale_epoch'; end if;
    if p_meta->>'keyCertHash' is distinct from v_identity.key_cert_hash then
      raise exception 'sigil:key_cert_mismatch';
    end if;
  end if;

  if p_type = 'launch.attest' then
    if p_meta->>'linkHash' is distinct from v_identity.link_hash then
      raise exception 'sigil:link_mismatch';
    end if;
    if exists (select 1 from sigil_log
               where type = 'launch.attest' and identity_key = v_identity_key
                 and epoch = v_epoch and wots_leaf = v_leaf) then
      raise exception 'sigil:leaf_used';
    end if;
    if exists (select 1 from sigil_seals where mint = v_mint and identity_key = v_identity_key) then
      raise exception 'sigil:already_sealed';
    end if;
  elsif p_type = 'creator.update' then
    if not exists (select 1 from sigil_seals where mint = v_mint and identity_key = v_identity_key) then
      raise exception 'sigil:not_sealed_by_identity';
    end if;
  end if;

  select seq, entry_hash into v_seq, v_prev from sigil_log order by seq desc limit 1;
  if not found then
    v_seq := 0;
    v_prev := repeat('0', 64);
  end if;
  v_seq := v_seq + 1;

  insert into sigil_log
    (seq, type, body, body_hash, prev_hash, entry_hash, created_at, identity_key, wallet, mint, epoch, wots_leaf)
  values (
    v_seq, p_type, p_body, p_body_hash, v_prev,
    encode(sha256(convert_to(
      'sigil-log-v1' || E'\\n' || v_seq || E'\\n' || v_prev || E'\\n' || p_type || E'\\n' ||
      p_body_hash || E'\\n' || p_created_at, 'UTF8')), 'hex'),
    p_created_at, v_identity_key, v_wallet, v_mint, v_epoch,
    case when p_type = 'launch.attest' then v_leaf end
  );

  if p_type = 'identity.link' then
    insert into sigil_identities
      (identity_key, wallet, epoch, key_cert, key_cert_hash, link, link_hash, linked_seq, linked_at)
    values (v_identity_key, v_wallet, 0, p_body->'keyCert', p_meta->>'keyCertHash',
            p_body->'link', p_meta->>'linkHash', v_seq, p_created_at);
  elsif p_type = 'identity.rotate' then
    update sigil_identities
       set epoch = v_epoch, key_cert = p_body->'keyCert',
           key_cert_hash = p_meta->>'keyCertHash', rotated_seq = v_seq
     where identity_key = v_identity_key;
  elsif p_type = 'identity.revoke' then
    update sigil_identities
       set status = 'revoked', revoked_seq = v_seq, revoked_at = p_created_at,
           revoke_reason = p_body->'revocation'->'body'->>'reason'
     where identity_key = v_identity_key;
  elsif p_type = 'launch.attest' then
    v_payload := p_body->'attestation'->'payload';
    insert into sigil_seals
      (mint, identity_key, seq, creator, name, ticker, name_norm, ticker_norm, image_hash, mode,
       quote_mint, quote_symbol, signed_at, sealed_at, doc_hash, ipfs_cid)
    values (v_mint, v_identity_key, v_seq, v_payload->>'creator', v_payload->>'name',
            v_payload->>'ticker', p_meta->>'nameNorm', p_meta->>'tickerNorm',
            v_payload->>'imageHash', v_payload->>'mode', v_payload->'quote'->>'mint',
            v_payload->'quote'->>'symbol', v_payload->>'timestamp', p_created_at,
            p_meta->>'docHash', p_meta->>'ipfsCid');
  end if;

  -- Wakes every server that is streaming the log to browsers.
  perform pg_notify('sigil_log', v_seq::text);

  return query select * from sigil_log where seq = v_seq;
end;
$fn$;
`;

/**
 * The launchpad registry: every coin launched through Sigil, and nothing else.
 * A row starts as 'built' when Sigil builds the launch transaction for a mint
 * and becomes 'live' once that mint exists on chain. Only live rows are shown.
 * The market columns are a recent copy of StonkFun's figures for the coin, kept
 * here so the lists and totals can be sorted, filtered and summed.
 */
export const LAUNCHPAD_SQL = /* sql */ `
create table if not exists sigil_launches (
  mint             text primary key,
  creator          text not null,
  name             text not null,
  symbol           text not null,
  metadata_uri     text not null default '',
  mode             text not null check (mode in ('standard', 'holder-rewards', 'community')),
  tax_bps          integer,
  quote_mint       text not null,
  quote_symbol     text not null,
  quote_category   text,
  pool             text,
  platform         text,
  path             text not null default 'launchlab' check (path in ('launchlab', 'legacy')),
  status           text not null default 'built' check (status in ('built', 'live')),
  signature        text,
  built_at         timestamptz not null default now(),
  launched_at      timestamptz,
  token            jsonb,
  token_status     text,
  market_cap_usd   double precision,
  volume_24h_usd   double precision,
  liquidity_usd    double precision,
  refreshed_at     timestamptz
);
alter table sigil_launches add column if not exists platform text;
create index if not exists sigil_launches_live on sigil_launches (launched_at desc) where status = 'live';
create index if not exists sigil_launches_creator on sigil_launches (creator) where status = 'live';
create index if not exists sigil_launches_stale on sigil_launches (refreshed_at nulls first) where status = 'live';
`;

/**
 * The file store: coin images, metadata JSON and seal proofs kept by this site
 * instead of on IPFS (SIGIL_FILE_STORE=database). A row's key is the IPFS
 * address its bytes would have, so a file can be pinned to IPFS later under the
 * same address, and the server checks the bytes against the key before serving.
 * Rows are written once and never changed: a launched coin's metadata link
 * points here for good.
 */
export const FILES_SQL = /* sql */ `
create table if not exists sigil_files (
  cid          text primary key check (cid ~ '^b[a-z2-7]{20,80}$'),
  content_type text    not null,
  bytes        bytea   not null,
  size         integer not null check (size > 0),
  name         text    not null default '',
  created_at   timestamptz not null default now()
);
`;
