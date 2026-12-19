PY ?= ~/.venvs/cv-gpu/bin/python
CLAUDE ?= claude
TOOLS ?= Read,Write,Edit,Glob,Grep,Bash(pytest:*),Bash(dgca:*),Bash(python:*)
RULES := Follow prompts/README.md ground rules. Read docs/PLAN.md first.

# --- local scraping pipeline (all idempotent; re-runs only touch new/changed files) ---
crawl:      ; $(PY) -m dgca_stats.cli crawl
download:   ; $(PY) -m dgca_stats.cli download
parse:      ; $(PY) -m dgca_stats.cli parse
validate:   ; $(PY) -m dgca_stats.cli validate
publish:    ; $(PY) -m dgca_stats.cli publish && $(PY) scripts/make_splash.py && $(MAKE) first pages   # splash: busiest routes for the loading screen
.PHONY: first
first:      ; $(PY) scripts/make_first.py   # the front page's query results, shown while the engine loads (not committed)
pages:      ; $(PY) scripts/make_pages.py   # static city/route/airline pages + sitemap.xml for search engines (not committed)
site-crawl: ; $(PY) -m dgca_stats.cli site-crawl
site-report: ; $(PY) -m dgca_stats.cli site-report
update: crawl download parse validate publish   # the same chain CI runs (stats section)
update-all: crawl site-crawl download parse validate publish
vendor: ; ./scripts/vendor.sh   # DuckDB-WASM + Parquet extension + chart lib into web/vendor (no CDN needed)
web/vendor/MANIFEST.json: ; ./scripts/vendor.sh
serve: web/vendor/MANIFEST.json first ; $(PY) scripts/serve.py 8765
test-web: web/vendor/MANIFEST.json first ; node --test web/test/*.test.mjs && ~/.venvs/cv-gpu/bin/pytest tests/e2e -q
test:       ; ~/.venvs/cv-gpu/bin/pytest -q

# --- news: the news-curator agent fetches, tags, builds and commits locally; you review, then push (never run in CI) ---
.PHONY: news news-fetch news-build   # `news` is also a directory
news:       ; $(CLAUDE) --agent news-curator -p "Run the full news update. $(if $(DAYS),Use --days $(DAYS).,)" --permission-mode acceptEdits --allowedTools "Read,Write,Edit,Glob,Grep,WebFetch,WebSearch,Bash(~/.venvs/cv-gpu/bin/python:*),Bash(pytest:*),Bash(node --test:*),Bash(git status:*),Bash(git pull:*),Bash(git add news web/data/news),Bash(git diff:*),Bash(git commit:*),Bash(git log:*),Bash(git rev-parse:*)"
news-fetch: ; $(PY) -m dgca_stats.news fetch $(if $(DAYS),--days $(DAYS),)
news-build: ; $(PY) -m dgca_stats.news build

# --- AI triggers: headless Claude Code, prompt template + args ---
define ai
	$(CLAUDE) -p "$$(FILE='$(FILE)' SECTION='$(SECTION)' envsubst < prompts/$(1).md)" --allowedTools "$(TOOLS)" --append-system-prompt "$(RULES)"
endef
ai-fix-parser:       ; $(call ai,fix-parser)
ai-extract-pdf:      ; $(call ai,extract-pdf)
ai-onboard-section:  ; $(call ai,onboard-section)
ai-describe-catalog: ; $(call ai,describe-catalog)
ai-review-conflicts: ; $(call ai,review-conflicts)
ai-nl2sql-eval:      ; $(call ai,nl2sql-eval)
# Run every pending AI fix (quarantined files), e.g. after `make update`
ai-fix-all: ; for f in data/quarantine/*; do case $$f in *.error.json) ;; *) $(MAKE) ai-fix-parser FILE=$$f;; esac; done
