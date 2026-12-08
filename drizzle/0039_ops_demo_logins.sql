-- Demo logins for the four Hospital Operations roles added in 0038.
-- No passwords: these logins work via demo-mode one-click sign-in on staging
-- and must have a password set by the administrator before first use on
-- production. All existing app_user rows are unchanged.
--
-- Four logins, appended so every earlier login keeps its id. Fictional names
-- consistent with the existing cast. Usernames are globally unique.
--
-- Applied after 0038_laundry_housekeeping.

INSERT INTO "app_user" ("name", "role", "username", "active", "must_change_password")
SELECT 'Rajan Pillai',    'laundry_supervisor',      'rajan',   true, false
WHERE NOT EXISTS (SELECT 1 FROM "app_user" WHERE "username" = 'rajan');

INSERT INTO "app_user" ("name", "role", "username", "active", "must_change_password")
SELECT 'Meena Krishnan',  'laundry_staff',           'meena',   true, false
WHERE NOT EXISTS (SELECT 1 FROM "app_user" WHERE "username" = 'meena');

INSERT INTO "app_user" ("name", "role", "username", "active", "must_change_password")
SELECT 'Bhavani Nair',    'housekeeping_supervisor',  'bhavani', true, false
WHERE NOT EXISTS (SELECT 1 FROM "app_user" WHERE "username" = 'bhavani');

INSERT INTO "app_user" ("name", "role", "username", "active", "must_change_password")
SELECT 'Devi Shankar',    'housekeeping_staff',       'devi',    true, false
WHERE NOT EXISTS (SELECT 1 FROM "app_user" WHERE "username" = 'devi');
