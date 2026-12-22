# UK Case Law MCP Server

An [MCP](https://modelcontextprotocol.io) server that lets Claude and other AI assistants search UK court judgments and tribunal decisions, read them, and quote the right numbered paragraph with a link. It is for legal researchers, law students, journalists and anyone who wants to check what a case actually says.

The judgments come from [Find Case Law](https://caselaw.nationalarchives.gov.uk/), the National Archives' official service. It covers courts and tribunals in England and Wales, the UK Supreme Court and the Privy Council. You don't need an account or an API key.

This project is not affiliated with or endorsed by The National Archives, and nothing it returns is legal advice.

## Install

You need [Node.js](https://nodejs.org) 22 or later, and git.

### Run it from GitHub

Add this to your MCP client's configuration. For Claude Desktop, that is `claude_desktop_config.json` (Settings, then Developer, then Edit Config).

```json
{
  "mcpServers": {
    "uk-case-law": {
      "command": "npx",
      "args": ["-y", "--allow-git=root", "github:georgejeffers/uk-case-law-mcp-server"]
    }
  }
}
```

For Claude Code:

```bash
claude mcp add uk-case-law -- npx -y --allow-git=root github:georgejeffers/uk-case-law-mcp-server
```

The first start downloads and builds the server, so it can take a minute. npm 12 blocks packages from GitHub unless you pass `--allow-git=root`; earlier versions ignore it. The package is not on npm, so `npx uk-case-law-mcp-server` without `github:` does not work.

### Or clone and build it

```bash
git clone https://github.com/georgejeffers/uk-case-law-mcp-server.git
cd uk-case-law-mcp-server
npm ci
npm run build
```

Then use the full path to the built file:

```json
{
  "mcpServers": {
    "uk-case-law": {
      "command": "node",
      "args": ["/full/path/to/uk-case-law-mcp-server/dist/server.js"]
    }
  }
}
```

## What you can ask

- "What is the Pozzoli test for obviousness? Quote the paragraph."
- "Find Supreme Court judgments since 2020 that mention 'loss of a chance'."
- "What did the dissenting judge say in [2024] UKSC 1?"
- "Which Employment Appeal Tribunal decisions this year deal with whistleblowing?"
- "Find High Court judgments where Getty Images is a party."

For the first question, the assistant reads paragraph 23 of *Pozzoli v BDMO* and gets this back (metadata shortened):

```text
# Pozzoli Spa v BDMO SA & Anor
Neutral citation: [2007] EWCA Civ 588
Court: The Court of Appeal of England and Wales (Civil Division)
Date: 2007-06-22
Judgment: https://caselaw.nationalarchives.gov.uk/ewca/civ/2007/588
Paragraph links: https://caselaw.nationalarchives.gov.uk/ewca/civ/2007/588#para_n, except where a paragraph shows its own link.

(Under the heading "Lord Justice Jacob:")
[23] The fourth step needs no restatement, though it is worth making explicit that by invention is meant what is claimed. In the result I would restate the Windsurfing questions thus:
(1) (a) Identify the notional “person skilled in the art”
(b) Identify the relevant common general knowledge of that person;
(2) Identify the inventive concept of the claim in question or if that cannot readily be done, construe it;
(3) Identify what, if any, differences exist between the matter cited as forming part of the “state of the art” and the inventive concept of the claim or the claim as construed;
(4) Viewed without any knowledge of the alleged invention as claimed, do those differences constitute steps which would have been obvious to the person skilled in the art or do they require any degree of invention?
```

## Tools

| Tool | What it does |
| --- | --- |
| `uklaw_search` | Lists judgments that match words, a party, a judge, a court and a range of years. |
| `uklaw_get_case` | Reads one judgment, or the paragraphs you ask for, with their printed numbers. |

Both only read. Neither changes anything on your computer or on Find Case Law.

### `uklaw_search`

All parameters are optional. With none, it lists the latest judgments.

| Parameter | Meaning |
| --- | --- |
| `query` | Words in the full text. A judgment must contain all of them. Use double quotes for a phrase. |
| `party`, `judge` | A word from the name of a party or judge. |
| `court` | A group (`supreme_court`, `privy_council`, `court_of_appeal`, `high_court`, `family_court`, `court_of_protection`, `county_court`, `crown_court`, `tribunals`) or one court by its code, such as `ewhc/ch` or `eat`. |
| `legal_area` | Limits the search to the courts that mainly hear an area, including appeals. It does not check what a judgment is about. |
| `year_from`, `year_to` | Years of decision, inclusive. |
| `sort` | `newest` (default) or `oldest`. |
| `limit`, `page` | Results per page (1 to 50, default 10) and page number. |

### `uklaw_get_case`

| Parameter | Meaning |
| --- | --- |
| `citation` | A neutral citation such as `[2024] UKSC 1` or `[2023] EWHC 123 (Ch)`, or a path or URL from Find Case Law. |
| `paragraphs` | One paragraph or a range, such as `23` or `23-45`. |
| `contains` | Only paragraphs with this exact wording. |
| `offset` | Where to continue a long judgment. The previous result gives the value. |
| `include_metadata` | Set to `false` to leave out the title, court, date, judges and links. |

## Paragraph numbers

Paragraph numbers are how judgments are cited, so the server takes them only from the judgment itself:

- `[23]` in the output is paragraph 23 as printed. Headings, quotations and other unnumbered text never get a number.
- Numbers inside quoted legislation or quoted judgments stay part of the quotation, usually marked with `>`.
- Some documents use a number twice, for example in an order and again in the reasons. The server returns both, warns you, and gives each its own link.
- Where judges wrote separately, the output names the judge only when the heading matches the document's own list of judges. Otherwise it leaves the judge out or says it is not clear.
- Annexes and schedules come after the judgment under their own headings. Their numbers are not paragraphs of the judgment.

Always check a quotation against the linked judgment before you rely on it.

## Coverage and limits

- Each court starts in a different year. These are the earliest years the National Archives [listed](https://caselaw.nationalarchives.gov.uk/courts-and-tribunals) on 22 December 2026:

  | From | Courts and tribunals |
  | --- | --- |
  | 2001 | Court of Appeal (Civil) |
  | 2003 | Court of Appeal (Criminal), most of the High Court, Special Immigration Appeals Commission |
  | 2007 | Upper Tribunal (Immigration and Asylum) |
  | 2009 | Supreme Court, Privy Council, Court of Protection, First-tier Tribunal (Tax, General Regulatory) |
  | 2010 | First-tier Tribunal (Immigration and Asylum) |
  | 2011 | Upper Tribunal (Administrative Appeals) |
  | 2013 | Intellectual Property Enterprise Court |
  | 2014 | Family Court, Upper Tribunal (Lands) |
  | 2016 | Upper Tribunal (Tax and Chancery) |
  | 2019 | County Court |
  | 2020 | Crown Court |
  | 2021 | Employment Appeal Tribunal |
  | 2024 | First-tier Tribunal (Land Registration) |

  Care Standards decisions go back to 1985, and some closed tribunals to 1989.
- Coverage has gaps. If a search finds nothing, the case may still exist.
- It does not hold House of Lords judgments, legislation, Scottish or Northern Irish court judgments, or judgments of European courts.
- Results are in date order. The service does not rank by relevance or return extracts, so the assistant has to open a judgment to see what it says.
- Some decisions exist only as a PDF, including those of the Special Immigration Appeals Commission. The server links to the PDF but cannot read it.
- Images, including formulas saved as images, appear as `[image]`.
- The service allows 1,000 requests in any five minutes from one IP address. The server stops at 900.

## Licences

**The judgments** are available under the [Open Justice Licence](https://caselaw.nationalarchives.gov.uk/open-justice-licence). It lets you copy, quote and publish them, including commercially, if you meet its conditions. Those include acknowledging the source, using the current version, and not misrepresenting it.

The licence **does not cover computational analysis**, which needs a separate licence. That licence is free, but you have to apply. The National Archives [lists examples](https://caselaw.nationalarchives.gov.uk/when-you-need-permission) that need one, and they include "building services or products using AI or large language models (LLMs)", text mining and bulk extraction. Its examples that do not need one include reading individual judgments, downloading them one at a time as you need them, and using the search function.

This server looks up judgments one at a time as you ask for them. It is not meant for bulk collection. If you plan to use it in an AI product or service, you may need that licence. If you are not sure, ask caselawlicence@nationalarchives.gov.uk. This is a summary, not legal advice.

**This software** is under the [PolyForm Noncommercial License 1.0.0](LICENSE). You can use it for non-commercial purposes. Commercial use needs a separate licence from the author.

## Troubleshooting

**The server doesn't appear in my client.** Run `node --version` and check it is 22 or later. Desktop apps sometimes can't find `npx` or `node`: use the full path that `which npx` prints. Restart the client after changing its configuration.

**The first start times out.** Run `npx -y --allow-git=root github:georgejeffers/uk-case-law-mcp-server` once in a terminal. When it prints `UK Case Law MCP server running on stdio`, press Ctrl+C and restart your client.

**A citation is not found.** Check it on [Find Case Law](https://caselaw.nationalarchives.gov.uk/). References such as `[1990] 2 AC 605` are law report citations, not neutral citations, so search by party name instead.

**A search returns nothing.** Every word has to appear in the judgment. Use fewer words, or remove a filter.

**A search returns odd results.** Words match anywhere in the text, newest first. Put phrases in double quotes and add a court or years.

## Development

```bash
npm ci
npm test           # offline, with saved excerpts
npm run test:live  # makes about a dozen requests to Find Case Law
```

The server supports MCP clients on the 2025 protocol versions and on 2026-07-28. Set `FIND_CASE_LAW_API_URL` to point it at a local stub.

See [CHANGELOG.md](CHANGELOG.md) for what changed in version 2. Issues and pull requests are welcome.
