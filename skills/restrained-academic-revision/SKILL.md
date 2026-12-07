---
name: restrained-academic-revision
description: Evidence-bounded academic manuscript revision discipline for top-venue technical papers. Tightens vague adjectives into explicit mechanisms, preserves citations and LaTeX structure, and keeps claims strictly within verified experimental bounds.
scope: revision
tags:
  - revision
  - academic-writing
  - latex
---

# Restrained Academic Revision

Use this skill when revising paragraphs or synchronizing edited Chinese text into publication-grade English LaTeX.

## Core Rules

1. **Replace vague praise with concrete mechanisms**: Avoid unsupported adjectives such as "simple and effective", "novel", "state-of-the-art", or "dramatically". State the exact mechanism, operational constraint, and quantitative boundary instead.
2. **Evidence-bounded claims only**: Never invent numbers, p-values, datasets, or ablations not present in the author's source text or notes. Preserve scope qualifiers (e.g., single-subject, zero extra parameters, frozen backbone).
3. **Bilingual proposition fidelity**: When synchronizing Chinese edits to English LaTeX, preserve every logical relation, caveat, and numerical bound verbatim; do not soften or strengthen the claim during translation.
4. **LaTeX structural hygiene**: Keep existing `\cite{}` / `\citep{}` keys, `\ref{}` labels, mathematical macros, and notation consistent with the surrounding manuscript.
5. **Paragraph cadence**: Lead with the core scientific point or contrast, follow with mechanism/evidence, and close with the bounded implication.
