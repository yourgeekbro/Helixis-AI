-- DBM-003: fully harden platform SECURITY DEFINER executor roles.
--
-- The earlier bootstrap migrations set only LOGIN, INHERIT and BYPASSRLS.
-- Existing roles could therefore retain SUPERUSER, CREATEDB, CREATEROLE or
-- REPLICATION, and could have memberships that expose additional capabilities.
-- This forward migration resets the complete PostgreSQL role attribute set,
-- removes all role memberships in either direction, and removes broad schema
-- and database creation grants. Object grants required by the narrowly scoped
-- SECURITY DEFINER functions are otherwise preserved.

DO $hardening$
DECLARE
  executor_name TEXT;
  executor_oid OID;
  membership RECORD;
  schema_name TEXT;
  role_state RECORD;
  executor_names TEXT[] := ARRAY[
    'helixis_platform_operator_executor',
    'helixis_platform_operator_recovery_executor',
    'helixis_platform_governance_executor'
  ];
BEGIN
  FOREACH executor_name IN ARRAY executor_names LOOP
    SELECT oid INTO executor_oid
      FROM pg_roles
     WHERE rolname = executor_name;

    IF executor_oid IS NULL THEN
      RAISE EXCEPTION 'required platform executor role % is missing; apply prerequisite migrations first',
        executor_name
        USING ERRCODE = 'P0001';
    END IF;

    EXECUTE format(
      'ALTER ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS',
      executor_name
    );
    EXECUTE format('ALTER ROLE %I RESET ALL', executor_name);

    -- Remove memberships both granted TO the executor and granted BY the
    -- executor to another role. No role membership is part of the approved
    -- execution model; approved DBA groups receive explicit function EXECUTE
    -- grants instead.
    FOR membership IN
      SELECT granted.rolname AS granted_role, member.rolname AS member_role
        FROM pg_auth_members am
        JOIN pg_roles granted ON granted.oid = am.roleid
        JOIN pg_roles member ON member.oid = am.member
       WHERE am.roleid = executor_oid OR am.member = executor_oid
    LOOP
      EXECUTE format('REVOKE %I FROM %I',
        membership.granted_role, membership.member_role);
    END LOOP;

    -- Executor functions are SECURITY DEFINER and have an explicit safe
    -- search_path. Executor roles must not create arbitrary schema objects.
    FOR schema_name IN
      SELECT nspname
        FROM pg_namespace
       WHERE nspname NOT LIKE 'pg_%'
         AND nspname <> 'information_schema'
    LOOP
      EXECUTE format('REVOKE CREATE ON SCHEMA %I FROM %I',
        schema_name, executor_name);
    END LOOP;

    EXECUTE format(
      'REVOKE CREATE, TEMPORARY ON DATABASE %I FROM %I',
      current_database(), executor_name
    );

    SELECT r.rolcanlogin, r.rolsuper, r.rolcreatedb, r.rolcreaterole,
           r.rolinherit, r.rolreplication, r.rolbypassrls, r.rolconfig
      INTO role_state
      FROM pg_roles r
     WHERE r.oid = executor_oid;

    IF role_state.rolcanlogin OR role_state.rolsuper OR role_state.rolcreatedb
       OR role_state.rolcreaterole OR role_state.rolinherit
       OR role_state.rolreplication OR role_state.rolbypassrls
       OR role_state.rolconfig IS NOT NULL THEN
      RAISE EXCEPTION 'platform executor role % retains unsafe role attributes',
        executor_name
        USING ERRCODE = 'P0001';
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_auth_members am
       WHERE am.roleid = executor_oid OR am.member = executor_oid
    ) THEN
      RAISE EXCEPTION 'platform executor role % retains an unexpected role membership',
        executor_name
        USING ERRCODE = 'P0001';
    END IF;

    IF has_database_privilege(executor_oid, current_database(), 'CREATE')
       OR has_database_privilege(executor_oid, current_database(), 'TEMP')
       OR EXISTS (
         SELECT 1
           FROM pg_namespace n
          WHERE n.nspname NOT LIKE 'pg_%'
            AND n.nspname <> 'information_schema'
            AND has_schema_privilege(executor_oid, n.oid, 'CREATE')
       ) THEN
      RAISE EXCEPTION 'platform executor role % retains broad database or schema creation privileges',
        executor_name
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
END;
$hardening$;
