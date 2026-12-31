// Package posts manages the club's news posts: drafting, editing,
// publishing and the list the site build reads.
package posts

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"

	"github.com/ras251093/hgn-bowls/api/db"
)

var (
	// ErrNotFound means there is no live post with that ID (deleted posts count as missing).
	ErrNotFound = errors.New("post not found")
	// ErrConflict means someone else saved the post since the caller loaded it.
	ErrConflict = errors.New("post was changed by someone else")
)

// ValidationError lists what is wrong with a post, keyed by JSON field name.
type ValidationError struct {
	Fields map[string]string
}

func (e *ValidationError) Error() string {
	var parts []string
	for _, k := range slices.Sorted(maps.Keys(e.Fields)) {
		parts = append(parts, k+": "+e.Fields[k])
	}
	return "invalid post: " + strings.Join(parts, "; ")
}

const (
	maxTitle       = 120
	maxDescription = 300
	maxAlt         = 300
	maxBody        = 100_000
	// maxCovers keeps the header slideshow short enough to look through.
	maxCovers = 10
	// maxBodyPhotos bounds how many links the API signs for one post.
	maxBodyPhotos = 50
)

// Photo is an uploaded picture: its object name in Cloud Storage and a
// description for people who can't see it.
type Photo struct {
	Key string `json:"key"`
	Alt string `json:"alt"`
}

