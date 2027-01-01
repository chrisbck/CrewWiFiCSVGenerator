# IG4 Crew Wi-Fi Manager

A small offline web page for managing crew Wi-Fi on an AntLabs IG4 gateway. It has two tabs:

- **Account Generator** turns a pasted crew list into a CSV ready to bulk-import user accounts into IG4, and prints credential slips to hand out.
- **Usage Analyser** reads an IG4 session log CSV and shows data usage by account, login and device.

The **IG4 Login** button, available from both tabs, opens the IG4 admin page (`https://10.105.2.93/admin/index-login.ant`). The app never changes anything on the gateway itself.

## Running it

Open `index.html` in a browser. There is no build step, server or dependency, and no internet connection is needed.

Keep the whole folder together when copying it, as `index.html` needs the `css` and `js` folders. It has been tested in Microsoft Edge.

## Privacy

- Crew lists and session logs are processed in the browser. They are not uploaded or saved.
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

The scripts are plain files, not ES modules, because browsers block modules on pages opened directly from disk.

---

# Account Generator

## Usage

1. Paste the crew list into the text box, one person per line: **name**, then **position**.
   Separate the two with a **tab** (copying two columns from Excel does this) or **at least two spaces**.
   ```
   Bob Dylan	Welder
   Kylie Ann Minogue	Roustabout
   ```
2. Choose the **Plan** (defaults to `Regular Crew 28 Days`).
3. Click **Generate Table** to preview names, positions and usernames.
4. Click **Download CSV** and import the file into IG4.
5. Click **Print Credentials** to print cut-out slips (username, password, position).

Download and Print are disabled until the table is generated, and again whenever the crew list is edited, so the CSV and printed slips always match.

Lines with no position (e.g. name and position separated by a single space) are **skipped** and listed in a yellow warning above the table. Fix them and regenerate.

## Generated values

| Field | Value |
|---|---|
| User ID | Initials + surname joined with underscores: `Kylie Ann Minogue` → `K_A_Minogue` |
| Password | 7 random characters from a set that excludes look-alikes (`l I 1 O o 0`) |
| Plan | Chosen from the dropdown: `Regular Crew 28 Days` (default) or `VTG starlink time based 30 GB plan` |
| Zones | `2` |
| Description | The crew member's position |
| Valid From / Date | Time of download, `DD/MM/YYYY hh:mmAM` |
| Creator | `admin` |

The plan options and the IG4 address are hard-coded in `index.html`, and the zone in `js/account-generator.js`. Edit them there if they change.

## Duplicate usernames: intended behaviour

- **Within one batch:** if two people produce the same username, the second gets a number appended (`B_Dylan1`) and its row is highlighted pink.
- **Against existing IG4 accounts:** the tool deliberately does **not** check or avoid these. When a returning crew member's username already exists, the IG4 import throws an error; that error is the cue to delete the old account and re-import. This is by design, as the available IG4 permissions don't allow a better workflow, so don't add suffixes or other uniqueness tricks that would suppress the error.

## Limitations

- Usernames keep only ASCII letters, digits and dots: accents, apostrophes and hyphens are stripped (`O'Brien` → `Obrien`, `José` → `Jos`).
- The CSV filename date uses UTC, so very early local-time downloads may be named with the previous day's date.

---

# Usage Analyser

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

## Limitations

- Login Duration is assumed to be in seconds. The logs checked so far support this, but ANTLABS has not confirmed it.
- Days remaining, and a period ending at the current time, use this computer's clock. They will be wrong if it differs from IG4 time.
- A log may not contain an account's whole history, so "first recorded login" may not be its first ever login.
- MAC addresses are not a reliable count of devices, as phones and laptops can use randomised addresses.
- Groupings and account settings have to be entered again each time the page is opened. Settings entered for a single login are not carried over when it is grouped.
- One log file can be loaded at a time.

---

# Tests

With [Node.js](https://nodejs.org) installed, run this in the project folder:

```
node --test
```

The tests in `tests/acceptance.test.js` check a real log against verified figures. The log is private, so they are skipped unless it is in `example logs/`.
