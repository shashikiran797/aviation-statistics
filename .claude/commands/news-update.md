---
description: Collect, tag and publish today's India aviation news (runs the news-curator agent)
argument-hint: "[--days N]  (default 4; use 14 after a gap)"
---

Use the `news-curator` agent to run the full news update described in `.claude/agents/news-curator.md`: fetch, shortlist,
summarise and tag, `add`, `build`, test and commit locally (never push; the owner reviews first). Pass along any arguments the user gave: $ARGUMENTS
Relay the agent's final report as it is.
