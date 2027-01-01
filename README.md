# IG4 Crew Wi-Fi Manager

A small offline web page for managing crew Wi-Fi on an ANTLABS IG4 gateway. It has two tabs:

- **Account Generator** turns a pasted list of names and positions into IG4 accounts: usernames, passwords, an import CSV and printable credential slips.
- **Usage Analyser** reads an IG4 session log CSV and shows data usage by account, login and device.

The **IG4 Login** button, available from both tabs, opens the gateway's admin page. The app never changes anything on the gateway itself.

## Running it

Open `index.html` in a browser. There is nothing to install or build, and no internet connection is needed.

Keep the whole folder together when copying it, as `index.html` needs the `css` and `js` folders. It has been tested in Microsoft Edge.

## Privacy

- Session logs are read in the browser. They are not uploaded or saved.
- Logs, groupings and account settings are forgotten when the page is closed or refreshed.
- `.gitignore` excludes `example logs/` and the files the app downloads (`crew_accounts_*.csv` and `usage_*.csv`) under their original names. Do not commit logs or credentials under other names.

## Structure

| Path | Purpose |
|---|---|
| `index.html` | Page layout for both tabs |
| `css/app.css` | Screen styles |
| `css/print.css` | Print styles. The active tab decides whether credential slips or the usage report prints |
| `js/account-generator.js` | Account Generator |
| `js/usage-core.js` | Usage calculations: CSV parsing, dates, totals, shared accounts, allowances, export |
| `js/usage-charts.js` | Charts |
| `js/usage-ui.js` | Usage Analyser page |
| `js/app.js` | Tab switching |
| `tests/` | Automated tests |
| `CrewWiFICSVGenerator.html` | Older single-page version, kept for reference. It uses full stops in usernames, which some phones handle badly, so use `index.html` instead |

The scripts are plain files, not ES modules, because browsers block modules on pages opened directly from disk.

## Shared accounts

IG4 records each login of a shared account under its own User ID, such as `Chris 1` and `Chris 2`.

- The app suggests a group when two or more User IDs have the same name followed by a space and a number. An ID with just the name is included too.
- Suggestions are counted as separate accounts until you choose **Group as one account**. Unrelated accounts can be numbered as well, so group them only if you know they are shared.
- Each User ID belongs to one account only, so totals never count a session twice. The original User IDs are kept.
- You can view the whole account or one login, each with a breakdown by MAC address.
- Duration, data allowance and activation date belong to the parent account.
- If a later import adds a login that was not in the group you decided on, the app asks again.

## How figures are calculated

**Data**

- Units are decimal: 1 GB is 1,000,000,000 bytes. Bytes are added up before converting.
- All of a session's usage counts on the date it started, even if it ran past midnight.
- Rows with an invalid date, User ID or byte count are left out and listed. Exact repeats of a row are counted, and flagged.

**Dates**

- Dates are read as `DD/MM/YYYY hh:mmAM/PM` in IG4 local time, with no timezone conversion.
- The analysis period is 28 days by default, ending at the latest login in the file. Both ends are included.
- Average daily consumption divides by every day in the period, including days with no usage.

**Account allowance** (not affected by the analysis period)

- An account activates at its first successful login. The app uses the earliest login in the log, across all logins of a shared account. This is provisional, and can be overridden if the log does not go back far enough.
- Accounts whose sessions are all marked `fixed_duration` are assumed to last 28 days. All others have no expiry unless you enter a duration.
- There is no data allowance unless you enter one.
- Average daily usage runs from activation to the latest login in the file, or to expiry if sooner, and covers at least one day.
- Projected usage at expiry assumes the average continues. It is an estimate.

## Current limitations

- Login Duration is assumed to be in seconds. The logs checked so far support this, but ANTLABS has not confirmed it.
- Days remaining, and a period ending at the current time, use this computer's clock. They will be wrong if it differs from IG4 time.
- A log may not contain an account's whole history, so "first recorded login" may not be its first ever login.
- MAC addresses are not a reliable count of devices, as phones and laptops can use randomised addresses.
- Groupings and account settings have to be entered again each time the page is opened. Settings entered for a single login are not carried over when it is grouped.
- One log file can be loaded at a time.
- The IG4 plan name and the IG4 admin address are fixed in the code.

## Tests

With [Node.js](https://nodejs.org) installed, run this in the project folder:

```
node --test
```

The tests in `tests/acceptance.test.js` check a real log against verified figures. The log is private, so they are skipped unless it is in `example logs/`.
