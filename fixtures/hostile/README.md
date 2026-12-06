# Hostile test files

Small, deliberately malformed PDFs from the red/blue security audit of 6 December 2026 (see the README's "Security audits"). Each one once crashed, froze or hung PulpFrame's PDF planner; `packages/archive/src/pdf-hostile.test.ts` checks that each is now refused or planned quickly. They contain no images or text of anyone's: only PDF structure, made by the audit's own scripts.

| File | What it does |
|---|---|
| `kids-loop.pdf`, `kids-loop2.pdf` | A page tree of inline dictionaries that points back at itself |
| `xrefstm-loop.pdf` | A cross-reference table whose `/XRefStm` points at itself |
| `xrefstream-w0.pdf` | A cross-reference stream with rows of no bytes and an `/Index` of 10¹² entries |
| `objstm-deadlock.pdf` | An object stream whose `/Length` is stored inside itself |
| `million-pages.pdf`, `ten-million-pages.pdf` | Tens of KB that declare millions of pages |
| `contents-bomb-40.pdf` | One page whose content is the same 64 MB deflate bomb 40 times |
| `pages-bomb-200.pdf` | 200 pages sharing one 64 MB deflate bomb |
| `icc-retain-20.pdf` | 20 pages, each with its own large ICC profile |
