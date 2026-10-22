---
name: cognitive-load
description: "Cognitive load is the total mental effort required to use an interface. Overloaded users make mistakes, get frustrated, and leave. This reference helps identify and fix cognitive."
version: 1.6.2
---

# Cognitive Load Assessment

Cognitive load is the total mental effort required to use an interface. Overloaded users make mistakes, get frustrated, and leave. This reference helps identify and fix cognitive overload.

---

## Three Types of Cognitive Load

### Intrinsic Load — The Task Itself
Complexity inherent to what the user is trying to do. You can't eliminate this, but you can structure it.

### Extraneous Load — Bad Design
Mental effort caused by poor design choices. **Eliminate this ruthlessly** — it's pure waste.

### Germane Load — Learning Effort
Mental effort spent building understanding. This is *good* cognitive load — it leads to mastery.

---

## Cognitive Load Checklist

Evaluate the interface against these 8 items:

- [ ] **Single focus**: Can the user complete their primary task without distraction from competing elements?
- [ ] **Chunking**: Is information grouped into meaningful units that fit this task and audience?
- [ ] **Grouping**: Are related items visually grouped together (proximity, borders, shared background)?
- [ ] **Visual hierarchy**: Is it immediately clear what's most important on the screen?
- [ ] **One thing at a time**: Can the user focus on a single decision before moving to the next?
- [ ] **Minimal choices**: Are choices distinguishable, prioritized, and supported by useful defaults or filtering?
- [ ] **Working memory**: Does the user need to remember information from a previous screen to act on the current one?
- [ ] **Progressive disclosure**: Is complexity revealed only when the user needs it?

**Assessment**: Record PASS, WARN, FAIL, or not assessed for each item, with the screen, task, and evidence. Count supported failures as a summary, not a severity formula. A count of options or checklist failures alone never makes an issue critical. Set severity from observed or well-supported task impact; when user evidence is missing, label the finding a heuristic hypothesis and propose a task test.

---

## Working Memory Is Contextual

Miller's memory experiments and Cowan's later work concern memory under particular experimental conditions. They do not set a universal maximum for visible controls, navigation links, fields, or dashboard metrics. Recognition of persistent, labelled choices differs from recalling information that has disappeared. Familiarity, chunking, task complexity, and interruptions change the demand.

Use counts as descriptive evidence, never as automatic verdicts:

| Situation | Review question | Appropriate response |
|---|---|---|
| Many clearly grouped, familiar choices remain visible | Can the intended user find and distinguish the needed option? | Keep useful access; test findability before hiding choices. |
| A few ambiguous options compete equally | Can the user explain the differences and choose confidently? | Clarify labels, priority, defaults, or consequences even if there are only three choices. |
| Details must be recalled across screens | What must be remembered, and is it available at the decision point? | Keep a summary visible, preserve selections, or allow comparison. |
| An expert workspace has dense controls | Does density support frequent tasks for this audience? | Check efficiency and onboarding separately; offer grouping or customization where useful. |

Hick-Hyman concerns choice reaction time under experimental conditions; it does not imply that every additional link worsens every task. Progressive disclosure should reduce irrelevant complexity without hiding frequent actions or adding costly navigation.

**Practical applications**:
- Navigation: organize around user tasks and recognizable categories; evaluate findability rather than enforce a fixed link count.
- Forms: group related fields, retain context, and remove unnecessary input; do not split a coherent task solely to meet a field quota.
- Actions: make priority clear and explain meaningful alternatives; move rare actions only when discovery remains adequate.
- Dashboards: prioritize the information needed for decisions while allowing useful comparison.
- Pricing: make differences and consequences legible; test comprehension instead of imposing a universal tier limit.

**Calibration examples**: A categorized directory with twelve visible links is not a failure by count alone. Three unexplained pricing options can still be difficult. A two-option decision that requires remembering details from a previous screen can have high memory demand.

Sources: [Miller, 1956](https://doi.org/10.1037/h0043158), [Cowan, 2001](https://doi.org/10.1017/S0140525X01003922). These support contextual memory limits, not a menu-size rule. See the [UX principles correspondence](ux-principles.md) for audit ownership.

---

## Common Cognitive Load Violations

### 1. The Wall of Options
**Problem**: Presenting competing choices without useful hierarchy, distinctions, or support for the current task.
**Fix**: Group into categories, highlight recommended, use progressive disclosure.

### 2. The Memory Bridge
**Problem**: User must remember info from step 1 to complete step 3.
**Fix**: Keep relevant context visible, or repeat it where it's needed.

### 3. The Hidden Navigation
**Problem**: User must build a mental map of where things are.
**Fix**: Always show current location (breadcrumbs, active states, progress indicators).

### 4. The Jargon Barrier
**Problem**: Technical or domain language forces translation effort.
**Fix**: Use plain language. If domain terms are unavoidable, define them inline.

### 5. The Visual Noise Floor
**Problem**: Every element has the same visual weight — nothing stands out.
**Fix**: Establish clear hierarchy: one primary element, 2–3 secondary, everything else muted.

### 6. The Inconsistent Pattern
**Problem**: Similar actions work differently in different places.
**Fix**: Standardize interaction patterns. Same type of action = same type of UI.

### 7. The Multi-Task Demand
**Problem**: Interface requires processing multiple simultaneous inputs (reading + deciding + navigating).
**Fix**: Sequence the steps. Let the user do one thing at a time.

### 8. The Context Switch
**Problem**: User must jump between screens/tabs/modals to gather info for a single decision.
**Fix**: Co-locate the information needed for each decision. Reduce back-and-forth.


## CROSS-SKILL REFERENCES

| Need | Skill |
|---|---|
| Apply the UX principles correspondence | `/nth-siteasy critique` |
| Structure navigation and categories | `/nth-siteasy ia` |
| Validate task hypotheses with users | `/nth-siteasy research` |
