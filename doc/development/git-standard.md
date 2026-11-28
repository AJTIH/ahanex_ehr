# Git Standard

Version: 1.0

## Branches

```
main
develop
feature/*
bugfix/*
hotfix/*
```

Examples:

```
feature/task-engine
feature/document-versions
bugfix/user-search
```

## Commit messages

Use a conventional, type-prefixed style:

```
feat: add task assignment
fix: correct overdue-task escalation date
refactor: simplify task service
docs: update API documentation
chore: update dependencies
```

Avoid non-descriptive messages:

```
update
changes
test
final
final2
latest
new changes
```

A commit message should let someone understand *why* the change exists without opening the diff.

## General rules

- One logical change per commit where practical.
- Prefer creating new commits over amending/force-pushing shared history.
- Never commit secrets — see [`security-standard.md`](./security-standard.md).
