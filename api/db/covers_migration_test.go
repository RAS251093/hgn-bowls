package db

import (
	"path/filepath"
	"testing"

	"github.com/pressly/goose/v3"
)

// Migration 3 copies each post's one cover into a list, keeping the old
// columns for the code still running, and back.
func TestCoversMigration(t *testing.T) {
	conn, err := Open("file:"+filepath.Join(t.TempDir(), "test.db"), "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	provider, err := goose.NewProvider(goose.DialectSQLite3, conn, migrationsFS())
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if _, err := provider.UpTo(ctx, 2); err != nil {
		t.Fatal(err)
	}
	const insert = `INSERT INTO posts (id, title, cover_image_key, cover_alt, created_at, updated_at, created_by, updated_by)
		VALUES (?, 't', ?, ?, 'now', 'now', 'u', 'u')`
	for _, row := range [][]any{
		{"with", "posts/a.jpg", `The "green"`},
		{"no-alt", "posts/b.jpg", nil},
		{"without", nil, nil},
	} {
		if _, err := conn.ExecContext(ctx, insert, row...); err != nil {
			t.Fatal(err)
		}
	}

	if _, err := provider.UpTo(ctx, 3); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"with":    `[{"key":"posts/a.jpg","alt":"The \"green\""}]`,
		"no-alt":  `[{"key":"posts/b.jpg","alt":""}]`,
		"without": `[]`,
	}
	for id, covers := range want {
		var got string
		if err := conn.QueryRowContext(ctx, "SELECT covers FROM posts WHERE id = ?", id).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if got != covers {
			t.Errorf("%s: covers = %s, want %s", id, got, covers)
		}
	}

	// The old columns stay, untouched, for the API revision still running.
	var oldKey string
	if err := conn.QueryRowContext(ctx, "SELECT cover_image_key FROM posts WHERE id = 'with'").Scan(&oldKey); err != nil {
		t.Fatalf("old column gone after migrating up: %v", err)
	}
	if oldKey != "posts/a.jpg" {
		t.Errorf("old cover_image_key = %s, want it unchanged", oldKey)
	}

	if _, err := provider.DownTo(ctx, 2); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.ExecContext(ctx, "SELECT covers FROM posts"); err == nil {
		t.Error("down: covers column still there")
	}
}