// Post is a post as the admin editor sees it.
type Post struct {
	ID          string  `json:"id"`
	Slug        *string `json:"slug"`
	Title       string  `json:"title"`
	Description string  `json:"description"`
	BodyMd      string  `json:"bodyMd"`
	// Covers are the photos at the top of the post, in order: one shows on
	// its own, two or more as a slideshow. Empty means the club's photo.
	Covers      []Photo `json:"covers"`
	Status      string  `json:"status"`
	PublishedAt *string `json:"publishedAt"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   string  `json:"updatedAt"`
	CreatedBy   string  `json:"createdBy"`
	UpdatedBy   string  `json:"updatedBy"`
	// ImageURLs links each cover and body photo's key to a copy valid for
	// an hour, for the editor and the list to show them. Set by the
	// handler; never stored.
	ImageURLs map[string]string `json:"imageUrls,omitempty"`
}

// Draft is what an admin sends when creating or saving a post.
type Draft struct {
	Title       string  `json:"title"`
	Description string  `json:"description"`
	BodyMd      string  `json:"bodyMd"`
	Covers      []Photo `json:"covers"`
	// PublishedAt changes the shown publish date. Only used when saving;
	// leaving it out keeps the current date.
	PublishedAt *string `json:"publishedAt"`
}

// Validate checks a draft and tidies its whitespace.
func (d *Draft) Validate() error {
	fields := map[string]string{}
	d.Title = strings.TrimSpace(d.Title)
	d.Description = strings.TrimSpace(d.Description)
	d.PublishedAt = trimmedOrNil(d.PublishedAt)

	switch n := utf8.RuneCountInString(d.Title); {
	case n == 0:
		fields["title"] = "Add a title"
	case n > maxTitle:
		fields["title"] = fmt.Sprintf("Keep the title to %d characters or fewer", maxTitle)
	}
	if utf8.RuneCountInString(d.Description) > maxDescription {
		fields["description"] = fmt.Sprintf("Keep the description to %d characters or fewer", maxDescription)
	}
	if utf8.RuneCountInString(d.BodyMd) > maxBody {
		fields["bodyMd"] = "The post is too long"
	} else if msg := checkPhotos(BodyPhotos(d.BodyMd), maxBodyPhotos, "photo %d in the post"); msg != "" {
		fields["bodyMd"] = msg
	}
	if d.Covers == nil {
		d.Covers = []Photo{}
	}
	for i := range d.Covers {
		d.Covers[i].Key = strings.TrimSpace(d.Covers[i].Key)
		d.Covers[i].Alt = strings.TrimSpace(d.Covers[i].Alt)
	}
	if msg := checkPhotos(d.Covers, maxCovers, "cover photo %d"); msg != "" {
		fields["covers"] = msg
	}
	if d.PublishedAt != nil {
		t, err := time.Parse(time.RFC3339, *d.PublishedAt)
		if err != nil {
			fields["publishedAt"] = "Pick a valid date and time"
		} else {
			s := formatTime(t)
			d.PublishedAt = &s
		}
	}
	if len(fields) > 0 {
		return &ValidationError{Fields: fields}
	}
	return nil
}

// checkPhotos returns what to fix first in photos, or "" if nothing.
// name describes the nth photo (from 1) for the message.
func checkPhotos(photos []Photo, most int, name string) string {
	if len(photos) > most {
		return fmt.Sprintf("Use %d photos or fewer", most)
	}
	for i, p := range photos {
		which := fmt.Sprintf(name, i+1)
		switch {
		case !ValidKey(p.Key):
			return "Upload " + which + " again"
		case p.Alt == "":
			return "Describe " + which + " for people who can't see it"
		case utf8.RuneCountInString(p.Alt) > maxAlt:
			return fmt.Sprintf("Keep the description of %s to %d characters or fewer", which, maxAlt)
		}
	}
	return ""
}

// ValidKey reports whether key names an uploaded post image.
func ValidKey(key string) bool {
	return strings.HasPrefix(key, keyPrefix) && !strings.Contains(key, "..") &&
		!strings.ContainsAny(key, " \t\n()<>")
}

// keyPrefix starts the object name of every uploaded image (media.Bucket).
const keyPrefix = "posts/"

// markdownImage matches an image as the editor writes it: ![alt](key).
var markdownImage = regexp.MustCompile(`!\[((?:\\.|[^\\\]])*)\]\(([^()\s]*)\)`)

// escaped matches a backslash escape in Markdown.
var escaped = regexp.MustCompile(`\\([!-/:-@\[-` + "`" + `{-~])`)

// BodyPhotos returns the uploaded photos a post's Markdown shows, in
// order. Images from elsewhere (an address with a scheme, as old posts
// have) aren't uploads, so they're left out.
func BodyPhotos(markdown string) []Photo {
	var photos []Photo
	for _, m := range markdownImage.FindAllStringSubmatch(markdown, -1) {
		if !strings.HasPrefix(m[2], keyPrefix) {
			continue
		}
		alt := strings.TrimSpace(escaped.ReplaceAllString(m[1], "$1"))
		photos = append(photos, Photo{Key: m[2], Alt: alt})
	}
	return photos
}

// Keys returns every image key p shows, covers first, without repeats.
func (p Post) Keys() []string {
	var keys []string
	for _, c := range p.Covers {
		keys = append(keys, c.Key)
	}
	for _, b := range BodyPhotos(p.BodyMd) {
		keys = append(keys, b.Key)
	}
	slices.Sort(keys)
	return slices.Compact(keys)
}

// timeLayout is fixed width, so stored times sort as text and two saves in
// the same second still get different versions.
const timeLayout = "2006-01-02T15:04:05.000000Z07:00"

func formatTime(t time.Time) string { return t.UTC().Format(timeLayout) }

func trimmedOrNil(s *string) *string {
	if s == nil {
		return nil
	}
	t := strings.TrimSpace(*s)
	if t == "" {
		return nil
	}
	return &t
}

func fromRow(p db.Post) (Post, error) {
	covers, err := ParseCovers(p.Covers)
	if err != nil {
		return Post{}, fmt.Errorf("post %s: %w", p.ID, err)
	}
	return Post{
		ID:          p.ID,
		Slug:        ptr(p.Slug),
		Title:       p.Title,
		Description: p.Description,
		BodyMd:      p.BodyMd,
		Covers:      covers,
		Status:      p.Status,
		PublishedAt: ptr(p.PublishedAt),
		CreatedAt:   p.CreatedAt,
		UpdatedAt:   p.UpdatedAt,
		CreatedBy:   p.CreatedBy,
		UpdatedBy:   p.UpdatedBy,
	}, nil
}

// ParseCovers reads the covers column.
func ParseCovers(s string) ([]Photo, error) {
	covers := []Photo{}
	if err := json.Unmarshal([]byte(s), &covers); err != nil {
		return nil, fmt.Errorf("read covers: %w", err)
	}
	return covers, nil
}

// CoversJSON is covers as the covers column holds them.
func CoversJSON(covers []Photo) string {
	if covers == nil {
		covers = []Photo{}
	}
	b, err := json.Marshal(covers)
	if err != nil {
		panic(err) // can't happen: Photo is two strings
	}
	return string(b)
}

func ptr(s sql.NullString) *string {
	if !s.Valid {
		return nil
	}
	return &s.String
}

func null(s *string) sql.NullString {
	if s == nil {
		return sql.NullString{}
	}
	return sql.NullString{String: *s, Valid: true}
}

// slugify turns a title into a URL path segment: lower case ASCII letters
// and digits separated by single hyphens, at most 80 characters.
func slugify(title string) string {
	var b strings.Builder
	hyphen := false
	for _, r := range norm.NFKD.String(strings.ToLower(title)) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
			hyphen = false
		case unicode.Is(unicode.Mn, r): // accents left over from NFKD
		case r == '\'' || r == '’':
		default:
			if b.Len() > 0 && !hyphen {
				b.WriteByte('-')
				hyphen = true
			}
		}
	}
	s := strings.TrimRight(b.String(), "-")
	if len(s) > 80 {
		s = strings.TrimRight(s[:80], "-")
	}
	if s == "" {
		return "post"
	}
	return s
}
