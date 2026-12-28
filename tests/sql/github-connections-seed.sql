-- Rows as the first version of the migration would hold them. Synthetic.
INSERT INTO public.github_connections (owner_id, ciphertext, kind, github_user_id, login, connection_id)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'enc:' || repeat('x', 40), 'app', 7, 'octo', gen_random_uuid());
INSERT INTO public.github_connections (owner_id, ciphertext)
VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'enc:' || repeat('y', 40));
INSERT INTO public.github_installation_links (owner_id, installation_id, account_login, account_type, status)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 22, 'acme', 'Organization', 'unlinked');
