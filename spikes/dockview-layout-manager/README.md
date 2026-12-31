# DockView layout manager

Can DockView meet ColdOpen's workspace layout needs with a focused React
integration that is usable, maintainable, and straightforward to persist?

**Status: not started.** No evaluation has been performed, and this README
records a plan rather than findings.

## How success will be judged

The spike succeeds if a small project-specific prototype demonstrates that:

- The intended workspace panels can be arranged with the required splits,
  tabs, activation, and resizing behavior.
- A layout can be saved and restored without losing panel identity or producing
  invalid layouts when panels change.
- The interactions work for the project's target input methods, including
  keyboard navigation, and do not introduce unacceptable accessibility or
  usability problems.
- The integration fits the existing client architecture without excessive
  custom layout machinery, and its dependencies and limitations are acceptable.

Record concrete gaps and tradeoffs as well as successful cases. If a
requirement cannot be demonstrated, treat that as a result to investigate,
not as evidence that DockView supports it.

## Evaluation plan

1. Identify the workspace panels and layout behaviors the project actually
   needs; separate required behavior from optional conveniences.
2. Check DockView's current capabilities, maintenance, licensing, and
   integration requirements against that list.
3. Build a minimal isolated prototype with representative panels. Exercise
   splitting, tabbing, resizing, activation, panel removal, and restoration
   from a saved layout.
4. Test keyboard and accessibility behavior, then assess how layout state
   would be validated, migrated, and handled when panel definitions change.
5. Record reproducible observations, limitations, and integration costs here,
   and recommend whether to adopt, investigate further, or reject DockView.

The evaluation should stay limited to layout management. It should not expand
into implementing the production workspace or evaluating unrelated UI
libraries.
