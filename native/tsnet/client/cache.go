package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	assetCacheMaxFileBytes = 8 << 20  // 8 MiB por archivo
	assetCacheMaxTotal     = 64 << 20 // 64 MiB totales en disco
	assetCacheMaxEntries   = 400
)

type assetMeta struct {
	ContentType     string `json:"ct"`
	ContentEncoding string `json:"ce,omitempty"`
}

// assetCache guarda en disco los archivos inmutables de /assets/* (JS, CSS, fuentes con hash) para que Android no
// vuelva a bajar ~10 MB por Tailscale cada vez que cambia el puerto local o al reabrir la app.
type assetCache struct {
	dir     string
	pruneMu sync.Mutex
	writes  int
}

func newAssetCache(dir string) *assetCache {
	if dir == "" {
		return nil
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil
	}
	return &assetCache{dir: dir}
}

func isImmutableAssetPath(p string) bool {
	if !strings.HasPrefix(p, "/assets/") || len(p) <= len("/assets/") || len(p) > 256 {
		return false
	}
	if strings.Contains(p, "..") || strings.ContainsRune(p, '\\') || strings.ContainsRune(p, 0) {
		return false
	}
	return true
}

func (a *assetCache) keyFor(host, path string, wantsGzip bool) string {
	enc := "raw"
	if wantsGzip {
		enc = "gzip"
	}
	sum := sha256.Sum256([]byte(host + "\x00" + path + "\x00" + enc))
	return hex.EncodeToString(sum[:16])
}

func (a *assetCache) wrap(host string, next http.Handler) http.Handler {
	if a == nil {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if (r.Method != http.MethodGet && r.Method != http.MethodHead) || r.URL.RawQuery != "" || !isImmutableAssetPath(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		wantsGzip := strings.Contains(strings.ToLower(r.Header.Get("Accept-Encoding")), "gzip")
		key := a.keyFor(host, r.URL.Path, wantsGzip)
		if a.serveHit(w, r, key) {
			return
		}
		if r.Method == http.MethodHead {
			next.ServeHTTP(w, r)
			return
		}
		rec := &captureWriter{ResponseWriter: w, max: assetCacheMaxFileBytes}
		next.ServeHTTP(rec, r)
		if rec.status == http.StatusOK && !rec.overflow && rec.buf.Len() > 0 &&
			strings.Contains(strings.ToLower(rec.Header().Get("Cache-Control")), "immutable") {
			meta := assetMeta{
				ContentType:     rec.Header().Get("Content-Type"),
				ContentEncoding: rec.Header().Get("Content-Encoding"),
			}
			a.store(key, meta, rec.buf.Bytes())
		}
	})
}

func (a *assetCache) serveHit(w http.ResponseWriter, r *http.Request, key string) bool {
	metaBytes, err := os.ReadFile(filepath.Join(a.dir, key+".meta"))
	if err != nil {
		return false
	}
	var meta assetMeta
	if json.Unmarshal(metaBytes, &meta) != nil || meta.ContentType == "" {
		return false
	}
	bodyPath := filepath.Join(a.dir, key+".body")
	body, err := os.ReadFile(bodyPath)
	if err != nil {
		return false
	}
	now := time.Now()
	_ = os.Chtimes(bodyPath, now, now)
	w.Header().Set("Content-Type", meta.ContentType)
	if meta.ContentEncoding != "" {
		w.Header().Set("Content-Encoding", meta.ContentEncoding)
		w.Header().Set("Vary", "Accept-Encoding")
	}
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
	return true
}

func (a *assetCache) store(key string, meta assetMeta, body []byte) {
	metaBytes, err := json.Marshal(meta)
	if err != nil {
		return
	}
	if err := atomicWriteFile(filepath.Join(a.dir, key+".body"), body); err != nil {
		return
	}
	if err := atomicWriteFile(filepath.Join(a.dir, key+".meta"), metaBytes); err != nil {
		_ = os.Remove(filepath.Join(a.dir, key+".body"))
		return
	}
	a.pruneMu.Lock()
	a.writes++
	needPrune := a.writes%16 == 0
	a.pruneMu.Unlock()
	if needPrune {
		a.prune()
	}
}

func atomicWriteFile(path string, data []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	if _, err := f.Write(data); err != nil {
		f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func (a *assetCache) prune() {
	a.pruneMu.Lock()
	defer a.pruneMu.Unlock()
	entries, err := os.ReadDir(a.dir)
	if err != nil {
		return
	}
	type item struct {
		key   string
		size  int64
		mtime time.Time
	}
	var items []item
	var total int64
	for _, e := range entries {
		name := e.Name()
		if !strings.HasSuffix(name, ".body") {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		total += info.Size()
		items = append(items, item{
			key:   strings.TrimSuffix(name, ".body"),
			size:  info.Size(),
			mtime: info.ModTime(),
		})
	}
	if total <= assetCacheMaxTotal && len(items) <= assetCacheMaxEntries {
		return
	}
	sort.Slice(items, func(i, j int) bool { return items[i].mtime.Before(items[j].mtime) })
	for _, it := range items {
		if total <= assetCacheMaxTotal && len(items) <= assetCacheMaxEntries {
			break
		}
		_ = os.Remove(filepath.Join(a.dir, it.key+".body"))
		_ = os.Remove(filepath.Join(a.dir, it.key+".meta"))
		total -= it.size
		items = items[1:]
	}
}

type captureWriter struct {
	http.ResponseWriter
	status   int
	buf      bytes.Buffer
	max      int
	overflow bool
}

func (w *captureWriter) WriteHeader(code int) {
	if w.status == 0 {
		w.status = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *captureWriter) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	if !w.overflow && w.status == http.StatusOK {
		if w.buf.Len()+len(p) <= w.max {
			w.buf.Write(p)
		} else {
			w.overflow = true
			w.buf.Reset()
		}
	}
	return w.ResponseWriter.Write(p)
}

func (w *captureWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}
