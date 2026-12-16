# Changing a workbook a person already has

Add a sheet, set cells, append rows in an `.xlsx` or `.xlsm` that is theirs. The helper is `scripts/xlsx_edit.py`
beside the `data-sheets` skill's other scripts: `DS/xlsx_edit.py`, where `DS` is that `scripts` directory's full
path, as in the skill. Write the full path each time.

Look before you change anything: the `document-reading` skill's `doc.py inspect` gives a workbook's real sheets,
used ranges and header rows in one call. Never write a script just to list sheets or find where data ends.

**openpyxl rewrites the whole file and drops what it does not understand, without a word**: shapes and text boxes,
slicers, Power Query, form controls, threaded comments, dropdowns that Excel stores in `extLst` (the usual kind
that points at another sheet), and it rebuilds charts from what it can parse. It also keeps no calculated values:
after a save every formula is empty to anything but Excel until it is recalculated. The helper exists so none of
that happens unseen.

1. **Check:** `python3 DS/xlsx_edit.py check FILE` (standard library only). Lists what the workbook holds and what openpyxl
   would do to each; exit `4` means `apply` will refuse it.
2. **Plan:** write the change as JSON (with `write`, to `$TMPDIR/plan.json`):

   ```json
   {"ops": [
     {"add_sheet": "KK 1.2b", "after": "KK 1.2", "copy_of": "KK 1.2"},
     {"set": {"'KK 1.2b'!B4": "Nilai", "Rekap!D10": "=SUM('KK 1.2b'!C4:C20)", "Rekap!E2": {"date": "2026-10-20"}}},
     {"rows": "KK 1.2b!A5", "values": [["a", 1], ["b", 2]]},
     {"append": "Rekap", "values": [["x", 3]]}
   ]}
   ```

   A string starting with `=` is a formula (`{"text": "=..."}` for literal text). `append` goes after the last row
   with a value (not Excel's padded last row), styled like that row. `copy_of` copies cells, styles, merges,
   validation, conditional formats and freeze panes, not charts, images or tables (it says so if any were left).
   A cell inside a merged range is refused with the top-left cell to use instead.
3. **Apply:** `python3 DS/xlsx_edit.py apply FILE "$TMPDIR/plan.json" [--out COPY]` writes a copy (default
   `$TMPDIR/<name>.edited.xlsx`), **never the original**; keeps macros in an `.xlsm` (and the extension); reopens
   the copy, checks every cell reads back as written, and compares its parts with the original's. Anything missing
   deletes the copy (exit `5`). Show the person the change list it prints.
4. Refused (exit `4`)? Say what would be lost. Then: they make the change in Excel or LibreOffice, or they agree
   to lose it and you rerun with `--accept-loss`. Do not reach for openpyxl directly to get round it. That is the
   same loss without the list.
5. Need the computed values (to check a total)? `libreoffice --headless --convert-to xlsx --outdir "$TMPDIR/recalc"
   COPY` recalculates into a second copy you can `doc.py query` or `extract`. Excel recalculates by itself on open.

Not offered, on purpose: inserting rows or columns in the middle (openpyxl does not move formulas, merges or
validation with them) and renaming sheets (formulas that name the old sheet break). Do those in Excel or
LibreOffice, or tell the person.

A `.xls`, `.ods` or Excel-2003-XML file: convert to `.xlsx` with LibreOffice first and say the result will be an
`.xlsx`. A Word file: python-docx keeps the parts it does not understand, but text is split into runs, so a
find-and-replace on paragraph text loses formatting or misses matches. Change runs, and check the result with
`doc.py inspect`.

## The workbook is on another machine

The usual case: a Windows laptop over ssh, with no Python. Do not install Python there or write scripts on it.
Copy once, work here, copy back once:

```sh
scp 'laptop:C:/Users/Sam/Documents/Report.xlsx' "$TMPDIR/Report.xlsx"
python3 DS/xlsx_edit.py check "$TMPDIR/Report.xlsx"
python3 DS/xlsx_edit.py apply "$TMPDIR/Report.xlsx" "$TMPDIR/plan.json"           # -> $TMPDIR/Report.edited.xlsx
```

Before copying back, **make sure nobody has it open**. Excel holds an exclusive lock, and overwriting under it
fails or, worse, is overwritten again by their next save. Never close or kill their Excel; ask them to.

```sh
ssh laptop "powershell -NoProfile -Command \"try { [IO.File]::Open('C:\Users\Sam\Documents\Report.xlsx','Open','ReadWrite','None').Close(); 'free' } catch { 'LOCKED' }\""
```

`free`: copy to a new name beside it, keep the original as a backup, then swap, so a failed copy leaves the
original intact:

```sh
scp "$TMPDIR/Report.edited.xlsx" 'laptop:C:/Users/Sam/Documents/Report.new.xlsx'
```

**Then check it arrived, before the swap and before you say "done".** A copy that exited 0 is not a copy that
landed: a quote or a space in the path can send it somewhere else, or nowhere, without an error. Compare size and
SHA-256 on the far side with the local copy (`apply` printed the local pair as `copy: <bytes> bytes, sha256 <hex>`):

```sh
# Windows (PowerShell over ssh) — Get-FileHash prints the hash in upper case; compare ignoring case
ssh laptop "powershell -NoProfile -Command \"(Get-Item 'C:\Users\Sam\Documents\Report.new.xlsx').Length; (Get-FileHash -Algorithm SHA256 'C:\Users\Sam\Documents\Report.new.xlsx').Hash\""
# Linux / macOS
ssh host "wc -c < '/home/sam/Report.new.xlsx'; sha256sum '/home/sam/Report.new.xlsx' 2>/dev/null || shasum -a 256 '/home/sam/Report.new.xlsx'"
# the local copy, if you no longer have apply's line
wc -c < "$TMPDIR/Report.edited.xlsx"; sha256sum "$TMPDIR/Report.edited.xlsx" 2>/dev/null || shasum -a 256 "$TMPDIR/Report.edited.xlsx"
```

Both match: swap, keeping the original as a backup, and run the same check once more on the final name:

```sh
ssh laptop "powershell -NoProfile -Command \"Copy-Item 'C:\Users\Sam\Documents\Report.xlsx' 'C:\Users\Sam\Documents\Report.backup.xlsx'; Move-Item -Force 'C:\Users\Sam\Documents\Report.new.xlsx' 'C:\Users\Sam\Documents\Report.xlsx'\""
```

Either differs, or the file is not there: do not swap and do not report it done. Say what the check showed, fix
the path or copy again, and check again.

`LOCKED`: tell the person to save and close it, and wait. Say where the backup is when you are done.

## Edge cases

| Case | What to do |
|---|---|
| password-protected workbook | `doc.py inspect` says so; ask for an unprotected copy (nothing here opens it) |
| sheet protection | openpyxl can still write the cells; say the sheet was protected, so they know |
| macros (`.xlsm`) | kept; the copy stays `.xlsm`. A signature on the macros does not survive |
| charts, shapes, slicers, Power Query, `extLst` dropdowns | refused by default (see step 4) |
| formulas | kept as formulas; no values until recalculated (step 5) |
| a very large workbook | `apply` loads it whole: on a small box check `inspect`'s size first, and run it as a background job |
| the file is open on this machine | `check` reports the lock file; edit a copy and do not copy back until it is closed |
