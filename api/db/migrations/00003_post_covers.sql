-- A post's header becomes a list of photos: one shows on its own, two or
-- more show as a slideshow. Each is {"key": object name, "alt": text}.
--
-- The old cover_image_key and cover_alt columns stay: the API revision
-- still serving when this runs reads them (deploy-api.yml migrates before
-- it switches traffic). New code ignores them; a later migration drops
-- them once this release is live.

-- +goose Up
ALTER TABLE posts ADD COLUMN covers TEXT NOT NULL DEFAULT '[]';

UPDATE posts
SET covers = json_array(json_object('key', cover_image_key, 'alt', COALESCE(cover_alt, '')))
WHERE cover_image_key IS NOT NULL;

-- +goose Down
-- The old columns still hold each post's cover as it was before this
-- migration; covers added since are lost.
ALTER TABLE posts DROP COLUMN covers;
