# TaskNotes Time - Unreleased

<!--

**Added** for new features.
**Changed** for changes in existing functionality.
**Deprecated** for soon-to-be removed features.
**Removed** for now removed features.
**Fixed** for any bug fixes.
**Security** in case of vulnerabilities.

Always acknowledge contributors and those who report issues.

Example:

```
## Fixed

- Fixed deferred goal-overlay flashing after saving the Kanban rail state: presentation-only config writes no longer schedule the generic full-view refresh. Progress loading keeps the existing surface visible until its replacement is ready and preserves milestone input/focus and overlay scroll on data refresh. Removed the overlay's translate-in animation and reserved its scrollbar gutter to keep hover and overflow layouts stable.

- Fixed Kanban tag clicks opening tag search instead of the task editor; clicking anywhere on a Kanban card now opens the task editor.
- (#768) Fixed calendar view appearing empty in week and day views due to invalid time configuration values
  - Added time validation in settings UI with proper error messages and debouncing
  - Prevents "Cannot read properties of null (reading 'years')" error from FullCalendar
  - Thanks to @userhandle for reporting and help debugging
```

When a change has user-facing documentation, include a canonical tasknotes.dev link:

```
## Added

- Added materialized occurrence notes for recurring tasks. See [Recurring Tasks](https://tasknotes.dev/features/recurring-tasks/#materialized-occurrence-notes) for setup and calendar behavior.
```

-->

## Added

- Added a project layout to Kanban. Use the toolbar to switch between the original board and project columns with status rows while keeping search and date filters.
- Added a Start task action below the weekly summary on Kanban cards. It moves the task directly to In progress. Project columns now omit the redundant status circle.
- Project columns now default to the highest visible task count first. Manually arranged columns keep their order.

## Fixed

- Fixed a large gap in the Markdown editor when in-document backlinks were enabled. Backlinks now appear below the note body and time entries.
