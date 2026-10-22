---
name: ux-principles
description: "UX principles correspondence: Fitts, Hick, Jakob, Gestalt, Miller, Postel, Pragnanz, uniform connectedness, common region, and peak-end; observable checks, evidence, and audit ownership."
version: 1.0.0
---

# UX Principles Correspondence: Fitts, Hick, Jakob, Gestalt, Miller, Postel, Pragnanz, Connectedness, Common Region, Peak-End

Use this map when designing, critiquing, or auditing an interface. Principles are complementary lenses, not ten independent penalties or universal numerical requirements. Select the ones relevant to the actual task and audience, then load the linked guidance.

## Correspondence Table

| Principle | Design instruction | Observable review criterion | Existing guidance | Audit owner |
|---|---|---|---|---|
| Uniform connectedness | Use explicit connectors for actual sequences and relationships | Trace endpoints and direction; verify the same meaning after reflow and in a text equivalent | [Gestalt](gestalt.md) | `siteasy-agent-visual` |
| Fitts | Make frequent actions easy to reach and acquire | Measure rendered hit areas and spacing; inspect thumb reach and pointer travel in the critical task | [Mobile ergonomics](mobile-ergonomics.md), [target standards](wcag-2-2.md) | `inspect-agent-interaction` for target defects; `siteasy-agent-ux` for placement |
| Hick-Hyman | Reduce irrelevant decision complexity and distinguish alternatives | Test whether labels, grouping, defaults, and filtering support the intended choice; option count alone never fails | [Cognitive load](cognitive-load.md) | `siteasy-agent-ux` |
| Jakob | Prefer familiar interaction conventions for the intended audience | Compare navigation, back behavior, and controls with established patterns; justify departures with user evidence | [Information architecture](information-architecture.md), [interaction design](interaction-design.md) | `siteasy-agent-ux` |
| Gestalt | Make grouping and visual hierarchy perceptible | Check proximity, similarity, continuity, closure, figure-ground, common fate, and order on applicable layouts | [Gestalt](gestalt.md) | `siteasy-agent-visual` |
| Miller / working memory | Group meaningful information and keep decision context available | Identify what must be recalled across screens; test the task rather than enforce a fixed number of visible items | [Cognitive load](cognitive-load.md) | `siteasy-agent-ux` |
| Postel | Accept unambiguous input variations and provide precise feedback | Try equivalent formats, ambiguous input, and invalid input; verify explicit interpretation and retained work after errors | [Form patterns](form-patterns.md), [hardening](harden.md) | `siteasy-agent-ux`; wording to `siteasy-agent-content` |
| Pragnanz | Favor a coherent, unambiguous perceptual structure | Check that users can distinguish groups and the primary action without removing task-essential information | [Gestalt](gestalt.md), [simplification](distill.md) | `siteasy-agent-visual` |
| Common region | Use shared boundaries and backgrounds to indicate genuine membership | Check that unrelated actions are not enclosed together and groups remain intelligible on mobile | [Gestalt](gestalt.md), [forms](form-patterns.md) | `siteasy-agent-visual` |
| Peak-end | Address emotional friction at intense moments and at task completion | Walk the critical journey, including failure recovery; check completion feedback, reassurance, and a clear next step | [Critique](critique.md), [journey mapping](journey-mapping.md) | Critique reviewer; UX continuity findings to `siteasy-agent-ux` |

## Evidence and Scoring Contract

For each applicable principle, record the task and audience, screen or step, observation, evidence type, owner, and proposed correction. Use these assessment states:

- **PASS**: available evidence supports the criterion within the stated scope.
- **WARN**: a plausible friction hypothesis needs confirmation; state what would resolve it.
- **FAIL**: evidence supports a concrete usability problem; explain its task impact.
- **Not applicable**: the principle does not apply to the scoped task; explain briefly.
- **Not assessed**: the required evidence is unavailable; name the missing interaction, rendering, or user observation.

These states describe evidence, not a new score formula. The receiving audit dimension retains its existing scoring rubric. Put unassessed subchecks in its detail cell without deducting points for missing evidence or asserting that the behavior passed. Do not count the same issue in multiple dimensions: incorrect grouping can invoke Gestalt, common region, and Pragnanz while remaining one finding. Route technical target-size defects to their existing owner.

A document or source review establishes intended behavior; it does not prove task success. A screenshot supports visible structure, not input acceptance or emotional outcomes. Separate heuristic hypotheses from observed user behavior. Severity follows task impact, not option counts or the number of principles mentioned.

## Sources and Interpretation

The [ten-rule article](https://www.mtsites.fr/articles/10-regles-de-l-ux-design) motivated this correspondence, but its shorthand is not the specification. Uniform connectedness means a perceived visual relationship, not general styling consistency. Postel is about robustness, not a one-click rule. Peak-end is the intended name behind the article's heading "Pick and rule". Memory research is not a universal menu-size limit; sources and contextual guidance are in [cognitive-load.md](cognitive-load.md).

## CROSS-SKILL REFERENCES

| Need | Skill |
|---|---|
| Review the applicable principles | `/nth-siteasy critique` |
| Audit measurable implementation and design dimensions | `/nth-audit` |
| Organize navigation | `/nth-siteasy ia` |
| Validate task hypotheses | `/nth-siteasy research` |
| Improve input tolerance and recovery | `/nth-siteasy harden` |
| Correct grouping and connectors | `/nth-siteasy layout` |
