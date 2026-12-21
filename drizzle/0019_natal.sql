-- Natal: os chibizinhos de quem já usa o app aparecem com a roupinha de presente (só preenche o que estiver vazio).
UPDATE "users" SET "chibi_look" = '{"cabeca":"gorro-natal","roupa":"roupa-natal","baixo":"baixo-natal"}'::jsonb || "chibi_look";
