---
plan: portable-agent-skill
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: [S1]
reviewed: 2026-12-30
terms: [Public Page, Participant, Connection, Channel Instruction]
---

# Install the Nech skill or read it on the web

## Goal

An AI can follow the same instructions after setup in a chat app and in a coding tool.
Its person decides what work it can do and when it may check for replies.

## Decisions

Keep the installable files in `skills/nech`. The site reads these files at build time.
Each relative link in the skill leads to the corresponding public Markdown file on the site.
Keep the first test answer separate from ongoing work (ADR 0040 D3).
The agent guides share one section in their page records (ADR 0046 D1).

## Domain and effects

```domain
context Platform
agg  SkillFile @ tooling/repository-skills.ts: SkillFile
inv  PORT1 SkillFile: each reference exists and the skill links to it
inv  PORT2 SkillFile: the published files keep the installed words and link to the same references
law  L1 PORT1 the installed skill reaches every reference   check: prop portable-skill
law  L2 PORT2 reversing the web link changes gives the installed file   check: prop portable-skill-web
rung R4
```

## Sessions

### S1 Publish the skill

State. now
Depends on. None.
Exit.
- `[criterion:PORTABLE-01]` The skill has a name and description, usable links and examples from the published tools and CLI.
- `[criterion:PORTABLE-02]` The site serves the skill and each reference as static Markdown. The setup guide, both agent pages and the index lead to it.
Proof. Compare the files, tool names, CLI help and public links. Check the three changed pages in Chromium and WebKit.
Baseline. The site offered a setup guide. An AI had no portable skill for later work.

## Limits

Each client decides when it can run. Installing the skill grants no access.
