# Changelog

## 2.0.0 (unreleased)

If you quoted a paragraph number, a passage or a filtered search from version 1, check it again. The first four fixes below explain why.

### Fixed

- **Paragraph numbers were often wrong.** Unnumbered text was given a made-up number, and numbers inside quoted legislation were listed as paragraphs of the judgment. Numbers now come only from the judgment. Thanks to Tasos Marios Savvides for finding and fixing the quoted legislation problem.
- **Text was scrambled or missing.** Case names and other text in italics or links were moved or dropped. Curly quotes came out as codes such as `&#8220;`.
- **`court` and `legal_area` did nothing.** They are now sent to Find Case Law. Areas and courts that had no effect, such as `crown_court` and `criminal`, now work.
- **Year filters lost results.** They were applied after fetching one page. The service now applies them. Years after 2025 are accepted (thanks to Tasos Marios Savvides).
- Annexes and schedules were left out without saying so.
- Reading some judgments failed with `text.trim is not a function`.
- Search results did not show neutral citations.
- The court was shown as "Unknown Court" (first fixed by Tasos Marios Savvides).
- An invalid paragraph range was ignored and returned the whole judgment. It is now an error.
- Citations with leading zeros, `(Patents)`, or a missing or wrong High Court division are now found.
- The request limit now covers a rolling five minutes, as the service requires, and returns an error with the time to wait instead of hanging.

### Added

- `uklaw_search`: `party`, `judge` and `sort`, more courts, and structured results. Decisions held only as a PDF are now listed and marked.
- `uklaw_get_case`: `contains` finds wording in a judgment, and `offset` continues a long one. `paragraphs` accepts a single number.
- Output names the judge who wrote a paragraph when the document makes that clear, and warns when a document uses a number twice.
- Support for MCP protocol version 2026-07-28 as well as the 2025 versions.

### Changed

- **The server now runs on Node.js 22 or later and has to be built.** Existing Bun configurations that run `src/server.ts` still work after `bun install`. For Node, run `npm ci && npm run build` and point your configuration at `dist/server.js`.
- Tool names are the same. The layout of the text they return has changed.
- Unknown parameters are now an error, so a misspelt filter is not silently ignored.
- `legal_area` includes the courts that hear appeals.
- The package is named `uk-case-law-mcp-server`, to match the repository.

## 1.0.0

First release.
