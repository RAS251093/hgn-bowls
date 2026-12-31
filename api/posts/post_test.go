package posts

import (
	"errors"
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"
	"github.com/google/go-cmp/cmp/cmpopts"
)

func str(s string) *string { return &s }

func TestDraftValidate(t *testing.T) {
	tests := []struct {
		name       string
		draft      Draft
		wantFields []string // empty means valid
	}{
		{name: "minimal", draft: Draft{Title: "Open day"}},
		{name: "with cover", draft: Draft{Title: "t", Covers: []Photo{{Key: "posts/2026/10/abc.jpg", Alt: "Bowlers on the green"}}}},
		{name: "with cover slideshow", draft: Draft{Title: "t", Covers: []Photo{{Key: "posts/a.jpg", Alt: "a"}, {Key: "posts/b.jpg", Alt: "b"}}}},
		{name: "with body photos", draft: Draft{Title: "t", BodyMd: "Hi\n\n![A rink](posts/a.jpg)\n\n![One \\] two](posts/b.jpg)\n![Three](posts/c.jpg)"}},
		{name: "old image from elsewhere", draft: Draft{Title: "t", BodyMd: "![](https://media.graphassets.com/x)"}},
		{name: "missing title", draft: Draft{Title: "   "}, wantFields: []string{"title"}},
		{name: "title at limit", draft: Draft{Title: strings.Repeat("é", 120)}},
		{name: "title too long", draft: Draft{Title: strings.Repeat("a", 121)}, wantFields: []string{"title"}},
		{name: "description too long", draft: Draft{Title: "t", Description: strings.Repeat("a", 301)}, wantFields: []string{"description"}},
		{name: "body too long", draft: Draft{Title: "t", BodyMd: strings.Repeat("a", 100_001)}, wantFields: []string{"bodyMd"}},
		{name: "cover without alt", draft: Draft{Title: "t", Covers: []Photo{{Key: "posts/a.jpg", Alt: "a"}, {Key: "posts/b.jpg", Alt: " "}}}, wantFields: []string{"covers"}},
		{name: "cover alt too long", draft: Draft{Title: "t", Covers: []Photo{{Key: "posts/a.jpg", Alt: strings.Repeat("a", 301)}}}, wantFields: []string{"covers"}},
		{name: "cover outside posts/", draft: Draft{Title: "t", Covers: []Photo{{Key: "secret/a.jpg", Alt: "a"}}}, wantFields: []string{"covers"}},
		{name: "cover path traversal", draft: Draft{Title: "t", Covers: []Photo{{Key: "posts/../secret.jpg", Alt: "a"}}}, wantFields: []string{"covers"}},
		{name: "too many covers", draft: Draft{Title: "t", Covers: make([]Photo, 11)}, wantFields: []string{"covers"}},
		{name: "body photo without alt", draft: Draft{Title: "t", BodyMd: "![](posts/a.jpg)"}, wantFields: []string{"bodyMd"}},
		{name: "body photo path traversal", draft: Draft{Title: "t", BodyMd: "![a](posts/../secret.jpg)"}, wantFields: []string{"bodyMd"}},
		{name: "too many body photos", draft: Draft{Title: "t", BodyMd: strings.Repeat("![a](posts/a.jpg)\n", 51)}, wantFields: []string{"bodyMd"}},
		{name: "bad publish date", draft: Draft{Title: "t", PublishedAt: str("next tuesday")}, wantFields: []string{"publishedAt"}},
		{name: "everything wrong", draft: Draft{Covers: []Photo{{Key: "x"}}, BodyMd: "![](posts/a.jpg)", PublishedAt: str("x")}, wantFields: []string{"bodyMd", "covers", "publishedAt", "title"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := tt.draft.Validate()
			if len(tt.wantFields) == 0 {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			var invalid *ValidationError
			if !errors.As(err, &invalid) {
				t.Fatalf("err = %v, want a *ValidationError", err)
			}
			var got []string
			for k := range invalid.Fields {
				got = append(got, k)
			}
			if diff := cmp.Diff(tt.wantFields, got, sortStrings); diff != "" {
				t.Errorf("fields (-want +got):\n%s", diff)
			}
		})
	}
}

var sortStrings = cmpopts.SortSlices(func(a, b string) bool { return a < b })

func TestDraftValidateTidies(t *testing.T) {
	d := Draft{
		Title: "  Open day  ", Description: " d ", Covers: []Photo{{Key: " posts/a.jpg ", Alt: " The green "}},
		PublishedAt: str("2026-05-01T10:00:00+01:00"),
	}
	if err := d.Validate(); err != nil {
		t.Fatal(err)
	}
	want := Draft{
		Title: "Open day", Description: "d", Covers: []Photo{{Key: "posts/a.jpg", Alt: "The green"}},
		PublishedAt: str("2026-05-01T09:00:00.000000Z"),
	}
	if diff := cmp.Diff(want, d); diff != "" {
		t.Errorf("tidied draft (-want +got):\n%s", diff)
	}
}

// No covers is an empty list, so the API never answers "covers": null.
func TestDraftValidateGivesAnEmptyCoverList(t *testing.T) {
	d := Draft{Title: "t"}
	if err := d.Validate(); err != nil {
		t.Fatal(err)
	}
	if d.Covers == nil {
		t.Error("covers = nil, want an empty list")
	}
}

func TestBodyPhotos(t *testing.T) {
	md := "Intro with ![inline](posts/inline.jpg) photo.\n\n" +
		"![The green \\[2026\\]](posts/2026/12/a.jpg)\n" +
		"![](posts/2026/12/b.webp)\n\n" +
		"![Old](https://media.graphassets.com/old)\n\n" +
		"[not an image](posts/c.jpg)"
	want := []Photo{
		{Key: "posts/inline.jpg", Alt: "inline"},
		{Key: "posts/2026/12/a.jpg", Alt: "The green [2026]"},
		{Key: "posts/2026/12/b.webp", Alt: ""},
	}
	if diff := cmp.Diff(want, BodyPhotos(md)); diff != "" {
		t.Errorf("BodyPhotos (-want +got):\n%s", diff)
	}
}

func TestKeys(t *testing.T) {
	p := Post{
		Covers: []Photo{{Key: "posts/b.jpg"}, {Key: "posts/a.jpg"}},
		BodyMd: "![x](posts/a.jpg)\n![y](posts/c.jpg)",
	}
	want := []string{"posts/a.jpg", "posts/b.jpg", "posts/c.jpg"}
	if diff := cmp.Diff(want, p.Keys()); diff != "" {
		t.Errorf("Keys (-want +got):\n%s", diff)
	}
}

func TestSlugify(t *testing.T) {
	tests := []struct{ title, want string }{
		{"Open Day 2026", "open-day-2026"},
		{"  Summer -- League!  ", "summer-league"},
		{"Café crème", "cafe-creme"},
		{"Members' night", "members-night"},
		{"Members’ night", "members-night"},
		{"!!!", "post"},
		{"日本語", "post"},
		{strings.Repeat("ab ", 50), strings.TrimRight(strings.Repeat("ab-", 27), "-")},
	}
	for _, tt := range tests {
		if got := slugify(tt.title); got != tt.want {
			t.Errorf("slugify(%q) = %q, want %q", tt.title, got, tt.want)
		}
	}
}
