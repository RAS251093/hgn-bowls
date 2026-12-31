-- A post's header becomes a list of photos: one shows on its own, two or
-- more show as a slideshow. Each is {"key": object name, "alt": text}.

-- +goose Up
ALTER TABLE posts ADD COLUMN covers TEXT NOT NULL DEFAULT '[]';

UPDATE posts
SET covers = json_array(json_object('key', cover_image_key, 'alt', COALESCE(cover_alt, '')))
WHERE cover_image_key IS NOT NULL;

ALTER TABLE posts DROP COLUMN cover_image_key;
ALTER TABLE posts DROP COLUMN cover_alt;

-- +goose Down
-- Only the first photo survives going back.
ALTER TABLE posts ADD COLUMN cover_image_key TEXT;
ALTER TABLE posts ADD COLUMN cover_alt TEXT;

UPDATE posts
SET cover_image_key = json_extract(covers, '$[0].key'),
    cover_alt = json_extract(covers, '$[0].alt')
WHERE json_array_length(covers) > 0;

ALTER TABLE posts DROP COLUMN covers;
